/**
 * Logic behind the workspace Events screens and the public invitation page
 * (lib/client/events/*): status and dates, who may do what, the event form, the wording after
 * a crew change, rehearsal options and the invitation rules.
 */
import {
  crewAddedNotice,
  equipmentPickerDetail,
  invitationResentNotice,
  isInSection,
  isOnCrew,
  matchesEquipmentSearch,
  rehearsalDraftOf,
  rehearsalPayload,
  splitSectionResponse,
  toggleId,
} from "@/lib/client/events/actions";
import {
  EMPTY_EVENT_FORM,
  eventFormSchema,
  eventToFormValues,
  peopleOptions,
  toCreatePayload,
  toUpdatePayload,
  type EventFormValues,
} from "@/lib/client/events/form";
import { canCreateEvents, eventPermissions, initialSectionFor } from "@/lib/client/events/permissions";
import { ApiError } from "@/lib/client/api";
import {
  autoAnswerFor,
  failureKind,
  isClosed,
  showsRehearsal,
  withAnswer,
  type Invitation,
} from "@/lib/client/events/rsvp";
import {
  countEventsByFilter,
  crewCounts,
  crewSummary,
  eventStatusAt,
  eventTotals,
  filterEvents,
  formatEventRange,
  isEventSection,
  parseEventFilter,
  responseStatusOf,
  sortEventsForList,
} from "@/lib/client/events/schedule";
import { fromLocalInputValue, toLocalInputValue } from "@/lib/datetime-local";
import type { AppEvent, EventMember, Role, SectionDeploymentItem, SectionEquipmentItem } from "@/lib/types";

function member(id: number, name: string): EventMember {
  return { id, name, image: null, role: "verified", provider: "google", created_at: "2026-01-01 00:00:00" };
}

function crew(id: number, name: string, extra: Partial<SectionDeploymentItem> = {}): SectionDeploymentItem {
  return { ...member(id, name), attending_rehearsal: false, response_status: "pending", responded_at: null, ...extra };
}

function gear(id: number, name: string, extra: Partial<SectionEquipmentItem> = {}): SectionEquipmentItem {
  return {
    id,
    name,
    tags: [],
    description: null,
    serial_number: null,
    condition: "Working",
    location: "Media Room",
    status: "Available",
    created_at: "2026-01-01 00:00:00",
    updated_at: "2026-01-01 00:00:00",
    active_checkout_id: null,
    checked_out_by_name: null,
    checked_out_at: null,
    expected_return_at: null,
    checkout_location: null,
    used_for_rehearsal: false,
    ...extra,
  };
}

function event(extra: Partial<AppEvent> = {}): AppEvent {
  return {
    id: 1,
    name: "Open House",
    description: "Campus tour coverage",
    start_time: "2026-10-01T02:00:00.000Z",
    end_time: "2026-10-01T06:00:00.000Z",
    location: "Main Hall",
    created_by: 1,
    created_at: "2026-09-01 00:00:00",
    updated_at: "2026-09-01 00:00:00",
    has_rehearsal: false,
    rehearsal_start_time: null,
    rehearsal_end_time: null,
    oics: [],
    section_ics: { photo: [], video: [], av: [] },
    section_equipment: { photo: [], video: [], av: [] },
    section_deployments: { photo: [], video: [], av: [] },
    section_rehearsals: {
      photo: { participating: false },
      video: { participating: false },
      av: { participating: false },
    },
    status: "Upcoming",
    ...extra,
  };
}

const START = Date.parse("2026-10-01T02:00:00.000Z");
const END = Date.parse("2026-10-01T06:00:00.000Z");

