/** Person page logic: access, loan actions, events, handover timing, linking a barcode. */
import {
  canLinkOwnBarcode,
  decideLink,
  linkBarcodeToSelf,
  validateBarcodeInput,
  type BarcodeLookup,
} from "@/lib/client/profile/barcode-link";
import { canOpenEventDetails, eventHref, eventKey, resendOutcome } from "@/lib/client/profile/event-peek";
import { formatCountdown, pollOutcome, secondsUntil } from "@/lib/client/profile/handover";
import {
  applyReturn,
  canHandOver,
  canReturnLoans,
  canViewProfile,
  eventCounts,
  eventStatusTone,
  filterEvents,
  formatDue,
  loanLocation,
  parseEventFilter,
  profileKey,
  resolveProfileTarget,
  returnEquipment,
  rsvpState,
} from "@/lib/client/profile/profile";
import type { NFCCard, UserProfileCheckout, UserProfileData, UserProfileEvent } from "@/lib/types";

const loan = (id: number, overrides: Partial<UserProfileCheckout> = {}): UserProfileCheckout => ({
  id,
  equipment_id: id + 100,
  equipment_name: `Item ${id}`,
  equipment_serial_number: null,
  equipment_location: "Media Room",
  equipment_condition: "Working",
  checked_out_by: 2,
  checked_out_by_name: "Ada Lim",
  checked_out_at: "2026-12-23 09:00:00",
  expected_return_at: null,
  returned_at: null,
  notes: null,
  checkout_location: null,
  ...overrides,
});

const event = (id: number, status: UserProfileEvent["status"]): UserProfileEvent => ({
  event_id: id,
  event_name: `Event ${id}`,
  description: null,
  start_time: "2026-12-31 10:00:00",
  end_time: "2026-12-31 12:00:00",
  location: "Hall",
  has_rehearsal: false,
  rehearsal_start_time: null,
  rehearsal_end_time: null,
  status,
  roles: [],
});

const realFetch = global.fetch;
afterEach(() => {
  global.fetch = realFetch;
});
function respond(status: number, body: unknown) {
  global.fetch = jest.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
}
const lastCall = () => (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit];

describe("whose profile, and who may see it", () => {
  test("?id= picks the person; anything malformed means yourself", () => {
    expect(resolveProfileTarget(undefined, 4)).toBe(4);
    expect(resolveProfileTarget("", 4)).toBe(4);
    expect(resolveProfileTarget("7", 4)).toBe(7);
    expect(resolveProfileTarget(["7", "9"], 4)).toBe(7);
    expect(resolveProfileTarget("7abc", 4)).toBe(7); // same leniency as the previous page (parseInt)
    for (const junk of ["abc", "0", "-3", "NaN"]) expect(resolveProfileTarget(junk, 4)).toBe(4);
  });

  test("everyone sees their own profile; only admins and developers see others", () => {
    for (const role of ["viewer", "verified", "admin", "developer"] as const) expect(canViewProfile(role, 4, 4)).toBe(true);
    expect(canViewProfile("viewer", 5, 3)).toBe(false);
    expect(canViewProfile("verified", 4, 3)).toBe(false);
    expect(canViewProfile("admin", 2, 3)).toBe(true);
    expect(canViewProfile("developer", 1, 3)).toBe(true);
  });

  test("the page refreshes from the matching API path", () => {
    expect(profileKey(4, true)).toBe("/api/profile");
    expect(profileKey(3, false)).toBe("/api/profile?id=3");
  });
});

