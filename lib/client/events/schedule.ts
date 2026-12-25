/**
 * Reading an event: which section is which, what state it is in right now, how its dates are
 * written, and the numbers shown next to it in lists. Pure functions only (unit-tested in
 * __tests__/lib/workspace-events.test.ts); no React, no fetching.
 */
import { formatDate, formatDateTime, formatLongDateTime, formatTime, parseDbDate } from "@/lib/timezone";
import type {
  AppEvent,
  DeploymentResponseStatus,
  EventSection,
  EventStatus,
  SectionDeploymentItem,
} from "@/lib/types";

export const EVENT_SECTIONS: EventSection[] = ["photo", "video", "av"];

export const SECTION_LABELS: Record<EventSection, string> = { photo: "Photo", video: "Video", av: "AV" };

/** How a section is named to the people invited to it (the wording of the invitation page). */
export const SECTION_TEAM_LABELS: Record<EventSection, string> = {
  photo: "Photography team",
  video: "Videography team",
  av: "Audio / AV team",
};

export function isEventSection(value: unknown): value is EventSection {
  return value === "photo" || value === "video" || value === "av";
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

type Timed = Pick<AppEvent, "start_time" | "end_time">;

function instant(value: string): number {
  return parseDbDate(value)?.getTime() ?? new Date(value).getTime();
}

/**
 * The event's state at `now`. Same rule as the server (lib/db.ts computeEventStatus): before
 * the start it is upcoming, from start to end inclusive it is ongoing, afterwards completed.
 * `now` is null during server rendering and the first client render; then the status the
 * server sent is used, so both renders agree.
 */
export function eventStatusAt(event: Timed & { status?: EventStatus }, now: number | null): EventStatus {
  if (now === null) return event.status ?? "Upcoming";
  const start = instant(event.start_time);
  const end = instant(event.end_time);
  if (Number.isNaN(start) || Number.isNaN(end)) return event.status ?? "Upcoming";
  if (now < start) return "Upcoming";
  if (now <= end) return "Ongoing";
  return "Completed";
}

export type EventTone = "green" | "blue" | "gray";

export const EVENT_STATUS_TONE: Record<EventStatus, EventTone> = {
  Ongoing: "green",
  Upcoming: "blue",
  Completed: "gray",
};

export const EVENT_FILTERS = ["All", "Ongoing", "Upcoming", "Completed"] as const;
export type EventFilter = (typeof EVENT_FILTERS)[number];

export function parseEventFilter(value: string | null | undefined): EventFilter {
  const match = EVENT_FILTERS.find((filter) => filter.toLowerCase() === (value ?? "").trim().toLowerCase());
  return match ?? "All";
}

export function filterEvents<T extends Timed & { status?: EventStatus }>(
  events: T[],
  filter: EventFilter,
  now: number | null
): T[] {
  if (filter === "All") return events;
  return events.filter((event) => eventStatusAt(event, now) === filter);
}

export function countEventsByFilter(
  events: Array<Timed & { status?: EventStatus }>,
  now: number | null
): Record<EventFilter, number> {
  const counts: Record<EventFilter, number> = { All: events.length, Ongoing: 0, Upcoming: 0, Completed: 0 };
  for (const event of events) counts[eventStatusAt(event, now)]++;
  return counts;
}

const STATUS_ORDER: Record<EventStatus, number> = { Ongoing: 0, Upcoming: 1, Completed: 2 };

/**
 * The order people need: what is happening now, then what is coming (soonest first), then what
 * is over (most recent first).
 */
export function sortEventsForList<T extends Timed & { id: number; status?: EventStatus }>(
  events: T[],
  now: number | null
): T[] {
  return [...events].sort((a, b) => {
    const sa = eventStatusAt(a, now);
    const sb = eventStatusAt(b, now);
    if (sa !== sb) return STATUS_ORDER[sa] - STATUS_ORDER[sb];
    const byStart = instant(a.start_time) - instant(b.start_time);
    return (sa === "Completed" ? -byStart : byStart) || a.id - b.id;
  });
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

/**
 * "29 Sept 2026, 14:00 – 18:00"; the end date is repeated only when it is another day.
 * `long` adds the weekday ("Tue, 29 Sept 2026, 14:00 – 18:00"), as on the invitation page.
 */
export function formatEventRange(
  start: string | null | undefined,
  end: string | null | undefined,
  options: { long?: boolean } = {}
): string {
  const full = options.long ? formatLongDateTime : formatDateTime;
  if (!start && !end) return "—";
  if (!end) return full(start);
  if (!start) return full(end);
  const sameDay = formatDate(start) === formatDate(end);
  return `${full(start)} – ${sameDay ? formatTime(end) : full(end)}`;
}

// ---------------------------------------------------------------------------
// Crew answers and counts
// ---------------------------------------------------------------------------

export function responseStatusOf(
  member: Pick<SectionDeploymentItem, "response_status">
): DeploymentResponseStatus {
  return member.response_status === "confirmed" || member.response_status === "declined"
    ? member.response_status
    : "pending";
}

export const RESPONSE_LABELS: Record<DeploymentResponseStatus, string> = {
  confirmed: "Confirmed",
  declined: "Declined",
  pending: "Pending",
};

export const RESPONSE_TONE: Record<DeploymentResponseStatus, "green" | "red" | "amber"> = {
  confirmed: "green",
  declined: "red",
  pending: "amber",
};

export interface CrewCounts {
  total: number;
  confirmed: number;
  declined: number;
  pending: number;
}

export function crewCounts(members: Array<Pick<SectionDeploymentItem, "response_status">>): CrewCounts {
  const counts: CrewCounts = { total: members.length, confirmed: 0, declined: 0, pending: 0 };
  for (const member of members) counts[responseStatusOf(member)]++;
  return counts;
}

type Sectioned = Pick<AppEvent, "section_deployments" | "section_equipment">;

/** Crew places and equipment across all three sections (a person in two sections counts twice). */
export function eventTotals(event: Sectioned): { crew: CrewCounts; equipment: number } {
  const crew = crewCounts(EVENT_SECTIONS.flatMap((section) => event.section_deployments[section] ?? []));
  const equipment = EVENT_SECTIONS.reduce((sum, section) => sum + (event.section_equipment[section]?.length ?? 0), 0);
  return { crew, equipment };
}

/** "2 of 5 confirmed", or "No crew yet". */
export function crewSummary(counts: CrewCounts): string {
  if (counts.total === 0) return "No crew yet";
  return `${counts.confirmed} of ${counts.total} confirmed`;
}
