/**
 * What is booked when: the calendar days a reservation covers, the agenda grouped by day,
 * and the filters of the reservations screen. Days are calendar dates in the club's time
 * zone, written "YYYY-MM-DD" (they compare correctly as text). No markup, no network.
 */
import { APP_TIMEZONE, parseDbDate } from "@/lib/timezone";
import type { Reservation, ReservationStatus } from "@/lib/types";

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Calendar date ("YYYY-MM-DD") of an instant in the club's time zone. */
export function appDateKey(value: Date | number): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: APP_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(value));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/**
 * The calendar component works with `Date` objects in the browser's own time zone and only
 * looks at their year, month and day. These two convert between such a date and a day key
 * without going through an instant, so a day never shifts when the browser is in another zone.
 */
export function dayKeyToCalendarDate(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
}

export function calendarDateToDayKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** The day `count` days after (or before) `key`. */
export function addDays(key: string, count: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + count));
  return `${next.getUTCFullYear()}-${pad2(next.getUTCMonth() + 1)}-${pad2(next.getUTCDate())}`;
}

/** "Thu 24 Dec 2026" for a day key (no time zone involved). */
export function formatDayKey(key: string, options: { year?: boolean } = {}): string {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: options.year === false ? undefined : "numeric",
    timeZone: "UTC",
  });
}

export interface ReservationSpan {
  startKey: string;
  endKey: string;
}

/** First and last calendar day a reservation touches, or null when its times cannot be read. */
export function reservationSpan(reservation: Pick<Reservation, "start_time" | "end_time">): ReservationSpan | null {
  const start = parseDbDate(reservation.start_time);
  const end = parseDbDate(reservation.end_time);
  if (!start || !end) return null;
  return { startKey: appDateKey(start), endKey: appDateKey(end) };
}

/** Reservations that cover a day (same rule as the month grid of the previous screen). */
export function reservationsOnDay(reservations: readonly Reservation[], dayKey: string): Reservation[] {
  return reservations.filter((reservation) => {
    const span = reservationSpan(reservation);
    return span !== null && span.startKey <= dayKey && span.endKey >= dayKey;
  });
}

/** Every day covered by at least one of the reservations (for marking days in the calendar). */
export function bookedDayKeys(reservations: readonly Reservation[]): string[] {
  const keys = new Set<string>();
  for (const reservation of reservations) {
    const span = reservationSpan(reservation);
    if (!span) continue;
    // A reservation lasts 30 days at most; the cap only guards against bad data.
    for (let key = span.startKey, i = 0; key <= span.endKey && i < 62; key = addDays(key, 1), i++) keys.add(key);
  }
  return [...keys].sort();
}

export interface AgendaEntry {
  reservation: Reservation;
  /** Began on an earlier day and is still running on this one. */
  startedEarlier: boolean;
}

export interface AgendaDay {
  dayKey: string;
  entries: AgendaEntry[];
}

function startMs(reservation: Reservation): number {
  return parseDbDate(reservation.start_time)?.getTime() ?? 0;
}

/**
 * The agenda from a chosen day onwards. The first group is always the chosen day and lists
 * everything that covers it, including reservations that began earlier. Each later group is a
 * day on which a reservation begins.
 */
export function buildAgenda(reservations: readonly Reservation[], fromDayKey: string): AgendaDay[] {
  const first: AgendaDay = {
    dayKey: fromDayKey,
    entries: reservationsOnDay(reservations, fromDayKey)
      .sort((a, b) => startMs(a) - startMs(b))
      .map((reservation) => ({
        reservation,
        startedEarlier: (reservationSpan(reservation)?.startKey ?? fromDayKey) < fromDayKey,
      })),
  };

  const later = new Map<string, Reservation[]>();
  for (const reservation of reservations) {
    const span = reservationSpan(reservation);
    if (!span || span.startKey <= fromDayKey) continue;
    later.set(span.startKey, [...(later.get(span.startKey) ?? []), reservation]);
  }
  const days = [...later.keys()].sort().map((dayKey) => ({
    dayKey,
    entries: later
      .get(dayKey)!
      .sort((a, b) => startMs(a) - startMs(b))
      .map((reservation) => ({ reservation, startedEarlier: false })),
  }));

  return [first, ...days];
}

export type ReservationScope = "everyone" | "mine";
export type ReservationStatusFilter = "all" | ReservationStatus;

export interface ReservationFilters {
  search: string;
  status: ReservationStatusFilter;
  scope: ReservationScope;
  viewerId: number;
}

/** Search matches the item, the person or the purpose, as before; plus status and "mine". */
export function filterReservations(reservations: readonly Reservation[], filters: ReservationFilters): Reservation[] {
  const needle = filters.search.trim().toLowerCase();
  return reservations.filter((reservation) => {
    if (filters.status !== "all" && reservation.status !== filters.status) return false;
    if (filters.scope === "mine" && reservation.reserved_by !== filters.viewerId) return false;
    if (!needle) return true;
    return (
      (reservation.equipment_name || "").toLowerCase().includes(needle) ||
      (reservation.reserved_by_name || "").toLowerCase().includes(needle) ||
      (reservation.notes || "").toLowerCase().includes(needle)
    );
  });
}

/** "45 minutes", "3 hours", "2 days 4 hours". */
export function formatDuration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (minutes < 60) return unit(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  if (hours < 24) return restMinutes ? `${unit(hours, "hour")} ${unit(restMinutes, "minute")}` : unit(hours, "hour");
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return restHours ? `${unit(days, "day")} ${unit(restHours, "hour")}` : unit(days, "day");
}

export function reservationDuration(reservation: Pick<Reservation, "start_time" | "end_time">): string | null {
  const start = parseDbDate(reservation.start_time);
  const end = parseDbDate(reservation.end_time);
  if (!start || !end) return null;
  return formatDuration(end.getTime() - start.getTime());
}