describe("event status", () => {
  test("follows the server's rule: before, during (inclusive), after", () => {
    const ev = event();
    expect(eventStatusAt(ev, START - 1)).toBe("Upcoming");
    expect(eventStatusAt(ev, START)).toBe("Ongoing");
    expect(eventStatusAt(ev, END)).toBe("Ongoing");
    expect(eventStatusAt(ev, END + 1)).toBe("Completed");
  });

  test("uses the status the server sent until the clock is known", () => {
    expect(eventStatusAt(event({ status: "Completed" }), null)).toBe("Completed");
  });

  test("reads SQLite timestamps as UTC", () => {
    const ev = event({ start_time: "2026-10-01 02:00:00", end_time: "2026-10-01 06:00:00" });
    expect(eventStatusAt(ev, START)).toBe("Ongoing");
    expect(eventStatusAt(ev, START - 1)).toBe("Upcoming");
  });

  test("falls back to the server's status when a time cannot be read", () => {
    expect(eventStatusAt(event({ start_time: "nonsense", status: "Ongoing" }), START)).toBe("Ongoing");
  });
});

describe("event list", () => {
  const past = event({ id: 1, start_time: "2026-09-01T02:00:00Z", end_time: "2026-09-01T04:00:00Z" });
  const olderPast = event({ id: 2, start_time: "2026-08-01T02:00:00Z", end_time: "2026-08-01T04:00:00Z" });
  const ongoing = event({ id: 3, start_time: "2026-10-01T02:00:00Z", end_time: "2026-10-01T06:00:00Z" });
  const soon = event({ id: 4, start_time: "2026-10-05T02:00:00Z", end_time: "2026-10-05T06:00:00Z" });
  const later = event({ id: 5, start_time: "2026-11-05T02:00:00Z", end_time: "2026-11-05T06:00:00Z" });
  const all = [later, past, soon, olderPast, ongoing];
  const now = Date.parse("2026-10-01T03:00:00Z");

  test("filters by state at the current time", () => {
    expect(filterEvents(all, "All", now)).toHaveLength(5);
    expect(filterEvents(all, "Ongoing", now).map((e) => e.id)).toEqual([3]);
    expect(filterEvents(all, "Upcoming", now).map((e) => e.id)).toEqual([5, 4]);
    expect(filterEvents(all, "Completed", now).map((e) => e.id)).toEqual([1, 2]);
  });

  test("counts each tab", () => {
    expect(countEventsByFilter(all, now)).toEqual({ All: 5, Ongoing: 1, Upcoming: 2, Completed: 2 });
  });

  test("orders ongoing first, then upcoming soonest first, then past most recent first", () => {
    expect(sortEventsForList(all, now).map((e) => e.id)).toEqual([3, 4, 5, 1, 2]);
    // The input is not reordered in place.
    expect(all.map((e) => e.id)).toEqual([5, 1, 4, 2, 3]);
  });

  test("reads the filter from the address", () => {
    expect(parseEventFilter("upcoming")).toBe("Upcoming");
    expect(parseEventFilter(" COMPLETED ")).toBe("Completed");
    expect(parseEventFilter("past")).toBe("All");
    expect(parseEventFilter(null)).toBe("All");
  });
});

describe("dates", () => {
  test("repeats the end date only when it is another day (club time zone)", () => {
    expect(formatEventRange("2026-10-01T02:00:00Z", "2026-10-01T06:00:00Z")).toBe("1 Oct 2026, 10:00 – 14:00");
    expect(formatEventRange("2026-10-01T02:00:00Z", "2026-10-02T06:00:00Z")).toBe(
      "1 Oct 2026, 10:00 – 2 Oct 2026, 14:00"
    );
  });

  test("the long form adds the weekday, as on the invitation", () => {
    expect(formatEventRange("2026-10-01T02:00:00Z", "2026-10-01T06:00:00Z", { long: true })).toBe(
      "Thu, 1 Oct 2026, 10:00 – 14:00"
    );
  });

  test("copes with missing ends", () => {
    expect(formatEventRange(null, null)).toBe("—");
    expect(formatEventRange("2026-10-01T02:00:00Z", null)).toBe("1 Oct 2026, 10:00");
  });
});

