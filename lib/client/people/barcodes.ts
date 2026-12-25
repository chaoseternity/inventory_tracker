/**
 * Member barcodes for the People page: joining each barcode to the account it is linked to,
 * search and filter, form validation (same limits as app/api/nfc/card) and the API calls.
 *
 *   POST   /api/nfc/card        { nfc_value, member_name, notes?, user_id? }
 *   PATCH  /api/nfc/card/:id    { member_name?, notes?, user_id? }   user_id: null unlinks
 *   DELETE /api/nfc/card/:id    refused (409) while the barcode still holds equipment
 */
import { z } from "zod";
import { api } from "@/lib/client/api";
import type { NFCCard, User } from "@/lib/types";

export type AccountSummary = Pick<User, "id" | "name" | "email">;

export interface BarcodeRow {
  card: NFCCard;
  /** The linked account, when it is linked and that account still exists. */
  account: AccountSummary | null;
  linked: boolean;
}

export function barcodeRows(cards: readonly NFCCard[], users: readonly AccountSummary[]): BarcodeRow[] {
  const byId = new Map(users.map((user) => [user.id, user]));
  return cards.map((card) => {
    const account = card.user_id != null ? byId.get(card.user_id) ?? null : null;
    return { card, account, linked: card.user_id != null };
  });
}

export type LinkFilter = "all" | "linked" | "unlinked";

export function parseLinkFilter(value: string | null | undefined): LinkFilter {
  return value === "linked" || value === "unlinked" ? value : "all";
}

export interface BarcodeFilter {
  query: string;
  link: LinkFilter;
}

/** Matches on member name, barcode, notes and the linked account's name or email. */
export function filterBarcodes(rows: readonly BarcodeRow[], filter: BarcodeFilter): BarcodeRow[] {
  const words = filter.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (filter.link === "linked" && !row.linked) return false;
    if (filter.link === "unlinked" && row.linked) return false;
    if (words.length === 0) return true;
    const haystack = [row.card.member_name, row.card.nfc_value, row.card.notes ?? "", row.account?.name ?? "", row.account?.email ?? ""]
      .join(" ")
      .toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

export const BarcodeDetailsSchema = z.object({
  member_name: z.string().trim().min(1, "Enter the member's name.").max(100, "Keep the name under 100 characters."),
  notes: z.string().trim().max(500, "Keep the notes under 500 characters."),
});
export type BarcodeDetails = z.infer<typeof BarcodeDetailsSchema>;

export const NewBarcodeSchema = BarcodeDetailsSchema.extend({
  nfc_value: z.string().trim().min(1, "Scan or type the barcode.").max(100, "Keep the barcode under 100 characters."),
});
export type NewBarcode = z.infer<typeof NewBarcodeSchema>;

export interface BarcodePatch {
  member_name?: string;
  notes?: string | null;
  user_id?: number | null;
}

/** Only the fields that changed (an emptied note becomes null); null when nothing changed. */
export function detailsPatch(card: Pick<NFCCard, "member_name" | "notes">, values: BarcodeDetails): BarcodePatch | null {
  const patch: BarcodePatch = {};
  const name = values.member_name.trim();
  const notes = values.notes.trim();
  if (name !== card.member_name) patch.member_name = name;
  if (notes !== (card.notes ?? "").trim()) patch.notes = notes === "" ? null : notes;
  return Object.keys(patch).length > 0 ? patch : null;
}

export interface AccountOption extends AccountSummary {
  /** Another barcode already linked to this account (an account may have more than one). */
  otherBarcode: string | null;
}

/** Accounts offered in the "link to an account" picker for one barcode, by name. */
export function accountOptions(cardId: number | null, users: readonly AccountSummary[], cards: readonly NFCCard[]): AccountOption[] {
  const taken = new Map<number, string>();
  for (const card of cards) {
    if (card.user_id != null && card.id !== cardId && !taken.has(card.user_id)) taken.set(card.user_id, card.nfc_value);
  }
  return users
    .map((user) => ({ id: user.id, name: user.name, email: user.email, otherBarcode: taken.get(user.id) ?? null }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

/** Search used by the account picker: name or email, every word must match. */
export function matchesAccount(account: AccountSummary, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const haystack = `${account.name} ${account.email}`.toLowerCase();
  return words.every((word) => haystack.includes(word));
}

interface CardResponse {
  success: true;
  card: NFCCard;
  already_applied?: number;
}

export function createBarcode(values: NewBarcode, userId: number | null): Promise<CardResponse> {
  const notes = values.notes.trim();
  return api("/api/nfc/card", {
    method: "POST",
    json: {
      nfc_value: values.nfc_value.trim(),
      member_name: values.member_name.trim(),
      ...(notes ? { notes } : {}),
      ...(userId != null ? { user_id: userId } : {}),
    },
  });
}

export function updateBarcode(cardId: number, patch: BarcodePatch): Promise<CardResponse> {
  return api(`/api/nfc/card/${cardId}`, { method: "PATCH", json: patch });
}

export function deleteBarcode(cardId: number): Promise<{ success: true }> {
  return api(`/api/nfc/card/${cardId}`, { method: "DELETE" });
}
