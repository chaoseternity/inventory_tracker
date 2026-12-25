/** Check-out station logic: the step machine, what a scan means, suggestions, receipts, sync wording. */
import { buildRegisterInput, linkOptions, NO_LINK, RegisterFormSchema } from "@/lib/client/kiosk/register-form";
import {
  batchDescription,
  batchDoneText,
  buildReceipt,
  checkMemberScan,
  decideItemScan,
  describeSync,
  failureText,
  initialStation,
  isMidFlow,
  memberHolds,
  memberLoans,
  nextBarcodeSuggestion,
  queueTypeLabel,
  scanTarget,
  stationReducer,
  createEquipmentSuggester,
  isActionable,
  suggestionMark,
  type ItemScanOutcome,
  type StationEvent,
  type StationState,
} from "@/lib/client/kiosk/station";
import type { RejectedAction, SyncResult } from "@/lib/offlineSync";
import type { Equipment, NFCCard, NFCCheckoutItem, NFCMemberData } from "@/lib/types";

const item = (id: number, name: string, serial: string | null, over: Partial<Equipment> = {}): Equipment => ({
  id,
  name,
  tags: [],
  description: null,
  serial_number: serial,
  condition: "Working",
  location: "Media Room",
  status: "Available",
  created_at: "2026-12-01 09:00:00",
  updated_at: "2026-12-01 09:00:00",
  active_checkout_id: null,
  checked_out_by: null,
  checked_out_by_name: null,
  checked_out_at: null,
  expected_return_at: null,
  checkout_location: null,
  ...over,
});

const out = (who: string, by: number | null = null): Partial<Equipment> => ({
  status: "Checked Out",
  active_checkout_id: 900,
  checked_out_by: by,
  checked_out_by_name: who,
  checked_out_at: "2026-12-20 10:00:00",
  expected_return_at: "2026-12-21 10:00:00",
});

const CAM = item(1, "Sony A7 IV", "CAM-01", { tags: ["camera", "sony"] });
const LENS = item(2, "Sony 24-70 lens", "LENS-01", { tags: ["lens", "sony"] });
const MIC = item(3, "Rode mic", null, { tags: ["audio"] });
const TRIPOD = item(4, "Tripod", "TRI-01", out("Mia Wong", 3));
const LIGHT = item(5, "LED light", "LED-01", out("Ben Koh", 4));
const CASE = item(6, "Camera case", "CASE-01", out("Card Loan", null));
const BROKEN = item(7, "Old camera", "CAM-99", { status: "Unavailable (In Repairs)", tags: ["camera"] });
const ALL = [CAM, LENS, MIC, TRIPOD, LIGHT, CASE, BROKEN];

const card = (nfc_value: string, member_name: string, user_id: number | null = null): NFCCard => ({
  id: 1,
  nfc_value,
  member_name,
  notes: null,
  user_id,
  created_at: "2026-12-01 09:00:00",
});

const loan = (equipment: Equipment): NFCCheckoutItem => ({
  id: 50 + equipment.id,
  equipment_id: equipment.id,
  checked_out_by: null,
  checked_out_by_name: "Mia Wong",
  checked_out_at: "2026-12-22 08:00:00",
  expected_return_at: "2026-12-23 08:00:00",
  returned_at: null,
  notes: "Shoot",
  checkout_location: null,
  equipment_name: equipment.name,
  equipment_serial_number: equipment.serial_number,
  equipment_location: equipment.location,
});

const member = (over: Partial<NFCMemberData> = {}): NFCMemberData => ({
  card: card("M-0003", "Mia Wong", 3),
  activeCheckouts: [],
  history: [],
  ...over,
});

const run = (events: StationEvent[], from: StationState = initialStation) => events.reduce(stationReducer, from);
const added = (equipment: Equipment): ItemScanOutcome => ({
  kind: "added",
  equipment,
  sound: "scan",
  notice: { tone: "success", text: `Added "${equipment.name}"` },
});

