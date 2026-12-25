/** Home page logic: greeting, the person's loans, shortcuts by role and the admin "needs attention" list. */
import {
  ATTENTION_LINKS,
  firstNameOf,
  greetingFor,
  needsAttention,
  overdueLoans,
  pendingRsvpCount,
  shortcutsFor,
  sortLoansByUrgency,
  summarizeLoans,
  upcomingEvents,
} from "@/lib/client/home/attention";
import { parseStatusFilter } from "@/lib/client/inventory/filters";
import type { AuditSession, Equipment, UserProfileEvent } from "@/lib/types";

const NOW = Date.parse("2026-12-24T10:00:00Z");
const HOUR = 60 * 60 * 1000;
const at = (offsetHours: number) => new Date(NOW + offsetHours * HOUR).toISOString();

function item(id: number, overrides: Partial<Equipment> = {}): Equipment {
  return {
    id,
    name: `Item ${id}`,
    tags: [],
    description: null,
    serial_number: null,
    condition: "Working",
    location: "Media Room",
    status: "Available",
    created_at: "2026-01-01 00:00:00",
    updated_at: "2026-01-01 00:00:00",
    active_checkout_id: null,
    checked_out_by_name: null,
    checked_out_at: null,
    expected_return_at: null,
    checkout_location: null,
    ...overrides,
  };
}

const loan = (id: number, dueInHours: number | null, by = "Mia Wong") =>
  item(id, {
    status: "Checked Out",
    active_checkout_id: 100 + id,
    checked_out_by_name: by,
    checked_out_at: at(-48),
    expected_return_at: dueInHours === null ? null : at(dueInHours),
  });

function event(id: number, status: UserProfileEvent["status"], start: string, roles: UserProfileEvent["roles"]): UserProfileEvent {
  return {
    event_id: id,
    event_name: `Event ${id}`,
    description: null,
    start_time: start,
    end_time: start,
    location: "Hall",
    has_rehearsal: false,
    rehearsal_start_time: null,
    rehearsal_end_time: null,
    status,
    roles,
  };
}

describe("greeting", () => {
  test("follows the club's clock, not the server's", () => {
    // 10:00 UTC is 18:00 in Singapore and 05:00 in New York.
    expect(greetingFor(NOW, "Asia/Singapore")).toBe("Good evening");
    expect(greetingFor(NOW, "America/New_York")).toBe("Good morning");
    expect(greetingFor(NOW, "UTC")).toBe("Good morning");
    expect(greetingFor(Date.parse("2026-12-24T13:30:00Z"), "UTC")).toBe("Good afternoon");
    expect(greetingFor(Date.parse("2026-12-24T00:05:00Z"), "UTC")).toBe("Good morning");
  });

  test("uses the first name and copes with a missing one", () => {
    expect(firstNameOf("Mia Wong")).toBe("Mia");
    expect(firstNameOf("  Ada   Lim ")).toBe("Ada");
    expect(firstNameOf("")).toBe("");
    expect(firstNameOf(null)).toBe("");
  });
});

