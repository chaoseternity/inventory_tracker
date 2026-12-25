/**
 * The public invitation page (/respond/<token>): loading the invitation, answering it, and the
 * rules carried over from the previous page (app/rsvp/[token]/page.tsx).
 *
 * Nothing here needs a session: the token in the link is the only credential, and the two
 * calls go to the public /api/rsvp endpoint.
 */
import { api, ApiError } from "@/lib/client/api";
import type { DeploymentResponseStatus, EventSection } from "@/lib/types";

/** GET /api/rsvp?token=… */
export interface Invitation {
  eventName: string;
  eventDescription: string | null;
  startTime: string;
  endTime: string;
  location: string;
  hasRehearsal: boolean;
  rehearsalStartTime: string | null;
  rehearsalEndTime: string | null;
  attendingRehearsal: boolean;
  userName: string;
  section: EventSection;
  responseStatus: DeploymentResponseStatus;
  respondedAt: string | null;
  eventEnded?: boolean;
}

export type InvitationAnswer = "confirmed" | "declined";

export function loadInvitation(token: string): Promise<Invitation> {
  return api<Invitation>(`/api/rsvp?token=${encodeURIComponent(token)}`);
}

export function answerInvitation(token: string, status: InvitationAnswer): Promise<{ success: boolean; status: InvitationAnswer }> {
  return api("/api/rsvp", { method: "POST", json: { token, status } });
}

/**
 * The email's "I'm free" / "Not free" buttons open the page with `?action=confirm|decline`.
 * That answer is sent automatically only for an invitation that has not been answered yet and
 * whose event has not ended; an answered invitation is never changed just by opening a link.
 */
export function autoAnswerFor(
  action: string | null | undefined,
  invitation: Pick<Invitation, "responseStatus" | "eventEnded">
): InvitationAnswer | null {
  if (invitation.eventEnded) return null;
  if (invitation.responseStatus !== "pending") return null;
  if (action === "confirm") return "confirmed";
  if (action === "decline") return "declined";
  return null;
}

/** The invitation as it stands after a successful answer. */
export function withAnswer(invitation: Invitation, status: InvitationAnswer, at: Date): Invitation {
  return { ...invitation, responseStatus: status, respondedAt: at.toISOString() };
}

/** The rehearsal is shown only when the event has one with both of its times set. */
export function showsRehearsal(
  invitation: Pick<Invitation, "hasRehearsal" | "rehearsalStartTime" | "rehearsalEndTime">
): boolean {
  return Boolean(invitation.hasRehearsal && invitation.rehearsalStartTime && invitation.rehearsalEndTime);
}

/** Answers are closed once the event has ended (the server refuses them too). */
export function isClosed(invitation: Pick<Invitation, "eventEnded">): boolean {
  return Boolean(invitation.eventEnded);
}

/**
 * Why an invitation could not be loaded or answered: "link" when the server says the link
 * itself is no good (malformed, unknown or removed), "temporary" for anything that may work
 * on a second try (offline, too many requests, a server problem).
 */
export function failureKind(error: unknown): "link" | "temporary" {
  return error instanceof ApiError && (error.status === 400 || error.status === 404) ? "link" : "temporary";
}