describe("crew answers", () => {
  test("a missing answer counts as pending", () => {
    expect(responseStatusOf({})).toBe("pending");
    expect(responseStatusOf({ response_status: "confirmed" })).toBe("confirmed");
    expect(responseStatusOf({ response_status: "declined" })).toBe("declined");
  });

  test("counts and summarises", () => {
    const counts = crewCounts([
      crew(1, "A", { response_status: "confirmed" }),
      crew(2, "B", { response_status: "declined" }),
      crew(3, "C"),
      crew(4, "D", { response_status: undefined }),
    ]);
    expect(counts).toEqual({ total: 4, confirmed: 1, declined: 1, pending: 2 });
    expect(crewSummary(counts)).toBe("1 of 4 confirmed");
    expect(crewSummary(crewCounts([]))).toBe("No crew yet");
  });

  test("totals span the three sections", () => {
    const ev = event({
      section_deployments: {
        photo: [crew(1, "A", { response_status: "confirmed" })],
        video: [crew(1, "A"), crew(2, "B")],
        av: [],
      },
      section_equipment: { photo: [gear(1, "Cam")], video: [], av: [gear(2, "Mic"), gear(3, "Mixer")] },
    });
    expect(eventTotals(ev)).toEqual({ crew: { total: 3, confirmed: 1, declined: 0, pending: 2 }, equipment: 3 });
  });

  test("recognises section names", () => {
    expect(isEventSection("av")).toBe(true);
    expect(isEventSection("audio")).toBe(false);
    expect(isEventSection(null)).toBe(false);
  });
});

describe("permissions", () => {
  const ev = event({
    oics: [member(10, "Olive")],
    section_ics: { photo: [member(20, "Pat")], video: [member(21, "Vic")], av: [] },
  });
  const as = (id: number | null, role: Role) => eventPermissions(ev, { id, role });

  test("admins and developers can do everything", () => {
    for (const role of ["admin", "developer"] as Role[]) {
      expect(as(99, role)).toEqual({
        isAdmin: true,
        isOic: false,
        canEditDetails: true,
        canRename: true,
        canAssignOics: true,
        canDelete: true,
        canManageSection: { photo: true, video: true, av: true },
      });
      expect(canCreateEvents(role)).toBe(true);
    }
  });

  test("an OIC edits details and manages every section, but cannot rename, reassign OICs or delete", () => {
    expect(as(10, "verified")).toEqual({
      isAdmin: false,
      isOic: true,
      canEditDetails: true,
      canRename: false,
      canAssignOics: false,
      canDelete: false,
      canManageSection: { photo: true, video: true, av: true },
    });
  });

  test("a section IC manages only that section (a viewer account can be an IC)", () => {
    const pat = as(20, "viewer");
    expect(pat.canEditDetails).toBe(false);
    expect(pat.canDelete).toBe(false);
    expect(pat.canManageSection).toEqual({ photo: true, video: false, av: false });
  });

  test("everyone else only reads", () => {
    for (const id of [55, null, Number.NaN, 0]) {
      const other = as(id, "verified");
      expect(other.canEditDetails).toBe(false);
      expect(other.canManageSection).toEqual({ photo: false, video: false, av: false });
    }
    expect(canCreateEvents("verified")).toBe(false);
    expect(canCreateEvents("viewer")).toBe(false);
    expect(canCreateEvents(null)).toBe(false);
  });

  test("the first tab is the one asked for, else the viewer's own section, else Photo", () => {
    expect(initialSectionFor(ev, { id: 21, role: "verified" })).toBe("video");
    expect(initialSectionFor(ev, { id: 21, role: "verified" }, "av")).toBe("av");
    expect(initialSectionFor(ev, { id: 21, role: "verified" }, "nonsense")).toBe("video");
    expect(initialSectionFor(ev, { id: 99, role: "admin" })).toBe("photo");
    expect(initialSectionFor(ev, { id: null, role: "viewer" }, " Video ")).toBe("video");
  });
});

