/** Reservations: days and agenda, filters, and the availability check before confirming. */
import { cancelReservation, createReservation, fulfilReservation } from "@/lib/client/reservations/api";
import {
  checkAvailability,
  defaultPeriod,
  findClashes,
  fulfilFailureHint,
  localInputToIso,
  periodProblem,
  reservableProblem,
  reservationFormSchema,
  suggestAlternatives,
} from "@/lib/client/reservations/availability";
import {
  addDays,
  appDateKey,
  bookedDayKeys,
  buildAgenda,
  calendarDateToDayKey,
  dayKeyToCalendarDate,
  filterReservations,
  formatDayKey,
  formatDuration,
  reservationDuration,
  reservationSpan,
  reservationsOnDay,
} from "@/lib/client/reservations/schedule";
import type { Equipment, Reservation } from "@/lib/types";

// The club's time zone is Asia/Singapore (UTC+8) unless configured otherwise.

function reservation(id: number, overrides: Partial<Reservation> = {}): Reservation {
  return {
    id,
    equipment_id: 1,
    reserved_by: 3,
    reserved_by_name: "Mia Wong",
    start_time: "2026-12-24T02:00:00.000Z", // 10:00 on the 24th in Singapore
    end_time: "2026-12-24T06:00:00.000Z",
    status: "confirmed",
    notes: null,
    created_at: "2026-12-20 01:00:00",
    equipment_name: "Sony A7 IV",
    equipment_serial_number: "LP-KAM-001",
    ...overrides,
  };
}

function item(id: number, overrides: Partial<Equipment> = {}): Equipment {
  return {
    id,
    name: `Camera ${id}`,
    tags: ["Camera"],
    description: null,
    serial_number: `CAM-${id}`,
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
    ...overrides,
  } as Equipment;
}

describe("days", () => {
  test("an instant belongs to the club's calendar day, not the UTC one", () => {
    expect(appDateKey(new Date("2026-12-24T15:59:00.000Z"))).toBe("2026-12-24"); // 23:59 in Singapore
    expect(appDateKey(new Date("2026-12-24T16:00:00.000Z"))).toBe("2026-12-25"); // midnight in Singapore
  });

  test("day keys and calendar dates convert both ways without shifting", () => {
    const date = dayKeyToCalendarDate("2026-03-01");
    expect([date.getFullYear(), date.getMonth(), date.getDate()]).toEqual([2026, 2, 1]);
    expect(calendarDateToDayKey(date)).toBe("2026-03-01");
    expect(calendarDateToDayKey(new Date(2026, 11, 31, 23, 59))).toBe("2026-12-31");
  });

  test("adding days crosses months and years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  test("a day reads as words", () => {
    // The comma after the weekday depends on the runtime's locale data.
    expect(formatDayKey("2026-12-24")).toMatch(/^Thu,? 24 Dec 2026$/);
    expect(formatDayKey("2026-12-24", { year: false })).toMatch(/^Thu,? 24 Dec$/);
  });

  test("a reservation covers every day from its first to its last", () => {
    const overnight = reservation(1, { start_time: "2026-12-24T14:00:00.000Z", end_time: "2026-12-26T02:00:00.000Z" });
    expect(reservationSpan(overnight)).toEqual({ startKey: "2026-12-24", endKey: "2026-12-26" });
    expect(reservationSpan(reservation(2, { start_time: "not a date" }))).toBeNull();
    expect(reservationsOnDay([overnight], "2026-12-25")).toEqual([overnight]);
    expect(reservationsOnDay([overnight], "2026-12-27")).toEqual([]);
    expect(bookedDayKeys([overnight, reservation(3)])).toEqual(["2026-12-24", "2026-12-25", "2026-12-26"]);
  });

  test("SQLite timestamps (UTC without a zone) are read as UTC", () => {
    expect(reservationSpan(reservation(1, { start_time: "2026-12-24 17:00:00", end_time: "2026-12-24 18:00:00" }))).toEqual({
      startKey: "2026-12-25",
      endKey: "2026-12-25",
    });
  });
});

