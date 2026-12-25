/**
 * The check-out station as plain data and pure functions: which screen it is on, what a scan
 * means, what to say about it. Moved out of the old NFCStationClient so the rules can be
 * tested without a browser. The hooks in this folder add the server calls, the offline queue
 * and the sounds around it.
 *
 * Screens: identify (whose barcode?) -> member (check out or return?) -> scan (build the
 * list) -> review (confirm) -> done (what happened, undo, next person).
 */
import { equipmentEntries } from "@/lib/client/codes/equipment";
import { createCodeSearch, type CodeMatch } from "@/lib/client/codes/search";
import { nextFreeCode } from "@/lib/client/codes/series";
import { equipmentLabelCode, findEquipmentByCode } from "@/lib/equipment-code";
import type { QueuedActionType, SyncResult } from "@/lib/offlineSync";
import type { Checkout, Equipment, NFCCard, NFCCheckoutItem, NFCMemberData } from "@/lib/types";

export type StationStep = "identify" | "member" | "scan" | "review" | "done";
export type StationMode = "checkout" | "return";
export type NoticeTone = "info" | "success" | "warning" | "error";
export type StationSound = "success" | "warning" | "error" | "scan" | "return";
export type SyncTrigger = "auto" | "manual" | "before-action";

export interface Notice {
  tone: NoticeTone;
  text: string;
}

export interface ReceiptItem {
  id: number;
  name: string;
  code: string;
  /** When this item is due back (check-outs only; unknown until an offline action has synced). */
  dueAt: string | null;
}

/** What the "done" screen shows after a batch went through (or was saved for later). */
export interface Receipt {
  mode: StationMode;
  memberName: string;
  nfcValue: string;
  items: ReceiptItem[];
  /** Earliest due date among the items, when the server gave one. */
  dueAt: string | null;
  /** Saved on this device, not yet on the server. */
  queued: boolean;
  /** This receipt is itself the reversal of the previous one, so it offers no further undo. */
  reversal: boolean;
}

export interface Collision {
  equipment: Equipment;
  checkoutItem?: NFCCheckoutItem;
}

export interface StationState {
  step: StationStep;
  member: NFCMemberData | null;
  mode: StationMode | null;
  /** Items scanned so far, in scan order. */
  staged: Equipment[];
  /** Message for the whole station (recognised member, sync result, connection lost…). */
  notice: Notice | null;
  /** Result of the latest item scan, shown next to the list. */
  scanNotice: Notice | null;
  /** Scanned for check-out, but this member already has it: offer to return it instead. */
  collision: Collision | null;
  /** A barcode nobody is registered under yet; the register dialog is open for it. */
  unregistered: string | null;
  receipt: Receipt | null;
}

export const initialStation: StationState = {
  step: "identify",
  member: null,
  mode: null,
  staged: [],
  notice: null,
  scanNotice: null,
  collision: null,
  unregistered: null,
  receipt: null,
};

export type ItemScanOutcome =
  | { kind: "ignored" }
  | { kind: "added"; equipment: Equipment; notice: Notice; sound: StationSound }
  | { kind: "collision"; equipment: Equipment; checkoutItem?: NFCCheckoutItem; sound: StationSound }
  | {
      kind: "rejected";
      reason: "not_found" | "duplicate" | "unavailable" | "not_with_member";
      notice: Notice;
      sound: StationSound;
    };

export type StationEvent =
  | { type: "notice"; notice: Notice | null }
  | { type: "scan_notice"; notice: Notice | null }
  | { type: "member_recognized"; member: NFCMemberData; notice: Notice | null }
  | { type: "member_refreshed"; member: NFCMemberData }
  | { type: "barcode_unknown"; code: string; notice: Notice | null }
  | { type: "register_closed" }
  | { type: "mode_chosen"; mode: StationMode }
  | { type: "item_scanned"; outcome: ItemScanOutcome }
  | { type: "item_removed"; id: number }
  | { type: "collision_closed"; notice: Notice | null }
  | { type: "review" }
  | { type: "back" }
  | { type: "batch_failed"; notice: Notice }
  | { type: "batch_done"; receipt: Receipt; member: NFCMemberData | null }
  | { type: "continue_member" }
  | { type: "next_person" };

