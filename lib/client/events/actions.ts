/**
 * Every change the Events screens can make, as calls to the existing API
 * (app/api/events/**), plus the wording for what came back. Section changes all go through
 * POST /api/events/:id/section, which answers with the updated event; adding a crew member or
 * resending an invitation also reports whether the email went out.
 */
import { api } from "@/lib/client/api";
import { equipmentLabelCode } from "@/lib/equipment-code";
import type { AppEvent, Equipment, EventSection, SectionDeploymentItem, SectionEquipmentItem } from "@/lib/types";

import type { CreateEventPayload, UpdateEventPayload } from "./form";
import { SECTION_LABELS } from "./schedule";

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

export function createEvent(payload: CreateEventPayload): Promise<AppEvent> {
  return api<AppEvent>("/api/events", { method: "POST", json: payload });
}

export function updateEvent(eventId: number, payload: UpdateEventPayload): Promise<AppEvent> {
  return api<AppEvent>(`/api/events/${eventId}`, { method: "PUT", json: payload });
}

export function deleteEvent(eventId: number): Promise<{ success: boolean }> {
  return api<{ success: boolean }>(`/api/events/${eventId}`, { method: "DELETE" });
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

export interface EmailReport {
  /** Undefined when the action sends no email. */
  emailSent?: boolean;
  emailError?: string;
  /** True when the person was already on this section's crew (their answer and link are kept). */
  alreadyDeployed?: boolean;
}

type SectionResponse = AppEvent & EmailReport;

export interface SectionResult extends EmailReport {
  event: AppEvent;
}

/** Separates the updated event from the email report the API merges into it. */
export function splitSectionResponse(response: SectionResponse): SectionResult {
  const { emailSent, emailError, alreadyDeployed, ...event } = response;
  return { event: event as AppEvent, emailSent, emailError, alreadyDeployed };
}

async function sectionAction(eventId: number, body: Record<string, unknown>): Promise<SectionResult> {
  const response = await api<SectionResponse>(`/api/events/${eventId}/section`, { method: "POST", json: body });
  return splitSectionResponse(response);
}

/**
 * Adds a member to a section's crew and emails them their invitation. For someone who is
 * already on that crew the server keeps their answer and link but overwrites their
 * "attending rehearsal" flag with the value sent here, so pass the current one in that case.
 */
export function addCrewMember(
  eventId: number,
  section: EventSection,
  userId: number,
  attendingRehearsal?: boolean
): Promise<SectionResult> {
  return sectionAction(eventId, {
    action: "add_deployment",
    section,
    user_id: userId,
    ...(attendingRehearsal === undefined ? {} : { attending_rehearsal: attendingRehearsal }),
  });
}

export function removeCrewMember(eventId: number, section: EventSection, userId: number): Promise<SectionResult> {
  return sectionAction(eventId, { action: "remove_deployment", section, user_id: userId });
}

export function resendInvitation(eventId: number, section: EventSection, userId: number): Promise<SectionResult> {
  return sectionAction(eventId, { action: "resend_deployment_email", section, user_id: userId });
}

export function addSectionEquipment(
  eventId: number,
  section: EventSection,
  equipmentId: number,
  usedForRehearsal = false
): Promise<SectionResult> {
  return sectionAction(eventId, {
    action: "add_equipment",
    section,
    equipment_id: equipmentId,
    used_for_rehearsal: usedForRehearsal,
  });
}

export function removeSectionEquipment(
  eventId: number,
  section: EventSection,
  equipmentId: number
): Promise<SectionResult> {
  return sectionAction(eventId, { action: "remove_equipment", section, equipment_id: equipmentId });
}

// ---------------------------------------------------------------------------
// Rehearsal options of one section
// ---------------------------------------------------------------------------

export interface RehearsalDraft {
  participating: boolean;
  equipmentIds: number[];
  userIds: number[];
}

/** What the rehearsal options dialog starts from. */
export function rehearsalDraftOf(
  event: Pick<AppEvent, "section_rehearsals" | "section_equipment" | "section_deployments">,
  section: EventSection
): RehearsalDraft {
  return {
    participating: event.section_rehearsals[section]?.participating ?? false,
    equipmentIds: (event.section_equipment[section] ?? []).filter((item) => item.used_for_rehearsal).map((item) => item.id),
    userIds: (event.section_deployments[section] ?? []).filter((member) => member.attending_rehearsal).map((member) => member.id),
  };
}

export function toggleId(list: number[], id: number): number[] {
  return list.includes(id) ? list.filter((value) => value !== id) : [...list, id];
}

/** A section that is not going to the rehearsal takes no equipment and no one to it. */
export function rehearsalPayload(section: EventSection, draft: RehearsalDraft) {
  return {
    action: "update_rehearsal" as const,
    section,
    participating: draft.participating,
    rehearsal_equipment_ids: draft.participating ? draft.equipmentIds : [],
    rehearsal_user_ids: draft.participating ? draft.userIds : [],
  };
}

export function saveRehearsalOptions(eventId: number, section: EventSection, draft: RehearsalDraft): Promise<SectionResult> {
  return sectionAction(eventId, rehearsalPayload(section, draft));
}

// ---------------------------------------------------------------------------
// Wording
// ---------------------------------------------------------------------------

export interface Notice {
  tone: "success" | "info" | "warning";
  title: string;
  description?: string;
}

export function isOnCrew(members: Array<Pick<SectionDeploymentItem, "id">>, userId: number): boolean {
  return members.some((member) => member.id === userId);
}

/**
 * What to tell the person after "add to crew".
 *
 * Adding someone who is already on the crew changes nothing about their invitation: the
 * server keeps their answer and their link. That is reported as "already on the crew", never
 * as a new invitation. `wasOnCrew` is what this screen knew before the call; the server's own
 * `alreadyDeployed` flag wins when it is present.
 */
export function crewAddedNotice(
  name: string,
  section: EventSection,
  wasOnCrew: boolean,
  report: EmailReport
): Notice {
  const crew = `${SECTION_LABELS[section].toLowerCase()} crew`;
  const already = report.alreadyDeployed ?? wasOnCrew;
  const emailFailed = report.emailSent === false;
  const reason = report.emailError ?? "The invitation email could not be sent.";

  if (already) {
    return {
      tone: "info",
      title: `${name} is already on the ${crew}`,
      description: emailFailed
        ? `Their answer and invitation link are unchanged. ${reason}`
        : report.emailSent
          ? "Their answer and invitation link are unchanged. The invitation was emailed to them again."
          : "Their answer and invitation link are unchanged.",
    };
  }
  if (emailFailed) {
    return {
      tone: "warning",
      title: `${name} added, but the invitation email was not sent`,
      description: `${reason} Use "Resend invitation" once email is working.`,
    };
  }
  return {
    tone: "success",
    title: `${name} added to the ${crew}`,
    description: report.emailSent ? "An invitation was emailed to them." : undefined,
  };
}

/** What to tell the person after "resend invitation" answered 200. */
export function invitationResentNotice(name: string, report: EmailReport): Notice {
  if (report.emailSent === false) {
    return {
      tone: "warning",
      title: `The invitation email to ${name} could not be sent`,
      description: report.emailError,
    };
  }
  return { tone: "success", title: `Invitation resent to ${name}` };
}

// ---------------------------------------------------------------------------
// Picking equipment
// ---------------------------------------------------------------------------

/** Name, location, tag, serial number or label code contains the query (case-insensitive). */
export function matchesEquipmentSearch(
  item: Pick<Equipment, "id" | "name" | "location" | "tags" | "serial_number">,
  query: string
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    (item.name ?? "").toLowerCase().includes(q) ||
    (item.location ?? "").toLowerCase().includes(q) ||
    (item.tags ?? []).some((tag) => tag.toLowerCase().includes(q)) ||
    equipmentLabelCode(item).toLowerCase().includes(q)
  );
}

export function isInSection(items: Array<Pick<SectionEquipmentItem, "id">>, equipmentId: number): boolean {
  return items.some((item) => item.id === equipmentId);
}

/**
 * The second line of an item in the equipment picker: anything wrong with it first
 * ("Impaired"), then its code, where it is kept and its tags.
 */
export function equipmentPickerDetail(
  item: Pick<Equipment, "id" | "serial_number" | "condition" | "location" | "tags">
): string {
  const code = equipmentLabelCode(item);
  return [item.condition !== "Working" ? item.condition : null, code, item.location, ...(item.tags ?? [])]
    .filter(Boolean)
    .join(" · ");
}
