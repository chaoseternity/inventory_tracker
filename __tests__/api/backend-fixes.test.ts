/**
 * Regression tests for the backend fixes, on an in-memory SQLite database:
 *  - checkout / return / reservation fulfilment / handover are single transactions
 *  - a checkout respects someone else's reservation
 *  - kiosk loans: linked account, default due date, all-or-nothing batches, EQ-<id> labels
 *  - member barcodes can be linked, edited and deleted
 *  - reminders: daily cadence, kiosk loans, club alert for loans nobody can be emailed about
 *  - spreadsheet import: few round trips, safe name matching, blank cells, bulk delete
 *  - tags containing commas, status while on loan, audit sessions, deployments, developer sync
 *  - AI assistant daily cap, cron endpoint, SOP overwrite
 */
import { makeTestDb, setTestDb, getTestDb } from "@/lib/test-db";

jest.mock("@/lib/auth", () => ({
  auth: jest.fn().mockResolvedValue(null),
}));
jest.mock("@/lib/gemini", () => ({
  askSOPAssistant: jest.fn().mockResolvedValue({ answer: "ok", citations: [], modelUsed: "test" }),
}));

import { auth } from "@/lib/auth";
import { askSOPAssistant } from "@/lib/gemini";
import * as dbModule from "@/lib/db";
import {
  upsertUser,
  updateUserRole,
  countAdmins,
  syncConfiguredDevelopers,
  getUserProfileData,
  createEquipment,
  updateEquipment,
  getAllEquipment,
  getEquipmentById,
  deleteEquipment,
  deleteEquipmentMany,
  createCheckout,
  returnCheckout,
  returnCheckouts,
  createNfcCard,
  updateNfcCard,
  deleteNfcCard,
  getNfcCardByValue,
  nfcCheckout,
  nfcCheckoutMany,
  kioskLoanDueAt,
  findEquipmentRowByCode,
  processReturnReminders,
  createReservation,
  getReservationById,
  fulfillReservation,
  createHandoverCode,
  claimHandoverCode,
  createTag,
  createEvent,
  attachEquipmentToEventSection,
  addDeploymentToEventSection,
  updateDeploymentRSVP,
  batchUpsertEquipment,
  startAuditSession,
  recordAuditScan,
  completeAuditSession,
  getActiveAuditSession,
  consumeAiChatQuota,
  getAiChatDailyLimit,
  createSOPDocument,
  getSOPDocumentById,
  KioskBatchConflictError,
  InvalidTagNameError,
} from "@/lib/db";
import * as d1 from "@/lib/d1";
import * as emailModule from "@/lib/email";
import { setTestSopBucket } from "@/lib/r2";
import { planReminderCronRequest } from "@/lib/cron-trigger";
import { generateEquipmentExcel, parseEquipmentExcel } from "@/lib/excel";
import { NextRequest } from "next/server";
import { POST as nfcCheckoutRoute } from "@/app/api/nfc/checkout/route";
import { POST as nfcReturnRoute } from "@/app/api/nfc/return/route";
import { POST as registerCardRoute } from "@/app/api/nfc/card/route";
import { PATCH as patchCardRoute, DELETE as deleteCardRoute } from "@/app/api/nfc/card/[id]/route";
import { POST as webCheckoutRoute } from "@/app/api/equipment/[id]/checkout/route";
import { POST as startAuditRoute } from "@/app/api/audit/session/route";
import { POST as chatRoute } from "@/app/api/sop/chat/route";
import { GET as cronRoute } from "@/app/api/cron/reminders/route";
import { POST as sopRoute } from "@/app/api/sop/route";
import type { R2Bucket } from "@cloudflare/workers-types";
import type { Role, User } from "@/lib/types";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
const sqliteTime = (offsetMs: number) => iso(offsetMs).replace("T", " ").slice(0, 19);

let userSeq = 0;
async function makeUser(name: string, role: Role = "verified") {
  userSeq++;
  return upsertUser({
    name,
    email: `user${userSeq}@school.edu`,
    google_id: `g_${userSeq}`,
    image: null,
    provider: "google",
    role,
  });
}

async function makeEquipment(name: string, extra: Partial<Parameters<typeof createEquipment>[0]> = {}) {
  return createEquipment({
    name,
    tags: [],
    status: "Available",
    condition: "Working",
    location: "Shelf A",
    ...extra,
  });
}

function asUser(user: User, role: Role = user.role) {
  (auth as jest.Mock).mockResolvedValue({
    user: { id: String(user.id), email: user.email, name: user.name, role },
  });
}