describe("station steps", () => {
  const recognised = run([{ type: "member_recognized", member: member(), notice: null }]);
  const scanning = run([{ type: "mode_chosen", mode: "checkout" }], recognised);
  const two = run(
    [
      { type: "item_scanned", outcome: added(CAM) },
      { type: "item_scanned", outcome: added(LENS) },
    ],
    scanning
  );

  it("starts by asking for the member barcode", () => {
    expect(initialStation.step).toBe("identify");
    expect(scanTarget(initialStation)).toBe("member");
    expect(isMidFlow(initialStation)).toBe(false);
  });

  it("recognising a member opens their screen and clears whatever was there", () => {
    const dirty: StationState = { ...two, unregistered: "X-1" };
    const next = stationReducer(dirty, { type: "member_recognized", member: member(), notice: { tone: "success", text: "Hi" } });
    expect(next.step).toBe("member");
    expect(next.staged).toEqual([]);
    expect(next.unregistered).toBeNull();
    expect(next.notice?.text).toBe("Hi");
    // Scans on this screen go nowhere: a choice has to be made first.
    expect(scanTarget(next)).toBeNull();
  });

  it("choosing a mode needs a member", () => {
    expect(stationReducer(initialStation, { type: "mode_chosen", mode: "return" })).toBe(initialStation);
    const hinted = stationReducer(recognised, { type: "notice", notice: { tone: "info", text: "Choose first" } });
    expect(stationReducer(hinted, { type: "mode_chosen", mode: "return" }).notice).toBeNull();
    expect(scanning.step).toBe("scan");
    expect(scanning.mode).toBe("checkout");
    expect(scanTarget(scanning)).toBe("item");
    expect(isMidFlow(scanning)).toBe(true);
  });

  it("lists items once, in scan order", () => {
    expect(two.staged.map((e) => e.id)).toEqual([1, 2]);
    const again = stationReducer(two, { type: "item_scanned", outcome: added(CAM) });
    expect(again).toBe(two);
    expect(two.scanNotice?.tone).toBe("success");
  });

  it("ignores item scans when no list is being built", () => {
    expect(stationReducer(recognised, { type: "item_scanned", outcome: added(CAM) })).toBe(recognised);
    expect(stationReducer(initialStation, { type: "item_scanned", outcome: added(CAM) })).toBe(initialStation);
    expect(stationReducer(scanning, { type: "item_scanned", outcome: { kind: "ignored" } })).toBe(scanning);
  });

  it("shows a refused scan next to the list without changing it", () => {
    const refused = stationReducer(two, {
      type: "item_scanned",
      outcome: { kind: "rejected", reason: "not_found", sound: "error", notice: { tone: "error", text: "No" } },
    });
    expect(refused.staged).toHaveLength(2);
    expect(refused.scanNotice).toEqual({ tone: "error", text: "No" });
  });

  it("a collision pauses scanning until it is answered", () => {
    const asked = stationReducer(scanning, { type: "item_scanned", outcome: { kind: "collision", equipment: TRIPOD, sound: "warning" } });
    expect(asked.collision?.equipment.id).toBe(4);
    expect(scanTarget(asked)).toBeNull();
    expect(isMidFlow(asked)).toBe(true);
    const answered = stationReducer(asked, { type: "collision_closed", notice: { tone: "info", text: "Scan ignored" } });
    expect(answered.collision).toBeNull();
    expect(answered.scanNotice?.text).toBe("Scan ignored");
    expect(scanTarget(answered)).toBe("item");
    // No message: the previous one stays.
    const quiet = stationReducer({ ...asked, scanNotice: { tone: "info", text: "kept" } }, { type: "collision_closed", notice: null });
    expect(quiet.scanNotice?.text).toBe("kept");
  });

  it("review needs at least one item, and still accepts scans", () => {
    expect(stationReducer(scanning, { type: "review" })).toBe(scanning);
    const review = stationReducer(two, { type: "review" });
    expect(review.step).toBe("review");
    expect(review.scanNotice).toBeNull();
    expect(scanTarget(review)).toBe("item");
    expect(stationReducer(review, { type: "item_scanned", outcome: added(MIC) }).staged).toHaveLength(3);
  });

  it("removing the last item on review goes back to scanning", () => {
    const review = stationReducer(two, { type: "review" });
    const one = stationReducer(review, { type: "item_removed", id: 1 });
    expect(one.step).toBe("review");
    const none = stationReducer(one, { type: "item_removed", id: 2 });
    expect(none.step).toBe("scan");
    expect(none.staged).toEqual([]);
    expect(stationReducer(two, { type: "item_removed", id: 999 })).toBe(two);
  });

  it("back goes review -> scan -> member, dropping the list at the second step", () => {
    const review = stationReducer(two, { type: "review" });
    const backToScan = stationReducer(review, { type: "back" });
    expect(backToScan.step).toBe("scan");
    expect(backToScan.staged).toHaveLength(2);
    const backToMember = stationReducer(backToScan, { type: "back" });
    expect(backToMember.step).toBe("member");
    expect(backToMember.mode).toBeNull();
    expect(backToMember.staged).toEqual([]);
    expect(stationReducer(backToMember, { type: "back" })).toBe(backToMember);
  });

  it("a failed batch keeps the list so it can be corrected and retried", () => {
    const review = stationReducer(two, { type: "review" });
    const failed = stationReducer(review, { type: "batch_failed", notice: { tone: "error", text: "409" } });
    expect(failed.step).toBe("review");
    expect(failed.staged).toHaveLength(2);
    expect(failed.scanNotice?.text).toBe("409");
  });

  it("a finished batch shows the receipt, then continues with the member or the next person", () => {
    const review = stationReducer(two, { type: "review" });
    const receipt = buildReceipt({ mode: "checkout", member: member(), items: two.staged, queued: false });
    const fresh = member({ activeCheckouts: [loan(CAM), loan(LENS)] });
    const done = stationReducer(review, { type: "batch_done", receipt, member: fresh });
    expect(done.step).toBe("done");
    expect(done.staged).toEqual([]);
    expect(done.mode).toBeNull();
    expect(done.receipt).toBe(receipt);
    expect(done.member?.activeCheckouts).toHaveLength(2);
    expect(scanTarget(done)).toBeNull();
    expect(isMidFlow(done)).toBe(false);

    const more = stationReducer(done, { type: "continue_member" });
    expect(more.step).toBe("member");
    expect(more.receipt).toBeNull();
    expect(more.member?.card.nfc_value).toBe("M-0003");

    expect(stationReducer(done, { type: "next_person" })).toBe(initialStation);
    expect(stationReducer(initialStation, { type: "continue_member" })).toBe(initialStation);
  });

  it("a batch result for another barcode does not replace the member on screen", () => {
    const review = stationReducer(two, { type: "review" });
    const receipt = buildReceipt({ mode: "checkout", member: member(), items: two.staged, queued: false });
    const other = member({ card: card("M-0099", "Guest Gia") });
    expect(stationReducer(review, { type: "batch_done", receipt, member: other }).member?.card.nfc_value).toBe("M-0003");
    expect(stationReducer(review, { type: "batch_done", receipt, member: null }).member?.card.nfc_value).toBe("M-0003");
  });

  it("a late refresh for someone who walked away is dropped", () => {
    const fresh = member({ activeCheckouts: [loan(CAM)] });
    expect(stationReducer(initialStation, { type: "member_refreshed", member: fresh })).toBe(initialStation);
    expect(stationReducer(recognised, { type: "member_refreshed", member: fresh }).member?.activeCheckouts).toHaveLength(1);
    const upper = member({ card: card("m-0003", "Mia Wong", 3), activeCheckouts: [loan(CAM)] });
    expect(stationReducer(recognised, { type: "member_refreshed", member: upper }).member?.activeCheckouts).toHaveLength(1);
    const stranger = member({ card: card("M-0099", "Guest Gia") });
    expect(stationReducer(recognised, { type: "member_refreshed", member: stranger })).toBe(recognised);
  });

  it("an unknown barcode opens registration and pauses scanning", () => {
    const unknown = stationReducer(initialStation, { type: "barcode_unknown", code: "X-77", notice: null });
    expect(unknown.unregistered).toBe("X-77");
    expect(scanTarget(unknown)).toBeNull();
    expect(isMidFlow(unknown)).toBe(true);
    const closed = stationReducer(unknown, { type: "register_closed" });
    expect(closed.unregistered).toBeNull();
    expect(scanTarget(closed)).toBe("member");
  });

  it("notices are set and cleared independently", () => {
    const a = stationReducer(scanning, { type: "notice", notice: { tone: "info", text: "A" } });
    const b = stationReducer(a, { type: "scan_notice", notice: { tone: "warning", text: "B" } });
    expect(b.notice?.text).toBe("A");
    expect(b.scanNotice?.text).toBe("B");
    expect(stationReducer(b, { type: "notice", notice: null }).scanNotice?.text).toBe("B");
  });
});