function sameCard(a: NFCMemberData | null, b: NFCMemberData): boolean {
  return !!a && a.card.nfc_value.toLowerCase() === b.card.nfc_value.toLowerCase();
}

export function stationReducer(state: StationState, event: StationEvent): StationState {
  switch (event.type) {
    case "notice":
      return { ...state, notice: event.notice };
    case "scan_notice":
      return { ...state, scanNotice: event.notice };
    case "member_recognized":
      return { ...initialStation, step: "member", member: event.member, notice: event.notice };
    case "member_refreshed":
      // A late answer for someone who has already walked away must not bring them back.
      return sameCard(state.member, event.member) ? { ...state, member: event.member } : state;
    case "barcode_unknown":
      return { ...state, unregistered: event.code, notice: event.notice };
    case "register_closed":
      return { ...state, unregistered: null };
    case "mode_chosen":
      if (!state.member) return state;
      // The station message belonged to the previous screen ("choose first…", "recognised offline…").
      return {
        ...state,
        step: "scan",
        mode: event.mode,
        staged: [],
        notice: null,
        scanNotice: null,
        collision: null,
        receipt: null,
      };
    case "item_scanned": {
      if (!state.member || !state.mode || (state.step !== "scan" && state.step !== "review")) return state;
      const outcome = event.outcome;
      if (outcome.kind === "ignored") return state;
      if (outcome.kind === "added") {
        if (state.staged.some((e) => e.id === outcome.equipment.id)) return state;
        return { ...state, staged: [...state.staged, outcome.equipment], scanNotice: outcome.notice };
      }
      if (outcome.kind === "collision") {
        return { ...state, collision: { equipment: outcome.equipment, checkoutItem: outcome.checkoutItem } };
      }
      return { ...state, scanNotice: outcome.notice };
    }
    case "item_removed": {
      const staged = state.staged.filter((e) => e.id !== event.id);
      if (staged.length === state.staged.length) return state;
      // Nothing left to confirm: back to scanning.
      const step = state.step === "review" && staged.length === 0 ? "scan" : state.step;
      return { ...state, staged, step };
    }
    case "collision_closed":
      return { ...state, collision: null, scanNotice: event.notice ?? state.scanNotice };
    case "review":
      if (state.step !== "scan" || state.staged.length === 0) return state;
      return { ...state, step: "review", scanNotice: null };
    case "back":
      if (state.step === "review") return { ...state, step: "scan", scanNotice: null };
      if (state.step === "scan") {
        return { ...state, step: "member", mode: null, staged: [], scanNotice: null, collision: null };
      }
      return state;
    case "batch_failed":
      return { ...state, scanNotice: event.notice };
    case "batch_done":
      return {
        ...state,
        step: "done",
        member: event.member && sameCard(state.member, event.member) ? event.member : state.member,
        mode: null,
        staged: [],
        scanNotice: null,
        collision: null,
        notice: null,
        receipt: event.receipt,
      };
    case "continue_member":
      if (!state.member) return state;
      return { ...state, step: "member", mode: null, staged: [], notice: null, scanNotice: null, receipt: null };
    case "next_person":
      return initialStation;
  }
}

/** Where a scanner burst (or a camera read) should go on the current screen. */
export function scanTarget(state: StationState): "member" | "item" | null {
  if (state.unregistered !== null || state.collision !== null) return null;
  if (state.step === "identify") return "member";
  if (state.step === "scan" || state.step === "review") return "item";
  return null;
}

/** An automatic background sync never interrupts someone in the middle of a list or a dialog. */
export function isMidFlow(state: StationState): boolean {
  return state.step === "scan" || state.step === "review" || state.unregistered !== null || state.collision !== null;
}

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

export type MemberScanCheck =
  | { kind: "empty" }
  /** The code is an item's serial number and nobody's barcode: probably the wrong thing was scanned. */
  | { kind: "equipment"; equipment: Equipment; notice: Notice }
  | { kind: "lookup"; code: string };

