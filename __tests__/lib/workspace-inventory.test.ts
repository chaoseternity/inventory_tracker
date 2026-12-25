/** Inventory and Tags screens: URL state, filtering, form rules, item actions, labels, tags. */
import { ApiError } from "@/lib/client/api";
import { ambiguousNameCandidates } from "@/lib/client/inventory/api";
import {
  borrowerProblem,
  buildCheckoutRequest,
  CheckoutFormSchema,
  ownName,
} from "@/lib/client/inventory/checkout";
import {
  conditionAfterStatusChange,
  editScopeFor,
  EquipmentFormSchema,
  formValuesFromEquipment,
  isDerivedStatus,
  NEW_EQUIPMENT_DEFAULTS,
  statusAfterConditionChange,
  statusLockedByCondition,
  statusOptionsFor,
  tagNameProblem,
  toUpdatePayload,
} from "@/lib/client/inventory/equipment-form";
import {
  activeFilterCount,
  clearFilters,
  countOverdue,
  currentWhereabouts,
  DEFAULT_INVENTORY_QUERY,
  filterEquipment,
  hasAnyFilter,
  idPartLevels,
  inventoryHref,
  isOverdue,
  locationOptions,
  parseInventoryQuery,
  parseStatusFilter,
  serializeInventoryQuery,
  setIdPart,
  sortEquipment,
  statusFilterSlug,
  tagOptions,
  type InventoryQuery,
} from "@/lib/client/inventory/filters";
import { formatCountdown, handoverExpiry, phaseForStatus, secondsUntil } from "@/lib/client/inventory/handover";
import { buildHistory, canHandOver, isBorrower, isStationLoan, itemActionsFor } from "@/lib/client/inventory/item";
import {
  barcodeFallbackValue,
  barcodeFileName,
  barcodeZipFileName,
  labelCodeValue,
  spreadsheetFileName,
  todayStamp,
} from "@/lib/client/inventory/labels";
import {
  addableEquipment,
  itemsForTag,
  tagRows,
  withEquipmentTagged,
  withEquipmentUntagged,
  withTagAdded,
  withTagRemoved,
} from "@/lib/client/inventory/tags";
import type { Checkout, Equipment, EquipmentDetail } from "@/lib/types";

function eq(id: number, overrides: Partial<Equipment> = {}): Equipment {
  return {
    id,
    name: `Item ${id}`,
    tags: ["Camera"],
    description: null,
    serial_number: null,
    condition: "Working",
    location: "Media Room",
    status: "Available",
    created_at: "2026-01-01 00:00:00",
    updated_at: "2026-01-01 00:00:00",
    active_checkout_id: null,
    checked_out_by: null,
    checked_out_by_name: null,
    checked_out_at: null,
    expected_return_at: null,
    checkout_location: null,
    ...overrides,
  };
}

function loan(overrides: Partial<Checkout> = {}): Checkout {
  return {
    id: 1,
    equipment_id: 1,
    checked_out_by: 3,
    checked_out_by_name: "Mia Wong",
    checked_out_at: "2026-03-01 02:00:00",
    expected_return_at: null,
    returned_at: null,
    notes: "Shoot",
    checkout_location: null,
    ...overrides,
  };
}

const q = (overrides: Partial<InventoryQuery> = {}): InventoryQuery => ({ ...DEFAULT_INVENTORY_QUERY, ...overrides });
const params = (search: string) => new URLSearchParams(search);

describe("status filter in the URL", () => {
  test("reads the short form, the full name and aliases", () => {
    expect(parseStatusFilter("checked-out")).toBe("Checked Out");
    expect(parseStatusFilter("Checked Out")).toBe("Checked Out");
    expect(parseStatusFilter("CHECKED_OUT")).toBe("Checked Out");
    expect(parseStatusFilter("available")).toBe("Available");
    expect(parseStatusFilter("Unavailable (In Repairs)")).toBe("Unavailable (In Repairs)");
    expect(parseStatusFilter("in-rehearsal")).toBe("In Event (Rehearsal)");
    expect(parseStatusFilter("In Event (Rehearsal)")).toBe("In Event (Rehearsal)");
    expect(parseStatusFilter("out")).toBe("Checked Out");
    expect(parseStatusFilter("late")).toBe("overdue");
    expect(parseStatusFilter("overdue")).toBe("overdue");
    expect(parseStatusFilter("unavailable")).toBe("unavailable");
  });

  test("ignores what it does not know", () => {
    expect(parseStatusFilter(null)).toBeNull();
    expect(parseStatusFilter("")).toBeNull();
    expect(parseStatusFilter("   ")).toBeNull();
    expect(parseStatusFilter("exploded")).toBeNull();
  });

  test("every status round-trips through its slug", () => {
    const all = [
      "Available",
      "Checked Out",
      "In Event",
      "In Event (Rehearsal)",
      "Unavailable (In Repairs)",
      "Unavailable (Broken)",
      "Unavailable (Missing)",
      "Unavailable (Retired)",
      "overdue",
      "unavailable",
    ] as const;
    for (const status of all) expect(parseStatusFilter(statusFilterSlug(status))).toBe(status);
  });
});

