/**
 * The "New event" / "Edit event" form: its fields, its validation and the request body it
 * turns into. Behaviour carried over from the previous CreateEventModal / EditEventModal:
 *
 * - date-times are typed as local wall-clock time and stored as ISO (lib/datetime-local.ts);
 * - the end must be after the start, and a rehearsal needs both of its times in order;
 * - on edit, only admins send the name and the list of OICs (the API refuses both from OICs),
 *   and switching the rehearsal off clears its times.
 *
 * The limits (200 / 2000 characters, 20 people per list) are the API's own.
 */
import { z } from "zod";

import { fromLocalInputValue, toLocalInputValue } from "@/lib/datetime-local";
import type { AppEvent } from "@/lib/types";
import type { DirectoryUser } from "@/lib/user-directory";

const MAX_PEOPLE = 20;

const people = (label: string) =>
  z.array(z.number().int().positive()).max(MAX_PEOPLE, `Choose at most ${MAX_PEOPLE} ${label}.`);

function isDateTime(value: string): boolean {
  return value.length > 0 && !Number.isNaN(new Date(value).getTime());
}

export const eventFormSchema = z
  .object({
    name: z.string().trim().min(1, "Give the event a name.").max(200, "Keep the name under 200 characters."),
    location: z
      .string()
      .trim()
      .min(1, "Say where the event is.")
      .max(200, "Keep the location under 200 characters."),
    description: z.string().trim().max(2000, "Keep the description under 2000 characters."),
    startTime: z.string().refine(isDateTime, "Choose when the event starts."),
    endTime: z.string().refine(isDateTime, "Choose when the event ends."),
    hasRehearsal: z.boolean(),
    rehearsalStartTime: z.string(),
    rehearsalEndTime: z.string(),
    oicIds: people("OICs"),
    photoIcIds: people("photo ICs"),
    videoIcIds: people("video ICs"),
    avIcIds: people("AV ICs"),
  })
  .superRefine((values, ctx) => {
    if (isDateTime(values.startTime) && isDateTime(values.endTime)) {
      if (new Date(values.endTime) <= new Date(values.startTime)) {
        ctx.addIssue({ code: "custom", path: ["endTime"], message: "End time must be after start time." });
      }
    }
    if (!values.hasRehearsal) return;
    const hasStart = isDateTime(values.rehearsalStartTime);
    const hasEnd = isDateTime(values.rehearsalEndTime);
    if (!hasStart) {
      ctx.addIssue({
        code: "custom",
        path: ["rehearsalStartTime"],
        message: "Please specify rehearsal start and end times.",
      });
    }
    if (!hasEnd) {
      ctx.addIssue({
        code: "custom",
        path: ["rehearsalEndTime"],
        message: "Please specify rehearsal start and end times.",
      });
    }
    if (hasStart && hasEnd && new Date(values.rehearsalEndTime) <= new Date(values.rehearsalStartTime)) {
      ctx.addIssue({
        code: "custom",
        path: ["rehearsalEndTime"],
        message: "Rehearsal end time must be after rehearsal start time.",
      });
    }
  });

export type EventFormValues = z.infer<typeof eventFormSchema>;

export const EMPTY_EVENT_FORM: EventFormValues = {
  name: "",
  location: "",
  description: "",
  startTime: "",
  endTime: "",
  hasRehearsal: false,
  rehearsalStartTime: "",
  rehearsalEndTime: "",
  oicIds: [],
  photoIcIds: [],
  videoIcIds: [],
  avIcIds: [],
};

/** Fills the form from a stored event (ISO times become local wall-clock input values). */
export function eventToFormValues(event: AppEvent): EventFormValues {
  return {
    name: event.name,
    location: event.location,
    description: event.description ?? "",
    startTime: toLocalInputValue(event.start_time),
    endTime: toLocalInputValue(event.end_time),
    hasRehearsal: event.has_rehearsal,
    rehearsalStartTime: toLocalInputValue(event.rehearsal_start_time),
    rehearsalEndTime: toLocalInputValue(event.rehearsal_end_time),
    oicIds: event.oics.map((user) => user.id),
    photoIcIds: event.section_ics.photo.map((user) => user.id),
    videoIcIds: event.section_ics.video.map((user) => user.id),
    avIcIds: event.section_ics.av.map((user) => user.id),
  };
}