describe("event form", () => {
  const valid: EventFormValues = {
    ...EMPTY_EVENT_FORM,
    name: "  Open House  ",
    location: " Main Hall ",
    description: "",
    startTime: "2026-10-01T10:00",
    endTime: "2026-10-01T14:00",
  };
  const messages = (values: EventFormValues) => {
    const parsed = eventFormSchema.safeParse(values);
    return parsed.success ? {} : Object.fromEntries(parsed.error.issues.map((i) => [i.path.join("."), i.message]));
  };

  test("accepts a complete form and trims text", () => {
    const parsed = eventFormSchema.safeParse(valid);
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.name).toBe("Open House");
  });

  test("requires name, location and both times", () => {
    expect(messages(EMPTY_EVENT_FORM)).toEqual({
      name: "Give the event a name.",
      location: "Say where the event is.",
      startTime: "Choose when the event starts.",
      endTime: "Choose when the event ends.",
    });
  });

  test("the end must be after the start", () => {
    expect(messages({ ...valid, endTime: "2026-10-01T10:00" })).toEqual({ endTime: "End time must be after start time." });
    expect(messages({ ...valid, endTime: "2026-10-01T09:00" })).toEqual({ endTime: "End time must be after start time." });
  });

  test("a rehearsal needs both of its times, in order", () => {
    expect(messages({ ...valid, hasRehearsal: true })).toEqual({
      rehearsalStartTime: "Please specify rehearsal start and end times.",
      rehearsalEndTime: "Please specify rehearsal start and end times.",
    });
    expect(
      messages({ ...valid, hasRehearsal: true, rehearsalStartTime: "2026-09-30T10:00", rehearsalEndTime: "2026-09-30T09:00" })
    ).toEqual({ rehearsalEndTime: "Rehearsal end time must be after rehearsal start time." });
    expect(
      messages({ ...valid, hasRehearsal: true, rehearsalStartTime: "2026-09-30T10:00", rehearsalEndTime: "2026-09-30T12:00" })
    ).toEqual({});
    // Rehearsal times are ignored while the rehearsal is switched off.
    expect(messages({ ...valid, hasRehearsal: false, rehearsalStartTime: "x", rehearsalEndTime: "" })).toEqual({});
  });

  test("enforces the API's limits", () => {
    const many = Array.from({ length: 21 }, (_, i) => i + 1);
    expect(messages({ ...valid, name: "x".repeat(201), oicIds: many })).toEqual({
      name: "Keep the name under 200 characters.",
      oicIds: "Choose at most 20 OICs.",
    });
    expect(messages({ ...valid, description: "x".repeat(2001) })).toEqual({
      description: "Keep the description under 2000 characters.",
    });
  });

  test("create: local times become ISO, an empty description and unused rehearsal times are left out", () => {
    const payload = toCreatePayload({ ...valid, oicIds: [1], photoIcIds: [2, 3] });
    expect(payload).toEqual({
      name: "Open House",
      description: undefined,
      location: "Main Hall",
      start_time: fromLocalInputValue("2026-10-01T10:00"),
      end_time: fromLocalInputValue("2026-10-01T14:00"),
      has_rehearsal: false,
      rehearsal_start_time: undefined,
      rehearsal_end_time: undefined,
      oic_user_ids: [1],
      photo_ic_ids: [2, 3],
      video_ic_ids: [],
      av_ic_ids: [],
    });
    const withRehearsal = toCreatePayload({
      ...valid,
      description: " Bring spare batteries ",
      hasRehearsal: true,
      rehearsalStartTime: "2026-09-30T10:00",
      rehearsalEndTime: "2026-09-30T12:00",
    });
    expect(withRehearsal.description).toBe("Bring spare batteries");
    expect(withRehearsal.rehearsal_start_time).toBe(fromLocalInputValue("2026-09-30T10:00"));
    expect(withRehearsal.rehearsal_end_time).toBe(fromLocalInputValue("2026-09-30T12:00"));
  });

  test("edit as admin sends the name and the OICs; switching the rehearsal off clears its times", () => {
    const payload = toUpdatePayload(
      { ...valid, oicIds: [1], rehearsalStartTime: "2026-09-30T10:00", rehearsalEndTime: "2026-09-30T12:00" },
      { canRename: true, canAssignOics: true }
    );
    expect(payload.name).toBe("Open House");
    expect(payload.oic_user_ids).toEqual([1]);
    expect(payload.rehearsal_start_time).toBeNull();
    expect(payload.rehearsal_end_time).toBeNull();
    // Clearing the description is sent as an empty string, so it is really cleared.
    expect(payload.description).toBe("");
  });

  test("edit as OIC leaves out the name and the OIC list (the API refuses both)", () => {
    const payload = toUpdatePayload({ ...valid, oicIds: [1] }, { canRename: false, canAssignOics: false });
    expect(payload.name).toBeUndefined();
    expect(payload.oic_user_ids).toBeUndefined();
    expect(JSON.parse(JSON.stringify(payload))).not.toHaveProperty("name");
    expect(JSON.parse(JSON.stringify(payload))).not.toHaveProperty("oic_user_ids");
    expect(payload.location).toBe("Main Hall");
  });

  test("an event fills the form and survives the round trip", () => {
    const ev = event({
      has_rehearsal: true,
      rehearsal_start_time: "2026-09-30T02:00:00.000Z",
      rehearsal_end_time: "2026-09-30T04:00:00.000Z",
      oics: [member(1, "Olive")],
      section_ics: { photo: [member(2, "Pat")], video: [], av: [member(3, "Ava"), member(4, "Avi")] },
    });
    const values = eventToFormValues(ev);
    expect(values).toMatchObject({
      name: "Open House",
      location: "Main Hall",
      description: "Campus tour coverage",
      startTime: toLocalInputValue(ev.start_time),
      hasRehearsal: true,
      oicIds: [1],
      photoIcIds: [2],
      videoIcIds: [],
      avIcIds: [3, 4],
    });
    const payload = toUpdatePayload(values, { canRename: true, canAssignOics: true });
    expect(payload.start_time).toBe(ev.start_time);
    expect(payload.end_time).toBe(ev.end_time);
    expect(payload.rehearsal_start_time).toBe(ev.rehearsal_start_time);
    expect(payload.rehearsal_end_time).toBe(ev.rehearsal_end_time);
    expect(eventToFormValues(event({ description: null })).description).toBe("");
  });

  test("people who are already in charge can always be picked, even without the directory", () => {
    const ev = event({ oics: [member(9, "Zed")], section_ics: { photo: [member(2, "Pat")], video: [], av: [] } });
    expect(peopleOptions([], ev).map((p) => p.name)).toEqual(["Pat", "Zed"]);
    const directory = [
      { id: 2, name: "Pat", image: null, email: "pat@club.test" },
      { id: 5, name: "Ben", image: null },
    ];
    const merged = peopleOptions(directory, ev);
    expect(merged.map((p) => p.id)).toEqual([5, 2, 9]);
    // The directory's record (with the email admins see) wins over the event's copy.
    expect(merged.find((p) => p.id === 2)?.email).toBe("pat@club.test");
    expect(peopleOptions(directory).map((p) => p.id)).toEqual([5, 2]);
  });
});