describe("member scans", () => {
  const cards = [card("M-0003", "Mia Wong", 3), card("CAM-01", "Camera Club")];

  it("ignores an empty scan and trims the rest", () => {
    expect(checkMemberScan("   ", ALL, cards)).toEqual({ kind: "empty" });
    expect(checkMemberScan("  M-0003 ", ALL, cards)).toEqual({ kind: "lookup", code: "M-0003" });
  });

  it("warns when an item was scanned instead of a member", () => {
    const check = checkMemberScan("lens-01", ALL, cards);
    expect(check.kind).toBe("equipment");
    if (check.kind !== "equipment") throw new Error("expected equipment");
    expect(check.equipment.id).toBe(2);
    expect(check.notice.tone).toBe("warning");
    expect(check.notice.text).toContain("Sony 24-70 lens");
  });

  it("a registered barcode wins over an item with the same code", () => {
    expect(checkMemberScan("cam-01", ALL, cards)).toEqual({ kind: "lookup", code: "cam-01" });
  });

  it("looks up anything else, known or not", () => {
    expect(checkMemberScan("NEW-1", ALL, cards)).toEqual({ kind: "lookup", code: "NEW-1" });
    // An item name is not an item barcode.
    expect(checkMemberScan("Tripod", ALL, cards)).toEqual({ kind: "lookup", code: "Tripod" });
  });

  it("suggests the next barcode number", () => {
    expect(nextBarcodeSuggestion([])).toBe("MEM-001");
    // Continues the series already in use, keeping its padding, and skips what is taken.
    expect(nextBarcodeSuggestion([card("M-0003", "Mia"), card("M-0099", "Gia")])).toBe("M-0100");
    expect(nextBarcodeSuggestion([card("MEM-001", "Mia"), card("mem-002", "Gia"), card("X1", "Old")])).toBe("mem-003");
    // No numbered barcode yet: start the default series.
    expect(nextBarcodeSuggestion([card("ABC", "Mia")])).toBe("MEM-001");
  });
});

