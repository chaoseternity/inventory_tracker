/**
 * "Is this item free for this period?" — worked out before the person confirms a reservation,
 * with the same rules the server applies in lib/db.ts (createReservation and
 * checkReservationConflict): two periods clash when each starts before the other ends, only
 * confirmed reservations count, and a reservation must start now or later, end after it
 * starts and last 30 days at most. The server checks again when the reservation is saved and
 * has the last word; this module only lets the screen say so first.
 */
import { z } from "zod";

import { fromLocalInputValue, toLocalInputValue } from "@/lib/datetime-local";
import { parseDbDate, parseDueDate } from "@/lib/timezone";
import type { Equipment, Reservation } from "@/lib/types";

/** Same values as RESERVATION_PAST_SKEW_MS / _MAX_DURATION_MS / _NOTES_MAX_LENGTH in lib/db.ts. */
export const RESERVATION_PAST_SKEW_MS = 5 * 60 * 1000;
export const RESERVATION_MAX_DURATION_MS = 30 * 24 * 60 * 60 * 1000;
export const RESERVATION_NOTES_MAX_LENGTH = 1000;

/** A `datetime-local` value as an ISO instant, or null while it is empty or not a date. */
export function localInputToIso(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    return fromLocalInputValue(value);
  } catch {
    return null;
  }
}

/** What is wrong with a period, in the server's words where it has them; null when it is fine. */
export function periodProblem(startIso: string | null, endIso: string | null, now: number): string | null {
  if (!startIso || !endIso) return "Choose a start and an end.";
  const start = Date.parse(startIso);
  const end = Date.parse(endIso);
  if (Number.isNaN(start) || Number.isNaN(end)) return "Choose a start and an end.";
  if (start >= end) return "The end must be after the start.";
  if (start < now - RESERVATION_PAST_SKEW_MS) return "Reservations cannot start in the past.";
  if (end - start > RESERVATION_MAX_DURATION_MS) return "Reservations cannot be longer than 30 days.";
  return null;
}

/** Why an item cannot be reserved at all (same wording as the server), or null. */
export function reservableProblem(item: Pick<Equipment, "name" | "condition" | "status">): string | null {
  if (item.condition === "Retired" || item.condition === "Missing" || item.condition === "Broken") {
    return `"${item.name}" cannot be reserved: its condition is ${item.condition}.`;
  }
  if (item.status.startsWith("Unavailable")) {
    return `"${item.name}" cannot be reserved: it is ${item.status}.`;
  }
  return null;
}

function overlaps(reservation: Reservation, startMs: number, endMs: number): boolean {
  const otherStart = parseDbDate(reservation.start_time)?.getTime();
  const otherEnd = parseDbDate(reservation.end_time)?.getTime();
  if (otherStart === undefined || otherEnd === undefined) return false;
  return otherStart < endMs && otherEnd > startMs;
}

/** Confirmed reservations of the item that overlap the period, earliest first. */
export function findClashes(
  reservations: readonly Reservation[],
  equipmentId: number,
  startIso: string,
  endIso: string
): Reservation[] {
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return [];
  return reservations
    .filter((r) => r.equipment_id === equipmentId && r.status === "confirmed" && overlaps(r, startMs, endMs))
    .sort((a, b) => (parseDbDate(a.start_time)?.getTime() ?? 0) - (parseDbDate(b.start_time)?.getTime() ?? 0));
}

/**
 * Other items that could be booked instead: they share a tag with the wanted item, can be
 * reserved, and have no confirmed reservation overlapping the period. At most `limit`.
 */
export function suggestAlternatives(
  equipment: readonly Equipment[],
  reservations: readonly Reservation[],
  equipmentId: number,
  startIso: string,
  endIso: string,
  limit = 4
): Equipment[] {
  const target = equipment.find((item) => item.id === equipmentId);
  if (!target || target.tags.length === 0) return [];
  const out: Equipment[] = [];
  for (const candidate of equipment) {
    if (candidate.id === equipmentId) continue;
    if (candidate.status !== "Available" && candidate.status !== "Checked Out") continue;
    if (reservableProblem(candidate)) continue;
    if (!candidate.tags.some((tag) => target.tags.includes(tag))) continue;
    if (findClashes(reservations, candidate.id, startIso, endIso).length > 0) continue;
    out.push(candidate);
    if (out.length >= limit) break;
  }
  return out;
}

export interface CurrentLoan {
  borrower: string;
  /** When it is due back, if a due date was set. */
  dueAt: string | null;
  /** True when it is not due back before the reservation starts (or has no due date). */
  mayNotBeBack: boolean;
}

