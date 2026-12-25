/**
 * What the item page shows and offers: which actions fit the item's state and the person
 * looking at it, and the item's history (loans and events in one list). Pure functions.
 *
 * Who may do what is unchanged from the previous equipment modal:
 *  - check out: verified members and admins, when the item is Available;
 *  - return: admins, or the member the loan belongs to (other members may ask; the server refuses);
 *  - hand over: an admin, for a loan under their own account that was not made at the barcode station;
 *  - edit: admins everything, verified members the description; delete: admins;
 *  - label and shelf location: everyone.
 */
import { parseDbDate, parseDueDate } from "@/lib/timezone";
import type { Checkout, EquipmentDetail, EventEquipmentLog, Role } from "@/lib/types";

export type ItemActionId =
  | "checkout"
  | "return"
  | "handover"
  | "edit"
  | "edit-description"
  | "label"
  | "shelf"
  | "delete";

export interface ItemViewer {
  id: number;
  role: Role;
}

export interface ItemActions {
  /** The one button in the header, or null when nothing fits. */
  primary: ItemActionId | null;
  /** Everything else, in menu order. */
  secondary: ItemActionId[];
}

const isAdmin = (role: Role) => role === "admin" || role === "developer";
const isMember = (role: Role) => role !== "viewer";

/** True when the open loan belongs to this account. */
export function isBorrower(item: Pick<EquipmentDetail, "active_checkout">, viewerId: number): boolean {
  const loan = item.active_checkout;
  return !!loan && loan.checked_out_by !== null && loan.checked_out_by === viewerId;
}

/** A loan made at the barcode station (member card), which cannot be handed over. */
export function isStationLoan(loan: Pick<Checkout, "nfc_value" | "nfc_id" | "checked_out_by">): boolean {
  return !!loan.nfc_value || !!loan.nfc_id || loan.checked_out_by === null;
}

export function canHandOver(item: Pick<EquipmentDetail, "active_checkout">, viewer: ItemViewer): boolean {
  const loan = item.active_checkout;
  return !!loan && isAdmin(viewer.role) && isBorrower(item, viewer.id) && !isStationLoan(loan);
}

export function itemActionsFor(
  item: Pick<EquipmentDetail, "status" | "active_checkout">,
  viewer: ItemViewer
): ItemActions {
  const admin = isAdmin(viewer.role);
  const member = isMember(viewer.role);
  const onLoan = item.status === "Checked Out";
  const all: ItemActionId[] = [];

  if (member && item.status === "Available") all.push("checkout");
  if (member && onLoan) all.push("return");
  if (canHandOver(item, viewer)) all.push("handover");
  if (admin) all.push("edit");
  else if (member) all.push("edit-description");
  all.push("label", "shelf");
  if (admin) all.push("delete");

  let primary: ItemActionId | null = null;
  if (all.includes("checkout")) primary = "checkout";
  // Returning is the main thing to do only for someone the server will let return it.
  else if (onLoan && (admin || (member && isBorrower(item, viewer.id)))) primary = "return";
  else if (admin) primary = "edit";

  return { primary, secondary: all.filter((action) => action !== primary) };
}

export type HistoryEntry =
  | {
      kind: "checkout";
      id: string;
      checkout: Checkout;
      /** The moment the entry is sorted by: returned, else due, else checked out. */
      at: Date;
      /** False while the loan is still open. */
      finished: boolean;
    }
  | {
      kind: "event";
      id: string;
      event: EventEquipmentLog;
      /** The moment the entry is sorted by: the event's end, else its start, else when it was added. */
      at: Date;
      /** True once the event has ended. */
      finished: boolean;
    };

/** Loans and events in one list, most recent return / end first (the order the old modal used). */
export function buildHistory(
  item: Pick<EquipmentDetail, "checkouts" | "event_logs">,
  now: number
): HistoryEntry[] {
  const loans: HistoryEntry[] = (item.checkouts ?? []).map((checkout) => ({
    kind: "checkout",
    id: `ch-${checkout.id}`,
    checkout,
    at: parseDueDate(checkout.returned_at || checkout.expected_return_at || checkout.checked_out_at) ?? new Date(0),
    finished: Boolean(checkout.returned_at),
  }));
  const events: HistoryEntry[] = (item.event_logs ?? []).map((event) => {
    const at = parseDbDate(event.end_time || event.start_time || event.added_at) ?? new Date(0);
    return {
      kind: "event",
      id: `ev-${event.event_id}-${event.added_at}`,
      event,
      at,
      finished: now > at.getTime(),
    };
  });
  return [...loans, ...events].sort((a, b) => b.at.getTime() - a.at.getTime());
}

/** How many history entries are shown before "Show all". */
export const HISTORY_PREVIEW_COUNT = 10;