describe("loan actions", () => {
  test("Return is offered to admins, verified members, and on your own profile", () => {
    expect(canReturnLoans("admin", false)).toBe(true);
    expect(canReturnLoans("developer", false)).toBe(true);
    expect(canReturnLoans("verified", true)).toBe(true);
    expect(canReturnLoans("viewer", true)).toBe(true); // own profile; the server still decides
    expect(canReturnLoans("viewer", false)).toBe(false);
  });

  test("Hand over only for a web checkout under your own admin account, on your own profile", () => {
    const admin = { id: 2, role: "admin" as const };
    expect(canHandOver(true, admin, loan(1))).toBe(true);
    expect(canHandOver(true, { id: 1, role: "developer" }, loan(1, { checked_out_by: 1 }))).toBe(true);
    expect(canHandOver(false, admin, loan(1))).toBe(false); // someone else's profile
    expect(canHandOver(true, { id: 3, role: "verified" }, loan(1, { checked_out_by: 3 }))).toBe(false);
    expect(canHandOver(true, admin, loan(1, { nfc_value: "M-0003" }))).toBe(false); // kiosk loan
    expect(canHandOver(true, admin, loan(1, { checked_out_by: 9 }))).toBe(false);
    expect(canHandOver(true, admin, loan(1, { checked_out_by: null }))).toBe(false);
  });

  test("a returned loan moves to the top of the history and the counts follow", () => {
    const data: UserProfileData = {
      user: { id: 2, name: "Ada Lim", email: "a@club.test", google_id: null, image: null, role: "admin", provider: "google", created_at: "" },
      activeEquipment: [loan(1), loan(2)],
      pastEquipment: [loan(3, { returned_at: "2026-12-01 10:00:00" })],
      events: [],
      nfcCard: null,
      stats: { activePossessionsCount: 2, totalCheckoutsCount: 3, upcomingEventsCount: 0, completedEventsCount: 0 },
    };
    const after = applyReturn(data, 2, "2026-12-24T10:00:00.000Z");
    expect(after.activeEquipment.map((entry) => entry.id)).toEqual([1]);
    expect(after.pastEquipment.map((entry) => [entry.id, entry.returned_at])).toEqual([
      [2, "2026-12-24T10:00:00.000Z"],
      [3, "2026-12-01 10:00:00"],
    ]);
    expect(after.stats).toMatchObject({ activePossessionsCount: 1, totalCheckoutsCount: 3 });
    expect(data.activeEquipment).toHaveLength(2); // not mutated
    expect(applyReturn(data, 99, "x")).toBe(data); // unknown loan: unchanged
  });

  test("due dates without a time are shown without one; location prefers where it was taken", () => {
    expect(formatDue("2026-10-01")).toBe("1 Oct 2026");
    expect(formatDue("2026-10-01 06:30:00")).toBe("1 Oct 2026, 14:30"); // UTC in the database, club time on screen
    expect(formatDue(null)).toBe("—");
    expect(loanLocation(loan(1))).toBe("Media Room");
    expect(loanLocation(loan(1, { checkout_location: "Main Hall" }))).toBe("Main Hall");
  });

  test("returning calls POST /api/equipment/:id/return and passes on the server's refusal", async () => {
    respond(200, { id: 11 });
    await returnEquipment(28);
    expect(lastCall()[0]).toBe("/api/equipment/28/return");
    expect(lastCall()[1].method).toBe("POST");

    respond(403, { error: "Forbidden: You can only return equipment checked out to you, or ask an Admin to assist." });
    await expect(returnEquipment(28)).rejects.toThrow("Forbidden: You can only return equipment checked out to you, or ask an Admin to assist.");
  });
});

describe("events", () => {
  const events = [event(1, "Upcoming"), event(2, "Ongoing"), event(3, "Completed")];

  test("the filter separates unfinished from completed", () => {
    expect(filterEvents(events, "all").map((entry) => entry.event_id)).toEqual([1, 2, 3]);
    expect(filterEvents(events, "upcoming").map((entry) => entry.event_id)).toEqual([1, 2]);
    expect(filterEvents(events, "past").map((entry) => entry.event_id)).toEqual([3]);
    expect(eventCounts(events)).toEqual({ all: 3, upcoming: 2, past: 1 });
    expect(parseEventFilter("past")).toBe("past");
    expect(parseEventFilter("x")).toBe("all");
    expect(parseEventFilter(undefined)).toBe("all");
  });

  test("only crew roles carry an RSVP", () => {
    expect(rsvpState({ type: "oic" })).toBeNull();
    expect(rsvpState({ type: "section_ic" })).toBeNull();
    expect(rsvpState({ type: "deployment", response_status: "confirmed" })).toEqual({ tone: "green", label: "Free" });
    expect(rsvpState({ type: "deployment", response_status: "declined" })).toEqual({ tone: "red", label: "Not free" });
    expect(rsvpState({ type: "deployment", response_status: "pending" })).toEqual({ tone: "amber", label: "Pending RSVP" });
    expect(rsvpState({ type: "deployment" })).toEqual({ tone: "amber", label: "Pending RSVP" });
    expect(eventStatusTone("Ongoing")).toBe("green");
    expect(eventStatusTone("Upcoming")).toBe("blue");
    expect(eventStatusTone("Completed")).toBe("gray");
  });

  test("event details are offered only to roles the events API answers", () => {
    expect(canOpenEventDetails("developer")).toBe(true);
    for (const role of ["admin", "verified", "viewer", null] as const) expect(canOpenEventDetails(role)).toBe(false);
    expect(eventHref(12)).toBe("/events/12");
  });

  test("the quick look loads one event, and a resend that sent nothing is reported as a failure", () => {
    expect(eventKey(null)).toBeNull();
    expect(eventKey(12)).toBe("/api/events/12");
    expect(resendOutcome({ emailSent: true })).toEqual({ ok: true, message: "Invitation email sent again." });
    expect(resendOutcome({})).toMatchObject({ ok: true });
    expect(resendOutcome({ emailSent: false })).toEqual({ ok: false, message: "The invitation email could not be sent." });
    expect(resendOutcome({ emailSent: false, emailError: "SMTP is not set up" })).toEqual({
      ok: false,
      message: "The invitation email could not be sent: SMTP is not set up",
    });
  });
});