describe("the person's own loans", () => {
  const loans = [
    { id: 1, expected_return_at: at(72) },
    { id: 2, expected_return_at: null },
    { id: 3, expected_return_at: at(-5) },
    { id: 4, expected_return_at: at(3) },
  ];

  test("are listed most urgent first, with undated loans last", () => {
    expect(sortLoansByUrgency(loans).map((entry) => entry.id)).toEqual([3, 4, 1, 2]);
    expect(loans.map((entry) => entry.id)).toEqual([1, 2, 3, 4]); // input untouched
  });

  test("date-only due dates count until the end of that day in the club's time zone", () => {
    // 2026-12-24 ends at 15:59:59 UTC in Singapore: still "soon" at 10:00 UTC, not overdue.
    expect(summarizeLoans([{ expected_return_at: "2026-12-24" }], NOW)).toMatchObject({ overdue: 0, soon: 1 });
    expect(summarizeLoans([{ expected_return_at: "2026-12-23" }], NOW)).toMatchObject({ overdue: 1, soon: 0 });
  });

  test("are summed up in one sentence", () => {
    expect(summarizeLoans([], NOW)).toEqual({ total: 0, overdue: 0, soon: 0, text: "You have nothing on loan." });
    expect(summarizeLoans(loans, NOW)).toMatchObject({ total: 4, overdue: 1, soon: 1 });
    expect(summarizeLoans(loans, NOW).text).toBe("You have 4 items on loan: 1 overdue and 1 due within a day.");
    expect(summarizeLoans([loans[2]], NOW).text).toBe("You have 1 item on loan, overdue. Return it as soon as you can.");
    expect(summarizeLoans([loans[0], loans[2]], NOW).text).toBe("You have 2 items on loan, 1 of them overdue.");
    expect(summarizeLoans([loans[3]], NOW).text).toBe("You have 1 item on loan, due within a day.");
    expect(summarizeLoans([loans[0], loans[1]], NOW).text).toBe("You have 2 items on loan. Nothing is due yet.");
  });

  test("upcoming events are the unfinished ones, soonest first, with unanswered invitations counted", () => {
    const events = [
      event(1, "Completed", at(-200), [{ type: "deployment", label: "AV Crew", response_status: "pending" }]),
      event(2, "Upcoming", at(200), [{ type: "deployment", label: "AV Crew", response_status: "pending" }]),
      event(3, "Ongoing", at(-1), [{ type: "oic", label: "Overall In-Charge (OIC)" }]),
      event(4, "Upcoming", at(100), [{ type: "deployment", label: "Photo Crew", response_status: "confirmed" }]),
      event(5, "Upcoming", at(300), [{ type: "deployment", label: "Video Crew" }]),
    ];
    expect(upcomingEvents(events).map((entry) => entry.event_id)).toEqual([3, 4, 2, 5]);
    expect(pendingRsvpCount(events)).toBe(2); // events 2 and 5; the finished one no longer counts
  });
});

describe("shortcuts", () => {
  const hrefs = (role: Parameters<typeof shortcutsFor>[0]) => shortcutsFor(role).map((shortcut) => shortcut.href);

  test("members get all four top tasks", () => {
    for (const role of ["developer", "admin", "verified"] as const) {
      expect(hrefs(role)).toEqual(["/kiosk", "/scan", "/inventory", "/sops"]);
    }
  });

  test("viewers are not offered check out & return", () => {
    expect(hrefs("viewer")).toEqual(["/scan", "/inventory", "/sops"]);
  });

  test("nobody signed in gets nothing; every shortcut has a title, a description and an icon", () => {
    expect(hrefs(null)).toEqual([]);
    for (const shortcut of shortcutsFor("admin")) {
      expect(shortcut.title).not.toBe("");
      expect(shortcut.description).not.toBe("");
      expect(shortcut.icon).toBeTruthy();
    }
  });
});

describe("needs attention links", () => {
  test("every inventory link uses a filter the inventory page understands", () => {
    const expected = { overdue: "overdue", broken: "Unavailable (Broken)", missing: "Unavailable (Missing)" } as const;
    for (const [kind, filter] of Object.entries(expected) as [keyof typeof expected, string][]) {
      const query = new URLSearchParams(ATTENTION_LINKS[kind].split("?")[1]);
      expect(parseStatusFilter(query.get("status"))).toBe(filter);
    }
  });
});