describe("crew changes", () => {
  test("the email report is separated from the event", () => {
    const result = splitSectionResponse({ ...event(), emailSent: false, emailError: "SMTP is not set up", alreadyDeployed: true });
    expect(result.emailSent).toBe(false);
    expect(result.emailError).toBe("SMTP is not set up");
    expect(result.alreadyDeployed).toBe(true);
    expect(result.event).toEqual(event());
    expect(splitSectionResponse(event()).emailSent).toBeUndefined();
  });

  test("a new member is announced as invited", () => {
    expect(crewAddedNotice("Mia Wong", "photo", false, { emailSent: true })).toEqual({
      tone: "success",
      title: "Mia Wong added to the photo crew",
      description: "An invitation was emailed to them.",
    });
  });

  test("a new member whose email failed is a warning with the server's reason", () => {
    const notice = crewAddedNotice("Mia Wong", "av", false, { emailSent: false, emailError: "SMTP is not set up." });
    expect(notice.tone).toBe("warning");
    expect(notice.title).toBe("Mia Wong added, but the invitation email was not sent");
    expect(notice.description).toBe('SMTP is not set up. Use "Resend invitation" once email is working.');
  });

  test("someone already on the crew is never announced as a fresh invitation", () => {
    const fromServer = crewAddedNotice("Mia Wong", "video", false, { alreadyDeployed: true, emailSent: true });
    expect(fromServer.tone).toBe("info");
    expect(fromServer.title).toBe("Mia Wong is already on the video crew");
    expect(fromServer.description).toContain("answer and invitation link are unchanged");
    expect(fromServer.title).not.toMatch(/added/);

    // Without the server's flag, what the screen knew before the call decides.
    expect(crewAddedNotice("Mia Wong", "video", true, { emailSent: true }).title).toBe(
      "Mia Wong is already on the video crew"
    );
    // The server's flag wins over a stale screen.
    expect(crewAddedNotice("Mia Wong", "video", true, { alreadyDeployed: false, emailSent: true }).tone).toBe("success");

    const failed = crewAddedNotice("Mia Wong", "video", true, { emailSent: false, emailError: "SMTP is not set up." });
    expect(failed.tone).toBe("info");
    expect(failed.description).toBe("Their answer and invitation link are unchanged. SMTP is not set up.");
    expect(crewAddedNotice("Mia Wong", "video", true, {}).description).toBe(
      "Their answer and invitation link are unchanged."
    );
  });

  test("resend reports success or the reason it was not sent", () => {
    expect(invitationResentNotice("Ben", { emailSent: true })).toEqual({ tone: "success", title: "Invitation resent to Ben" });
    expect(invitationResentNotice("Ben", { emailSent: false, emailError: "No SMTP" })).toEqual({
      tone: "warning",
      title: "The invitation email to Ben could not be sent",
      description: "No SMTP",
    });
  });

  test("knows who and what is already there", () => {
    expect(isOnCrew([crew(1, "A")], 1)).toBe(true);
    expect(isOnCrew([crew(1, "A")], 2)).toBe(false);
    expect(isInSection([gear(7, "Cam")], 7)).toBe(true);
    expect(isInSection([], 7)).toBe(false);
  });
});