describe("catalogue state in the URL", () => {
  test("an empty address is the default state", () => {
    expect(parseInventoryQuery(params(""))).toEqual(DEFAULT_INVENTORY_QUERY);
    expect(serializeInventoryQuery(DEFAULT_INVENTORY_QUERY)).toBe("");
  });

  test("reads every parameter", () => {
    expect(
      parseInventoryQuery(
        params("q=sony&status=checked-out&tag=SD+Card+(Photo)&condition=IMPAIRED&location=Showroom&id=sd-p&sort=name&view=cards")
      )
    ).toEqual({
      q: "sony",
      status: "Checked Out",
      tag: "SD Card (Photo)",
      condition: "Impaired",
      location: "Showroom",
      idParts: ["SD", "P"],
      sort: "name",
      view: "cards",
    });
  });

  test("unknown values fall back instead of breaking the page", () => {
    expect(parseInventoryQuery(params("status=nope&condition=shiny&sort=price&view=map&tag=%20"))).toEqual(
      DEFAULT_INVENTORY_QUERY
    );
  });

  test("writing then reading gives the same state", () => {
    const state = q({
      q: "a7 iv",
      status: "overdue",
      tag: "Laptop",
      condition: "Broken",
      location: "Cabinet A - Shelf 2",
      idParts: ["CAM", "A", "1"],
      sort: "id",
      view: "cards",
    });
    expect(parseInventoryQuery(params(serializeInventoryQuery(state)))).toEqual(state);
  });

  test("defaults and blank search are left out of the address", () => {
    expect(serializeInventoryQuery(q({ q: "   " }))).toBe("");
    expect(serializeInventoryQuery(q({ status: "Checked Out" }))).toBe("status=checked-out");
  });

  test("links from other pages", () => {
    expect(inventoryHref()).toBe("/inventory");
    expect(inventoryHref({ status: "overdue" })).toBe("/inventory?status=overdue");
    expect(inventoryHref({ tag: "SD Card (Photo)" })).toBe("/inventory?tag=SD+Card+%28Photo%29");
    expect(parseInventoryQuery(params(inventoryHref({ tag: "SD Card (Photo)" }).split("?")[1])).tag).toBe("SD Card (Photo)");
  });

  test("counting and clearing filters", () => {
    const state = q({ q: "x", status: "Available", tag: "Laptop", idParts: ["A"], sort: "name", view: "cards" });
    expect(activeFilterCount(state)).toBe(3);
    expect(hasAnyFilter(state)).toBe(true);
    expect(hasAnyFilter(q({ sort: "name", view: "cards" }))).toBe(false);
    expect(hasAnyFilter(q({ q: "x" }))).toBe(true);
    expect(clearFilters(state)).toEqual(q({ sort: "name", view: "cards" }));
  });
});

