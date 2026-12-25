/**
 * Linking a member barcode to your own account from the profile page.
 *
 * The server lets a member (not a viewer) link a barcode to their OWN account through
 * POST /api/nfc/card { nfc_value, member_name, user_id }: a barcode that is not registered yet
 * is created already linked, and a registered one that has no account is linked when the
 * member name matches. So the flow is: look the barcode up (GET /api/nfc?nfc_value=), show
 * what was found, then send the request with the name the barcode is registered under.
 */
import { api } from "@/lib/client/api";
import type { NFCCard, NFCMemberData, Role } from "@/lib/types";

export const BARCODE_MAX_LENGTH = 100;

export type BarcodeLookup = { found: false; nfc_value: string } | ({ found: true } & NFCMemberData);

export function lookUpBarcode(value: string): Promise<BarcodeLookup> {
  return api(`/api/nfc?nfc_value=${encodeURIComponent(value.trim())}`);
}

/** Viewers may not use member barcodes at all (the API refuses them). */
export function canLinkOwnBarcode(role: Role): boolean {
  return role !== "viewer";
}

/**
 * Barcodes worth offering to someone linking their own: registered under their name and not
 * linked to any account yet. (The list itself is what GET /api/nfc/cards gives any member.)
 */
export function ownUnlinkedCards(cards: readonly NFCCard[], self: { name: string }): NFCCard[] {
  const name = self.name.trim().toLowerCase();
  if (!name) return [];
  return cards.filter((card) => card.user_id == null && card.member_name.trim().toLowerCase() === name);
}

export type LinkDecision =
  /** Not registered yet: it will be created under the person's own name, already linked. */
  | { kind: "register"; nfcValue: string; memberName: string }
  /** Registered with no account: link it, keeping the name it is registered under. */
  | { kind: "link"; nfcValue: string; memberName: string; openLoans: number }
  | { kind: "already-yours"; nfcValue: string; memberName: string }
  | { kind: "taken"; nfcValue: string; memberName: string };

/** What the lookup means for the person who wants this barcode on their account. */
export function decideLink(lookup: BarcodeLookup, self: { id: number; name: string }, typedValue: string): LinkDecision {
  if (!lookup.found) {
    return { kind: "register", nfcValue: (lookup.nfc_value || typedValue).trim(), memberName: self.name.trim() };
  }
  const { card } = lookup;
  if (card.user_id == null) {
    return { kind: "link", nfcValue: card.nfc_value, memberName: card.member_name, openLoans: lookup.activeCheckouts.length };
  }
  if (card.user_id === self.id) return { kind: "already-yours", nfcValue: card.nfc_value, memberName: card.member_name };
  return { kind: "taken", nfcValue: card.nfc_value, memberName: card.member_name };
}

export function validateBarcodeInput(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return "Scan or type the barcode first.";
  if (trimmed.length > BARCODE_MAX_LENGTH) return `A barcode can be at most ${BARCODE_MAX_LENGTH} characters.`;
  return null;
}

interface LinkResponse {
  success: true;
  card: NFCCard;
  already_applied?: number;
}

/**
 * Sends the link request. Resolves with the card only when it really ends up linked to this
 * account: the server answers "already registered" with success for a replayed request even
 * when the barcode belongs to someone else, which must not be reported as linked.
 */
export async function linkBarcodeToSelf(decision: Extract<LinkDecision, { kind: "register" | "link" }>, selfId: number): Promise<NFCCard> {
  const response = await api<LinkResponse>("/api/nfc/card", {
    method: "POST",
    json: { nfc_value: decision.nfcValue, member_name: decision.memberName, user_id: selfId },
  });
  if (response.card?.user_id !== selfId) {
    throw new Error("That barcode is already linked to another account. Ask an admin to move it.");
  }
  return response.card;
}