function jsonRequest(path: string, body: unknown, method = "POST") {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const db = () => getTestDb() as import("better-sqlite3").Database;
const row = <T = Record<string, unknown>>(sqlText: string, ...args: unknown[]) => db().prepare(sqlText).get(...args) as T;
const rows = <T = Record<string, unknown>>(sqlText: string, ...args: unknown[]) => db().prepare(sqlText).all(...args) as T[];

/** Counts database round trips (each sql/query/batch call is one). */
function countRoundTrips() {
  const spies = [jest.spyOn(d1, "sql"), jest.spyOn(d1, "query"), jest.spyOn(d1, "batch")];
  return {
    get count() {
      return spies.reduce((n, s) => n + s.mock.calls.length, 0);
    },
    restore() {
      spies.forEach((s) => s.mockRestore());
    },
  };
}

describe("backend fixes", () => {
  let sendEmailSpy: jest.SpyInstance;
  const savedEnv = { ...process.env };

  beforeEach(() => {
    setTestDb(makeTestDb());
    (auth as jest.Mock).mockResolvedValue(null);
    sendEmailSpy = jest.spyOn(emailModule, "sendOverdueReminderEmail").mockResolvedValue({ success: true });
    for (const key of [
      "DEVELOPER_EMAILS",
      "KIOSK_LOAN_HOURS",
      "AI_CHAT_DAILY_LIMIT",
      "AI_CHAT_DAILY_LIMIT_VIEWER",
      "DISCORD_WEBHOOK_URL",
      "SLACK_WEBHOOK_URL",
      "TELEGRAM_BOT_TOKEN",
      "TELEGRAM_CHAT_ID",
      "CRON_SECRET",
    ]) {
      delete process.env[key];
    }
  });

  afterEach(() => {
    jest.restoreAllMocks();
    setTestDb(null);
    setTestSopBucket(undefined);
    process.env = { ...savedEnv };
  });

  // ---------------------------------------------------------------------------------------
  describe("checkout and return are atomic", () => {
    test("two simultaneous checkouts: exactly one wins and the item has exactly one open loan", async () => {
      const a = await makeUser("Ana");
      const b = await makeUser("Ben");
      const eq = await makeEquipment("Camera");
      const results = await Promise.allSettled([
        createCheckout({ equipment_id: eq.id, checked_out_by: a.id, checked_out_by_name: "Ana" }),
        createCheckout({ equipment_id: eq.id, checked_out_by: b.id, checked_out_by_name: "Ben" }),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect(String(rejected.reason.message)).toMatch(/already checked out|not available/);
      expect(row<{ c: number }>("SELECT COUNT(*) c FROM checkouts WHERE returned_at IS NULL").c).toBe(1);
      expect(row<{ status: string }>("SELECT status FROM equipment WHERE id = ?", eq.id).status).toBe("Checked Out");
    });

    test("a checkout whose insert fails leaves the item available (no orphaned 'Checked Out')", async () => {
      const eq = await makeEquipment("Camera");
      await expect(
        // checked_out_by 9999 does not exist: the INSERT violates the foreign key.
        createCheckout({ equipment_id: eq.id, checked_out_by: 9999, checked_out_by_name: "Ghost" })
      ).rejects.toThrow();
      expect(row<{ status: string }>("SELECT status FROM equipment WHERE id = ?", eq.id).status).toBe("Available");
      expect(row<{ c: number }>("SELECT COUNT(*) c FROM checkouts").c).toBe(0);
    });

    test("checkout takes two round trips beyond the look-ups, return takes one", async () => {
      const a = await makeUser("Ana");
      const eq = await makeEquipment("Camera");
      await createCheckout({ equipment_id: eq.id, checked_out_by: a.id, checked_out_by_name: "Ana" });
      const counter = countRoundTrips();
      await returnCheckout(eq.id);
      expect(counter.count).toBe(1);
      counter.restore();
    });

    test("return closes the loan, revokes its handover codes and restores the status by condition", async () => {
      const admin = await makeUser("Admin", "admin");
      const eq = await makeEquipment("Camera");
      const loan = await createCheckout({ equipment_id: eq.id, checked_out_by: admin.id, checked_out_by_name: "Admin" });
      const code = await createHandoverCode(loan.id, admin.id);
      // Reported broken while it was out: the condition is recorded, the status waits.
      await updateEquipment(eq.id, { condition: "Broken" });
      expect(row<{ status: string }>("SELECT status FROM equipment WHERE id = ?", eq.id).status).toBe("Checked Out");

      const closed = await returnCheckout(eq.id);
      expect(closed.id).toBe(loan.id);
      expect(closed.returned_at).toBeTruthy();
      expect(row<{ status: string }>("SELECT status FROM handover_codes WHERE id = ?", code.id).status).toBe("revoked");
      expect(row<{ status: string }>("SELECT status FROM equipment WHERE id = ?", eq.id).status).toBe("Unavailable (Broken)");
      await expect(returnCheckout(eq.id)).rejects.toThrow(/No active checkout/);
    });

    test("two simultaneous returns: one succeeds, one is told there is no open loan", async () => {
      const a = await makeUser("Ana");
      const eq = await makeEquipment("Camera");
      await createCheckout({ equipment_id: eq.id, checked_out_by: a.id, checked_out_by_name: "Ana" });
      const results = await Promise.allSettled([returnCheckout(eq.id), returnCheckout(eq.id)]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(row<{ status: string }>("SELECT status FROM equipment WHERE id = ?", eq.id).status).toBe("Available");
    });

    test("returnCheckouts closes several loans in one round trip and skips items that are not out", async () => {
      const a = await makeUser("Ana");
      const e1 = await makeEquipment("Camera");
      const e2 = await makeEquipment("Mic");
      const e3 = await makeEquipment("Tripod");
      await createCheckout({ equipment_id: e1.id, checked_out_by: a.id, checked_out_by_name: "Ana" });
      await createCheckout({ equipment_id: e2.id, checked_out_by: a.id, checked_out_by_name: "Ana" });
      const counter = countRoundTrips();
      const closed = await returnCheckouts([e1.id, e2.id, e3.id]);
      expect(counter.count).toBe(1);
      counter.restore();
      expect(closed.map((c) => c.equipment_id).sort()).toEqual([e1.id, e2.id].sort());
      expect(rows<{ status: string }>("SELECT status FROM equipment").map((r) => r.status)).toEqual([
        "Available",
        "Available",
        "Available",
      ]);
    });
  });

  // ---------------------------------------------------------------------------------------
  describe("reservations and checkouts", () => {
    test("someone else's overlapping reservation blocks the checkout; the reserver is not blocked", async () => {
      const reserver = await makeUser("Rita");
      const other = await makeUser("Omar");
      const eq = await makeEquipment("Camera");
      await createReservation({
        equipment_id: eq.id,
        reserved_by: reserver.id,
        reserved_by_name: "Rita",
        start_time: iso(2 * HOUR),
        end_time: iso(5 * HOUR),
      });

      // Back before the reservation starts: allowed.
      const short = await createCheckout({
        equipment_id: eq.id,
        checked_out_by: other.id,
        checked_out_by_name: "Omar",
        expected_return_at: iso(1 * HOUR),
      });
      await returnCheckout(eq.id);
      expect(short.id).toBeGreaterThan(0);

      // Still out when the reservation starts: refused, and nothing changes.
      await expect(
        createCheckout({
          equipment_id: eq.id,
          checked_out_by: other.id,
          checked_out_by_name: "Omar",
          expected_return_at: iso(3 * HOUR),
        })
      ).rejects.toThrow(/already reserved by Rita/);
      expect(row<{ status: string }>("SELECT status FROM equipment WHERE id = ?", eq.id).status).toBe("Available");

      // The reserver can take it for that period.
      const own = await createCheckout({
        equipment_id: eq.id,
        checked_out_by: reserver.id,
        checked_out_by_name: "Rita",
        expected_return_at: iso(3 * HOUR),
      });
      expect(own.checked_out_by).toBe(reserver.id);
    });

    test("a reservation that is running now blocks an open-ended checkout by someone else", async () => {
      const reserver = await makeUser("Rita");
      const other = await makeUser("Omar");
      const eq = await makeEquipment("Camera");
      db()
        .prepare(
          "INSERT INTO reservations (equipment_id, reserved_by, reserved_by_name, start_time, end_time, status) VALUES (?, ?, 'Rita', ?, ?, 'confirmed')"
        )
        .run(eq.id, reserver.id, iso(-HOUR), iso(HOUR));
      await expect(
        createCheckout({ equipment_id: eq.id, checked_out_by: other.id, checked_out_by_name: "Omar" })
      ).rejects.toThrow(/already reserved/);
    });

    test("cancelled and finished reservations do not block", async () => {
      const reserver = await makeUser("Rita");
      const other = await makeUser("Omar");
      const eq = await makeEquipment("Camera");
      const insert = db().prepare(
        "INSERT INTO reservations (equipment_id, reserved_by, reserved_by_name, start_time, end_time, status) VALUES (?, ?, 'Rita', ?, ?, ?)"
      );
      insert.run(eq.id, reserver.id, iso(-3 * HOUR), iso(-HOUR), "confirmed"); // over
      insert.run(eq.id, reserver.id, iso(HOUR), iso(2 * HOUR), "cancelled");
      const loan = await createCheckout({
        equipment_id: eq.id,
        checked_out_by: other.id,
        checked_out_by_name: "Omar",
        expected_return_at: iso(5 * HOUR),
      });
      expect(loan.id).toBeGreaterThan(0);
    });

    test("fulfilling a reservation opens the loan and marks it fulfilled together", async () => {
      const reserver = await makeUser("Rita");
      const eq = await makeEquipment("Camera");
      const res = await createReservation({
        equipment_id: eq.id,
        reserved_by: reserver.id,
        reserved_by_name: "Rita",
        start_time: iso(HOUR),
        end_time: iso(3 * HOUR),
      });
      const done = await fulfillReservation(res.id);
      expect(done.success).toBe(true);
      expect(done.checkout?.checked_out_by).toBe(reserver.id);
      expect((await getReservationById(res.id))?.status).toBe("fulfilled");
      expect(row<{ status: string }>("SELECT status FROM equipment WHERE id = ?", eq.id).status).toBe("Checked Out");

      const again = await fulfillReservation(res.id);
      expect(again.success).toBe(false);
      expect(row<{ c: number }>("SELECT COUNT(*) c FROM checkouts").c).toBe(1);
    });

    test("a reservation that cannot be fulfilled stays confirmed", async () => {
      const reserver = await makeUser("Rita");
      const other = await makeUser("Omar");
      const eq = await makeEquipment("Camera");
      const res = await createReservation({
        equipment_id: eq.id,
        reserved_by: reserver.id,
        reserved_by_name: "Rita",
        start_time: iso(5 * HOUR),
        end_time: iso(6 * HOUR),
      });
      await createCheckout({
        equipment_id: eq.id,
        checked_out_by: other.id,
        checked_out_by_name: "Omar",
        expected_return_at: iso(HOUR),
      });
      const attempt = await fulfillReservation(res.id);
      expect(attempt.success).toBe(false);
      expect(attempt.error).toMatch(/not available/);
      expect((await getReservationById(res.id))?.status).toBe("confirmed");
      expect(row<{ c: number }>("SELECT COUNT(*) c FROM checkouts WHERE returned_at IS NULL").c).toBe(1);
    });

    test("two simultaneous fulfils create one loan", async () => {
      const reserver = await makeUser("Rita");
      const eq = await makeEquipment("Camera");
      const res = await createReservation({
        equipment_id: eq.id,
        reserved_by: reserver.id,
        reserved_by_name: "Rita",
        start_time: iso(HOUR),
        end_time: iso(3 * HOUR),
      });
      const results = await Promise.all([fulfillReservation(res.id), fulfillReservation(res.id)]);
      expect(results.filter((r) => r.success)).toHaveLength(1);
      expect(row<{ c: number }>("SELECT COUNT(*) c FROM checkouts").c).toBe(1);
    });
  });

  // ---------------------------------------------------------------------------------------
  describe("handover", () => {
    async function loanToAdmin() {
      const admin = await makeUser("Admin", "admin");
      const recipient = await makeUser("Rex");
      const eq = await makeEquipment("Camera");
      const loan = await createCheckout({ equipment_id: eq.id, checked_out_by: admin.id, checked_out_by_name: "Admin" });
      const code = await createHandoverCode(loan.id, admin.id);
      return { admin, recipient, eq, loan, code };
    }

    test("a claim closes the old loan, opens the recipient's and consumes the code, in one transaction", async () => {
      const { recipient, eq, loan, code } = await loanToAdmin();
      const counter = countRoundTrips();
      const result = await claimHandoverCode({ code: code.code, claimed_by_id: recipient.id, claimed_by_name: "Rex" });
      const writes = (d1.batch as jest.Mock).mock.calls.length;
      counter.restore();
      expect(result.success).toBe(true);
      expect(writes).toBe(1); // every write of the claim is in a single batch
      expect(result.checkout?.checked_out_by).toBe(recipient.id);
      expect(row<{ returned_at: string; notes: string }>("SELECT returned_at, notes FROM checkouts WHERE id = ?", loan.id)).toMatchObject({
        notes: expect.stringContaining("Handed over to Rex"),
      });
      expect(row<{ c: number }>("SELECT COUNT(*) c FROM checkouts WHERE equipment_id = ? AND returned_at IS NULL", eq.id).c).toBe(1);
      expect(row<{ status: string; claimed_by: number }>("SELECT status, claimed_by FROM handover_codes WHERE id = ?", code.id)).toEqual({
        status: "claimed",
        claimed_by: recipient.id,
      });
      expect(row<{ status: string }>("SELECT status FROM equipment WHERE id = ?", eq.id).status).toBe("Checked Out");
    });

    test("a code can be claimed once, even by two people at the same moment", async () => {
      const { recipient, eq, code } = await loanToAdmin();
      const second = await makeUser("Sam");
      const results = await Promise.all([
        claimHandoverCode({ code: code.code, claimed_by_id: recipient.id, claimed_by_name: "Rex" }),
        claimHandoverCode({ code: code.code, claimed_by_id: second.id, claimed_by_name: "Sam" }),
      ]);
      expect(results.filter((r) => r.success)).toHaveLength(1);
      expect(row<{ c: number }>("SELECT COUNT(*) c FROM checkouts WHERE equipment_id = ? AND returned_at IS NULL", eq.id).c).toBe(1);
      const replay = await claimHandoverCode({ code: code.code, claimed_by_id: recipient.id, claimed_by_name: "Rex" });
      expect(replay.success).toBe(false);
    });

    test("a code for a loan that has ended changes nothing", async () => {
      const { recipient, eq, code } = await loanToAdmin();
      await returnCheckout(eq.id);
      const result = await claimHandoverCode({ code: code.code, claimed_by_id: recipient.id, claimed_by_name: "Rex" });
      expect(result.success).toBe(false);
      expect(row<{ c: number }>("SELECT COUNT(*) c FROM checkouts WHERE returned_at IS NULL").c).toBe(0);
      expect(row<{ status: string }>("SELECT status FROM equipment WHERE id = ?", eq.id).status).toBe("Available");
    });
  });

  // ---------------------------------------------------------------------------------------
  describe("kiosk loans", () => {
    test("a loan made with a linked barcode belongs to that account and has a due date", async () => {
      const member = await makeUser("Mia");
      const eq = await makeEquipment("Camera");
      await createNfcCard({ nfc_value: "CARD-1", member_name: "Mia", user_id: member.id });
      const loan = await nfcCheckout({ equipmentId: eq.id, nfcValue: "CARD-1" });
      expect(loan.checked_out_by).toBe(member.id);
      expect(loan.checked_out_by_name).toBe("Mia");
      const due = new Date(loan.expected_return_at as string).getTime();
      expect(Math.abs(due - (Date.now() + DAY))).toBeLessThan(60_000);

      const profile = await getUserProfileData(member.id);
      expect(profile?.nfcCard?.nfc_value).toBe("CARD-1");
      expect(profile?.activeEquipment.map((e) => e.equipment_id)).toEqual([eq.id]);
    });

    test("an unlinked barcode still works: recorded under the name, with a due date", async () => {
      const eq = await makeEquipment("Camera");
      await createNfcCard({ nfc_value: "CARD-2", member_name: "Guest Gia" });
      const loan = await nfcCheckout({ equipmentId: eq.id, nfcValue: "CARD-2" });
      expect(loan.checked_out_by).toBeNull();
      expect(loan.expected_return_at).toBeTruthy();
    });

    test("KIOSK_LOAN_HOURS sets the loan length; 0 turns the default due date off", () => {
      const start = new Date("2030-01-01T00:00:00.000Z");
      expect(kioskLoanDueAt(start)).toBe("2030-01-02T00:00:00.000Z");
      process.env.KIOSK_LOAN_HOURS = "72";
      expect(kioskLoanDueAt(start)).toBe("2030-01-04T00:00:00.000Z");
      process.env.KIOSK_LOAN_HOURS = "0";
      expect(kioskLoanDueAt(start)).toBeNull();
      process.env.KIOSK_LOAN_HOURS = "soon";
      expect(kioskLoanDueAt(start)).toBeNull();
    });

    test("a replayed offline checkout is due from the time it actually happened", async () => {
      const eq = await makeEquipment("Camera");
      await createNfcCard({ nfc_value: "CARD-3", member_name: "Mia" });
      const occurred = sqliteTime(-3 * HOUR);
      const loan = await nfcCheckout({ equipmentId: eq.id, nfcValue: "CARD-3", occurredAt: occurred });
      const due = new Date(loan.expected_return_at as string).getTime();
      expect(Math.abs(due - (Date.now() + 21 * HOUR))).toBeLessThan(2 * 60_000);
    });

    test("batch checkout is all or nothing", async () => {
      const station = await makeUser("Station");
      asUser(station);
      const e1 = await makeEquipment("Camera");
      const e2 = await makeEquipment("Mic");
      const e3 = await makeEquipment("Tripod", { condition: "Broken", status: "Unavailable (Broken)" });
      await createNfcCard({ nfc_value: "CARD-4", member_name: "Mia" });

      const refused = await nfcCheckoutRoute(
        jsonRequest("/api/nfc/checkout", { nfc_value: "CARD-4", equipment_ids: [e1.id, e2.id, e3.id] })
      );
      expect(refused.status).toBe(409);
      // Before the fix the first two were checked out and the response was still an error.
      expect(row<{ c: number }>("SELECT COUNT(*) c FROM checkouts").c).toBe(0);
      expect(rows<{ status: string }>("SELECT status FROM equipment WHERE id IN (?, ?)", e1.id, e2.id).map((r) => r.status)).toEqual([
        "Available",
        "Available",
      ]);

      const ok = await nfcCheckoutRoute(jsonRequest("/api/nfc/checkout", { nfc_value: "CARD-4", equipment_ids: [e1.id, e2.id] }));
      expect(ok.status).toBe(201);
      const body = await ok.json();
      expect(body.count).toBe(2);
      expect(body.checkouts.every((c: { expected_return_at: string | null }) => c.expected_return_at)).toBe(true);
      expect(row<{ c: number }>("SELECT COUNT(*) c FROM equipment WHERE status = 'Checked Out'").c).toBe(2);
    });

    test("an item taken between validation and the write rolls the whole batch back", async () => {
      const e1 = await makeEquipment("Camera");
      const e2 = await makeEquipment("Mic");
      const card = await createNfcCard({ nfc_value: "CARD-5", member_name: "Mia" });
      const other = await makeUser("Omar");
      await createCheckout({ equipment_id: e2.id, checked_out_by: other.id, checked_out_by_name: "Omar" });

      await expect(nfcCheckoutMany({ equipmentIds: [e1.id, e2.id], card })).rejects.toBeInstanceOf(KioskBatchConflictError);
      expect(row<{ status: string }>("SELECT status FROM equipment WHERE id = ?", e1.id).status).toBe("Available");
      expect(row<{ c: number }>("SELECT COUNT(*) c FROM checkouts WHERE equipment_id = ?", e1.id).c).toBe(0);
    });

    test("a 50-item batch uses a fixed number of round trips", async () => {
      const station = await makeUser("Station");
      asUser(station);
      await createNfcCard({ nfc_value: "CARD-6", member_name: "Mia" });
      const ids: number[] = [];
      for (let i = 0; i < 50; i++) ids.push((await makeEquipment(`Item ${i}`)).id);

      let counter = countRoundTrips();
      const out = await nfcCheckoutRoute(jsonRequest("/api/nfc/checkout", { nfc_value: "CARD-6", equipment_ids: ids }));
      const checkoutTrips = counter.count;
      counter.restore();
      expect(out.status).toBe(201);
      // Before the fix: about 6 queries per item (300 for this batch). D1's Free plan allows 50.
      expect(checkoutTrips).toBeLessThanOrEqual(8);

      counter = countRoundTrips();
      const back = await nfcReturnRoute(jsonRequest("/api/nfc/return", { nfc_value: "CARD-6", equipment_ids: ids }));
      const returnTrips = counter.count;
      counter.restore();
      expect(back.status).toBe(200);
      expect((await back.json()).count).toBe(50);
      expect(returnTrips).toBeLessThanOrEqual(8);
      expect(row<{ c: number }>("SELECT COUNT(*) c FROM checkouts WHERE returned_at IS NULL").c).toBe(0);
    });

    test("a printed EQ-<id> label resolves at the kiosk, and a numeric serial beats a database id", async () => {
      const station = await makeUser("Station");
      asUser(station);
      await createNfcCard({ nfc_value: "CARD-7", member_name: "Mia" });
      const noSerial = await makeEquipment("Reflector"); // label reads EQ-<id>
      const numericSerial = await makeEquipment("Old mic", { serial_number: String(noSerial.id) });

      const byLabel = await nfcCheckoutRoute(jsonRequest("/api/nfc/checkout", { nfc_value: "CARD-7", barcode: `EQ-${noSerial.id}` }));
      expect(byLabel.status).toBe(201);
      expect((await byLabel.json()).equipment.id).toBe(noSerial.id);

      // The bare number is the OTHER item's serial, so it must not resolve to item #<id>.
      expect((await findEquipmentRowByCode(String(noSerial.id)))?.id).toBe(numericSerial.id);
      const back = await nfcReturnRoute(jsonRequest("/api/nfc/return", { nfc_value: "CARD-7", barcode: `eq-${noSerial.id}` }));
      expect(back.status).toBe(200);
    });

    test("a member can return, from their own account, what they borrowed with their linked barcode", async () => {
      const member = await makeUser("Mia");
      const stranger = await makeUser("Sid");
      const eq = await makeEquipment("Camera");
      await createNfcCard({ nfc_value: "CARD-8", member_name: "Mia", user_id: member.id });
      await nfcCheckout({ equipmentId: eq.id, nfcValue: "CARD-8" });

      asUser(stranger);
      const denied = await nfcReturnRoute(jsonRequest("/api/nfc/return", { equipment_id: eq.id }));
      expect(denied.status).toBe(403);

      asUser(member);
      const ok = await nfcReturnRoute(jsonRequest("/api/nfc/return", { equipment_id: eq.id }));
      expect(ok.status).toBe(200);
    });
  });

  // ---------------------------------------------------------------------------------------
  describe("member barcodes", () => {
    test("only an admin may link a barcode to someone else's account", async () => {
      const member = await makeUser("Mia");
      const other = await makeUser("Omar");
      const admin = await makeUser("Admin", "admin");

      asUser(member);
      const forbidden = await registerCardRoute(
        jsonRequest("/api/nfc/card", { nfc_value: "C-1", member_name: "Omar", user_id: other.id })
      );
      expect(forbidden.status).toBe(403);
      expect(await getNfcCardByValue("C-1")).toBeUndefined();

      const own = await registerCardRoute(jsonRequest("/api/nfc/card", { nfc_value: "C-2", member_name: "Mia", user_id: member.id }));
      expect(own.status).toBe(201);
      expect((await own.json()).card.user_id).toBe(member.id);

      asUser(admin);
      const byAdmin = await registerCardRoute(
        jsonRequest("/api/nfc/card", { nfc_value: "C-3", member_name: "Omar", user_id: other.id })
      );
      expect(byAdmin.status).toBe(201);
      const unknownUser = await registerCardRoute(
        jsonRequest("/api/nfc/card", { nfc_value: "C-4", member_name: "Nobody", user_id: 9999 })
      );
      expect(unknownUser.status).toBe(404);
    });

    test("admins can correct, link, unlink and delete a barcode; others cannot", async () => {
      const member = await makeUser("Mia");
      const admin = await makeUser("Admin", "admin");
      const card = await createNfcCard({ nfc_value: "C-5", member_name: "Mai (typo)" });
      const params = { params: Promise.resolve({ id: String(card.id) }) };

      asUser(member);
      expect((await patchCardRoute(jsonRequest(`/api/nfc/card/${card.id}`, { member_name: "Mia" }, "PATCH"), params)).status).toBe(403);
      expect((await deleteCardRoute(jsonRequest(`/api/nfc/card/${card.id}`, {}, "DELETE"), params)).status).toBe(403);

      asUser(admin);
      const patched = await patchCardRoute(
        jsonRequest(`/api/nfc/card/${card.id}`, { member_name: "Mia", user_id: member.id }, "PATCH"),
        params
      );
      expect(patched.status).toBe(200);
      expect((await patched.json()).card).toMatchObject({ member_name: "Mia", user_id: member.id, nfc_value: "C-5" });

      const unlinked = await updateNfcCard(card.id, { user_id: null });
      expect(unlinked?.user_id).toBeNull();
      expect(unlinked?.member_name).toBe("Mia"); // untouched fields are kept

      expect((await patchCardRoute(jsonRequest(`/api/nfc/card/${card.id}`, {}, "PATCH"), params)).status).toBe(400);
      const missing = { params: Promise.resolve({ id: "9999" }) };
      expect((await patchCardRoute(jsonRequest("/api/nfc/card/9999", { notes: "x" }, "PATCH"), missing)).status).toBe(404);

      const deleted = await deleteCardRoute(jsonRequest(`/api/nfc/card/${card.id}`, {}, "DELETE"), params);
      expect(deleted.status).toBe(200);
      expect(await getNfcCardByValue("C-5")).toBeUndefined();
    });

    test("a barcode that still holds equipment cannot be deleted", async () => {
      const eq = await makeEquipment("Camera");
      const card = await createNfcCard({ nfc_value: "C-6", member_name: "Mia" });
      await nfcCheckout({ equipmentId: eq.id, nfcValue: "C-6" });
      const refused = await deleteNfcCard(card.id);
      expect(refused.success).toBe(false);
      expect(refused.error).toMatch(/still has equipment checked out/);
      await returnCheckout(eq.id);
      expect((await deleteNfcCard(card.id)).success).toBe(true);
    });

    test("deleting an account unlinks its barcode instead of deleting it", async () => {
      const member = await makeUser("Mia");
      await createNfcCard({ nfc_value: "C-7", member_name: "Mia", user_id: member.id });
      db().prepare("DELETE FROM users WHERE id = ?").run(member.id);
      expect((await getNfcCardByValue("C-7"))?.user_id).toBeNull();
    });
  });

  // ---------------------------------------------------------------------------------------
  describe("checkout on behalf of someone (web)", () => {
    async function setup() {
      const admin = await makeUser("Admin", "admin");
      const eq = await makeEquipment("Camera");
      asUser(admin);
      const params = { params: Promise.resolve({ id: String(eq.id) }) };
      const post = (body: Record<string, unknown>) =>
        webCheckoutRoute(jsonRequest(`/api/equipment/${eq.id}/checkout`, { notes: "shoot", ...body }), params);
      return { admin, eq, post };
    }

    test("two members with the same name: refused with the candidates, nothing checked out", async () => {
      const { post } = await setup();
      const a1 = await makeUser("Alex Tan");
      const a2 = await makeUser("Alex Tan");
      const res = await post({ checked_out_by_name: "alex tan" });
      expect(res.status).toBe(409);
      const body = await res.json();
      expect(body.ambiguous_name).toBe(true);
      expect(body.candidates.map((c: { id: number }) => c.id).sort()).toEqual([a1.id, a2.id].sort());
      expect(row<{ c: number }>("SELECT COUNT(*) c FROM checkouts").c).toBe(0);
    });

    test("an explicit account id puts the loan on that account", async () => {
      const { post } = await setup();
      await makeUser("Alex Tan");
      const a2 = await makeUser("Alex Tan");
      expect((await post({ checked_out_by_name: "x", checked_out_by_id: 9999 })).status).toBe(404);
      const res = await post({ checked_out_by_name: "whatever", checked_out_by_id: a2.id });
      expect(res.status).toBe(201);
      const loan = await res.json();
      expect(loan.checked_out_by).toBe(a2.id);
      expect(loan.checked_out_by_name).toBe("Alex Tan");
    });

    test("a name with no account is a guest loan, not filed under the admin", async () => {
      const { admin, post } = await setup();
      const res = await post({ checked_out_by_name: "Visiting Teacher" });
      expect(res.status).toBe(201);
      const loan = await res.json();
      expect(loan.checked_out_by).toBeNull();
      expect(loan.checked_out_by_name).toBe("Visiting Teacher");
      expect((await getUserProfileData(admin.id))?.activeEquipment).toHaveLength(0);
    });

    test("a unique name still resolves to that member, and one's own name to oneself", async () => {
      const { admin, eq, post } = await setup();
      const bea = await makeUser("Bea Lim");
      const forBea = await (await post({ checked_out_by_name: "Bea Lim" })).json();
      expect(forBea.checked_out_by).toBe(bea.id);
      await returnCheckout(eq.id);
      const own = await (await post({ checked_out_by_name: "Admin" })).json();
      expect(own.checked_out_by).toBe(admin.id);
    });
  });

  // ---------------------------------------------------------------------------------------
  describe("reminders", () => {
    function overdueLoan(equipmentId: number, userId: number | null, name: string, extra = "") {
      return db()
        .prepare(
          `INSERT INTO checkouts (equipment_id, checked_out_by, checked_out_by_name, checked_out_at, expected_return_at, nfc_value, nfc_id)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(equipmentId, userId, name, sqliteTime(-3 * DAY), iso(-2 * DAY), extra || null, extra || null)
        .lastInsertRowid as number;
    }

    test("a daily job sends an overdue reminder every day, not every other day", async () => {
      const member = await makeUser("Mia");
      const eq = await makeEquipment("Camera");
      const loanId = overdueLoan(eq.id, member.id, "Mia");
      // Yesterday's run happened 23h59m ago (today's run started a minute "early").
      db()
        .prepare("INSERT INTO checkout_reminders (checkout_id, reminder_type, sent_to_email, sent_at, window_key) VALUES (?, 'overdue', ?, ?, ?)")
        .run(loanId, member.email, sqliteTime(-(DAY - 60_000)), "overdue:yesterday");

      const run = await processReturnReminders();
      // Before the fix: skipped ("already sent in last 24 hours"), so reminders went out every 2 days.
      expect(run.sent).toBe(1);
      expect(sendEmailSpy).toHaveBeenCalledTimes(1);

      // A second run on the same day does not send again.
      const again = await processReturnReminders();
      expect(again.sent).toBe(0);
      expect(sendEmailSpy).toHaveBeenCalledTimes(1);
    });

    test("an overdue kiosk loan made with a linked barcode is emailed to the member", async () => {
      const member = await makeUser("Mia");
      const eq = await makeEquipment("Camera");
      await createNfcCard({ nfc_value: "CARD-R1", member_name: "Mia", user_id: member.id });
      const loan = await nfcCheckout({ equipmentId: eq.id, nfcValue: "CARD-R1" });
      db().prepare("UPDATE checkouts SET expected_return_at = ? WHERE id = ?").run(iso(-HOUR), loan.id);

      const run = await processReturnReminders();
      expect(run.sent).toBe(1);
      expect(sendEmailSpy.mock.calls[0][0]).toMatchObject({ toEmail: member.email, isOverdue: true });
    });

    test("overdue loans with nobody to email are reported once a day to the club channel", async () => {
      process.env.DISCORD_WEBHOOK_URL = "https://discord.example/webhook";
      const fetchSpy = jest.spyOn(global, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
      const e1 = await makeEquipment("Camera", { serial_number: "CAM-01" });
      const e2 = await makeEquipment("Mic");
      overdueLoan(e1.id, null, "Guest Gia", "CARD-X");
      overdueLoan(e2.id, null, "Visiting Teacher");

      const run = await processReturnReminders();
      expect(run.noLinkedAccount).toBe(2);
      expect(run.clubAlerted).toBe(2);
      expect(sendEmailSpy).not.toHaveBeenCalled();
      expect(fetchSpy).toHaveBeenCalledTimes(1); // ONE message listing both, not one per loan
      const payload = JSON.parse(String((fetchSpy.mock.calls[0][1] as RequestInit).body));
      const text = JSON.stringify(payload);
      expect(text).toContain("Guest Gia");
      expect(text).toContain("Visiting Teacher");
      expect(text).toContain("CAM-01");

      const again = await processReturnReminders();
      expect(again.clubAlerted).toBe(0);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    test("a club alert that could not be delivered is retried on the next run", async () => {
      process.env.DISCORD_WEBHOOK_URL = "https://discord.example/webhook";
      const fetchSpy = jest.spyOn(global, "fetch").mockResolvedValue(new Response("nope", { status: 500 }));
      jest.spyOn(console, "error").mockImplementation(() => {});
      jest.spyOn(console, "warn").mockImplementation(() => {});
      const eq = await makeEquipment("Camera");
      overdueLoan(eq.id, null, "Guest Gia");

      expect((await processReturnReminders()).clubAlerted).toBe(0);
      expect(row<{ c: number }>("SELECT COUNT(*) c FROM checkout_reminders").c).toBe(0);
      fetchSpy.mockResolvedValue(new Response("{}", { status: 200 }));
      expect((await processReturnReminders()).clubAlerted).toBe(1);
    });

    test("without a club channel nothing is recorded for unlinked loans", async () => {
      const eq = await makeEquipment("Camera");
      overdueLoan(eq.id, null, "Guest Gia");
      const run = await processReturnReminders();
      expect(run.noLinkedAccount).toBe(1);
      expect(run.clubAlerted).toBe(0);
      expect(row<{ c: number }>("SELECT COUNT(*) c FROM checkout_reminders").c).toBe(0);
    });

    test("forty overdue loans are processed in a handful of round trips", async () => {
      const member = await makeUser("Mia");
      for (let i = 0; i < 40; i++) overdueLoan((await makeEquipment(`Item ${i}`)).id, member.id, "Mia");
      const counter = countRoundTrips();
      const run = await processReturnReminders();
      const trips = counter.count;
      counter.restore();
      expect(run.sent).toBe(40);
      // Before the fix: one claim query per loan (41+ round trips; D1's Free plan allows 50).
      expect(trips).toBeLessThanOrEqual(4);
    });

    test("the cron endpoint accepts the request the scheduled handler builds", async () => {
      process.env.CRON_SECRET = "s3cret-value";
      const member = await makeUser("Mia");
      overdueLoan((await makeEquipment("Camera")).id, member.id, "Mia");
      const plan = planReminderCronRequest({ CRON_SECRET: "s3cret-value", AUTH_URL: "https://club.example" });
      if (!plan.ok) throw new Error("plan should be ok");

      const res = await cronRoute(new NextRequest(plan.url, { headers: plan.headers }));
      expect(res.status).toBe(200);
      expect((await res.json()).sent).toBe(1);
      // Links in the email point at the site, taken from the request the handler built.
      expect(sendEmailSpy.mock.calls[0][0].origin).toBe("https://club.example");

      const wrong = await cronRoute(new NextRequest(plan.url, { headers: { authorization: "Bearer nope" } }));
      expect(wrong.status).toBe(401);
    });
  });

  // ---------------------------------------------------------------------------------------
  describe("spreadsheet import", () => {
    const item = (name: string, extra: Partial<Parameters<typeof batchUpsertEquipment>[0][number]> = {}) => ({
      name,
      tags: [] as string[],
      condition: "Working" as const,
      location: "Media Room",
      ...extra,
    });

    test("500 rows fit comfortably inside D1's per-request query allowance", async () => {
      const items = Array.from({ length: 500 }, (_, i) => item(`Item ${i}`, { serial_number: `SN-${i}`, tags: [`Tag ${i % 7}`] }));
      let counter = countRoundTrips();
      const created = await batchUpsertEquipment(items);
      const createTrips = counter.count;
      counter.restore();
      expect(created).toMatchObject({ createdCount: 500, failedCount: 0 });
      // Before the fix: one round trip per row (500+). The Free plan allows 50 per request.
      expect(createTrips).toBeLessThanOrEqual(30);

      counter = countRoundTrips();
      const updated = await batchUpsertEquipment(items.map((i) => ({ ...i, description: "checked" })));
      const updateTrips = counter.count;
      counter.restore();
      expect(updated).toMatchObject({ updatedCount: 500, createdCount: 0, failedCount: 0 });
      expect(updateTrips).toBeLessThanOrEqual(30);
      expect(row<{ c: number }>("SELECT COUNT(*) c FROM equipment WHERE description = 'checked'").c).toBe(500);
      expect(row<{ c: number }>("SELECT COUNT(*) c FROM equipment_tags").c).toBe(500);
    });

    test("one bad row is reported on its own; the rest of its group is still applied", async () => {
      // Rows are written in groups of 25 (one transaction each). Row 7 cannot be written
      // (a NULL name violates NOT NULL), which rolls its whole group back; the group is then
      // redone row by row so that only row 7 fails.
      const items = Array.from({ length: 30 }, (_, i) => item(`Item ${i}`, { serial_number: `SN-${i}` }));
      items[7] = { ...items[7], name: null as unknown as string };
      const result = await batchUpsertEquipment(items);
      expect(result.createdCount).toBe(29);
      expect(result.failed).toHaveLength(1);
      expect(result.failed[0]).toMatchObject({ kind: "item", index: 7 });
      expect(result.partial).toBe(true);
      expect(row<{ c: number }>("SELECT COUNT(*) c FROM equipment").c).toBe(29);
      expect(row("SELECT id FROM equipment WHERE serial_number = 'SN-7'")).toBeUndefined();
      // Rows before and after it in the same group, and the next group, are all there.
      expect(row<{ c: number }>("SELECT COUNT(*) c FROM equipment WHERE serial_number IN ('SN-0', 'SN-6', 'SN-8', 'SN-24', 'SN-29')").c).toBe(5);
    });

    test("five identical rows without an ID create five items, and re-importing them creates none", async () => {
      const five = Array.from({ length: 5 }, () => item("Tripod"));
      const first = await batchUpsertEquipment(five);
      // Before the fix: 1 created, then updated 4 times.
      expect(first).toMatchObject({ createdCount: 5, updatedCount: 0 });
      expect(row<{ c: number }>("SELECT COUNT(*) c FROM equipment WHERE name = 'Tripod'").c).toBe(5);

      const second = await batchUpsertEquipment(five);
      expect(second).toMatchObject({ createdCount: 0, updatedCount: 5 });
      expect(row<{ c: number }>("SELECT COUNT(*) c FROM equipment").c).toBe(5);
      expect(second.notices.join(" ")).toMatch(/5 items are named "Tripod"/);

      // Each row updated a DIFFERENT item.
      const third = await batchUpsertEquipment(five.map((r, i) => ({ ...r, description: `tripod ${i}` })));
      expect(third.updatedCount).toBe(5);
      expect(rows<{ description: string }>("SELECT description FROM equipment ORDER BY id").map((r) => r.description)).toEqual([
        "tripod 0",
        "tripod 1",
        "tripod 2",
        "tripod 3",
        "tripod 4",
      ]);
    });

    test("a row with the same serial as an earlier new row updates that row's item", async () => {
      const result = await batchUpsertEquipment([
        item("Camera", { serial_number: "CAM-01" }),
        item("Camera (renamed)", { serial_number: "cam-01" }),
      ]);
      expect(result).toMatchObject({ createdCount: 1, updatedCount: 1, failedCount: 0 });
      expect(row<{ name: string }>("SELECT name FROM equipment").name).toBe("Camera (renamed)");
    });

    test("blank cells leave an existing item's data alone", async () => {
      const eq = await makeEquipment("Camera", {
        serial_number: "CAM-01",
        description: "4K body, two batteries",
        condition: "Impaired",
        location: "Shelf B",
        tags: ["Video"],
      });
      // What the parser produces for a sheet with only "ID" filled in.
      const result = await batchUpsertEquipment([
        {
          name: "CAM-01",
          serial_number: "CAM-01",
          tags: [],
          description: null,
          condition: "Working",
          location: "Media Room",
          blank_fields: ["name", "description", "condition", "location", "tags"],
        },
      ]);
      expect(result.updatedCount).toBe(1);
      const after = await getEquipmentById(eq.id);
      // Before the fix: name "CAM-01", description wiped, condition Working, location Media Room, no tags.
      expect(after).toMatchObject({
        name: "Camera",
        description: "4K body, two batteries",
        condition: "Impaired",
        location: "Shelf B",
        tags: ["Video"],
        status: "Available",
      });
    });

    test("filled cells still overwrite, and a new item gets the defaults for its blank cells", async () => {
      const eq = await makeEquipment("Camera", { serial_number: "CAM-01", description: "old", location: "Shelf B" });
      const result = await batchUpsertEquipment([
        item("Camera II", { serial_number: "CAM-01", description: "new", location: "Shelf C", condition: "Broken", tags: ["Video"] }),
        { ...item("CAM-02", { serial_number: "CAM-02" }), blank_fields: ["name", "description", "condition", "location", "tags"] },
      ]);
      expect(result).toMatchObject({ updatedCount: 1, createdCount: 1 });
      expect(await getEquipmentById(eq.id)).toMatchObject({
        name: "Camera II",
        description: "new",
        location: "Shelf C",
        condition: "Broken",
        status: "Unavailable (Broken)",
        tags: ["Video"],
      });
      expect(row("SELECT name, condition, location, status FROM equipment WHERE serial_number = 'CAM-02'")).toEqual({
        name: "CAM-02",
        condition: "Working",
        location: "Media Room",
        status: "Available",
      });
    });

    test("export -> import leaves the catalogue exactly as it was", async () => {
      await makeEquipment("Camera", { serial_number: "CAM-01", tags: ["Video"], description: "4K", location: "Shelf B" });
      await makeEquipment("Lens", { serial_number: "LENS-01", tags: ["Video", "Photo"], condition: "Impaired" });
      await makeEquipment("Loose cable", { serial_number: "CBL-01" }); // no tags
      await makeEquipment("Spare battery"); // no tags, no serial
      const snapshot = async () =>
        (await getAllEquipment())
          .map((e) => ({ ...e, tags: [...e.tags].sort(), updated_at: undefined }))
          .sort((a, b) => a.id - b.id);
      const before = await snapshot();

      const parsed = parseEquipmentExcel(generateEquipmentExcel(await getAllEquipment()));
      const result = await batchUpsertEquipment(parsed);
      expect(result).toMatchObject({ createdCount: 0, updatedCount: 4, failedCount: 0 });
      // Before the fix the two untagged items came back tagged "Video, Photo".
      expect(await snapshot()).toEqual(before);
    });

    test("delete-missing: bulk, with the same rules as a single delete", async () => {
      const member = await makeUser("Mia");
      const fresh = await makeEquipment("Never used");
      const used = await makeEquipment("Used before");
      const out = await makeEquipment("Out on loan");
      const booked = await makeEquipment("Booked for event");
      await createCheckout({ equipment_id: used.id, checked_out_by: member.id, checked_out_by_name: "Mia" });
      await returnCheckout(used.id);
      await createCheckout({ equipment_id: out.id, checked_out_by: member.id, checked_out_by_name: "Mia" });
      const event = await createEvent({ name: "Open House", start_time: iso(DAY), end_time: iso(2 * DAY), location: "Hall", created_by: member.id });
      await attachEquipmentToEventSection(event.id, booked.id, "photo");
      await createReservation({
        equipment_id: used.id,
        reserved_by: member.id,
        reserved_by_name: "Mia",
        start_time: iso(3 * DAY),
        end_time: iso(4 * DAY),
      });

      const counter = countRoundTrips();
      const results = await deleteEquipmentMany([fresh.id, used.id, out.id, booked.id, 9999]);
      expect(counter.count).toBe(2);
      counter.restore();

      expect(results.get(fresh.id)).toEqual({ success: true, retired: false });
      expect(results.get(used.id)).toEqual({ success: true, retired: true, alreadyRetired: false });
      expect(results.get(out.id)).toMatchObject({ success: false, error: expect.stringMatching(/active checkout/) });
      expect(results.get(booked.id)).toMatchObject({ success: false, error: expect.stringMatching(/Open House/) });
      expect(results.get(9999)).toMatchObject({ success: false, error: "Equipment not found." });

      expect(row("SELECT id FROM equipment WHERE id = ?", fresh.id)).toBeUndefined();
      expect(row<{ status: string }>("SELECT status FROM equipment WHERE id = ?", used.id).status).toBe("Unavailable (Retired)");
      expect(row<{ status: string }>("SELECT status FROM reservations WHERE equipment_id = ?", used.id).status).toBe("cancelled");
      expect(row<{ status: string }>("SELECT status FROM equipment WHERE id = ?", out.id).status).toBe("Checked Out");
      expect(row<{ c: number }>("SELECT COUNT(*) c FROM checkouts WHERE equipment_id = ?", used.id).c).toBe(1); // history kept

      // The single-item function gives the same answers.
      expect(await deleteEquipment(out.id)).toMatchObject({ success: false });
      expect(await deleteEquipment(used.id)).toEqual({ success: true, retired: true, alreadyRetired: true });
      expect(await deleteEquipment(0)).toEqual({ success: false, error: "Invalid equipment ID." });
    });

    test("the import reports deletions through the bulk path", async () => {
      const keep = await makeEquipment("Keep", { serial_number: "K-1" });
      const gone = await makeEquipment("Gone");
      const result = await batchUpsertEquipment([item("Keep", { serial_number: "K-1" })], [gone.id, 9999]);
      expect(result.deletedCount).toBe(1);
      expect(result.failed).toEqual([
        expect.objectContaining({ kind: "delete", id: 9999, error: expect.stringMatching(/not found/) }),
      ]);
      expect(row("SELECT id FROM equipment WHERE id = ?", keep.id)).toBeDefined();
    });
  });

  // ---------------------------------------------------------------------------------------
  describe("tags", () => {
    test("an existing tag that contains a comma is no longer split in two", async () => {
      const eq = await makeEquipment("Cable");
      const tagId = db().prepare("INSERT INTO tags (name) VALUES ('Cables, HDMI')").run().lastInsertRowid;
      const tag2 = await createTag("Audio");
      db().prepare("INSERT INTO equipment_tags (equipment_id, tag_id) VALUES (?, ?), (?, ?)").run(eq.id, tagId, eq.id, tag2.id);
      const tags = (await getEquipmentById(eq.id))?.tags ?? [];
      // Before the fix: ["Cables", "HDMI", "Audio"].
      expect([...tags].sort()).toEqual(["Audio", "Cables, HDMI"]);
    });

    test("new tag names may not contain a comma", async () => {
      await expect(createTag("Cables, HDMI")).rejects.toBeInstanceOf(InvalidTagNameError);
      await expect(makeEquipment("Cable", { tags: ["a,b"] })).rejects.toBeInstanceOf(InvalidTagNameError);
      expect((await createTag("Cables HDMI")).name).toBe("Cables HDMI");
    });
  });

  // ---------------------------------------------------------------------------------------
  describe("status while on loan", () => {
    test("an item that is out cannot be forced to another status", async () => {
      const member = await makeUser("Mia");
      const eq = await makeEquipment("Camera");
      await createCheckout({ equipment_id: eq.id, checked_out_by: member.id, checked_out_by_name: "Mia" });

      await expect(updateEquipment(eq.id, { status: "Available" })).rejects.toThrow(/checked out to Mia/);
      await expect(updateEquipment(eq.id, { status: "Unavailable (In Repairs)" })).rejects.toThrow(/Return it first/);
      expect(row<{ status: string }>("SELECT status FROM equipment WHERE id = ?", eq.id).status).toBe("Checked Out");

      // Other edits still work, including the form echoing the current status back.
      const renamed = await updateEquipment(eq.id, { name: "Camera B", status: "Checked Out" });
      expect(renamed?.name).toBe("Camera B");
      expect(row<{ status: string }>("SELECT status FROM equipment WHERE id = ?", eq.id).status).toBe("Checked Out");
    });

    test("reporting it missing while out records the condition; the status follows on return", async () => {
      const member = await makeUser("Mia");
      const eq = await makeEquipment("Camera");
      await createCheckout({ equipment_id: eq.id, checked_out_by: member.id, checked_out_by_name: "Mia" });
      await updateEquipment(eq.id, { condition: "Missing", status: "Unavailable (Missing)" });
      expect(row("SELECT condition, status FROM equipment WHERE id = ?", eq.id)).toEqual({
        condition: "Missing",
        status: "Checked Out",
      });
      await returnCheckout(eq.id);
      expect(row<{ status: string }>("SELECT status FROM equipment WHERE id = ?", eq.id).status).toBe("Unavailable (Missing)");
    });

    test("an item that is not out is edited as before", async () => {
      const eq = await makeEquipment("Camera");
      const updated = await updateEquipment(eq.id, { status: "Unavailable (In Repairs)", condition: "Broken" });
      expect(updated).toMatchObject({ status: "Unavailable (In Repairs)", condition: "Broken" });
    });
  });

  // ---------------------------------------------------------------------------------------
  describe("audit", () => {
    test("starting a second audit is refused; the first one and its scans survive", async () => {
      const admin = await makeUser("Admin", "admin");
      const other = await makeUser("Other Admin", "admin");
      await makeEquipment("Camera", { serial_number: "CAM-01" });
      const first = await startAuditSession({ name: "Term audit", started_by: admin.id });
      await recordAuditScan({ session_id: first.id, equipment_identifier: "CAM-01", scanned_by: admin.id, method: "manual" });

      await expect(startAuditSession({ name: "Oops", started_by: other.id })).rejects.toThrow(
        /already in progress \("Term audit", started by Admin\)/
      );
      const active = await getActiveAuditSession();
      expect(active?.id).toBe(first.id);
      expect(active?.found_count).toBe(1);
      expect(row<{ c: number }>("SELECT COUNT(*) c FROM audit_sessions").c).toBe(1);

      asUser(other);
      const viaRoute = await startAuditRoute(jsonRequest("/api/audit/session", { notes: "second" }));
      expect(viaRoute.status).toBe(409);
      expect((await viaRoute.json()).error).toMatch(/already in progress/);

      // Deliberately starting over is still possible.
      const replaced = await startAuditRoute(jsonRequest("/api/audit/session", { replace_existing: true }));
      expect(replaced.status).toBe(201);
      expect(row<{ status: string }>("SELECT status FROM audit_sessions WHERE id = ?", first.id).status).toBe("cancelled");
    });

    test("two admins pressing Start at once get one session", async () => {
      const a = await makeUser("A", "admin");
      const b = await makeUser("B", "admin");
      await makeEquipment("Camera");
      const results = await Promise.allSettled([
        startAuditSession({ name: "One", started_by: a.id }),
        startAuditSession({ name: "Two", started_by: b.id }),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(row<{ c: number }>("SELECT COUNT(*) c FROM audit_sessions WHERE status = 'in_progress'").c).toBe(1);
    });

    test("scans resolve printed EQ-<id> labels, and a numeric serial is not mistaken for a database id", async () => {
      const admin = await makeUser("Admin", "admin");
      const noSerial = await makeEquipment("Reflector");
      const numeric = await makeEquipment("Old mic", { serial_number: String(noSerial.id) });
      const session = await startAuditSession({ name: "Audit", started_by: admin.id });

      const byLabel = await recordAuditScan({
        session_id: session.id,
        equipment_identifier: `EQ-${noSerial.id}`,
        scanned_by: admin.id,
        method: "qr",
      });
      // Before the fix: 'Equipment "EQ-1" not found in inventory.'
      expect(byLabel.success).toBe(true);
      expect(byLabel.record?.equipment_id).toBe(noSerial.id);

      const bySerial = await recordAuditScan({
        session_id: session.id,
        equipment_identifier: String(noSerial.id),
        scanned_by: admin.id,
        method: "qr",
      });
      // Before the fix this marked item #<id> (the reflector) as found a second time.
      expect(bySerial.record?.equipment_id).toBe(numeric.id);
      expect(bySerial.alreadyScanned).toBeUndefined();
    });

    test("'mark missing' only touches items that should have been on the shelf", async () => {
      const admin = await makeUser("Admin", "admin");
      const member = await makeUser("Mia");
      const lost = await makeEquipment("Lost");
      const found = await makeEquipment("Found", { serial_number: "F-1" });
      const onLoan = await makeEquipment("On loan");
      const inRepairs = await makeEquipment("In repairs", { condition: "Broken", status: "Unavailable (In Repairs)" });
      const inEvent = await makeEquipment("In event");
      const broken = await makeEquipment("Broken on shelf", { condition: "Broken", status: "Unavailable (Broken)" });
      await createCheckout({ equipment_id: onLoan.id, checked_out_by: member.id, checked_out_by_name: "Mia" });
      const event = await createEvent({ name: "Live now", start_time: iso(-HOUR), end_time: iso(HOUR), location: "Hall", created_by: admin.id });
      await attachEquipmentToEventSection(event.id, inEvent.id, "photo");

      const session = await startAuditSession({ name: "Audit", started_by: admin.id });
      await recordAuditScan({ session_id: session.id, equipment_identifier: "F-1", scanned_by: admin.id, method: "manual" });

      const counter = countRoundTrips();
      const done = await completeAuditSession(session.id, { markMissingAsCatalogMissing: true });
      const writes = (d1.batch as jest.Mock).mock.calls.length;
      counter.restore();
      expect(done.success).toBe(true);
      expect(writes).toBe(1); // completion and marking are one transaction, not a query per item

      const state = (id: number) => row<{ condition: string; status: string }>("SELECT condition, status FROM equipment WHERE id = ?", id);
      expect(state(lost.id)).toEqual({ condition: "Missing", status: "Unavailable (Missing)" });
      expect(state(broken.id)).toEqual({ condition: "Missing", status: "Unavailable (Missing)" });
      expect(state(found.id)).toEqual({ condition: "Working", status: "Available" });
      expect(state(onLoan.id)).toEqual({ condition: "Working", status: "Checked Out" });
      // Before the fix these two were marked Missing just because they were not in the room.
      expect(state(inRepairs.id)).toEqual({ condition: "Broken", status: "Unavailable (In Repairs)" });
      expect(state(inEvent.id)).toEqual({ condition: "Working", status: "Available" });
    });

    test("completing without the option changes no equipment", async () => {
      const admin = await makeUser("Admin", "admin");
      const eq = await makeEquipment("Camera");
      const session = await startAuditSession({ name: "Audit", started_by: admin.id });
      expect((await completeAuditSession(session.id)).success).toBe(true);
      expect(row<{ condition: string }>("SELECT condition FROM equipment WHERE id = ?", eq.id).condition).toBe("Working");
    });
  });

  // ---------------------------------------------------------------------------------------
  describe("event deployments", () => {
    test("adding a member who is already deployed keeps their answer and their invitation link", async () => {
      const admin = await makeUser("Admin", "admin");
      const member = await makeUser("Mia");
      const event = await createEvent({ name: "Open House", start_time: iso(DAY), end_time: iso(2 * DAY), location: "Hall", created_by: admin.id });
      const first = await addDeploymentToEventSection(event.id, member.id, "photo", false, admin.id);
      expect(first.alreadyDeployed).toBe(false);
      expect((await updateDeploymentRSVP(first.token, "confirmed")).success).toBe(true);

      const again = await addDeploymentToEventSection(event.id, member.id, "photo", true, admin.id);
      expect(again.alreadyDeployed).toBe(true);
      expect(again.token).toBe(first.token); // the emailed link still works
      const stored = row<{ response_status: string; attending_rehearsal: number; response_token: string }>(
        "SELECT response_status, attending_rehearsal, response_token FROM event_deployments WHERE event_id = ? AND user_id = ?",
        event.id,
        member.id
      );
      // Before the fix: response_status back to "pending" and a new token. The rehearsal flag
      // is left alone too (it has its own action), so adding someone twice changes nothing.
      expect(stored).toEqual({ response_status: "confirmed", attending_rehearsal: 0, response_token: first.token });
      expect(row<{ c: number }>("SELECT COUNT(*) c FROM event_deployments").c).toBe(1);

      // A different section is a separate deployment with its own link.
      const video = await addDeploymentToEventSection(event.id, member.id, "video", false, admin.id);
      expect(video.token).not.toBe(first.token);
    });
  });

  // ---------------------------------------------------------------------------------------
  describe("developer role sync", () => {
    test("one statement keeps stored roles in step with DEVELOPER_EMAILS, in both directions", async () => {
      const dev = await makeUser("Dev");
      const former = await makeUser("Former dev");
      const admin = await makeUser("Admin", "admin");
      db().prepare("UPDATE users SET role = 'developer' WHERE id = ?").run(former.id);
      process.env.DEVELOPER_EMAILS = ` ${dev.email.toUpperCase()} , someone-else@school.edu`;

      const counter = countRoundTrips();
      await syncConfiguredDevelopers({ force: true });
      expect(counter.count).toBe(1); // was one UPDATE per listed address, on every user lookup
      counter.restore();

      const roleOf = (id: number) => row<{ role: string }>("SELECT role FROM users WHERE id = ?", id).role;
      expect(roleOf(dev.id)).toBe("developer");
      expect(roleOf(former.id)).toBe("viewer");
      expect(roleOf(admin.id)).toBe("admin");
    });

    test("within a minute the sync is not repeated on every user lookup", async () => {
      process.env.DEVELOPER_EMAILS = "dev@school.edu";
      const user = await makeUser("Mia");
      await syncConfiguredDevelopers({ force: true });
      const counter = countRoundTrips();
      await dbModule.getUserById(user.id);
      await dbModule.getUserByEmail(user.email);
      expect(counter.count).toBe(2); // the two look-ups themselves, no sync statements
      counter.restore();
    });

    test("an account dropped from DEVELOPER_EMAILS no longer counts as an admin for the last-admin guard", async () => {
      const admin = await makeUser("Only admin", "admin");
      const former = await makeUser("Former dev");
      db().prepare("UPDATE users SET role = 'developer' WHERE id = ?").run(former.id);
      // Not listed any more: effectively a viewer, so "Only admin" really is the only admin.
      expect(await countAdmins()).toBe(1);
      const demote = await updateUserRole(admin.id, "verified");
      expect(demote).toEqual({ success: false, error: "Cannot demote the only remaining admin account." });
    });
  });

  // ---------------------------------------------------------------------------------------
  describe("AI assistant daily cap", () => {
    test("limits come from the environment, with separate defaults for viewers", () => {
      expect(getAiChatDailyLimit("verified")).toBe(50);
      expect(getAiChatDailyLimit("admin")).toBe(50);
      expect(getAiChatDailyLimit("viewer")).toBe(10);
      expect(getAiChatDailyLimit(undefined)).toBe(10);
      process.env.AI_CHAT_DAILY_LIMIT = "5";
      process.env.AI_CHAT_DAILY_LIMIT_VIEWER = "0";
      expect(getAiChatDailyLimit("verified")).toBe(5);
      expect(getAiChatDailyLimit("viewer")).toBe(0);
      process.env.AI_CHAT_DAILY_LIMIT = "unlimited";
      expect(getAiChatDailyLimit("verified")).toBe(Infinity);
      process.env.AI_CHAT_DAILY_LIMIT = "nonsense";
      expect(getAiChatDailyLimit("verified")).toBe(50);
    });

    test("the cap holds even when requests arrive together, and is per account per day", async () => {
      const a = await makeUser("Ana");
      const b = await makeUser("Ben");
      process.env.AI_CHAT_DAILY_LIMIT = "3";
      const results = await Promise.all(Array.from({ length: 8 }, () => consumeAiChatQuota(a.id, "verified")));
      expect(results.filter((r) => r.allowed)).toHaveLength(3);
      expect(row<{ count: number }>("SELECT count FROM ai_chat_usage WHERE user_id = ?", a.id).count).toBe(3);
      expect((await consumeAiChatQuota(b.id, "verified")).allowed).toBe(true);

      // A new day starts a new allowance.
      db().prepare("UPDATE ai_chat_usage SET day = date('now', '-1 day') WHERE user_id = ?").run(a.id);
      expect(await consumeAiChatQuota(a.id, "verified")).toMatchObject({ allowed: true, used: 1 });
    });

    test("the chat endpoint answers 429 once the allowance is used up", async () => {
      const viewer = await makeUser("Stranger", "viewer");
      asUser(viewer, "viewer");
      process.env.AI_CHAT_DAILY_LIMIT_VIEWER = "2";
      const ask = () => chatRoute(jsonRequest("/api/sop/chat", { question: "How do I book a camera?" }));
      expect((await ask()).status).toBe(200);
      expect((await ask()).status).toBe(200);
      const blocked = await ask();
      expect(blocked.status).toBe(429);
      expect((await blocked.json()).error).toMatch(/limit of 2 questions/);
      expect(askSOPAssistant).toHaveBeenCalledTimes(2); // the third never reached the model
    });

    test("0 turns the assistant off for that group", async () => {
      const viewer = await makeUser("Stranger", "viewer");
      asUser(viewer, "viewer");
      process.env.AI_CHAT_DAILY_LIMIT_VIEWER = "0";
      (askSOPAssistant as jest.Mock).mockClear();
      const res = await chatRoute(jsonRequest("/api/sop/chat", { question: "hello there" }));
      expect(res.status).toBe(429);
      expect(askSOPAssistant).not.toHaveBeenCalled();
    });

    test("a question the model failed to answer is not counted", async () => {
      const member = await makeUser("Mia");
      asUser(member);
      process.env.AI_CHAT_DAILY_LIMIT = "1";
      jest.spyOn(console, "error").mockImplementation(() => {});
      (askSOPAssistant as jest.Mock).mockRejectedValueOnce(new Error("provider down"));
      const failed = await chatRoute(jsonRequest("/api/sop/chat", { question: "first try" }));
      expect(failed.status).toBe(502);
      const retry = await chatRoute(jsonRequest("/api/sop/chat", { question: "second try" }));
      expect(retry.status).toBe(200);
    });
  });

  // ---------------------------------------------------------------------------------------
  describe("SOP overwrite", () => {
    test("overwriting a document with new text detaches and deletes the old original file", async () => {
      const admin = await makeUser("Admin", "admin");
      asUser(admin);
      const deleted: string[] = [];
      setTestSopBucket({
        delete: async (key: string) => {
          deleted.push(key);
        },
      } as unknown as R2Bucket);
      const doc = await createSOPDocument({
        title: "Camera SOP",
        content: "Old text from the PDF",
        file_name: "camera-v1.pdf",
        file_type: "application/pdf",
        file_size: 1234,
        r2_key: "sop/1-uuid-camera-v1.pdf",
        uploaded_by: admin.id,
      });

      const res = await sopRoute(
        jsonRequest("/api/sop", { title: "Camera SOP", content: "Rewritten by hand", overwrite_id: doc.id })
      );
      expect(res.status).toBe(200);
      const after = await getSOPDocumentById(doc.id);
      expect(after?.content).toBe("Rewritten by hand");
      // Before the fix r2_key still pointed at camera-v1.pdf, so "View original" showed the old file.
      expect(after?.r2_key ?? null).toBeNull();
      expect(deleted).toEqual(["sop/1-uuid-camera-v1.pdf"]);
    });
  });
});