export interface CreateEventPayload {
  name: string;
  description?: string;
  location: string;
  start_time: string;
  end_time: string;
  has_rehearsal: boolean;
  rehearsal_start_time?: string;
  rehearsal_end_time?: string;
  oic_user_ids: number[];
  photo_ic_ids: number[];
  video_ic_ids: number[];
  av_ic_ids: number[];
}

/** Body of POST /api/events. */
export function toCreatePayload(values: EventFormValues): CreateEventPayload {
  const description = values.description.trim();
  return {
    name: values.name.trim(),
    description: description || undefined,
    location: values.location.trim(),
    start_time: fromLocalInputValue(values.startTime),
    end_time: fromLocalInputValue(values.endTime),
    has_rehearsal: values.hasRehearsal,
    rehearsal_start_time: values.hasRehearsal ? fromLocalInputValue(values.rehearsalStartTime) : undefined,
    rehearsal_end_time: values.hasRehearsal ? fromLocalInputValue(values.rehearsalEndTime) : undefined,
    oic_user_ids: values.oicIds,
    photo_ic_ids: values.photoIcIds,
    video_ic_ids: values.videoIcIds,
    av_ic_ids: values.avIcIds,
  };
}

export interface UpdateEventPayload {
  name?: string;
  description: string;
  location: string;
  start_time: string;
  end_time: string;
  has_rehearsal: boolean;
  rehearsal_start_time: string | null;
  rehearsal_end_time: string | null;
  oic_user_ids?: number[];
  photo_ic_ids: number[];
  video_ic_ids: number[];
  av_ic_ids: number[];
}

/**
 * Body of PUT /api/events/:id. The name and the OIC list are left out unless the person is an
 * admin, because the API answers 403 to an OIC who sends either. The description is always
 * sent, so clearing it really clears it.
 */
export function toUpdatePayload(
  values: EventFormValues,
  permissions: { canRename: boolean; canAssignOics: boolean }
): UpdateEventPayload {
  return {
    name: permissions.canRename ? values.name.trim() : undefined,
    description: values.description.trim(),
    location: values.location.trim(),
    start_time: fromLocalInputValue(values.startTime),
    end_time: fromLocalInputValue(values.endTime),
    has_rehearsal: values.hasRehearsal,
    rehearsal_start_time: values.hasRehearsal ? fromLocalInputValue(values.rehearsalStartTime) : null,
    rehearsal_end_time: values.hasRehearsal ? fromLocalInputValue(values.rehearsalEndTime) : null,
    oic_user_ids: permissions.canAssignOics ? values.oicIds : undefined,
    photo_ic_ids: values.photoIcIds,
    video_ic_ids: values.videoIcIds,
    av_ic_ids: values.avIcIds,
  };
}

/**
 * Who can be picked in the form: the member directory, plus anyone already in charge of this
 * event who is missing from it (so a current OIC or IC is never silently dropped on save, even
 * while the directory is still loading or failed to load). Sorted by name.
 */
export function peopleOptions(
  directory: DirectoryUser[],
  event?: Pick<AppEvent, "oics" | "section_ics"> | null
): DirectoryUser[] {
  const byId = new Map<number, DirectoryUser>();
  for (const person of directory) byId.set(person.id, person);
  if (event) {
    const inCharge = [...event.oics, ...event.section_ics.photo, ...event.section_ics.video, ...event.section_ics.av];
    for (const person of inCharge) {
      if (!byId.has(person.id)) byId.set(person.id, { id: person.id, name: person.name, image: person.image });
    }
  }
  return [...byId.values()].sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "") || a.id - b.id);
}