describe("what a member has", () => {
  it("counts loans made with the barcode, on the name, or on the linked account", () => {
    const mia = member({ activeCheckouts: [loan(CAM)] });
    expect(memberHolds(mia, CAM)).toBe(true);
    expect(memberHolds(mia, TRIPOD)).toBe(true);
    expect(memberHolds(mia, LIGHT)).toBe(false);
    expect(memberHolds(mia, LENS)).toBe(false);
    // Linked account, different name on the loan.
    expect(memberHolds(mia, item(9, "Bag", null, out("M. Wong", 3)))).toBe(true);
    // Same name on a loan that is no longer out.
    expect(memberHolds(mia, item(9, "Bag", null, { checked_out_by_name: "Mia Wong" }))).toBe(false);
  });

  it("an unlinked barcode only matches by barcode or name", () => {
    const guest = member({ card: card("M-0099", "Guest Gia", null) });
    expect(memberHolds(guest, TRIPOD)).toBe(false);
    expect(memberHolds(guest, item(9, "Bag", null, out("Guest Gia")))).toBe(true);
    expect(memberHolds(guest, item(9, "Bag", null, out("Someone", null)))).toBe(false);
  });

  it("lists barcode loans first, then the rest, each once", () => {
    const tripodLoan = loan(TRIPOD);
    const mia = member({ activeCheckouts: [tripodLoan] });
    const bag = item(9, "Bag", null, out("Mia Wong", 3));
    const loans = memberLoans(mia, [...ALL, bag]);
    expect(loans.map((l) => l.equipmentId)).toEqual([4, 9]);
    expect(loans[0]).toMatchObject({ name: "Tripod", code: "TRI-01", notes: "Shoot", dueAt: "2026-12-23 08:00:00" });
    expect(loans[1]).toMatchObject({ name: "Bag", code: "EQ-9", notes: null, dueAt: "2026-12-21 10:00:00" });
    expect(memberLoans(member(), [CAM, LENS])).toEqual([]);
  });
});