describe("filtering the catalogue", () => {
  const NOW = Date.parse("2026-03-10T04:00:00Z");
  const items: Equipment[] = [
    eq(1, { name: "Sony A7 IV", serial_number: "CAM-A-1", tags: ["Camera"], location: "Showroom" }),
    eq(2, {
      name: "MacBook Pro",
      serial_number: "LAP-1",
      tags: ["Laptop"],
      status: "Checked Out",
      active_checkout_id: 9,
      checked_out_by: 3,
      checked_out_by_name: "Mia Wong",
      expected_return_at: "2026-03-01",
      checkout_location: "Hall B",
    }),
    eq(3, {
      name: "Tripod",
      tags: ["Support", "Camera"],
      status: "Checked Out",
      active_checkout_id: 10,
      checked_out_by_name: "Guest Gia",
      expected_return_at: "2026-03-20",
    }),
    eq(4, { name: "Old mixer", serial_number: "AV-M-2", tags: ["Audio"], condition: "Broken", status: "Unavailable (Broken)" }),
    eq(5, { name: "Lost lens", serial_number: "CAM-L-9", tags: ["Camera"], condition: "Missing", status: "Unavailable (Missing)" }),
  ];
  const ids = (list: Equipment[]) => list.map((item) => item.id);

  test("no filter keeps everything in order", () => {
    expect(ids(filterEquipment(items, q(), NOW))).toEqual([1, 2, 3, 4, 5]);
  });

  test("search covers name, label code and its parts, location, tags, borrower and EQ-<id>", () => {
    expect(ids(filterEquipment(items, q({ q: "  SONY " }), NOW))).toEqual([1]);
    expect(ids(filterEquipment(items, q({ q: "cam-a" }), NOW))).toEqual([1]);
    expect(ids(filterEquipment(items, q({ q: "lap" }), NOW))).toEqual([2]);
    expect(ids(filterEquipment(items, q({ q: "showroom" }), NOW))).toEqual([1]);
    expect(ids(filterEquipment(items, q({ q: "audio" }), NOW))).toEqual([4]);
    expect(ids(filterEquipment(items, q({ q: "mia" }), NOW))).toEqual([2]);
    expect(ids(filterEquipment(items, q({ q: "eq-3" }), NOW))).toEqual([3]);
    expect(filterEquipment(items, q({ q: "zzz" }), NOW)).toEqual([]);
  });

  test("status, tag, condition and location are exact", () => {
    expect(ids(filterEquipment(items, q({ status: "Checked Out" }), NOW))).toEqual([2, 3]);
    expect(ids(filterEquipment(items, q({ status: "unavailable" }), NOW))).toEqual([4, 5]);
    expect(ids(filterEquipment(items, q({ tag: "Camera" }), NOW))).toEqual([1, 3, 5]);
    expect(ids(filterEquipment(items, q({ tag: "Cam" }), NOW))).toEqual([]);
    expect(ids(filterEquipment(items, q({ condition: "Broken" }), NOW))).toEqual([4]);
    expect(ids(filterEquipment(items, q({ location: "Showroom" }), NOW))).toEqual([1]);
  });

  test("filters combine", () => {
    expect(ids(filterEquipment(items, q({ tag: "Camera", status: "Checked Out" }), NOW))).toEqual([3]);
    expect(ids(filterEquipment(items, q({ tag: "Camera", q: "lens", status: "unavailable" }), NOW))).toEqual([5]);
  });

  test("overdue means the due moment has passed; a date-only due date lasts the whole day", () => {
    expect(ids(filterEquipment(items, q({ status: "overdue" }), NOW))).toEqual([2]);
    expect(countOverdue(items, NOW)).toBe(1);
    // 2026-03-20 in Singapore ends at 15:59:59Z that day.
    const item = items[2];
    expect(isOverdue(item, Date.parse("2026-03-20T15:00:00Z"))).toBe(false);
    expect(isOverdue(item, Date.parse("2026-03-20T16:30:00Z"))).toBe(true);
    // Only loans can be overdue.
    expect(isOverdue(eq(9, { expected_return_at: "2020-01-01" }), NOW)).toBe(false);
  });

  test("before the clock is known nothing is counted, and the overdue filter keeps loans with a due date", () => {
    expect(countOverdue(items, null)).toBe(0);
    expect(ids(filterEquipment(items, q({ status: "overdue" }), null))).toEqual([2, 3]);
  });

  test("label-code prefix filter", () => {
    expect(ids(filterEquipment(items, q({ idParts: ["CAM"] }), NOW))).toEqual([1, 5]);
    expect(ids(filterEquipment(items, q({ idParts: ["CAM", "L"] }), NOW))).toEqual([5]);
    expect(ids(filterEquipment(items, q({ idParts: ["CAM", "L", "1"] }), NOW))).toEqual([]);
  });

  test("the cascade offers only parts that exist under what is picked", () => {
    expect(idPartLevels(items, [])).toEqual([["AV", "CAM", "LAP"]]);
    expect(idPartLevels(items, ["CAM"])).toEqual([["AV", "CAM", "LAP"], ["A", "L"]]);
    expect(idPartLevels(items, ["CAM", "A"])).toEqual([["AV", "CAM", "LAP"], ["A", "L"], ["1"]]);
    // LAP-1 has nothing under its second part.
    expect(idPartLevels(items, ["LAP", "1"])).toEqual([["AV", "CAM", "LAP"], ["1"]]);
    expect(idPartLevels([eq(1)], [])).toEqual([]);
  });

  test("picking a part clears the levels below it", () => {
    expect(setIdPart(["CAM", "A", "1"], 1, "L")).toEqual(["CAM", "L"]);
    expect(setIdPart(["CAM", "A", "1"], 0, null)).toEqual([]);
    expect(setIdPart([], 0, "AV")).toEqual(["AV"]);
  });

  test("options for the tag and location filters", () => {
    expect(tagOptions(items)).toEqual(["Audio", "Camera", "Laptop", "Support"]);
    expect(locationOptions([eq(1, { location: "Shelf 10" }), eq(2, { location: "Shelf 2" }), eq(3, { location: "Shelf 2" })])).toEqual([
      "Shelf 2",
      "Shelf 10",
    ]);
  });

  test("sorting", () => {
    const list = [
      eq(1, { name: "Zoom", serial_number: "B-2", status: "Checked Out", updated_at: "2026-02-01 00:00:00" }),
      eq(2, { name: "Apple", serial_number: "A-10", status: "Available", updated_at: "2026-03-01 00:00:00" }),
      eq(3, { name: "Mic", serial_number: "A-2", status: "Unavailable (Broken)", updated_at: "2026-01-01 00:00:00" }),
    ];
    expect(ids(sortEquipment(list, "updated"))).toEqual([2, 1, 3]);
    expect(ids(sortEquipment(list, "name"))).toEqual([2, 3, 1]);
    expect(ids(sortEquipment(list, "status"))).toEqual([2, 1, 3]);
    expect(ids(sortEquipment(list, "id"))).toEqual([3, 2, 1]);
    // The input is not reordered.
    expect(ids(list)).toEqual([1, 2, 3]);
  });

  test("where an item is right now", () => {
    expect(currentWhereabouts(items[0])).toBe("Showroom");
    expect(currentWhereabouts(items[1])).toBe("Hall B");
    expect(currentWhereabouts(items[2])).toBe("With Guest Gia");
    expect(currentWhereabouts(eq(7, { status: "In Event", active_event_location: "Auditorium" }))).toBe("Auditorium");
    expect(currentWhereabouts(eq(7, { status: "In Event" }))).toBe("Media Room");
  });
});