describe("buildAgenda", () => {
  const ongoing = reservation(1, { start_time: "2026-12-22T02:00:00.000Z", end_time: "2026-12-25T02:00:00.000Z" });
  const todayLate = reservation(2, { start_time: "2026-12-24T08:00:00.000Z", end_time: "2026-12-24T10:00:00.000Z" });
  const todayEarly = reservation(3, { start_time: "2026-12-24T01:00:00.000Z", end_time: "2026-12-24T02:00:00.000Z" });
  const nextWeek = reservation(4, { start_time: "2026-12-30T02:00:00.000Z", end_time: "2026-12-31T02:00:00.000Z" });
  const past = reservation(5, { start_time: "2026-12-01T02:00:00.000Z", end_time: "2026-12-02T02:00:00.000Z" });

  test("the chosen day lists everything covering it; later groups are days on which something begins", () => {
    const agenda = buildAgenda([nextWeek, todayLate, ongoing, past, todayEarly], "2026-12-24");
    expect(agenda.map((day) => day.dayKey)).toEqual(["2026-12-24", "2026-12-30"]);
    expect(agenda[0].entries.map((e) => [e.reservation.id, e.startedEarlier])).toEqual([
      [1, true],
      [3, false],
      [2, false],
    ]);
    expect(agenda[1].entries.map((e) => e.reservation.id)).toEqual([4]);
  });

  test("a day with nothing on it still heads the agenda", () => {
    const agenda = buildAgenda([nextWeek], "2026-12-26");
    expect(agenda[0]).toEqual({ dayKey: "2026-12-26", entries: [] });
    expect(agenda).toHaveLength(2);
    expect(buildAgenda([], "2026-12-26")).toEqual([{ dayKey: "2026-12-26", entries: [] }]);
  });
});

describe("filterReservations", () => {
  const list = [
    reservation(1, { notes: "Graduation livestream" }),
    reservation(2, { reserved_by: 4, reserved_by_name: "Ben Tan", status: "cancelled", equipment_name: "Tripod" }),
    reservation(3, { reserved_by: 4, reserved_by_name: "Ben Tan", status: "fulfilled" }),
  ];
  const base = { search: "", status: "all" as const, scope: "everyone" as const, viewerId: 3 };

  test("search matches the item, the person or the purpose", () => {
    expect(filterReservations(list, { ...base, search: "tripod" }).map((r) => r.id)).toEqual([2]);
    expect(filterReservations(list, { ...base, search: " BEN " }).map((r) => r.id)).toEqual([2, 3]);
    expect(filterReservations(list, { ...base, search: "livestream" }).map((r) => r.id)).toEqual([1]);
  });

  test("status and 'mine' narrow the list", () => {
    expect(filterReservations(list, { ...base, status: "fulfilled" }).map((r) => r.id)).toEqual([3]);
    expect(filterReservations(list, { ...base, scope: "mine" }).map((r) => r.id)).toEqual([1]);
    expect(filterReservations(list, { ...base, scope: "mine", viewerId: 4, status: "cancelled" }).map((r) => r.id)).toEqual([2]);
    expect(filterReservations(list, base)).toHaveLength(3);
  });
});

describe("durations", () => {
  test("read in the largest sensible units", () => {
    expect(formatDuration(45 * 60_000)).toBe("45 minutes");
    expect(formatDuration(60 * 60_000)).toBe("1 hour");
    expect(formatDuration(150 * 60_000)).toBe("2 hours 30 minutes");
    expect(formatDuration(24 * 3_600_000)).toBe("1 day");
    expect(formatDuration(52 * 3_600_000)).toBe("2 days 4 hours");
    expect(reservationDuration(reservation(1))).toBe("4 hours");
    expect(reservationDuration(reservation(1, { end_time: "" }))).toBeNull();
  });
});

describe("the period", () => {
  const now = Date.parse("2026-12-24T02:00:00.000Z");

  test("must be complete, in order, not in the past and at most 30 days", () => {
    expect(periodProblem(null, "2026-12-25T02:00:00.000Z", now)).toBe("Choose a start and an end.");
    expect(periodProblem("2026-12-25T02:00:00.000Z", "2026-12-25T02:00:00.000Z", now)).toBe("The end must be after the start.");
    expect(periodProblem("2026-12-24T01:54:00.000Z", "2026-12-25T02:00:00.000Z", now)).toBe("Reservations cannot start in the past.");
    expect(periodProblem("2026-12-24T01:56:00.000Z", "2026-12-25T02:00:00.000Z", now)).toBeNull(); // within the 5 minute allowance
    expect(periodProblem("2026-12-25T02:00:00.000Z", "2027-01-24T02:00:01.000Z", now)).toBe("Reservations cannot be longer than 30 days.");
    expect(periodProblem("2026-12-25T02:00:00.000Z", "2027-01-24T02:00:00.000Z", now)).toBeNull();
  });

  test("datetime-local values become instants, or null", () => {
    expect(localInputToIso("2026-12-24T10:00")).toBe(new Date(2026, 11, 24, 10, 0).toISOString());
    expect(localInputToIso("")).toBeNull();
    expect(localInputToIso("garbage")).toBeNull();
  });

  test("the form starts from the next full hour, or 09:00 on a later picked day, for one day", () => {
    const at = new Date(2026, 11, 24, 14, 20).getTime();
    expect(defaultPeriod(at)).toEqual({ start: "2026-12-24T15:00", end: "2026-12-25T15:00" });
    expect(defaultPeriod(at, "2026-12-24")).toEqual({ start: "2026-12-24T15:00", end: "2026-12-25T15:00" });
    expect(defaultPeriod(at, "2026-12-20")).toEqual({ start: "2026-12-24T15:00", end: "2026-12-25T15:00" });
    expect(defaultPeriod(at, "2026-12-28")).toEqual({ start: "2026-12-28T09:00", end: "2026-12-29T09:00" });
  });
});