export type Availability =
  | { state: "incomplete" }
  | { state: "invalid"; message: string }
  | { state: "unreservable"; message: string }
  | {
      state: "clash";
      clashes: Reservation[];
      alternatives: Equipment[];
    }
  | {
      state: "free";
      /** The item's other confirmed reservations that are still to come, earliest first. */
      otherBookings: Reservation[];
      loan: CurrentLoan | null;
    };

export function checkAvailability(input: {
  equipmentId: number | null;
  startIso: string | null;
  endIso: string | null;
  equipment: readonly Equipment[];
  reservations: readonly Reservation[];
  now: number;
}): Availability {
  const { equipmentId, startIso, endIso, equipment, reservations, now } = input;
  const item = equipmentId === null ? undefined : equipment.find((entry) => entry.id === equipmentId);
  if (!item) return { state: "incomplete" };

  const blocked = reservableProblem(item);
  if (blocked) return { state: "unreservable", message: blocked };

  if (!startIso || !endIso) return { state: "incomplete" };
  const problem = periodProblem(startIso, endIso, now);
  if (problem) return { state: "invalid", message: problem };

  const clashes = findClashes(reservations, item.id, startIso, endIso);
  if (clashes.length > 0) {
    return {
      state: "clash",
      clashes,
      alternatives: suggestAlternatives(equipment, reservations, item.id, startIso, endIso),
    };
  }

  let loan: CurrentLoan | null = null;
  if (item.status === "Checked Out") {
    const due = parseDueDate(item.expected_return_at);
    loan = {
      borrower: item.checked_out_by_name || "someone",
      dueAt: item.expected_return_at,
      mayNotBeBack: !due || due.getTime() > Date.parse(startIso),
    };
  }
  const otherBookings = reservations
    .filter(
      (r) => r.equipment_id === item.id && r.status === "confirmed" && (parseDbDate(r.end_time)?.getTime() ?? 0) > now
    )
    .sort((a, b) => (parseDbDate(a.start_time)?.getTime() ?? 0) - (parseDbDate(b.start_time)?.getTime() ?? 0));
  return { state: "free", otherBookings, loan };
}

/** The new-reservation form. Times are `datetime-local` values (browser time). */
export const reservationFormSchema = z
  .object({
    equipmentId: z.number().int().positive().nullable(),
    start: z.string(),
    end: z.string(),
    purpose: z
      .string()
      .max(RESERVATION_NOTES_MAX_LENGTH, `Keep the purpose under ${RESERVATION_NOTES_MAX_LENGTH} characters`),
  })
  .superRefine((values, ctx) => {
    if (values.equipmentId === null) {
      ctx.addIssue({ code: "custom", path: ["equipmentId"], message: "Choose the item to reserve" });
    }
    const startIso = localInputToIso(values.start);
    const endIso = localInputToIso(values.end);
    if (!startIso) ctx.addIssue({ code: "custom", path: ["start"], message: "Choose when it starts" });
    if (!endIso) ctx.addIssue({ code: "custom", path: ["end"], message: "Choose when it ends" });
    if (startIso && endIso && Date.parse(startIso) >= Date.parse(endIso)) {
      ctx.addIssue({ code: "custom", path: ["end"], message: "The end must be after the start" });
    }
  });
export type ReservationFormValues = z.infer<typeof reservationFormSchema>;

/**
 * A sensible period to start the form with: from the next full hour for one day; or, when a
 * later day is picked in the calendar, from 09:00 on that day. Both as `datetime-local` values.
 */
export function defaultPeriod(now: number, dayKey?: string | null): { start: string; end: string } {
  const nextHour = new Date(now);
  nextHour.setMinutes(0, 0, 0);
  nextHour.setHours(nextHour.getHours() + 1);
  let start = nextHour;
  if (dayKey) {
    const [y, m, d] = dayKey.split("-").map(Number);
    const picked = new Date(y, m - 1, d, 9, 0, 0, 0);
    if (picked.getTime() > nextHour.getTime()) start = picked;
  }
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start: toLocalInputValue(start), end: toLocalInputValue(end) };
}

/**
 * Fulfilling a reservation checks the item out. When the item is not there to be checked out
 * the server refuses and the reservation stays confirmed — worth saying next to the error.
 */
export function fulfilFailureHint(message: string): string | null {
  return /not available for checkout|already checked out/i.test(message)
    ? "The reservation is still confirmed. Check the item out from here once it is back."
    : null;
}