describe("item form rules", () => {
  const valid = { ...NEW_EQUIPMENT_DEFAULTS, name: "Camera", tags: ["Camera"], location: "Media Room" };

  test("a complete form passes and is trimmed", () => {
    const parsed = EquipmentFormSchema.safeParse({ ...valid, name: "  Camera  ", serial_number: " A-1 " });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.name).toBe("Camera");
      expect(parsed.data.serial_number).toBe("A-1");
    }
  });

  test("name, a tag and a location are required", () => {
    const messages = (input: unknown) => {
      const parsed = EquipmentFormSchema.safeParse(input);
      return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
    };
    expect(messages({ ...valid, name: "   " })).toContain("Name is required");
    expect(messages({ ...valid, tags: [] })).toContain("Choose at least one tag");
    expect(messages({ ...valid, location: "" })).toContain("Choose where this item is kept");
    expect(messages({ ...valid, tags: ["a,b"] })).toContain("Tag names cannot contain a comma");
    expect(messages({ ...valid, name: "x".repeat(201) })).toContain("Name cannot exceed 200 characters");
    expect(messages({ ...valid, tags: Array.from({ length: 21 }, (_, i) => `t${i}`) })).toContain(
      "An item can have at most 20 tags"
    );
  });

  test("tag names follow the server's rule", () => {
    expect(tagNameProblem("Camera")).toBeNull();
    expect(tagNameProblem("  ")).toBe("Tag name cannot be empty.");
    expect(tagNameProblem("a, b")).toBe("Tag name cannot contain a comma.");
    expect(tagNameProblem("x".repeat(51))).toBe("Tag name cannot exceed 50 characters.");
    expect(tagNameProblem("x".repeat(50))).toBeNull();
  });

  test("the statuses on offer depend on the condition", () => {
    expect(statusOptionsFor("Working")).toEqual(["Available", "Unavailable (Missing)"]);
    expect(statusOptionsFor("Impaired")).toEqual(["Available", "Unavailable (In Repairs)", "Unavailable (Missing)"]);
    expect(statusOptionsFor("Broken")).toEqual(["Unavailable (Broken)", "Unavailable (In Repairs)"]);
    expect(statusOptionsFor("Missing")).toEqual(["Unavailable (Missing)"]);
    expect(statusOptionsFor("Retired")).toEqual(["Unavailable (Retired)"]);
    expect(statusLockedByCondition("Missing")).toBe(true);
    expect(statusLockedByCondition("Retired")).toBe(true);
    expect(statusLockedByCondition("Broken")).toBe(false);
  });

  test("changing the condition moves the status with it", () => {
    expect(statusAfterConditionChange("Missing", "Available")).toBe("Unavailable (Missing)");
    expect(statusAfterConditionChange("Retired", "Available")).toBe("Unavailable (Retired)");
    expect(statusAfterConditionChange("Broken", "Available")).toBe("Unavailable (Broken)");
    expect(statusAfterConditionChange("Broken", "Unavailable (In Repairs)")).toBe("Unavailable (In Repairs)");
    expect(statusAfterConditionChange("Working", "Unavailable (Broken)")).toBe("Available");
    expect(statusAfterConditionChange("Working", "Unavailable (In Repairs)")).toBe("Available");
    expect(statusAfterConditionChange("Impaired", "Unavailable (In Repairs)")).toBe("Unavailable (In Repairs)");
    expect(statusAfterConditionChange("Working", "Available")).toBe("Available");
  });

  test("a status that comes from a loan or an event is never changed or sent", () => {
    expect(isDerivedStatus("Checked Out")).toBe(true);
    expect(isDerivedStatus("In Event")).toBe(true);
    expect(isDerivedStatus("In Event (Rehearsal)")).toBe(true);
    expect(isDerivedStatus("Available")).toBe(false);
    expect(statusAfterConditionChange("Broken", "Checked Out")).toBe("Checked Out");
    expect(toUpdatePayload({ ...valid, status: "Checked Out" })).not.toHaveProperty("status");
    expect(toUpdatePayload({ ...valid, status: "In Event" })).not.toHaveProperty("status");
    expect(toUpdatePayload({ ...valid, status: "Unavailable (Broken)" }).status).toBe("Unavailable (Broken)");
  });

  test("changing the status moves the condition with it", () => {
    expect(conditionAfterStatusChange("Unavailable (Missing)", "Working")).toBe("Missing");
    expect(conditionAfterStatusChange("Unavailable (Retired)", "Working")).toBe("Retired");
    expect(conditionAfterStatusChange("Available", "Missing")).toBe("Working");
    expect(conditionAfterStatusChange("Available", "Impaired")).toBe("Impaired");
  });

  test("the edit form starts from the item", () => {
    expect(
      formValuesFromEquipment({
        name: "Cam",
        tags: ["Camera"],
        description: null,
        serial_number: null,
        condition: "Impaired",
        location: "Showroom",
        status: "Checked Out",
      })
    ).toEqual({
      name: "Cam",
      tags: ["Camera"],
      description: "",
      serial_number: "",
      condition: "Impaired",
      location: "Showroom",
      status: "Checked Out",
    });
  });

  test("who may edit what", () => {
    expect(editScopeFor("developer")).toBe("all");
    expect(editScopeFor("admin")).toBe("all");
    expect(editScopeFor("verified")).toBe("description");
    expect(editScopeFor("viewer")).toBe("none");
  });
});

