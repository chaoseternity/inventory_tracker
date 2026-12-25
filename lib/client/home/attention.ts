/**
 * What the Home page shows: the person's own loans in order of urgency, the shortcuts their
 * role may use, and (for admins) the club-wide list of things that need attention. Everything
 * here is computed from data the existing read functions already return; no markup lives here.
 */
import { dueState, pluralize } from "@/lib/client/format";
import { canSee, NAV_ITEMS, type NavItem } from "@/lib/client/nav";
import { APP_TIMEZONE, parseDueDate } from "@/lib/timezone";
import type { AuditSession, Equipment, Role, User, UserProfileEvent } from "@/lib/types";

// ---------------------------------------------------------------------------
// Greeting
// ---------------------------------------------------------------------------

/** "Good morning" by the club's clock, so server and browser agree whatever their own zone. */
export function greetingFor(now: number | Date, timeZone: string = APP_TIMEZONE): string {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(new Date(now))
  );
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

/** The name to greet someone by: their first name, or nothing when the account has no name. */
export function firstNameOf(name: string | null | undefined): string {
  return (name ?? "").trim().split(/\s+/)[0] ?? "";
}

// ---------------------------------------------------------------------------
// The person's own loans
// ---------------------------------------------------------------------------

/** Most urgent first: earliest due date at the top, loans without a due date last. */
export function sortLoansByUrgency<T extends { id: number; expected_return_at: string | null }>(loans: readonly T[]): T[] {
  const dueTime = (loan: T) => parseDueDate(loan.expected_return_at)?.getTime() ?? Number.POSITIVE_INFINITY;
  return [...loans].sort((a, b) => dueTime(a) - dueTime(b) || a.id - b.id);
}

export interface LoanSummary {
  total: number;
  overdue: number;
  /** Due within the next 24 hours (not yet overdue). */
  soon: number;
  /** One line for under the greeting. */
  text: string;
}

export function summarizeLoans(loans: readonly { expected_return_at: string | null }[], now: number): LoanSummary {
  let overdue = 0;
  let soon = 0;
  for (const loan of loans) {
    const tone = dueState(loan.expected_return_at, now).tone;
    if (tone === "overdue") overdue++;
    else if (tone === "soon") soon++;
  }
  const total = loans.length;
  let text: string;
  if (total === 0) text = "You have nothing on loan.";
  else {
    const have = `You have ${pluralize(total, "item")} on loan`;
    if (overdue > 0 && soon > 0) text = `${have}: ${overdue} overdue and ${soon} due within a day.`;
    else if (overdue > 0) text = total === overdue ? `${have}, overdue. Return ${total === 1 ? "it" : "them"} as soon as you can.` : `${have}, ${overdue} of them overdue.`;
    else if (soon > 0) text = total === soon ? `${have}, due within a day.` : `${have}, ${soon} due within a day.`;
    else text = `${have}. Nothing is due yet.`;
  }
  return { total, overdue, soon, text };
}