describe("equipment search", () => {
  const cam = gear(12, "Sony A7 IV", { location: "Cabinet B", tags: ["Camera", "Full frame"], serial_number: "CAM-P-01" });
  const mic = gear(13, "Rode NTG", { location: "Shelf 2", tags: ["Audio"], serial_number: null });

  test("matches name, location, tag, serial number and label code", () => {
    expect(matchesEquipmentSearch(cam, "")).toBe(true);
    expect(matchesEquipmentSearch(cam, "  a7 ")).toBe(true);
    expect(matchesEquipmentSearch(cam, "cabinet")).toBe(true);
    expect(matchesEquipmentSearch(cam, "full FRAME")).toBe(true);
    expect(matchesEquipmentSearch(cam, "cam-p")).toBe(true);
    expect(matchesEquipmentSearch(mic, "eq-13")).toBe(true);
    expect(matchesEquipmentSearch(mic, "camera")).toBe(false);
  });
});

describe("equipment picker", () => {
  test("says what is wrong with an item before its code, place and tags", () => {
    expect(equipmentPickerDetail(gear(4, "Bulbasaur", { condition: "Impaired", serial_number: "LP-04", tags: ["Laptop"] }))).toBe(
      "Impaired · LP-04 · Media Room · Laptop"
    );
    expect(equipmentPickerDetail(gear(5, "Middle Earth", { tags: ["Laptop", "Editing"] }))).toBe(
      "EQ-5 · Media Room · Laptop · Editing"
    );
  });
});