describe("item page actions", () => {
  const available = { status: "Available" as const, active_checkout: null };
  const onLoanTo = (userId: number | null, extra: Partial<Checkout> = {}) => ({
    status: "Checked Out" as const,
    active_checkout: loan({ checked_out_by: userId, ...extra }),
  });

  test("an available item: members check out, viewers only look", () => {
    expect(itemActionsFor(available, { id: 3, role: "verified" })).toEqual({
      primary: "checkout",
      secondary: ["edit-description", "label", "shelf"],
    });
    expect(itemActionsFor(available, { id: 2, role: "admin" })).toEqual({
      primary: "checkout",
      secondary: ["edit", "label", "shelf", "delete"],
    });
    expect(itemActionsFor(available, { id: 5, role: "viewer" })).toEqual({ primary: null, secondary: ["label", "shelf"] });
  });

  test("on loan: the borrower and admins return it; other members can ask from the menu", () => {
    expect(itemActionsFor(onLoanTo(3), { id: 3, role: "verified" }).primary).toBe("return");
    const other = itemActionsFor(onLoanTo(3), { id: 4, role: "verified" });
    expect(other.primary).toBeNull();
    expect(other.secondary).toEqual(["return", "edit-description", "label", "shelf"]);
    expect(itemActionsFor(onLoanTo(3), { id: 2, role: "admin" })).toEqual({
      primary: "return",
      secondary: ["edit", "label", "shelf", "delete"],
    });
    expect(itemActionsFor(onLoanTo(3), { id: 5, role: "viewer" })).toEqual({ primary: null, secondary: ["label", "shelf"] });
  });

  test("hand over is for an admin's own loan that was not made at the barcode station", () => {
    expect(itemActionsFor(onLoanTo(2), { id: 2, role: "admin" }).secondary).toContain("handover");
    expect(itemActionsFor(onLoanTo(1), { id: 1, role: "developer" }).secondary).toContain("handover");
    expect(canHandOver(onLoanTo(3), { id: 2, role: "admin" })).toBe(false);
    expect(canHandOver(onLoanTo(3), { id: 3, role: "verified" })).toBe(false);
    expect(canHandOver(onLoanTo(2, { nfc_value: "M-0002" }), { id: 2, role: "admin" })).toBe(false);
    expect(canHandOver(available, { id: 2, role: "admin" })).toBe(false);
  });

  test("an item nobody can check out: admins edit it", () => {
    const broken = { status: "Unavailable (Broken)" as const, active_checkout: null };
    expect(itemActionsFor(broken, { id: 2, role: "admin" }).primary).toBe("edit");
    expect(itemActionsFor(broken, { id: 3, role: "verified" })).toEqual({
      primary: null,
      secondary: ["edit-description", "label", "shelf"],
    });
  });

  test("whose loan it is", () => {
    expect(isBorrower(onLoanTo(3), 3)).toBe(true);
    expect(isBorrower(onLoanTo(3), 4)).toBe(false);
    expect(isBorrower(onLoanTo(null), 0)).toBe(false);
    expect(isBorrower(available, 3)).toBe(false);
    expect(isStationLoan(loan())).toBe(false);
    expect(isStationLoan(loan({ nfc_value: "M-0003" }))).toBe(true);
    expect(isStationLoan(loan({ checked_out_by: null }))).toBe(true);
  });
});