describe("item scans", () => {
  const mia = member({ activeCheckouts: [loan(CASE)] });
  const ctx = (mode: "checkout" | "return", staged: Equipment[] = []) => ({ equipment: ALL, member: mia, mode, staged });

  it("ignores an empty scan", () => {
    expect(decideItemScan("  ", undefined, ctx("checkout"))).toEqual({ kind: "ignored" });
  });

  it("refuses a code nothing matches, in so many words", () => {
    const outcome = decideItemScan("NOPE-1", undefined, ctx("checkout"));
    expect(outcome).toMatchObject({ kind: "rejected", reason: "not_found", sound: "error" });
    if (outcome.kind === "rejected") expect(outcome.notice.text).toBe('No equipment matches "NOPE-1".');
  });

  it("finds items by serial, label, name and id", () => {
    for (const code of ["cam-01", "EQ-1", "sony a7 iv", "1"]) {
      expect(decideItemScan(code, undefined, ctx("checkout"))).toMatchObject({ kind: "added", equipment: { id: 1 }, sound: "scan" });
    }
    expect(decideItemScan("EQ-3", undefined, ctx("checkout"))).toMatchObject({ kind: "added", equipment: { id: 3 } });
  });

  it("a picked suggestion needs no code", () => {
    expect(decideItemScan("", LENS, ctx("checkout"))).toMatchObject({ kind: "added", equipment: { id: 2 } });
  });

  it("lists an item once", () => {
    expect(decideItemScan("CAM-01", undefined, ctx("checkout", [CAM]))).toMatchObject({ kind: "rejected", reason: "duplicate", sound: "warning" });
    expect(decideItemScan("CASE-01", undefined, ctx("return", [CASE]))).toMatchObject({ kind: "rejected", reason: "duplicate" });
  });

  it("check out: only what is available", () => {
    const taken = decideItemScan("LED-01", undefined, ctx("checkout"));
    expect(taken).toMatchObject({ kind: "rejected", reason: "unavailable", sound: "error" });
    if (taken.kind === "rejected") expect(taken.notice.text).toContain("status: Checked Out");
    expect(decideItemScan("CAM-99", undefined, ctx("checkout"))).toMatchObject({ kind: "rejected", reason: "unavailable" });
  });

  it("check out: something the member already has asks whether to return it", () => {
    const byCard = decideItemScan("CASE-01", undefined, ctx("checkout"));
    expect(byCard).toMatchObject({ kind: "collision", equipment: { id: 6 }, sound: "warning" });
    if (byCard.kind === "collision") expect(byCard.checkoutItem?.equipment_id).toBe(6);
    const byAccount = decideItemScan("TRI-01", undefined, ctx("checkout"));
    expect(byAccount.kind).toBe("collision");
    if (byAccount.kind === "collision") expect(byAccount.checkoutItem).toBeUndefined();
  });

  it("return: only what the member has", () => {
    expect(decideItemScan("CASE-01", undefined, ctx("return"))).toMatchObject({ kind: "added", equipment: { id: 6 } });
    expect(decideItemScan("TRI-01", undefined, ctx("return"))).toMatchObject({ kind: "added", equipment: { id: 4 } });
    const others = decideItemScan("LED-01", undefined, ctx("return"));
    expect(others).toMatchObject({ kind: "rejected", reason: "not_with_member", sound: "warning" });
    if (others.kind === "rejected") {
      expect(others.notice.text).toBe('"LED light" is not checked out to Mia Wong. It is checked out to Ben Koh.');
    }
    const onShelf = decideItemScan("CAM-01", undefined, ctx("return"));
    if (onShelf.kind !== "rejected") throw new Error("expected a refusal");
    expect(onShelf.notice.text).toBe('"Sony A7 IV" is not checked out to Mia Wong.');
  });
});