describe("availability", () => {
  const now = Date.parse("2026-12-20T00:00:00.000Z");
  const start = "2026-12-24T02:00:00.000Z";
  const end = "2026-12-24T06:00:00.000Z";
  const equipment = [
    item(1),
    item(2),
    item(3, { tags: ["Lens"] }),
    item(4, { status: "Unavailable (In Repairs)" }),
    item(5, { condition: "Broken", status: "Unavailable (Broken)" }),
    item(6, { status: "Checked Out", checked_out_by_name: "Ben Tan", expected_return_at: "2026-12-23T02:00:00.000Z" }),
  ];

  test("two periods clash when each starts before the other ends; touching ends do not", () => {
    const list = [
      reservation(1, { start_time: "2026-12-24T05:00:00.000Z", end_time: "2026-12-24T08:00:00.000Z" }),
      reservation(2, { start_time: "2026-12-24T06:00:00.000Z", end_time: "2026-12-24T09:00:00.000Z" }), // starts as ours ends
      reservation(3, { start_time: "2026-12-23T22:00:00.000Z", end_time: "2026-12-24T02:00:00.000Z" }), // ends as ours starts
      reservation(4, { start_time: "2026-12-24 01:00:00", end_time: "2026-12-24 03:00:00" }), // SQLite format, overlaps
      reservation(5, { status: "cancelled", start_time: start, end_time: end }),
      reservation(6, { status: "fulfilled", start_time: start, end_time: end }),
      reservation(7, { equipment_id: 2, start_time: start, end_time: end }),
    ];
    expect(findClashes(list, 1, start, end).map((r) => r.id)).toEqual([4, 1]);
    expect(findClashes(list, 2, start, end).map((r) => r.id)).toEqual([7]);
    expect(findClashes(list, 1, "bad", end)).toEqual([]);
  });

  test("items that cannot be reserved say why in the server's words", () => {
    expect(reservableProblem(item(1))).toBeNull();
    expect(reservableProblem(item(1, { condition: "Impaired" }))).toBeNull();
    expect(reservableProblem(equipment[4])).toBe('"Camera 5" cannot be reserved: its condition is Broken.');
    expect(reservableProblem(equipment[3])).toBe('"Camera 4" cannot be reserved: it is Unavailable (In Repairs).');
  });

  test("alternatives share a tag, can be reserved and are free for the period", () => {
    const list = [reservation(1, { equipment_id: 2, start_time: start, end_time: end })];
    expect(suggestAlternatives(equipment, [], 1, start, end).map((e) => e.id)).toEqual([2, 6]);
    expect(suggestAlternatives(equipment, list, 1, start, end).map((e) => e.id)).toEqual([6]);
    expect(suggestAlternatives(equipment, [], 1, start, end, 1).map((e) => e.id)).toEqual([2]);
    expect(suggestAlternatives([item(1, { tags: [] }), item(2)], [], 1, start, end)).toEqual([]);
  });

  test("the check walks from incomplete to a verdict", () => {
    const input = { equipment, reservations: [] as Reservation[], now };
    expect(checkAvailability({ ...input, equipmentId: null, startIso: start, endIso: end })).toEqual({ state: "incomplete" });
    expect(checkAvailability({ ...input, equipmentId: 1, startIso: null, endIso: end })).toEqual({ state: "incomplete" });
    expect(checkAvailability({ ...input, equipmentId: 5, startIso: null, endIso: null })).toMatchObject({ state: "unreservable" });
    expect(checkAvailability({ ...input, equipmentId: 1, startIso: end, endIso: start })).toEqual({
      state: "invalid",
      message: "The end must be after the start.",
    });
    expect(checkAvailability({ ...input, equipmentId: 1, startIso: start, endIso: end })).toEqual({
      state: "free",
      otherBookings: [],
      loan: null,
    });
  });

  test("a clash names who has it and offers other items", () => {
    const mine = reservation(1, { start_time: "2026-12-24T03:00:00.000Z", end_time: "2026-12-24T04:00:00.000Z" });
    const result = checkAvailability({ equipmentId: 1, startIso: start, endIso: end, equipment, reservations: [mine], now });
    expect(result).toMatchObject({ state: "clash", clashes: [mine] });
    if (result.state === "clash") expect(result.alternatives.map((e) => e.id)).toEqual([2, 6]);
  });

  test("a free item shows its other bookings and whether it is out on loan", () => {
    const later = reservation(1, { equipment_id: 6, start_time: "2026-12-26T02:00:00.000Z", end_time: "2026-12-27T02:00:00.000Z" });
    const over = reservation(2, { equipment_id: 6, start_time: "2026-12-01T02:00:00.000Z", end_time: "2026-12-02T02:00:00.000Z" });
    const result = checkAvailability({ equipmentId: 6, startIso: start, endIso: end, equipment, reservations: [later, over], now });
    expect(result).toEqual({
      state: "free",
      otherBookings: [later],
      loan: { borrower: "Ben Tan", dueAt: "2026-12-23T02:00:00.000Z", mayNotBeBack: false },
    });

    const lateLoan = [item(6, { status: "Checked Out", checked_out_by_name: null, expected_return_at: null })];
    expect(
      checkAvailability({ equipmentId: 6, startIso: start, endIso: end, equipment: lateLoan, reservations: [], now })
    ).toMatchObject({ state: "free", loan: { borrower: "someone", dueAt: null, mayNotBeBack: true } });
  });

  test("a refused check-out explains that the reservation is still confirmed", () => {
    expect(fulfilFailureHint("Equipment is not available for checkout (current status: Checked Out).")).toContain("still confirmed");
    expect(fulfilFailureHint("Equipment is already checked out.")).toContain("still confirmed");
    expect(fulfilFailureHint("Reservation is already cancelled.")).toBeNull();
  });
});