describe("handover timing", () => {
  test("the countdown never goes negative and reads as m:ss", () => {
    expect(secondsUntil(10_000, 4_500)).toBe(5);
    expect(secondsUntil(10_000, 10_001)).toBe(0);
    expect(formatCountdown(15 * 60)).toBe("15:00");
    expect(formatCountdown(754)).toBe("12:34");
    expect(formatCountdown(9)).toBe("0:09");
    expect(formatCountdown(-3)).toBe("0:00");
  });

  test("polling stops once the code is claimed, dead or no longer visible, and rides out hiccups", () => {
    expect(pollOutcome({ ok: true, status: "claimed" })).toBe("claimed");
    expect(pollOutcome({ ok: true, status: "active" })).toBe("wait");
    expect(pollOutcome({ ok: true, status: "expired" })).toBe("stop");
    expect(pollOutcome({ ok: false, httpStatus: 404 })).toBe("stop");
    expect(pollOutcome({ ok: false, httpStatus: 403 })).toBe("stop");
    expect(pollOutcome({ ok: false, httpStatus: 500 })).toBe("wait");
    expect(pollOutcome({ ok: false, httpStatus: 0 })).toBe("wait"); // offline for a moment
  });
});

describe("linking a barcode to your own account", () => {
  const self = { id: 4, name: "Ben Koh" };
  const card = (user_id: number | null): NFCCard => ({ id: 2, nfc_value: "M-0099", member_name: "Guest Gia", user_id, created_at: "" });
  const found = (user_id: number | null, open = 0): BarcodeLookup => ({
    found: true,
    card: card(user_id),
    activeCheckouts: Array.from({ length: open }, () => ({})) as never,
    history: [],
  });

  test("viewers cannot; everyone else can", () => {
    expect(canLinkOwnBarcode("viewer")).toBe(false);
    for (const role of ["verified", "admin", "developer"] as const) expect(canLinkOwnBarcode(role)).toBe(true);
  });

  test("the input is checked before asking the server", () => {
    expect(validateBarcodeInput("   ")).toBe("Scan or type the barcode first.");
    expect(validateBarcodeInput("x".repeat(101))).toBe("A barcode can be at most 100 characters.");
    expect(validateBarcodeInput(" M-0099 ")).toBeNull();
  });

  test("an unknown barcode is registered under the person's own name", () => {
    expect(decideLink({ found: false, nfc_value: "M-1234" }, self, " M-1234 ")).toEqual({ kind: "register", nfcValue: "M-1234", memberName: "Ben Koh" });
  });

  test("a registered, unlinked barcode is linked under the name it already has", () => {
    expect(decideLink(found(null, 2), self, "m-0099")).toEqual({ kind: "link", nfcValue: "M-0099", memberName: "Guest Gia", openLoans: 2 });
  });

  test("a barcode that is already linked is never offered", () => {
    expect(decideLink(found(4), self, "M-0099").kind).toBe("already-yours");
    expect(decideLink(found(3), self, "M-0099").kind).toBe("taken");
  });

  test("the request carries the registered name and the person's own id", async () => {
    respond(200, { success: true, card: card(4), already_applied: 1 });
    const linked = await linkBarcodeToSelf({ kind: "link", nfcValue: "M-0099", memberName: "Guest Gia", openLoans: 0 }, 4);
    expect(linked.user_id).toBe(4);
    expect(lastCall()[0]).toBe("/api/nfc/card");
    expect(JSON.parse(String(lastCall()[1].body))).toEqual({ nfc_value: "M-0099", member_name: "Guest Gia", user_id: 4 });
  });

  test("an 'already registered' answer for a barcode someone else got first is not reported as linked", async () => {
    respond(200, { success: true, card: card(3), already_applied: 1 });
    await expect(linkBarcodeToSelf({ kind: "link", nfcValue: "M-0099", memberName: "Guest Gia", openLoans: 0 }, 4)).rejects.toThrow(
      "That barcode is already linked to another account. Ask an admin to move it."
    );
  });

  test("the server's refusal is passed on unchanged", async () => {
    respond(409, { error: 'NFC card "M-0099" already exists in the database.' });
    await expect(linkBarcodeToSelf({ kind: "register", nfcValue: "M-0099", memberName: "Ben Koh" }, 4)).rejects.toThrow(
      'NFC card "M-0099" already exists in the database.'
    );
  });
});