describe("needs attention", () => {
  const audit: AuditSession = {
    id: 1,
    name: "Term 4 stocktake",
    started_by: 2,
    started_by_name: "Ada Lim",
    status: "in_progress",
    started_at: at(-3),
    completed_at: null,
    total_items: 31,
    found_count: 12,
    missing_count: 0,
    notes: null,
  };
  const users = [
    { id: 1, name: "Dev Tan", role: "developer" as const },
    { id: 2, name: "Ada Lim", role: "admin" as const },
    { id: 5, name: "Vik Rao", role: "viewer" as const },
  ];

  test("is empty when everything is in order", () => {
    const equipment = [item(1), loan(2, 48), loan(3, null), item(4, { status: "Unavailable (In Repairs)" }), item(5, { status: "Unavailable (Retired)" })];
    expect(needsAttention({ equipment, users: users.slice(0, 2), audit: null, now: NOW })).toEqual([]);
  });

  test("overdue loans are counted across the club and the worst one is named", () => {
    const equipment = [loan(1, -2, "Ben Koh"), loan(2, -400, "Guest Gia"), loan(3, 5), loan(4, null), item(5, { expected_return_at: at(-9) })];
    expect(overdueLoans(equipment, NOW).map((entry) => entry.id)).toEqual([2, 1]); // item 5 has a date but no open loan
    const [entry] = needsAttention({ equipment, users: [], audit: null, now: NOW });
    expect(entry).toMatchObject({ kind: "overdue", tone: "red", count: 2, href: "/inventory?status=overdue" });
    expect(entry.detail).toBe("Longest: Item 2 with Guest Gia, 17 days overdue.");
  });

  test("an item in an event that is also overdue on a loan still counts", () => {
    const equipment = [{ ...loan(1, -2), status: "In Event" as const }];
    expect(needsAttention({ equipment, users: [], audit: null, now: NOW })[0]).toMatchObject({ kind: "overdue", count: 1 });
  });

  test("viewers waiting to be verified link to the filtered People list", () => {
    const [entry] = needsAttention({ equipment: [], users, audit: null, now: NOW });
    expect(entry).toMatchObject({ kind: "unverified", count: 1, href: "/people?role=viewer" });
    expect(entry.detail).toBe("Vik Rao can only browse until an admin verifies them.");

    const many = ["A", "B", "C", "D", "E"].map((name, index) => ({ id: 10 + index, name, role: "viewer" as const }));
    expect(needsAttention({ equipment: [], users: many, audit: null, now: NOW })[0].detail).toBe(
      "A, B, C and 2 more can only browse until an admin verifies them."
    );
  });

  test("an audit in progress is shown with its progress; a finished one is not", () => {
    const [entry] = needsAttention({ equipment: [], users: [], audit, now: NOW });
    expect(entry).toMatchObject({ kind: "audit", tone: "blue", count: null, href: "/audit" });
    expect(entry.detail).toBe("Term 4 stocktake: 12 of 31 items found so far, started by Ada Lim.");
    expect(needsAttention({ equipment: [], users: [], audit: { ...audit, status: "completed" }, now: NOW })).toEqual([]);
  });

  test("broken and missing equipment each link to their own filtered list", () => {
    const equipment = [
      item(1, { name: "Tripod", status: "Unavailable (Broken)", condition: "Broken" }),
      item(2, { name: "Lens cap", status: "Unavailable (Missing)", condition: "Missing" }),
      item(3, { name: "Mic", status: "Unavailable (Missing)", condition: "Missing" }),
    ];
    const entries = needsAttention({ equipment, users: [], audit: null, now: NOW });
    expect(entries.map((entry) => [entry.kind, entry.count])).toEqual([
      ["broken", 1],
      ["missing", 2],
    ]);
    expect(entries[0].detail).toBe("Tripod is marked broken.");
    expect(entries[1].detail).toBe("Lens cap, Mic are marked missing.");
    expect(entries[0].href).toBe("/inventory?status=broken");
    expect(entries[1].href).toBe(ATTENTION_LINKS.missing);
  });

  test("everything at once comes out in order of urgency", () => {
    const equipment = [loan(1, -2), item(2, { status: "Unavailable (Broken)" }), item(3, { status: "Unavailable (Missing)" })];
    expect(needsAttention({ equipment, users, audit, now: NOW }).map((entry) => entry.kind)).toEqual([
      "overdue",
      "unverified",
      "audit",
      "broken",
      "missing",
    ]);
  });
});