describe("item history", () => {
  const NOW = Date.parse("2026-03-10T00:00:00Z");
  const detail: Pick<EquipmentDetail, "checkouts" | "event_logs"> = {
    checkouts: [
      loan({ id: 1, checked_out_at: "2026-01-01 00:00:00", returned_at: "2026-01-05 00:00:00" }),
      loan({ id: 2, checked_out_at: "2026-03-01 00:00:00", expected_return_at: "2026-03-20" }),
      loan({ id: 3, checked_out_at: "2026-02-01 00:00:00", returned_at: "2026-02-02 00:00:00" }),
    ],
    event_logs: [
      {
        event_id: 7,
        event_name: "Concert",
        event_location: "Hall",
        start_time: "2026-02-10 10:00:00",
        end_time: "2026-02-10 14:00:00",
        is_rehearsal: false,
        added_at: "2026-02-01 00:00:00",
      },
      {
        event_id: 8,
        event_name: "Open day",
        event_location: "Foyer",
        start_time: "2026-04-01 10:00:00",
        end_time: "2026-04-01 14:00:00",
        is_rehearsal: true,
        added_at: "2026-03-01 00:00:00",
      },
    ] as EquipmentDetail["event_logs"],
  };

  test("loans and events in one list, latest return or end first", () => {
    const history = buildHistory(detail, NOW);
    expect(history.map((entry) => entry.id)).toEqual([
      "ev-8-2026-03-01 00:00:00",
      "ch-2",
      "ev-7-2026-02-01 00:00:00",
      "ch-3",
      "ch-1",
    ]);
  });

  test("open loans and events still to come are not finished", () => {
    const byId = Object.fromEntries(buildHistory(detail, NOW).map((entry) => [entry.id, entry.finished]));
    expect(byId["ch-1"]).toBe(true);
    expect(byId["ch-2"]).toBe(false);
    expect(byId["ev-7-2026-02-01 00:00:00"]).toBe(true);
    expect(byId["ev-8-2026-03-01 00:00:00"]).toBe(false);
  });

  test("an item with no history", () => {
    expect(buildHistory({ checkouts: [], event_logs: undefined }, NOW)).toEqual([]);
  });
});