describe("suggestions", () => {
  const none = new Set<number>();
  const base = { equipment: ALL, mode: "checkout" as const, held: none, staged: none };
  const ids = (query: string, ctx: typeof base | (Omit<typeof base, "mode"> & { mode: "return" }) = base, limit?: number) =>
    createEquipmentSuggester(ctx)(query, limit).map((match) => match.item.id);

  it("returns nothing for an empty query or no match", () => {
    expect(ids("  ")).toEqual([]);
    expect(ids("zzzz")).toEqual([]);
  });

  it("finds items by label code, name, tag and exact item number", () => {
    // Exact label code first, whatever else contains it.
    expect(ids("cam-01")[0]).toBe(1);
    expect(ids("CAM01")[0]).toBe(1); // dashes and case do not matter
    // Names starting with the text.
    expect(ids("sony").sort()).toEqual([1, 2]);
    // A tag.
    expect(ids("audio")).toEqual([3]);
    // Text inside a name.
    expect(ids("mic")).toEqual([3]);
    // The bare item number and its EQ- label count only when typed exactly.
    expect(ids("5")[0]).toBe(5);
    expect(ids("EQ-3")[0]).toBe(3);
  });

  it("forgives a typo in a longer word, not in a short one", () => {
    expect(ids("tirpod")).toEqual([4]);
    expect(ids("tripdo")).toEqual([4]);
    expect(ids("trx")).toEqual([]);
  });

  it("lifts what can be acted on and sinks what is already listed", () => {
    expect(isActionable(CAM, base)).toBe(true);
    expect(isActionable(BROKEN, base)).toBe(false);
    expect(isActionable(CAM, { ...base, staged: new Set([1]) })).toBe(false);
    expect(isActionable(TRIPOD, { mode: "return", held: new Set([4]), staged: none })).toBe(true);
    expect(isActionable(CAM, { mode: "return", held: new Set([4]), staged: none })).toBe(false);
    // Check out: the available camera before the one in repairs, both labelled CAM-.
    expect(ids("cam-").slice(0, 2)).toEqual([1, 7]);
    // Return mode: the held item first even though both labels start with "cam".
    expect(ids("cam-", { ...base, mode: "return", held: new Set([7]) })[0]).toBe(7);
    // Check out: a staged item drops below an equal match.
    expect(ids("sony", { ...base, staged: new Set([1]) })).toEqual([2, 1]);
    expect(ids("sony", { ...base, staged: new Set([2]) })).toEqual([1, 2]);
  });

  it("breaks ties by name, in number order, and respects the limit", () => {
    const many = Array.from({ length: 20 }, (_, i) => item(100 + i, `Cable ${String(20 - i).padStart(2, "0")}`, null));
    const suggest = createEquipmentSuggester({ ...base, equipment: many });
    const result = suggest("cable");
    expect(result).toHaveLength(12);
    expect(result[0].name).toBe("Cable 01");
    expect(result[1].name).toBe("Cable 02");
    expect(suggest("cable", 3)).toHaveLength(3);
    // The matched characters are reported for emphasis.
    expect(result[0].nameRanges).toEqual([[0, 4]]);
  });

  it("marks each suggestion", () => {
    const held = new Set([4]);
    expect(suggestionMark(CAM, { mode: "checkout", held, staged: new Set([1]) })).toBe("staged");
    expect(suggestionMark(TRIPOD, { mode: "checkout", held, staged: none })).toBe("return_instead");
    expect(suggestionMark(CAM, { mode: "checkout", held, staged: none })).toBe("status");
    expect(suggestionMark(TRIPOD, { mode: "return", held, staged: none })).toBe("with_member");
    expect(suggestionMark(CAM, { mode: "return", held, staged: none })).toBe("not_with_member");
  });

});

describe("wording", () => {
  it("describes batches", () => {
    expect(batchDescription("checkout", 1, "Mia Wong")).toBe("Check out 1 item to Mia Wong");
    expect(batchDescription("return", 3, "Mia Wong")).toBe("Return 3 items from Mia Wong");
    expect(batchDoneText("checkout", 2, "Mia Wong")).toBe("Checked out 2 items to Mia Wong");
    expect(batchDoneText("return", 1, "Mia Wong")).toBe("Returned 1 item from Mia Wong");
  });

  it("labels queue entries", () => {
    expect(queueTypeLabel("checkout")).toBe("Check out");
    expect(queueTypeLabel("return")).toBe("Return");
    expect(queueTypeLabel("register_card")).toBe("Register barcode");
  });

  it("passes the server's words on, and says nothing was saved for a server fault", () => {
    expect(failureText("Check-out refused", '"Tripod" is already checked out.', 409)).toBe(
      'Check-out refused: "Tripod" is already checked out.'
    );
    expect(failureText("Check-out failed", "Internal error", 500)).toBe(
      "Check-out failed: Internal error Nothing was saved. Try again."
    );
  });
});

