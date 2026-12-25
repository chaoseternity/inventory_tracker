/**
 * Person page logic: whose profile a URL shows, who may see it, which loan actions are
 * offered (the same rules as the previous profile screen), the event filter and the API calls.
 */
import { api } from "@/lib/client/api";
import { formatDate, formatDateTime, isDateOnly } from "@/lib/timezone";
import type { Checkout, Role, User, UserProfileCheckout, UserProfileData, UserProfileEvent, UserProfileRole } from "@/lib/types";
import { isAdminRole } from "@/lib/utils";

type Param = string | string[] | null | undefined;

/** `/profile?id=7` → 7. A missing or malformed id means the person's own profile. */
export function resolveProfileTarget(idParam: Param, selfId: number): number {
  const raw = Array.isArray(idParam) ? idParam[0] : idParam;
  if (!raw) return selfId;
  const parsed = parseInt(raw, 10);
  return !isNaN(parsed) && parsed > 0 ? parsed : selfId;
}

/** Everyone sees their own profile; only admins see anyone else's. */
export function canViewProfile(viewerRole: Role, viewerId: number, targetId: number): boolean {
  return viewerId === targetId || isAdminRole(viewerRole);
}

/** The API path the page keeps itself fresh from. */
export function profileKey(targetId: number, isSelf: boolean): string {
  return isSelf ? "/api/profile" : `/api/profile?id=${targetId}`;
}

/** Who is offered "Return" on a profile's loans. The server still checks each return. */
export function canReturnLoans(viewerRole: Role, isSelf: boolean): boolean {
  return isAdminRole(viewerRole) || viewerRole === "verified" || isSelf;
}

/**
 * "Hand over" is only offered on your own profile, for a loan checked out on the website
 * under your own admin account (never for loans made at the kiosk with a barcode).
 */
export function canHandOver(
  isSelf: boolean,
  profileUser: Pick<User, "id" | "role">,
  loan: Pick<UserProfileCheckout, "checked_out_by" | "nfc_value">
): boolean {
  return isSelf && isAdminRole(profileUser.role) && loan.checked_out_by === profileUser.id && !loan.nfc_value;
}

/** Due dates may be date-only ("2026-10-01"): those are shown without a time. */
export function formatDue(value: string | null | undefined): string {
  return isDateOnly(value) ? formatDate(value) : formatDateTime(value);
}

/** Where the loan is: the place given at checkout, else the item's usual location. */
export function loanLocation(loan: Pick<UserProfileCheckout, "checkout_location" | "equipment_location">): string {
  return loan.checkout_location || loan.equipment_location;
}

/** The profile as it is right after a loan was returned: moved from "on loan" to history. */
export function applyReturn(data: UserProfileData, checkoutId: number, returnedAt: string): UserProfileData {
  const returned = data.activeEquipment.find((loan) => loan.id === checkoutId);
  if (!returned) return data;
  const activeEquipment = data.activeEquipment.filter((loan) => loan.id !== checkoutId);
  const pastEquipment = [{ ...returned, returned_at: returnedAt }, ...data.pastEquipment];
  return {
    ...data,
    activeEquipment,
    pastEquipment,
    stats: {
      ...data.stats,
      activePossessionsCount: activeEquipment.length,
      totalCheckoutsCount: activeEquipment.length + pastEquipment.length,
    },
  };
}

export type EventFilter = "all" | "upcoming" | "past";

export function parseEventFilter(value: string | null | undefined): EventFilter {
  return value === "upcoming" || value === "past" ? value : "all";
}

/** "upcoming" means not finished yet (upcoming or happening now). */
export function filterEvents(events: readonly UserProfileEvent[], filter: EventFilter): UserProfileEvent[] {
  if (filter === "upcoming") return events.filter((event) => event.status !== "Completed");
  if (filter === "past") return events.filter((event) => event.status === "Completed");
  return [...events];
}

export function eventCounts(events: readonly UserProfileEvent[]): Record<EventFilter, number> {
  const past = events.filter((event) => event.status === "Completed").length;
  return { all: events.length, upcoming: events.length - past, past };
}

export interface RsvpState {
  tone: "green" | "red" | "amber";
  label: string;
}

/** A crew member's answer to the availability invitation. Only crew roles have one. */
export function rsvpState(role: Pick<UserProfileRole, "type" | "response_status">): RsvpState | null {
  if (role.type !== "deployment") return null;
  return rsvpOf(role.response_status);
}

export function rsvpOf(status: UserProfileRole["response_status"] | null): RsvpState {
  if (status === "confirmed") return { tone: "green", label: "Free" };
  if (status === "declined") return { tone: "red", label: "Not free" };
  return { tone: "amber", label: "Pending RSVP" };
}

export function eventStatusTone(status: UserProfileEvent["status"]): "green" | "blue" | "gray" {
  if (status === "Ongoing") return "green";
  if (status === "Upcoming") return "blue";
  return "gray";
}

/** POST /api/equipment/:id/return — marks the item's open loan as returned now. */
export function returnEquipment(equipmentId: number): Promise<Checkout> {
  return api(`/api/equipment/${equipmentId}/return`, { method: "POST" });
}