describe("the new-reservation form", () => {
  const valid = { equipmentId: 1, start: "2026-12-24T10:00", end: "2026-12-25T10:00", purpose: "" };
  const issues = (values: unknown) => {
    const result = reservationFormSchema.safeParse(values);
    return result.success ? [] : result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  };

  test("accepts a complete form", () => {
    expect(issues(valid)).toEqual([]);
  });

  test("asks for the item, both times, and an end after the start", () => {
    expect(issues({ ...valid, equipmentId: null })).toEqual(["equipmentId: Choose the item to reserve"]);
    expect(issues({ ...valid, start: "", end: "" })).toEqual(["start: Choose when it starts", "end: Choose when it ends"]);
    expect(issues({ ...valid, end: valid.start })).toEqual(["end: The end must be after the start"]);
    expect(issues({ ...valid, purpose: "x".repeat(1001) })).toEqual(["purpose: Keep the purpose under 1000 characters"]);
  });
});

describe("reservation API calls", () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });
  const respond = (status: number, body: unknown) => {
    global.fetch = jest.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  };
  const call = () => (global.fetch as jest.Mock).mock.calls[0];

  test("creating sends the same body as the previous screen", async () => {
    respond(201, reservation(9));
    await createReservation({ equipmentId: 1, startIso: "2026-12-24T02:00:00.000Z", endIso: "2026-12-24T06:00:00.000Z", purpose: "Shoot" });
    expect(call()[0]).toBe("/api/reservations");
    expect(call()[1].method).toBe("POST");
    expect(JSON.parse(call()[1].body)).toEqual({
      equipment_id: 1,
      start_date: "2026-12-24T02:00:00.000Z",
      end_date: "2026-12-24T06:00:00.000Z",
      purpose: "Shoot",
    });
  });

  test("an overlap is refused in the server's words", async () => {
    respond(409, { error: "Equipment already reserved between Thu, 24 Dec 2026, 10:00 and Thu, 24 Dec 2026, 14:00." });
    await expect(
      createReservation({ equipmentId: 1, startIso: "2026-12-24T02:00:00.000Z", endIso: "2026-12-24T06:00:00.000Z", purpose: "" })
    ).rejects.toMatchObject({ status: 409, message: expect.stringContaining("already reserved between") });
  });

  test("cancel is a DELETE and check-out a PATCH with the fulfil action", async () => {
    respond(200, { success: true });
    await cancelReservation(7);
    expect(call()[0]).toBe("/api/reservations/7");
    expect(call()[1].method).toBe("DELETE");

    respond(200, { success: true, checkout: { id: 1 } });
    await fulfilReservation(7);
    expect(call()[0]).toBe("/api/reservations/7");
    expect(call()[1].method).toBe("PATCH");
    expect(JSON.parse(call()[1].body)).toEqual({ action: "fulfill" });
  });
});