describe("receipts", () => {
  it("carries each item's due date and the earliest one", () => {
    const receipt = buildReceipt({
      mode: "checkout",
      member: member(),
      items: [CAM, MIC],
      checkouts: [
        { equipment_id: 3, expected_return_at: "2026-12-25 09:00:00" },
        { equipment_id: 1, expected_return_at: "2026-12-26 09:00:00" },
      ],
      queued: false,
    });
    expect(receipt).toMatchObject({ mode: "checkout", memberName: "Mia Wong", nfcValue: "M-0003", queued: false, reversal: false });
    expect(receipt.items).toEqual([
      { id: 1, name: "Sony A7 IV", code: "CAM-01", dueAt: "2026-12-26 09:00:00" },
      { id: 3, name: "Rode mic", code: "EQ-3", dueAt: "2026-12-25 09:00:00" },
    ]);
    expect(receipt.dueAt).toBe("2026-12-25 09:00:00");
  });

  it("has no due date for a return, a queued batch or a loan without one", () => {
    const returned = buildReceipt({
      mode: "return",
      member: member(),
      items: [CAM],
      checkouts: [{ equipment_id: 1, expected_return_at: "2026-12-26 09:00:00" }],
      queued: false,
      reversal: true,
    });
    expect(returned.dueAt).toBeNull();
    expect(returned.items[0].dueAt).toBeNull();
    expect(returned.reversal).toBe(true);

    const queued = buildReceipt({ mode: "checkout", member: member(), items: [CAM], queued: true });
    expect(queued).toMatchObject({ queued: true, dueAt: null });

    const open = buildReceipt({
      mode: "checkout",
      member: member(),
      items: [CAM],
      checkouts: [{ equipment_id: 1, expected_return_at: null }],
      queued: false,
    });
    expect(open.dueAt).toBeNull();
  });
});