export function checkMemberScan(
  rawCode: string,
  equipment: readonly Equipment[],
  cards: readonly NFCCard[]
): MemberScanCheck {
  const code = rawCode.trim();
  if (!code) return { kind: "empty" };
  const lower = code.toLowerCase();
  const item = equipment.find((e) => !!e.serial_number && e.serial_number.toLowerCase() === lower);
  if (item && !cards.some((c) => c.nfc_value.toLowerCase() === lower)) {
    return {
      kind: "equipment",
      equipment: item,
      notice: {
        tone: "warning",
        text: `"${item.name}" (${code}) is an equipment barcode. Scan the member's barcode first, then the items.`,
      },
    };
  }
  return { kind: "lookup", code };
}

/**
 * The barcode offered when someone registers a new member without scanning one: the next free
 * number of the series the club already uses ("M-0003" → "M-0004"), or "MEM-001" to start one.
 */
export function nextBarcodeSuggestion(cards: readonly NFCCard[]): string {
  return nextFreeCode(cards.map((card) => card.nfc_value))?.code ?? "MEM-001";
}

/**
 * Does this member have the item? Yes when it was checked out with their barcode, under their
 * name, or under the account their barcode is linked to: the same rule the server applies
 * when a barcode returns a loan (app/api/nfc/return).
 */
export function memberHolds(
  member: NFCMemberData,
  equipment: Pick<Equipment, "id" | "status" | "checked_out_by_name"> & { checked_out_by?: number | null }
): boolean {
  if (member.activeCheckouts.some((c) => c.equipment_id === equipment.id)) return true;
  if (equipment.status !== "Checked Out") return false;
  if (equipment.checked_out_by_name && equipment.checked_out_by_name === member.card.member_name) return true;
  return (
    member.card.user_id != null && equipment.checked_out_by != null && equipment.checked_out_by === member.card.user_id
  );
}

export interface MemberLoan {
  equipmentId: number;
  name: string;
  code: string;
  location: string;
  since: string | null;
  dueAt: string | null;
  notes: string | null;
}

/** Everything the member has out: loans made with the barcode first, then those on their name or account. */
export function memberLoans(member: NFCMemberData, equipment: readonly Equipment[]): MemberLoan[] {
  const loans: MemberLoan[] = member.activeCheckouts.map((c) => ({
    equipmentId: c.equipment_id,
    name: c.equipment_name,
    code: equipmentLabelCode({ id: c.equipment_id, serial_number: c.equipment_serial_number }),
    location: c.equipment_location,
    since: c.checked_out_at,
    dueAt: c.expected_return_at,
    notes: c.notes,
  }));
  const listed = new Set(loans.map((l) => l.equipmentId));
  for (const item of equipment) {
    if (listed.has(item.id) || !memberHolds(member, item)) continue;
    loans.push({
      equipmentId: item.id,
      name: item.name,
      code: equipmentLabelCode(item),
      location: item.location,
      since: item.checked_out_at,
      dueAt: item.expected_return_at,
      notes: null,
    });
  }
  return loans;
}

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

export interface ItemScanContext {
  equipment: readonly Equipment[];
  member: NFCMemberData;
  mode: StationMode;
  staged: readonly Equipment[];
}

/**
 * What one scanned (or picked) item does to the list.
 * Check-out: only available items; one this member already has asks "return it instead?".
 * Return: only items this member has. Either way an item is listed once.
 */