describe("check-out form", () => {
  const admin = { id: 2, name: "Ada Lim", email: "admin@club.test", isAdmin: true };
  const member = { id: 3, name: "Mia Wong", email: "mia@club.test", isAdmin: false };
  const values = { notes: "  Shoot  ", expected_return_at: "", checkout_location: "" };

  test("a purpose is required; due date and location are optional", () => {
    expect(CheckoutFormSchema.safeParse(values).success).toBe(true);
    const empty = CheckoutFormSchema.safeParse({ ...values, notes: "   " });
    expect(empty.success).toBe(false);
    if (!empty.success) expect(empty.error.issues[0].message).toBe("Say what it is for");
    expect(CheckoutFormSchema.safeParse({ ...values, expected_return_at: "2026-03-20" }).success).toBe(true);
    expect(CheckoutFormSchema.safeParse({ ...values, expected_return_at: "soon" }).success).toBe(false);
  });

  test("a member checks out under their own name; the server takes the account from the session", () => {
    expect(buildCheckoutRequest(member, { kind: "self" }, values)).toEqual({
      checked_out_by_name: "Mia Wong",
      notes: "Shoot",
    });
    // A member cannot check out for someone else, whatever the form says.
    expect(buildCheckoutRequest(member, { kind: "member", id: 4, name: "Ben Koh" }, values)).toEqual({
      checked_out_by_name: "Mia Wong",
      notes: "Shoot",
    });
  });

  test("an admin's own loan carries their account id, so it cannot land on a namesake", () => {
    expect(buildCheckoutRequest(admin, { kind: "self" }, values)).toEqual({
      checked_out_by_name: "Ada Lim",
      checked_out_by_id: 2,
      notes: "Shoot",
    });
  });

  test("on behalf of a member: by account id", () => {
    expect(
      buildCheckoutRequest(admin, { kind: "member", id: 3, name: "Mia Wong" }, {
        notes: "Shoot",
        expected_return_at: "2026-03-20",
        checkout_location: " Hall B ",
      })
    ).toEqual({
      checked_out_by_name: "Mia Wong",
      checked_out_by_id: 3,
      notes: "Shoot",
      expected_return_at: "2026-03-20",
      checkout_location: "Hall B",
    });
  });

  test("a typed name is sent as a name only, for the server to resolve", () => {
    expect(buildCheckoutRequest(admin, { kind: "name", name: " Guest Gia " }, values)).toEqual({
      checked_out_by_name: "Guest Gia",
      notes: "Shoot",
    });
    expect(borrowerProblem({ kind: "name", name: "  " })).toBe("Enter the member's name");
    expect(borrowerProblem({ kind: "name", name: "Gia" })).toBeNull();
    expect(borrowerProblem({ kind: "self" })).toBeNull();
  });

  test("the name used for one's own loan", () => {
    expect(ownName({ name: " Mia ", email: "m@x" })).toBe("Mia");
    expect(ownName({ name: "", email: "m@x" })).toBe("m@x");
    expect(ownName({ name: "", email: "" })).toBe("Member");
  });

  test("the server's question about same-named members", () => {
    const ambiguous = new ApiError(409, "Several members are named Sam.", {
      error: "Several members are named Sam.",
      ambiguous_name: true,
      candidates: [{ id: 7, name: "Sam", email: "sam1@club.test" }, { id: 8, name: "Sam" }, { nope: true }, null],
    });
    expect(ambiguousNameCandidates(ambiguous)).toEqual([
      { id: 7, name: "Sam", email: "sam1@club.test" },
      { id: 8, name: "Sam", email: undefined },
    ]);
    // Any other refusal (already reserved, not available) is not a question.
    expect(ambiguousNameCandidates(new ApiError(409, "Already reserved", { error: "Already reserved" }))).toBeNull();
    expect(ambiguousNameCandidates(new ApiError(400, "x", { ambiguous_name: true, candidates: [] }))).toBeNull();
    expect(ambiguousNameCandidates(new Error("offline"))).toBeNull();
  });
});