describe("sync results", () => {
  const refusal: RejectedAction = {
    id: "a1",
    type: "checkout",
    description: "Check out 1 item to Mia Wong",
    queuedAt: 1,
    rejectedAt: 2,
    httpStatus: 409,
    reason: "Already checked out",
  };
  const result = (over: Partial<SyncResult>): SyncResult => ({
    success: 0,
    failed: 0,
    rejected: [],
    stoppedReason: null,
    remaining: 0,
    ...over,
  });

  it("says nothing when nothing happened", () => {
    expect(describeSync(result({}), "auto")).toEqual({ notice: null, sound: null, refresh: false });
    expect(describeSync(result({}), "manual")).toEqual({ notice: null, sound: null, refresh: false });
  });

  it("reports what was synced", () => {
    expect(describeSync(result({ success: 1 }), "auto")).toEqual({
      notice: { tone: "success", text: "Synced 1 saved action." },
      sound: "success",
      refresh: true,
    });
    expect(describeSync(result({ success: 3 }), "manual").notice?.text).toBe("Synced 3 saved actions.");
  });

  it("warns about refusals", () => {
    const mixed = describeSync(result({ success: 2, rejected: [refusal] }), "auto");
    expect(mixed.sound).toBe("error");
    expect(mixed.refresh).toBe(true);
    expect(mixed.notice).toEqual({
      tone: "warning",
      text: "Synced 2 saved actions. 1 was refused by the server. See the list on screen.",
    });
    const only = describeSync(result({ rejected: [refusal, { ...refusal, id: "a2" }] }), "auto");
    expect(only.notice?.text).toBe("Sync finished. 2 were refused by the server. See the list on screen.");
  });

  it("asks to sign in again when the session ended", () => {
    const outcome = describeSync(result({ stoppedReason: "auth", stopMessage: "Unauthorized", remaining: 2 }), "auto");
    expect(outcome.notice?.tone).toBe("error");
    expect(outcome.notice?.text).toBe(
      "You are signed out or not allowed to sync (Unauthorized). Sign in again: 2 actions are still saved on this device."
    );
    expect(outcome.refresh).toBe(false);
  });

  it("keeps quiet about a background run that only hit a server or network problem", () => {
    const server = result({ stoppedReason: "server", stopMessage: "HTTP 503", remaining: 1, failed: 1 });
    expect(describeSync(server, "auto").notice).toBeNull();
    expect(describeSync(server, "manual").notice).toEqual({
      tone: "warning",
      text: "The server had a problem (HTTP 503). 1 action is still saved on this device and will be retried automatically.",
    });
    expect(describeSync(server, "before-action").notice?.tone).toBe("warning");

    for (const stoppedReason of ["offline", "network"] as const) {
      const offline = result({ stoppedReason, remaining: 3 });
      expect(describeSync(offline, "auto").notice).toBeNull();
      expect(describeSync(offline, "manual").notice?.text).toBe(
        "No connection (offline). 3 actions are still saved on this device and will sync when the connection is back."
      );
    }
  });

  it("does speak up on a background run that got part of the way", () => {
    const partial = describeSync(result({ success: 1, stoppedReason: "network", stopMessage: "Failed to fetch", remaining: 1 }), "auto");
    expect(partial.notice?.text).toBe(
      "Synced 1 saved action. No connection (Failed to fetch). 1 action is still saved on this device and will sync when the connection is back."
    );
    expect(partial.refresh).toBe(true);
  });

  it("mentions another running sync only when someone asked", () => {
    const busy = result({ stoppedReason: "busy", remaining: 1 });
    expect(describeSync(busy, "auto").notice).toBeNull();
    expect(describeSync(busy, "before-action").notice).toBeNull();
    expect(describeSync(busy, "manual").notice?.tone).toBe("info");
  });
});

describe("registering a barcode", () => {
  const valid = { nfc_value: " MEM-004 ", member_name: " Jo Lim ", notes: "  " };

  it("needs a barcode and a name", () => {
    expect(RegisterFormSchema.safeParse(valid).success).toBe(true);
    const missing = RegisterFormSchema.safeParse({ nfc_value: " ", member_name: "", notes: "" });
    expect(missing.success).toBe(false);
    if (!missing.success) {
      expect(missing.error.issues.map((i) => i.message)).toEqual(["Scan or type the barcode", "Enter the member's name"]);
    }
    expect(RegisterFormSchema.safeParse({ ...valid, member_name: "x".repeat(101) }).success).toBe(false);
    expect(RegisterFormSchema.safeParse({ ...valid, notes: "x".repeat(501) }).success).toBe(false);
  });

  it("sends trimmed values and leaves out empty notes and no link", () => {
    expect(buildRegisterInput(valid, NO_LINK)).toEqual({ nfcValue: "MEM-004", memberName: "Jo Lim", notes: undefined });
    expect(buildRegisterInput({ ...valid, notes: " Video team " }, NO_LINK).notes).toBe("Video team");
    expect("linkUserId" in buildRegisterInput(valid, NO_LINK)).toBe(false);
  });

  it("links to an account only for a real account id", () => {
    expect(buildRegisterInput(valid, "3").linkUserId).toBe(3);
    expect("linkUserId" in buildRegisterInput(valid, "abc")).toBe(false);
    expect("linkUserId" in buildRegisterInput(valid, "0")).toBe(false);
    expect("linkUserId" in buildRegisterInput(valid, "1.5")).toBe(false);
  });

  it("offers no account first, then members by name", () => {
    const options = linkOptions([
      { id: 4, name: "Ben Koh", email: "ben@club.test" },
      { id: 2, name: "Ada Lim" },
      { id: 9, name: "" },
    ]);
    expect(options.map((o) => o.value)).toEqual([NO_LINK, "2", "4"]);
    expect(options[1].label).toBe("Ada Lim");
    expect(options[2].label).toBe("Ben Koh (ben@club.test)");
    expect(linkOptions([])).toHaveLength(1);
  });
});
