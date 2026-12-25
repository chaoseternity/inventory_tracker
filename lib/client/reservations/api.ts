/** The reservation API calls, with the same request bodies the previous screen sent. */
import { api } from "@/lib/client/api";
import type { Checkout, Reservation } from "@/lib/types";

export const RESERVATIONS_KEY = "/api/reservations";

export function createReservation(input: {
  equipmentId: number;
  startIso: string;
  endIso: string;
  purpose: string;
}): Promise<Reservation> {
  return api<Reservation>(RESERVATIONS_KEY, {
    method: "POST",
    json: {
      equipment_id: input.equipmentId,
      start_date: input.startIso,
      end_date: input.endIso,
      purpose: input.purpose,
    },
  });
}

export function cancelReservation(id: number): Promise<{ success: boolean }> {
  return api<{ success: boolean }>(`${RESERVATIONS_KEY}/${id}`, { method: "DELETE" });
}

/** Turns the reservation into a loan for the person who reserved, due at the reservation's end. */
export function fulfilReservation(id: number): Promise<{ success: boolean; checkout?: Checkout }> {
  return api<{ success: boolean; checkout?: Checkout }>(`${RESERVATIONS_KEY}/${id}`, {
    method: "PATCH",
    json: { action: "fulfill" },
  });
}