describe("handover code", () => {
  test("countdown", () => {
    expect(secondsUntil(10_500, 0)).toBe(10);
    expect(secondsUntil(1_000, 5_000)).toBe(0);
    expect(formatCountdown(847)).toBe("14:07");
    expect(formatCountdown(59)).toBe("0:59");
    expect(formatCountdown(-3)).toBe("0:00");
  });

  test("expiry comes from the server's time; an unreadable one counts as expired now", () => {
    expect(handoverExpiry({ expires_at: "2026-03-10 00:15:00" }, 0)).toBe(Date.parse("2026-03-10T00:15:00Z"));
    expect(handoverExpiry({ expires_at: "" }, 1234)).toBe(1234);
  });

  test("what the code's status means for the dialog", () => {
    expect(phaseForStatus("active")).toBe("active");
    expect(phaseForStatus("claimed")).toBe("claimed");
    expect(phaseForStatus("expired")).toBe("expired");
    expect(phaseForStatus("revoked")).toBe("ended");
  });
});

describe("labels and file names", () => {
  test("the code a label carries", () => {
    expect(labelCodeValue({ id: 5, name: "Cam", serial_number: " CAM-A-1 " })).toBe("CAM-A-1");
    expect(labelCodeValue({ id: 5, name: "Cam", serial_number: null })).toBe("EQ-5");
    expect(labelCodeValue({ name: " Cam " })).toBe("Cam");
    expect(labelCodeValue(null)).toBe("EQUIPMENT");
  });

  test("barcode fallback and file names", () => {
    expect(barcodeFallbackValue("CAM/A 1é")).toBe("CAMA1");
    expect(barcodeFallbackValue("é", "EQ-5")).toBe("EQ-5");
    expect(barcodeFileName({ id: 5, serial_number: "CAM/A:1" })).toBe("CAM-A-1.png");
    expect(barcodeFileName({ id: 5, serial_number: null })).toBe("equipment_5.png");
  });

  test("downloads are dated in the club's time zone", () => {
    // 17:00 UTC on the 9th is already the 10th in Singapore.
    const now = new Date("2026-03-09T17:00:00Z");
    expect(todayStamp(now)).toBe("2026-03-10");
    expect(spreadsheetFileName(now)).toBe("Inventory_Tracker_Equipment_2026-03-10.xlsx");
    expect(barcodeZipFileName(now)).toBe("Equipment_Barcodes_2026-03-10.zip");
  });
});

describe("tags", () => {
  const equipment = [
    eq(1, { name: "Cam", tags: ["Camera"] }),
    eq(2, { name: "Lens", tags: ["Camera", "Lens"] }),
    eq(3, { name: "Mac", tags: ["Laptop"] }),
  ];
  const tags = [
    { id: 1, name: "Camera" },
    { id: 2, name: "Laptop" },
    { id: 3, name: "Lens" },
    { id: 4, name: "Unused" },
  ];

  test("each tag with the items that carry it", () => {
    const rows = tagRows(tags, equipment);
    expect(rows.map((row) => [row.tag.name, row.items.map((item) => item.id)])).toEqual([
      ["Camera", [1, 2]],
      ["Laptop", [3]],
      ["Lens", [2]],
      ["Unused", []],
    ]);
    expect(tagRows(tags, equipment, " LA ").map((row) => row.tag.name)).toEqual(["Laptop"]);
    // Tag names are matched exactly, not by prefix.
    expect(itemsForTag([eq(1, { tags: ["Camera Bag"] })], "Camera")).toEqual([]);
  });

  test("what can still be tagged", () => {
    expect(addableEquipment(equipment, "Camera").map((item) => item.id)).toEqual([3]);
    expect(addableEquipment(equipment, "Unused").map((item) => item.id)).toEqual([1, 2, 3]);
  });

  test("the lists after a change", () => {
    expect(withTagAdded(tags, { id: 5, name: "Audio" }).map((tag) => tag.name)).toEqual([
      "Audio",
      "Camera",
      "Laptop",
      "Lens",
      "Unused",
    ]);
    // The server answers with the existing tag for a name already taken: no duplicate.
    expect(withTagAdded(tags, { id: 2, name: "Laptop" })).toHaveLength(4);
    expect(withTagRemoved(tags, 4).map((tag) => tag.id)).toEqual([1, 2, 3]);
    expect(withEquipmentTagged(equipment, 3, "Camera")[2].tags).toEqual(["Laptop", "Camera"]);
    expect(withEquipmentTagged(equipment, 1, "Camera")[0].tags).toEqual(["Camera"]);
    expect(withEquipmentUntagged(equipment, 2, "Camera")[1].tags).toEqual(["Lens"]);
    // The originals are untouched.
    expect(equipment[2].tags).toEqual(["Laptop"]);
  });
});