export function decideItemScan(rawCode: string, picked: Equipment | undefined, ctx: ItemScanContext): ItemScanOutcome {
  const code = rawCode.trim();
  if (!code && !picked) return { kind: "ignored" };

  const equipment = picked ?? findEquipmentByCode(ctx.equipment, code);
  if (!equipment) {
    return {
      kind: "rejected",
      reason: "not_found",
      sound: "error",
      notice: { tone: "error", text: `No equipment matches "${code}".` },
    };
  }
  if (ctx.staged.some((e) => e.id === equipment.id)) {
    return {
      kind: "rejected",
      reason: "duplicate",
      sound: "warning",
      notice: { tone: "warning", text: `"${equipment.name}" is already in the list.` },
    };
  }

  const withMember = memberHolds(ctx.member, equipment);
  if (ctx.mode === "checkout") {
    if (withMember) {
      return {
        kind: "collision",
        equipment,
        checkoutItem: ctx.member.activeCheckouts.find((c) => c.equipment_id === equipment.id),
        sound: "warning",
      };
    }
    if (equipment.status !== "Available") {
      return {
        kind: "rejected",
        reason: "unavailable",
        sound: "error",
        notice: {
          tone: "error",
          text: `"${equipment.name}" cannot be checked out right now (status: ${equipment.status}).`,
        },
      };
    }
    return {
      kind: "added",
      equipment,
      sound: "scan",
      notice: { tone: "success", text: `Added "${equipment.name}" to check out.` },
    };
  }

  if (!withMember) {
    const holder =
      equipment.status === "Checked Out" && equipment.checked_out_by_name
        ? ` It is checked out to ${equipment.checked_out_by_name}.`
        : "";
    return {
      kind: "rejected",
      reason: "not_with_member",
      sound: "warning",
      notice: {
        tone: "warning",
        text: `"${equipment.name}" is not checked out to ${ctx.member.card.member_name}.${holder}`,
      },
    };
  }
  return {
    kind: "added",
    equipment,
    sound: "scan",
    notice: { tone: "success", text: `Added "${equipment.name}" to return.` },
  };
}

export interface SuggestContext {
  equipment: readonly Equipment[];
  mode: StationMode;
  /** Ids of items the member has. */
  held: ReadonlySet<number>;
  /** Ids of items already in the list. */
  staged: ReadonlySet<number>;
}

/** Can this item be acted on right now? Others are still suggested, below equally good matches. */
export function isActionable(item: Equipment, ctx: Pick<SuggestContext, "mode" | "held" | "staged">): boolean {
  if (ctx.staged.has(item.id)) return false;
  const isHeld = ctx.held.has(item.id);
  return ctx.mode === "return" ? isHeld : item.status === "Available" && !isHeld;
}

/**
 * The item suggestions of the station: matched and ranked by the shared code search (label
 * code, name, tags; typos forgiven), with items that can be acted on in this mode ahead of
 * equally good matches. Build it once per list; the returned function answers each keystroke.
 */
export function createEquipmentSuggester(ctx: SuggestContext): (query: string, limit?: number) => CodeMatch<Equipment>[] {
  const search = createCodeSearch(equipmentEntries(ctx.equipment, (item) => !isActionable(item, ctx)));
  return (query, limit = 12) => search(query, limit);
}

export type SuggestionMark = "staged" | "with_member" | "not_with_member" | "return_instead" | "status";

/** The marker a suggestion carries; "status" means: show the item's own status. */
export function suggestionMark(
  item: Equipment,
  ctx: Pick<SuggestContext, "mode" | "held" | "staged">
): SuggestionMark {
  if (ctx.staged.has(item.id)) return "staged";
  const isHeld = ctx.held.has(item.id);
  if (ctx.mode === "return") return isHeld ? "with_member" : "not_with_member";
  return isHeld ? "return_instead" : "status";
}

// ---------------------------------------------------------------------------
// Wording
// ---------------------------------------------------------------------------

function items(count: number): string {
  return `${count} ${count === 1 ? "item" : "items"}`;
}

/** How a queued (offline) batch is described in the queue and in a refusal. */
export function batchDescription(mode: StationMode, count: number, memberName: string): string {
  return mode === "checkout" ? `Check out ${items(count)} to ${memberName}` : `Return ${items(count)} from ${memberName}`;
}

export function batchDoneText(mode: StationMode, count: number, memberName: string): string {
  return mode === "checkout" ? `Checked out ${items(count)} to ${memberName}` : `Returned ${items(count)} from ${memberName}`;
}

export function queueTypeLabel(type: QueuedActionType): string {
  if (type === "checkout") return "Check out";
  if (type === "return") return "Return";
  return "Register barcode";
}

