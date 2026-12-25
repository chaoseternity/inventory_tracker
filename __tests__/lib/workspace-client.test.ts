/** Shared workspace helpers: API errors, wording of due dates, in-memory table logic. */
import { api, ApiError, errorMessage } from "@/lib/client/api";
import { dueState, formatFileSize, initialsOf, pluralize, relativeTime } from "@/lib/client/format";

describe("api()", () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });
  const respond = (status: number, body: unknown) => {
    global.fetch = jest.fn().mockResolvedValue(
      new Response(body === null ? null : typeof body === "string" ? body : JSON.stringify(body), { status })
    ) as unknown as typeof fetch;
  };

  test("returns parsed JSON and sends JSON bodies", async () => {
    respond(200, { ok: true });
    await expect(api("/api/x", { json: { a: 1 } })).resolves.toEqual({ ok: true });
    const [, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(init.method).toBe("POST");
    expect(init.headers["Content-Type"]).toBe("application/json");
    expect(init.body).toBe('{"a":1}');
  });

  test("uploads are sent as form data without a JSON content type", async () => {
    respond(200, {});
    const form = new FormData();
    await api("/api/upload", { form });
    const [, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(init.body).toBe(form);
    expect(init.headers["Content-Type"]).toBeUndefined();
  });

  test("the server's own error message and body reach the caller", async () => {
    respond(409, { error: "Two members are called Alex Tan.", ambiguous_name: true, candidates: [{ id: 1 }] });
    const error = (await api("/api/x", { json: {} }).catch((e) => e)) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(409);
    expect(error.message).toBe("Two members are called Alex Tan.");
    expect(error.body.candidates).toEqual([{ id: 1 }]);
    expect(errorMessage(error)).toBe("Two members are called Alex Tan.");
  });

  test("errors without a usable body get a plain explanation", async () => {
    respond(403, "<html>nope</html>");
    await expect(api("/api/x")).rejects.toThrow("You do not have permission to do that.");
    respond(500, null);
    await expect(api("/api/x")).rejects.toThrow(/server had a problem/);
    respond(418, {});
    await expect(api("/api/x")).rejects.toThrow("Request failed (418).");
  });

  test("a request that never reaches the server is a network error, and 204 is fine", async () => {
    global.fetch = jest.fn().mockRejectedValue(new TypeError("Failed to fetch")) as unknown as typeof fetch;
    const error = (await api("/api/x").catch((e) => e)) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error.isNetwork).toBe(true);
    expect(error.message).toMatch(/Could not reach the server/);
    global.fetch = jest.fn().mockResolvedValue(new Response(null, { status: 204 })) as unknown as typeof fetch;
    await expect(api("/api/x", { method: "DELETE" })).resolves.toBeNull();
    expect(errorMessage("weird")).toBe("Something went wrong. Try again.");
  });
});

describe("wording helpers", () => {
  const now = Date.parse("2030-01-10T12:00:00.000Z");
  const at = (offsetMs: number) => new Date(now + offsetMs).toISOString();
  const HOUR = 3_600_000;

  test("due dates read as a state, not a timestamp", () => {
    expect(dueState(null, now)).toMatchObject({ tone: "none", label: "No due date" });
    expect(dueState(at(3 * HOUR), now)).toMatchObject({ tone: "soon", label: "Due in 3 hours" });
    expect(dueState(at(24 * HOUR), now)).toMatchObject({ tone: "soon" });
    expect(dueState(at(3 * 24 * HOUR), now)).toMatchObject({ tone: "ok", label: "Due in 3 days" });
    expect(dueState(at(-2 * 24 * HOUR), now)).toMatchObject({ tone: "overdue", label: "2 days overdue" });
    expect(dueState(at(-20_000), now)).toMatchObject({ tone: "overdue", label: "less than a minute overdue" });
    expect(dueState("not a date", now).tone).toBe("none");
  });

  test("relative time, plurals, initials and file sizes", () => {
    expect(relativeTime(at(-HOUR), now)).toBe("1 hour ago");
    expect(relativeTime(at(2 * 24 * HOUR), now)).toBe("in 2 days");
    expect(relativeTime(null, now)).toBe("—");
    expect(pluralize(1, "item")).toBe("1 item");
    expect(pluralize(0, "item")).toBe("0 items");
    expect(pluralize(2, "person", "people")).toBe("2 people");
    expect(initialsOf("Mia Wong")).toBe("MW");
    expect(initialsOf("mia@club.test")).toBe("MT");
    expect(initialsOf("Cher")).toBe("C");
    expect(initialsOf("")).toBe("?");
    expect(formatFileSize(0)).toBe("—");
    expect(formatFileSize(900)).toBe("900 B");
    expect(formatFileSize(1536)).toBe("1.5 KB");
    expect(formatFileSize(25 * 1024 * 1024)).toBe("25 MB");
  });
});
