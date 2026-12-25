/** People page logic: member search and role filter, role-change rules, member barcodes. */
import { ApiError } from "@/lib/client/api";
import {
  accountOptions,
  BarcodeDetailsSchema,
  barcodeRows,
  createBarcode,
  deleteBarcode,
  detailsPatch,
  filterBarcodes,
  matchesAccount,
  NewBarcodeSchema,
  parseLinkFilter,
  updateBarcode,
} from "@/lib/client/people/barcodes";
import {
  changeMemberRole,
  filterMembers,
  isDemotion,
  LOCK_REASONS,
  matchesMember,
  memberLock,
  parseRoleFilter,
  planRoleChange,
  providerLabel,
  removeMember,
  ROLE_CHOICES,
  roleCounts,
} from "@/lib/client/people/members";
import { parsePeopleLocation, parsePeopleTab, peopleHref } from "@/lib/client/people/url";
import type { NFCCard, User } from "@/lib/types";

const user = (id: number, name: string, email: string, role: User["role"]): User => ({
  id,
  name,
  email,
  google_id: null,
  image: null,
  role,
  provider: "google",
  created_at: "2026-12-24 09:11:54",
});

const USERS = [
  user(1, "Dev Tan", "dev@club.test", "developer"),
  user(2, "Ada Lim", "admin@club.test", "admin"),
  user(3, "Mia Wong", "mia@club.test", "verified"),
  user(4, "Ben Koh", "ben@club.test", "verified"),
  user(5, "Vik Rao", "viewer@club.test", "viewer"),
];

const card = (id: number, nfc_value: string, member_name: string, user_id: number | null = null, notes: string | null = null): NFCCard => ({
  id,
  nfc_value,
  member_name,
  notes,
  user_id,
  created_at: "2026-12-24 09:11:54",
});

const CARDS = [card(1, "M-0003", "Mia Wong", 3), card(2, "M-0099", "Guest Gia", null, "Alumni helper"), card(3, "M-0500", "Old Member", 77)];

const realFetch = global.fetch;
afterEach(() => {
  global.fetch = realFetch;
});
function respond(status: number, body: unknown) {
  global.fetch = jest.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
}
const lastCall = () => (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit];

describe("members: search and role filter", () => {
  test("?role= accepts the four roles and ignores anything else", () => {
    expect(parseRoleFilter("viewer")).toBe("viewer");
    expect(parseRoleFilter(" Admin ")).toBe("admin");
    expect(parseRoleFilter(["verified", "admin"])).toBe("verified");
    expect(parseRoleFilter("developer")).toBe("developer");
    for (const junk of [undefined, null, "", "all", "owner", "viewer;drop"]) expect(parseRoleFilter(junk)).toBe("all");
  });

  test("search matches name or email, every word, any case", () => {
    expect(matchesMember(USERS[2], "")).toBe(true);
    expect(matchesMember(USERS[2], "  ")).toBe(true);
    expect(matchesMember(USERS[2], "mia")).toBe(true);
    expect(matchesMember(USERS[2], "WONG mia")).toBe(true);
    expect(matchesMember(USERS[2], "club.test")).toBe(true);
    expect(matchesMember(USERS[2], "mia koh")).toBe(false);
  });

  test("the role filter and the search combine", () => {
    const names = (query: string, role: Parameters<typeof filterMembers>[1]["role"]) =>
      filterMembers(USERS, { query, role }).map((entry) => entry.name);
    expect(names("", "all")).toHaveLength(5);
    expect(names("", "viewer")).toEqual(["Vik Rao"]);
    expect(names("", "verified")).toEqual(["Mia Wong", "Ben Koh"]);
    expect(names("ben", "verified")).toEqual(["Ben Koh"]);
    expect(names("ben", "viewer")).toEqual([]);
    expect(names("@club.test", "admin")).toEqual(["Ada Lim"]);
  });

  test("role counts feed the filter labels", () => {
    expect(roleCounts(USERS)).toEqual({ all: 5, developer: 1, admin: 1, verified: 2, viewer: 1 });
    expect(roleCounts([])).toEqual({ all: 0, developer: 0, admin: 0, verified: 0, viewer: 0 });
  });

  test("provider names read like the provider", () => {
    expect(providerLabel("microsoft-entra-id")).toBe("Microsoft");
    expect(providerLabel("google")).toBe("Google");
    expect(providerLabel(null)).toBe("—");
  });
});