describe("rehearsal options", () => {
  const ev = event({
    has_rehearsal: true,
    section_rehearsals: { photo: { participating: true }, video: { participating: false }, av: { participating: false } },
    section_equipment: {
      photo: [gear(1, "Cam", { used_for_rehearsal: true }), gear(2, "Lens")],
      video: [gear(3, "Gimbal", { used_for_rehearsal: true })],
      av: [],
    },
    section_deployments: {
      photo: [crew(5, "A"), crew(6, "B", { attending_rehearsal: true })],
      video: [],
      av: [],
    },
  });

  test("starts from what is saved", () => {
    expect(rehearsalDraftOf(ev, "photo")).toEqual({ participating: true, equipmentIds: [1], userIds: [6] });
    expect(rehearsalDraftOf(ev, "video")).toEqual({ participating: false, equipmentIds: [3], userIds: [] });
    expect(rehearsalDraftOf(ev, "av")).toEqual({ participating: false, equipmentIds: [], userIds: [] });
  });

  test("ticking toggles", () => {
    expect(toggleId([1, 2], 2)).toEqual([1]);
    expect(toggleId([1], 2)).toEqual([1, 2]);
  });

  test("a section that is not going sends empty lists", () => {
    expect(rehearsalPayload("photo", { participating: true, equipmentIds: [1], userIds: [6] })).toEqual({
      action: "update_rehearsal",
      section: "photo",
      participating: true,
      rehearsal_equipment_ids: [1],
      rehearsal_user_ids: [6],
    });
    expect(rehearsalPayload("video", { participating: false, equipmentIds: [3], userIds: [9] })).toEqual({
      action: "update_rehearsal",
      section: "video",
      participating: false,
      rehearsal_equipment_ids: [],
      rehearsal_user_ids: [],
    });
  });
});

describe("invitation page", () => {
  const invitation: Invitation = {
    eventName: "Open House",
    eventDescription: null,
    startTime: "2026-10-01T02:00:00.000Z",
    endTime: "2026-10-01T06:00:00.000Z",
    location: "Main Hall",
    hasRehearsal: true,
    rehearsalStartTime: "2026-09-30T02:00:00.000Z",
    rehearsalEndTime: "2026-09-30T04:00:00.000Z",
    attendingRehearsal: true,
    userName: "Mia Wong",
    section: "photo",
    responseStatus: "pending",
    respondedAt: null,
    eventEnded: false,
  };

  test("the email's buttons answer a pending, open invitation", () => {
    expect(autoAnswerFor("confirm", invitation)).toBe("confirmed");
    expect(autoAnswerFor("decline", invitation)).toBe("declined");
  });

  test("opening the page alone never answers", () => {
    expect(autoAnswerFor(null, invitation)).toBeNull();
    expect(autoAnswerFor("", invitation)).toBeNull();
    expect(autoAnswerFor("confirmed", invitation)).toBeNull();
  });

  test("an answered invitation is not changed by a link, and an ended event is closed", () => {
    expect(autoAnswerFor("decline", { ...invitation, responseStatus: "confirmed" })).toBeNull();
    expect(autoAnswerFor("confirm", { ...invitation, responseStatus: "declined" })).toBeNull();
    expect(autoAnswerFor("confirm", { ...invitation, eventEnded: true })).toBeNull();
    expect(isClosed({ eventEnded: true })).toBe(true);
    expect(isClosed({})).toBe(false);
  });

  test("an answer updates the invitation in place", () => {
    const at = new Date("2026-09-20T01:02:03.000Z");
    const answered = withAnswer(invitation, "declined", at);
    expect(answered.responseStatus).toBe("declined");
    expect(answered.respondedAt).toBe("2026-09-20T01:02:03.000Z");
    expect(invitation.responseStatus).toBe("pending");
  });

  test("only a bad link is reported as a bad link; anything else can be retried", () => {
    expect(failureKind(new ApiError(404, "Invalid or expired invitation link"))).toBe("link");
    expect(failureKind(new ApiError(400, "Token is required and must be valid"))).toBe("link");
    expect(failureKind(new ApiError(429, "Too many requests"))).toBe("temporary");
    expect(failureKind(new ApiError(500, "Failed to load RSVP details"))).toBe("temporary");
    expect(failureKind(new ApiError(0, "Could not reach the server."))).toBe("temporary");
    expect(failureKind(new ApiError(410, "This event has ended, so RSVP is closed."))).toBe("temporary");
    expect(failureKind(new Error("boom"))).toBe("temporary");
  });

  test("the rehearsal is shown only with both of its times", () => {
    expect(showsRehearsal(invitation)).toBe(true);
    expect(showsRehearsal({ ...invitation, hasRehearsal: false })).toBe(false);
    expect(showsRehearsal({ ...invitation, rehearsalEndTime: null })).toBe(false);
  });
});
