/**
 * Who may do what on an event. These mirror the checks the API makes (app/api/events/**), so a
 * button is only offered when the server will accept it:
 *
 * - admins (and developers) create and delete events, rename them and choose the OICs;
 * - an event's OICs edit its details and manage all three sections;
 * - a section's ICs manage that section (crew, equipment, rehearsal options).
 *
 * The whole Events area is still a developer-only preview; that gate is the page's
 * (`requireViewer("/events")`) and the API's, not this file's.
 */
import type { AppEvent, EventSection, Role } from "@/lib/types";
import { isAdminRole } from "@/lib/utils";

export interface EventViewer {
  /** The signed-in person's user id, or null when the account has no user row. */
  id: number | null;
  role: Role;
}

export interface EventPermissions {
  isAdmin: boolean;
  isOic: boolean;
  /** Location, times, description, rehearsal schedule, section ICs. */
  canEditDetails: boolean;
  /** Only admins may change the event's name. */
  canRename: boolean;
  /** Only admins may choose who the OICs are. */
  canAssignOics: boolean;
  canDelete: boolean;
  /** Crew, equipment and rehearsal options, per section. */
  canManageSection: Record<EventSection, boolean>;
}

export function canCreateEvents(role: Role | null | undefined): boolean {
  return isAdminRole(role);
}

function validId(id: number | null | undefined): id is number {
  return typeof id === "number" && Number.isInteger(id) && id > 0;
}

export function eventPermissions(
  event: Pick<AppEvent, "oics" | "section_ics">,
  viewer: EventViewer
): EventPermissions {
  const isAdmin = isAdminRole(viewer.role);
  const me = validId(viewer.id) ? viewer.id : null;
  const isOic = me !== null && event.oics.some((user) => user.id === me);
  const isIcOf = (section: EventSection) =>
    me !== null && (event.section_ics[section] ?? []).some((user) => user.id === me);
  const manages = (section: EventSection) => isAdmin || isOic || isIcOf(section);
  return {
    isAdmin,
    isOic,
    canEditDetails: isAdmin || isOic,
    canRename: isAdmin,
    canAssignOics: isAdmin,
    canDelete: isAdmin,
    canManageSection: { photo: manages("photo"), video: manages("video"), av: manages("av") },
  };
}

const SECTION_ORDER: EventSection[] = ["photo", "video", "av"];

/**
 * The section tab to open first: the one asked for in the address (`?section=video`), else
 * the first section this person is an IC of, else Photo.
 */
export function initialSectionFor(
  event: Pick<AppEvent, "section_ics">,
  viewer: EventViewer,
  requested?: string | null
): EventSection {
  const asked = SECTION_ORDER.find((section) => section === (requested ?? "").trim().toLowerCase());
  if (asked) return asked;
  const me = validId(viewer.id) ? viewer.id : null;
  if (me !== null) {
    const mine = SECTION_ORDER.find((section) => (event.section_ics[section] ?? []).some((user) => user.id === me));
    if (mine) return mine;
  }
  return "photo";
}
