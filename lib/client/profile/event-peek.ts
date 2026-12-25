/**
 * The event quick look opened from a person's profile: loading one event and re-sending a
 * crew member's availability invitation (POST /api/events/:id/section, action
 * "resend_deployment_email"). The server decides who may resend; its refusal is shown as is.
 */
import { api } from "@/lib/client/api";
import { canOpenPath } from "@/lib/client/nav";
import type { AppEvent, EventSection, Role } from "@/lib/types";

export const EVENT_SECTIONS: EventSection[] = ["photo", "video", "av"];

export const SECTION_LABELS: Record<EventSection, string> = { photo: "Photo", video: "Video", av: "AV" };

/**
 * Who may open the full details of an event. The events API (GET /api/events/:id) answers only
 * the roles that may open the Events page, so the quick look is offered to exactly those roles;
 * everyone else still sees the event's name, time, place and their own roles on the profile.
 */
export function canOpenEventDetails(role: Role | null | undefined): boolean {
  return canOpenPath("/events", role);
}

/** The event's own page in the workspace. */
export function eventHref(eventId: number): string {
  return `/events/${eventId}`;
}

export function eventKey(eventId: number | null): string | null {
  return eventId ? `/api/events/${eventId}` : null;
}

export interface ResendOutcome {
  ok: boolean;
  message: string;
}

/** The server can answer 200 and still report that no email went out. */
export function resendOutcome(body: { emailSent?: boolean; emailError?: string } | null | undefined): ResendOutcome {
  if (body?.emailSent === false) {
    return { ok: false, message: `The invitation email could not be sent${body.emailError ? `: ${body.emailError}` : "."}` };
  }
  return { ok: true, message: "Invitation email sent again." };
}

export async function resendInvitation(eventId: number, section: EventSection, userId: number): Promise<ResendOutcome> {
  const body = await api<AppEvent & { emailSent?: boolean; emailError?: string }>(`/api/events/${eventId}/section`, {
    method: "POST",
    json: { action: "resend_deployment_email", section, user_id: userId },
  });
  return resendOutcome(body);
}