/** A server refusal shown to the operator; 5xx adds that nothing was saved (it is safe to retry). */
export function failureText(what: string, message: string, status: number): string {
  return `${what}: ${message}${status >= 500 ? " Nothing was saved. Try again." : ""}`;
}

/**
 * The receipt for a finished batch. `checkouts` is what the server returned (absent when the
 * batch was only saved on this device), matched to the items by equipment id.
 */
export function buildReceipt(params: {
  mode: StationMode;
  member: NFCMemberData;
  items: readonly Equipment[];
  checkouts?: readonly Pick<Checkout, "equipment_id" | "expected_return_at">[] | null;
  queued: boolean;
  reversal?: boolean;
}): Receipt {
  const due = new Map<number, string | null>();
  for (const c of params.checkouts ?? []) due.set(c.equipment_id, c.expected_return_at ?? null);
  const receiptItems: ReceiptItem[] = params.items.map((item) => ({
    id: item.id,
    name: item.name,
    code: equipmentLabelCode(item),
    dueAt: params.mode === "checkout" ? (due.get(item.id) ?? null) : null,
  }));
  const dueDates = receiptItems
    .map((i) => i.dueAt)
    .filter((d): d is string => !!d)
    .sort((a, b) => Date.parse(a) - Date.parse(b));
  return {
    mode: params.mode,
    memberName: params.member.card.member_name,
    nfcValue: params.member.card.nfc_value,
    items: receiptItems,
    dueAt: dueDates[0] ?? null,
    queued: params.queued,
    reversal: params.reversal ?? false,
  };
}

export interface SyncOutcome {
  notice: Notice | null;
  sound: StationSound | null;
  /** The server changed: reload the equipment, the barcodes and the member on screen. */
  refresh: boolean;
}

/**
 * What to tell the operator after a sync run. Background ("auto") runs stay quiet unless
 * something actually changed, so a flaky connection does not flash a warning every 45 seconds.
 */
export function describeSync(result: SyncResult, trigger: SyncTrigger): SyncOutcome {
  const refused = result.rejected.length;
  const changed = result.success > 0 || refused > 0;
  const sound: StationSound | null = refused > 0 ? "error" : result.success > 0 ? "success" : null;

  const synced = result.success > 0 ? `Synced ${result.success} saved ${result.success === 1 ? "action" : "actions"}.` : "";
  const refusedNote =
    refused > 0 ? ` ${refused} ${refused === 1 ? "was" : "were"} refused by the server. See the list on screen.` : "";
  const kept = `${result.remaining} ${result.remaining === 1 ? "action is" : "actions are"} still saved on this device`;
  const join = (...parts: string[]) => parts.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();

  let notice: Notice | null = null;
  switch (result.stoppedReason) {
    case null:
      if (changed) {
        notice = { tone: refused > 0 ? "warning" : "success", text: join(synced || "Sync finished.", refusedNote) };
      }
      break;
    case "auth":
      notice = {
        tone: "error",
        text: join(
          synced,
          `You are signed out or not allowed to sync (${result.stopMessage ?? "sign-in required"}).`,
          `Sign in again: ${kept}.`,
          refusedNote
        ),
      };
      break;
    case "server":
      if (trigger !== "auto" || changed) {
        notice = {
          tone: "warning",
          text: join(
            synced,
            `The server had a problem (${result.stopMessage ?? "unknown error"}).`,
            `${kept} and will be retried automatically.`,
            refusedNote
          ),
        };
      }
      break;
    case "offline":
    case "network":
      if (trigger !== "auto" || changed) {
        notice = {
          tone: "warning",
          text: join(
            synced,
            `No connection (${result.stopMessage ?? "offline"}).`,
            `${kept} and will sync when the connection is back.`,
            refusedNote
          ),
        };
      }
      break;
    case "busy":
      if (trigger === "manual") {
        notice = { tone: "info", text: "A sync is already running, possibly in another window. Give it a moment." };
      }
      break;
  }
  return { notice, sound, refresh: changed };
}