describe("members: changing a role", () => {
  const ADMIN_ID = 2;

  test("your own account and developer accounts are locked", () => {
    expect(memberLock(USERS[1], ADMIN_ID)).toBe("self");
    expect(memberLock(USERS[0], ADMIN_ID)).toBe("developer");
    expect(memberLock(USERS[0], 1)).toBe("self"); // a developer looking at themselves
    expect(memberLock(USERS[2], ADMIN_ID)).toBeNull();
    expect(planRoleChange(USERS[1], "viewer", ADMIN_ID)).toEqual({ kind: "blocked", reason: LOCK_REASONS.self });
    expect(planRoleChange(USERS[0], "admin", ADMIN_ID)).toEqual({ kind: "blocked", reason: LOCK_REASONS.developer });
  });

  test("developer can never be handed out from the website", () => {
    expect(ROLE_CHOICES).toEqual(["admin", "verified", "viewer"]);
    expect(planRoleChange(USERS[2], "developer", ADMIN_ID).kind).toBe("blocked");
  });

  test("picking the role someone already has does nothing", () => {
    expect(planRoleChange(USERS[2], "verified", ADMIN_ID)).toEqual({ kind: "unchanged" });
  });

  test("promotions apply at once", () => {
    expect(planRoleChange(USERS[4], "verified", ADMIN_ID)).toEqual({ kind: "apply" });
    expect(planRoleChange(USERS[4], "admin", ADMIN_ID)).toEqual({ kind: "apply" });
    expect(planRoleChange(USERS[2], "admin", ADMIN_ID)).toEqual({ kind: "apply" });
  });

  test("demotions ask first and say what the person loses", () => {
    expect(isDemotion("admin", "verified")).toBe(true);
    expect(isDemotion("verified", "viewer")).toBe(true);
    expect(isDemotion("viewer", "verified")).toBe(false);
    expect(isDemotion("verified", "verified")).toBe(false);

    const toViewer = planRoleChange(USERS[2], "viewer", ADMIN_ID);
    expect(toViewer).toMatchObject({ kind: "confirm", title: "Change Mia Wong from Verified to Viewer?", confirmLabel: "Make Viewer" });
    expect(toViewer.kind === "confirm" && toViewer.description).toContain("only be able to browse");

    const otherAdmin = user(9, "Second Admin", "two@club.test", "admin");
    const toVerified = planRoleChange(otherAdmin, "verified", ADMIN_ID);
    expect(toVerified).toMatchObject({ kind: "confirm", title: "Change Second Admin from Admin to Verified?" });
    expect(toVerified.kind === "confirm" && toVerified.description).toContain("no longer manage");
  });

  test("the request matches PUT /api/users/:id and the server's refusal is passed on unchanged", async () => {
    respond(200, { success: true });
    await changeMemberRole(4, "admin");
    expect(lastCall()[0]).toBe("/api/users/4");
    expect(lastCall()[1].method).toBe("PUT");
    expect(lastCall()[1].body).toBe('{"role":"admin"}');

    respond(400, { error: "Cannot demote the only remaining admin account." });
    const refusal = await changeMemberRole(2, "viewer").catch((error) => error as ApiError);
    expect(refusal).toBeInstanceOf(ApiError);
    expect((refusal as ApiError).message).toBe("Cannot demote the only remaining admin account.");
  });

  test("removing a member is DELETE /api/users/:id and reports why it was refused", async () => {
    respond(200, { success: true });
    await removeMember(5);
    expect(lastCall()[0]).toBe("/api/users/5");
    expect(lastCall()[1].method).toBe("DELETE");

    respond(400, { error: "Cannot delete user with active equipment checkouts. Please return all equipment first." });
    await expect(removeMember(3)).rejects.toThrow("Cannot delete user with active equipment checkouts. Please return all equipment first.");
  });
});

describe("people: address", () => {
  test("tab and role are read from the address", () => {
    expect(parsePeopleTab("barcodes")).toBe("barcodes");
    expect(parsePeopleTab(["barcodes"])).toBe("barcodes");
    expect(parsePeopleTab("nonsense")).toBe("members");
    expect(parsePeopleLocation({})).toEqual({ tab: "members", role: "all" });
    expect(parsePeopleLocation({ tab: "barcodes", role: "viewer" })).toEqual({ tab: "barcodes", role: "viewer" });
  });

  test("defaults are left out of the address, and it round-trips", () => {
    expect(peopleHref({ tab: "members", role: "all" })).toBe("/people");
    expect(peopleHref({ tab: "members", role: "viewer" })).toBe("/people?role=viewer");
    expect(peopleHref({ tab: "barcodes", role: "all" })).toBe("/people?tab=barcodes");
    const href = peopleHref({ tab: "barcodes", role: "admin" });
    const query = new URLSearchParams(href.split("?")[1]);
    expect(parsePeopleLocation({ tab: query.get("tab"), role: query.get("role") })).toEqual({ tab: "barcodes", role: "admin" });
  });
});

