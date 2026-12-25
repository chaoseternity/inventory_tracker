/**
 * Small wording helpers shared by the workspace screens. Dates themselves are formatted by
 * lib/timezone.ts (club time zone); this file only adds "how long from now" phrasing.
 */
import { parseDbDate, parseDueDate } from "@/lib/timezone";

export function initialsOf(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/[\s@._-]+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function span(ms: number): string {
  const minutes = Math.round(Math.abs(ms) / 60_000);
  if (minutes < 1) return "less than a minute";
  if (minutes < 60) return pluralize(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (hours < 24) return pluralize(hours, "hour");
  const days = Math.round(hours / 24);
  if (days < 60) return pluralize(days, "day");
  return pluralize(Math.round(days / 30), "month");
}

/** "3 hours ago" / "in 2 days". `now` is passed in so server and client render the same text. */
export function relativeTime(value: string | number | Date | null | undefined, now: number): string {
  const date = parseDbDate(value);
  if (!date) return "—";
  const diff = date.getTime() - now;
  return diff <= 0 ? `${span(diff)} ago` : `in ${span(diff)}`;
}

export type DueTone = "none" | "ok" | "soon" | "overdue";

export interface DueState {
  tone: DueTone;
  /** "Due in 3 hours", "2 days overdue", "No due date". */
  label: string;
  date: Date | null;
}

/** How a loan's due date should read. "Soon" means within the next 24 hours. */
export function dueState(expectedReturnAt: string | null | undefined, now: number): DueState {
  const date = parseDueDate(expectedReturnAt);
  if (!date) return { tone: "none", label: "No due date", date: null };
  const diff = date.getTime() - now;
  if (diff < 0) return { tone: "overdue", label: `${span(diff)} overdue`, date };
  if (diff <= 24 * 60 * 60 * 1000) return { tone: "soon", label: `Due in ${span(diff)}`, date };
  return { tone: "ok", label: `Due in ${span(diff)}`, date };
}

export function formatFileSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "—";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}
