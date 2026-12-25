/** The server calls the Scan page makes once an item or a handover code has been recognised. */
import { api } from "@/lib/client/api";
import { checkOutEquipment, returnEquipment, type CheckoutRequest } from "@/lib/client/inventory/api";
import type { Checkout } from "@/lib/types";

/** What a check-out sends; the same request the inventory page makes. */
export type CheckOutInput = CheckoutRequest;

export function checkOutItem(equipmentId: number, input: CheckOutInput): Promise<Checkout> {
  return checkOutEquipment(equipmentId, input);
}

export function returnItem(equipmentId: number): Promise<Checkout> {
  return returnEquipment(equipmentId);
}

export interface HandoverClaim {
  success: boolean;
  checkout?: Checkout;
}

export function claimHandover(code: string): Promise<HandoverClaim> {
  return api<HandoverClaim>("/api/handover/claim", { json: { code } });
}