/** Events the person is part of that have not finished yet, soonest first. */
export function upcomingEvents(events: readonly UserProfileEvent[]): UserProfileEvent[] {
  return events
    .filter((event) => event.status !== "Completed")
    .sort((a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime());
}

/** Crew invitations the person has not answered yet, across their unfinished events. */
export function pendingRsvpCount(events: readonly UserProfileEvent[]): number {
  return upcomingEvents(events).filter((event) =>
    event.roles.some((role) => role.type === "deployment" && (role.response_status ?? "pending") === "pending")
  ).length;
}

// ---------------------------------------------------------------------------
// Shortcuts
// ---------------------------------------------------------------------------

export interface Shortcut {
  href: string;
  title: string;
  description: string;
  icon: NavItem["icon"];
}

/** The top tasks, in the order people reach for them. Titles are verb-first. */
const SHORTCUTS: { href: string; title: string }[] = [
  { href: "/kiosk", title: "Check out & return" },
  { href: "/scan", title: "Scan an item" },
  { href: "/inventory", title: "Browse inventory" },
  { href: "/sops", title: "Ask the assistant" },
];

/** Only the shortcuts this role may open (lib/client/nav.ts decides). */
export function shortcutsFor(role: Role | null | undefined): Shortcut[] {
  return SHORTCUTS.flatMap(({ href, title }) => {
    const item = NAV_ITEMS.find((candidate) => candidate.href === href);
    if (!item || !canSee(item, role)) return [];
    return [{ href, title, description: item.summary, icon: item.icon }];
  });
}

// ---------------------------------------------------------------------------
// Needs attention (admins)
// ---------------------------------------------------------------------------

export type AttentionKind = "overdue" | "unverified" | "audit" | "broken" | "missing";

export interface AttentionItem {
  kind: AttentionKind;
  tone: "red" | "amber" | "blue";
  title: string;
  /** Shown in the badge next to the title; null when a number would not mean anything. */
  count: number | null;
  detail: string;
  /** The filtered list this count comes from. */
  href: string;
}

export interface AttentionInput {
  equipment: readonly Equipment[];
  users: readonly Pick<User, "id" | "name" | "role">[];
  audit: AuditSession | null;
  now: number;
}

function listNames(names: string[], limit = 3): string {
  const shown = names.slice(0, limit).join(", ");
  return names.length > limit ? `${shown} and ${names.length - limit} more` : shown;
}

export const ATTENTION_LINKS: Record<AttentionKind, string> = {
  overdue: "/inventory?status=overdue",
  unverified: "/people?role=viewer",
  audit: "/audit",
  broken: "/inventory?status=broken",
  missing: "/inventory?status=missing",
};

/** Loans across the club that are past their due date, most overdue first. */
export function overdueLoans(equipment: readonly Equipment[], now: number): Equipment[] {
  return equipment
    .filter((item) => item.active_checkout_id !== null && dueState(item.expected_return_at, now).tone === "overdue")
    .sort(
      (a, b) =>
        (parseDueDate(a.expected_return_at)?.getTime() ?? 0) - (parseDueDate(b.expected_return_at)?.getTime() ?? 0) || a.id - b.id
    );
}

/** The admin's to-do list, most pressing first. Empty when everything is in order. */
export function needsAttention({ equipment, users, audit, now }: AttentionInput): AttentionItem[] {
  const items: AttentionItem[] = [];

  const overdue = overdueLoans(equipment, now);
  if (overdue.length > 0) {
    const worst = overdue[0];
    items.push({
      kind: "overdue",
      tone: "red",
      title: "Overdue loans",
      count: overdue.length,
      detail: `Longest: ${worst.name}${worst.checked_out_by_name ? ` with ${worst.checked_out_by_name}` : ""}, ${dueState(worst.expected_return_at, now).label}.`,
      href: ATTENTION_LINKS.overdue,
    });
  }

  const viewers = users.filter((user) => user.role === "viewer");
  if (viewers.length > 0) {
    items.push({
      kind: "unverified",
      tone: "amber",
      title: "Waiting to be verified",
      count: viewers.length,
      detail: `${listNames(viewers.map((user) => user.name))} can only browse until an admin verifies them.`,
      href: ATTENTION_LINKS.unverified,
    });
  }

  if (audit && audit.status === "in_progress") {
    items.push({
      kind: "audit",
      tone: "blue",
      title: "Stock audit in progress",
      count: null,
      detail: `${audit.name ? `${audit.name}: ` : ""}${audit.found_count} of ${pluralize(audit.total_items, "item")} found so far${audit.started_by_name ? `, started by ${audit.started_by_name}` : ""}.`,
      href: ATTENTION_LINKS.audit,
    });
  }

  const broken = equipment.filter((item) => item.status === "Unavailable (Broken)");
  if (broken.length > 0) {
    items.push({
      kind: "broken",
      tone: "red",
      title: "Broken equipment",
      count: broken.length,
      detail: `${listNames(broken.map((item) => item.name))} ${broken.length === 1 ? "is" : "are"} marked broken.`,
      href: ATTENTION_LINKS.broken,
    });
  }

  const missing = equipment.filter((item) => item.status === "Unavailable (Missing)");
  if (missing.length > 0) {
    items.push({
      kind: "missing",
      tone: "red",
      title: "Missing equipment",
      count: missing.length,
      detail: `${listNames(missing.map((item) => item.name))} ${missing.length === 1 ? "is" : "are"} marked missing.`,
      href: ATTENTION_LINKS.missing,
    });
  }

  return items;
}