describe("member barcodes", () => {
  const rows = barcodeRows(CARDS, USERS);

  test("each barcode is joined to its account; a link to a deleted account is still a link", () => {
    expect(rows.map((row) => [row.card.nfc_value, row.linked, row.account?.name ?? null])).toEqual([
      ["M-0003", true, "Mia Wong"],
      ["M-0099", false, null],
      ["M-0500", true, null],
    ]);
  });

  test("search covers member name, barcode, notes and the linked account", () => {
    const find = (query: string, link: Parameters<typeof filterBarcodes>[1]["link"] = "all") =>
      filterBarcodes(rows, { query, link }).map((row) => row.card.nfc_value);
    expect(find("")).toEqual(["M-0003", "M-0099", "M-0500"]);
    expect(find("gia")).toEqual(["M-0099"]);
    expect(find("m-0003")).toEqual(["M-0003"]);
    expect(find("alumni")).toEqual(["M-0099"]);
    expect(find("mia@club.test")).toEqual(["M-0003"]);
    expect(find("guest 0099")).toEqual(["M-0099"]);
    expect(find("", "linked")).toEqual(["M-0003", "M-0500"]);
    expect(find("", "unlinked")).toEqual(["M-0099"]);
    expect(find("mia", "unlinked")).toEqual([]);
    expect(parseLinkFilter("linked")).toBe("linked");
    expect(parseLinkFilter("whatever")).toBe("all");
  });

  test("the form enforces the same limits as the API", () => {
    expect(BarcodeDetailsSchema.safeParse({ member_name: "  ", notes: "" }).success).toBe(false);
    expect(BarcodeDetailsSchema.safeParse({ member_name: "x".repeat(101), notes: "" }).success).toBe(false);
    expect(BarcodeDetailsSchema.safeParse({ member_name: "Gia", notes: "n".repeat(501) }).success).toBe(false);
    expect(BarcodeDetailsSchema.parse({ member_name: "  Gia Tan ", notes: " helper " })).toEqual({ member_name: "Gia Tan", notes: "helper" });
    expect(NewBarcodeSchema.safeParse({ nfc_value: "", member_name: "Gia", notes: "" }).success).toBe(false);
    expect(NewBarcodeSchema.safeParse({ nfc_value: "M-1", member_name: "Gia", notes: "" }).success).toBe(true);
  });

  test("only changed fields are sent; clearing the notes sends null", () => {
    const gia = CARDS[1];
    expect(detailsPatch(gia, { member_name: "Guest Gia", notes: "Alumni helper" })).toBeNull();
    expect(detailsPatch(gia, { member_name: "Gia Tan", notes: "Alumni helper" })).toEqual({ member_name: "Gia Tan" });
    expect(detailsPatch(gia, { member_name: "Guest Gia", notes: "" })).toEqual({ notes: null });
    expect(detailsPatch(gia, { member_name: "Gia Tan", notes: "Left in 2025" })).toEqual({ member_name: "Gia Tan", notes: "Left in 2025" });
    expect(detailsPatch(CARDS[0], { member_name: "Mia Wong", notes: "" })).toBeNull(); // null notes stay empty
  });

  test("the account picker lists everyone by name and flags accounts that already have another barcode", () => {
    const options = accountOptions(2, USERS, CARDS);
    expect(options.map((option) => option.name)).toEqual(["Ada Lim", "Ben Koh", "Dev Tan", "Mia Wong", "Vik Rao"]);
    expect(options.find((option) => option.id === 3)?.otherBarcode).toBe("M-0003");
    expect(options.find((option) => option.id === 4)?.otherBarcode).toBeNull();
    // Moving Mia's own barcode: her existing link is this very barcode, so it is not flagged.
    expect(accountOptions(1, USERS, CARDS).find((option) => option.id === 3)?.otherBarcode).toBeNull();
    expect(matchesAccount(options[0], "ada")).toBe(true);
    expect(matchesAccount(options[0], "admin@")).toBe(true);
    expect(matchesAccount(options[0], "mia")).toBe(false);
    expect(matchesAccount(options[0], "")).toBe(true);
  });

  test("requests match the barcode API", async () => {
    respond(200, { success: true, card: CARDS[1] });
    await updateBarcode(2, { user_id: 4 });
    expect(lastCall()[0]).toBe("/api/nfc/card/2");
    expect(lastCall()[1].method).toBe("PATCH");
    expect(lastCall()[1].body).toBe('{"user_id":4}');

    respond(200, { success: true, card: CARDS[1] });
    await updateBarcode(2, { user_id: null });
    expect(lastCall()[1].body).toBe('{"user_id":null}');

    respond(201, { success: true, card: CARDS[1] });
    await createBarcode({ nfc_value: " M-0100 ", member_name: " New Member ", notes: "" }, null);
    expect(lastCall()[0]).toBe("/api/nfc/card");
    expect(lastCall()[1].method).toBe("POST");
    expect(JSON.parse(String(lastCall()[1].body))).toEqual({ nfc_value: "M-0100", member_name: "New Member" });

    respond(201, { success: true, card: CARDS[1] });
    await createBarcode({ nfc_value: "M-0101", member_name: "Ben Koh", notes: "spare" }, 4);
    expect(JSON.parse(String(lastCall()[1].body))).toEqual({ nfc_value: "M-0101", member_name: "Ben Koh", notes: "spare", user_id: 4 });
  });

  test("a refused delete carries the server's reason", async () => {
    respond(409, { error: "Cannot delete the barcode of Guest Gia: it still has equipment checked out. Return the equipment first." });
    const refusal = await deleteBarcode(2).catch((error) => error as ApiError);
    expect(lastCall()[0]).toBe("/api/nfc/card/2");
    expect(lastCall()[1].method).toBe("DELETE");
    expect((refusal as ApiError).status).toBe(409);
    expect((refusal as ApiError).message).toBe(
      "Cannot delete the barcode of Guest Gia: it still has equipment checked out. Return the equipment first."
    );
  });
});
