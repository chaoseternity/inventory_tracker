/** Storage map logic of the new UI (lib/client/map/model.ts). */
import {
  applyMove,
  awayNote,
  boxHeading,
  boxLocation,
  findBox,
  flattenCabinets,
  groupOffWall,
  isFiltering,
  isSamePlace,
  itemFromParam,
  mapStats,
  matchesFilter,
  moveMessage,
  NO_FILTER,
  placeItems,
  searchText,
  statsLine,
  statusGroup,
  tagsOf,
  whereabouts,
  type WallBox,
  type WallSection,
} from "@/lib/client/map/model";
import type { Equipment, StorageCabinet } from "@/lib/types";

const BOXES: WallBox[] = [
  { id: "dc-1-top", label: "Dry Cab 1 (Top)", cabinet: "Dry Cabinets", shelf: "Unit 1 Top" },
  { id: "nt-2", label: "Shelf 2", subtitle: "Chargers & power", cabinet: "Narrow Tower", shelf: "Shelf 2" },
  { id: "wt-1", label: "Shelf 1 (Top)", subtitle: "Softbox / reflector", cabinet: "Wide Tower", shelf: "Shelf 1" },
];
const SECTIONS: WallSection[] = [
  { id: "dry", title: "B. Dry Cabinets & Open Shelf", boxes: [BOXES[0]] },
  { id: "narrow", title: "D. Narrow Tower", boxes: [BOXES[1]] },
  { id: "wide", title: "E. Wide Tower", boxes: [BOXES[2]] },
];

function item(id: number, name: string, location: string, extra: Partial<Equipment> = {}): Equipment {
  return {
    id,
    name,
    tags: [],
    description: null,
    serial_number: null,
    condition: "Working",
    location,
    status: "Available",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    active_checkout_id: null,
    checked_out_by_name: null,
    checked_out_at: null,
    expected_return_at: null,
    checkout_location: null,
    ...extra,
  };
}

const ITEMS = [
  item(1, "Camera 10", "Dry Cabinets - Unit 1 Top", { tags: ["Photo"], serial_number: "CAM-10" }),
  item(2, "Camera 2", "dry cabinets - unit 1 top ", { status: "Checked Out", checked_out_by_name: "Mia Wong", tags: ["photo", "Video"] }),
  item(3, "Charger", "Narrow Tower - Shelf 2", { status: "In Event", active_event_name: "Open House" }),
  item(4, "Tripod", "Media Room"),
  item(5, "Reflector", "media room", { status: "Unavailable (Missing)" }),
  item(6, "Loose cable", ""),
];

describe("where things are", () => {
  test("a box is the location '<cabinet> - <shelf>', matched without regard to case or spaces", () => {
    expect(boxLocation(BOXES[0])).toBe("Dry Cabinets - Unit 1 Top");
    expect(findBox(" DRY CABINETS - unit 1 top", BOXES)?.id).toBe("dc-1-top");
    expect(findBox("Media Room", BOXES)).toBeUndefined();
    expect(findBox("", BOXES)).toBeUndefined();
    expect(findBox(null, BOXES)).toBeUndefined();
  });

  test("items are sorted into boxes by name (numbers in order); the rest are off the wall", () => {
    const placement = placeItems(ITEMS, BOXES);
    expect(placement.byBox.get("dc-1-top")!.map((i) => i.name)).toEqual(["Camera 2", "Camera 10"]);
    expect(placement.byBox.get("nt-2")!.map((i) => i.id)).toEqual([3]);
    expect(placement.byBox.get("wt-1")).toEqual([]);
    expect(placement.offWall.map((i) => i.id)).toEqual([6, 5, 4]);
  });

  test("counts and the summary line", () => {
    const stats = mapStats(placeItems(ITEMS, BOXES));
    expect(stats).toEqual({ total: 6, onWall: 3, offWall: 3, boxes: 3, boxesInUse: 2 });
    expect(statsLine(stats)).toBe("6 items: 3 on the wall in 2 of 3 boxes, 3 not placed yet.");
    expect(statsLine(mapStats(placeItems([], BOXES)))).toBe("No equipment yet.");
    expect(statsLine(mapStats(placeItems([ITEMS[0]], BOXES)))).toBe("1 item, all placed on the wall.");
    expect(statsLine(mapStats(placeItems([ITEMS[3]], BOXES)))).toBe("1 item, none placed on the wall yet.");
  });

  test("the server's cabinets are flattened to one entry per item", () => {
    const cabinets: StorageCabinet[] = [
      { id: "a", name: "A", shelves: [{ id: "a1", name: "1", items: [ITEMS[3], ITEMS[0]] }], totalItems: 2, availableCount: 2, checkedOutCount: 0, otherCount: 0 },
      { id: "b", name: "B", shelves: [{ id: "b1", name: "1", items: [ITEMS[0], ITEMS[2]] }], totalItems: 2, availableCount: 1, checkedOutCount: 0, otherCount: 1 },
    ];
    expect(flattenCabinets(cabinets).map((i) => i.id)).toEqual([1, 3, 4]);
    expect(flattenCabinets([])).toEqual([]);
  });

  test("where an item is, in words", () => {
    expect(whereabouts(ITEMS[0], BOXES, SECTIONS)).toEqual({
      onWall: true,
      boxId: "dc-1-top",
      text: "Dry Cab 1 (Top), in B. Dry Cabinets & Open Shelf",
      short: "Dry Cabinets · Unit 1 Top",
    });
    expect(whereabouts(ITEMS[3], BOXES, SECTIONS)).toEqual({
      onWall: false,
      boxId: null,
      text: "Not on the wall map. Recorded location: Media Room.",
      short: "Media Room",
    });
    expect(whereabouts(ITEMS[5], BOXES, SECTIONS).text).toBe("Not on the wall map, and no location is recorded.");
    expect(whereabouts(ITEMS[5], BOXES, SECTIONS).short).toBe("No location");
    expect(whereabouts(ITEMS[0], BOXES, []).text).toBe("Dry Cab 1 (Top)");
  });

  test("a note when the item is not physically in its place", () => {
    expect(awayNote(ITEMS[0])).toBeNull();
    expect(awayNote(ITEMS[1])).toBe("Checked out to Mia Wong");
    expect(awayNote(item(9, "x", "y", { status: "Checked Out" }))).toBe("Checked out");
    expect(awayNote(ITEMS[2])).toBe("Out at Open House");
    expect(awayNote(item(9, "x", "y", { status: "In Event (Rehearsal)" }))).toBe("Out at an event");
    expect(awayNote(ITEMS[4])).toBe("Marked missing");
    expect(awayNote(item(9, "x", "y", { status: "Unavailable (In Repairs)" }))).toBe("Away for repairs");
    expect(awayNote(item(9, "x", "y", { status: "Unavailable (Retired)" }))).toBeNull();
  });

  test("box headings split a trailing bracket when there is no subtitle", () => {
    expect(boxHeading(BOXES[0])).toEqual({ title: "Dry Cab 1", detail: "Top" });
    expect(boxHeading(BOXES[1])).toEqual({ title: "Shelf 2", detail: "Chargers & power" });
    expect(boxHeading(BOXES[2])).toEqual({ title: "Shelf 1 (Top)", detail: "Softbox / reflector" });
    expect(boxHeading({ id: "x", label: "Locker", cabinet: "c", shelf: "s" })).toEqual({ title: "Locker", detail: null });
  });
});

describe("filters and search text", () => {
  test("status groups", () => {
    expect(statusGroup("Available")).toBe("available");
    expect(statusGroup("Checked Out")).toBe("out");
    expect(statusGroup("In Event")).toBe("event");
    expect(statusGroup("In Event (Rehearsal)")).toBe("event");
    expect(statusGroup("Unavailable (Broken)")).toBe("unavailable");
    expect(statusGroup("Unavailable (Retired)")).toBe("unavailable");
  });

  test("status and tag filters combine; tags ignore case", () => {
    expect(isFiltering(NO_FILTER)).toBe(false);
    expect(isFiltering({ status: null, tag: "Photo" })).toBe(true);
    expect(ITEMS.filter((i) => matchesFilter(i, NO_FILTER))).toHaveLength(6);
    expect(ITEMS.filter((i) => matchesFilter(i, { status: "out", tag: null })).map((i) => i.id)).toEqual([2]);
    expect(ITEMS.filter((i) => matchesFilter(i, { status: null, tag: "PHOTO" })).map((i) => i.id)).toEqual([1, 2]);
    expect(ITEMS.filter((i) => matchesFilter(i, { status: "available", tag: "photo" })).map((i) => i.id)).toEqual([1]);
  });

  test("the tag list has each tag once, in order", () => {
    expect(tagsOf(ITEMS)).toEqual(["Photo", "Video"]);
    expect(tagsOf([])).toEqual([]);
  });

  test("off-wall items are grouped by recorded place, biggest first", () => {
    const groups = groupOffWall(placeItems(ITEMS, BOXES).offWall);
    expect(groups.map((g) => [g.location, g.items.map((i) => i.id)])).toEqual([
      // Spellings that differ only by case are one group, named as first seen.
      ["media room", [5, 4]],
      ["No location", [6]],
    ]);
  });

  test("what the search matches on", () => {
    expect(searchText(ITEMS[0], "Dry Cabinets · Unit 1 Top")).toEqual({
      value: "Camera 10 CAM-10 #1",
      keywords: ["Photo", "Dry Cabinets · Unit 1 Top", "Available"],
    });
    expect(searchText(ITEMS[1], "x").keywords).toContain("Mia Wong");
    expect(searchText(ITEMS[3], "Media Room").value).toBe("Tripod #4");
  });
});

describe("moving", () => {
  test("a move changes only that item and leaves the list alone when nothing changes", () => {
    const moved = applyMove(ITEMS, 4, "Wide Tower - Shelf 1");
    expect(moved).not.toBe(ITEMS);
    expect(moved.find((i) => i.id === 4)!.location).toBe("Wide Tower - Shelf 1");
    expect(moved.filter((i) => i.id !== 4)).toEqual(ITEMS.filter((i) => i.id !== 4));
    expect(ITEMS[3].location).toBe("Media Room");
    expect(applyMove(ITEMS, 4, "Media Room")).toBe(ITEMS);
    expect(applyMove(ITEMS, 999, "Media Room")).toBe(ITEMS);
    expect(placeItems(moved, BOXES).byBox.get("wt-1")!.map((i) => i.id)).toEqual([4]);
  });

  test("same place is judged like box matching", () => {
    expect(isSamePlace(ITEMS[1], "Dry Cabinets - Unit 1 Top")).toBe(true);
    expect(isSamePlace(ITEMS[3], "Showroom")).toBe(false);
  });

  test("the message after a move", () => {
    expect(moveMessage("Tripod", "Wide Tower - Shelf 1", BOXES)).toBe("Moved Tripod to Shelf 1 (Top)");
    expect(moveMessage("Tripod", "Showroom", BOXES)).toBe("Took Tripod off the wall (Showroom)");
  });

  test("?item= in the address picks an existing item only", () => {
    expect(itemFromParam("3", ITEMS)?.name).toBe("Charger");
    expect(itemFromParam(["4", "1"], ITEMS)?.id).toBe(4);
    expect(itemFromParam("999", ITEMS)).toBeNull();
    expect(itemFromParam("abc", ITEMS)).toBeNull();
    expect(itemFromParam("-1", ITEMS)).toBeNull();
    expect(itemFromParam(undefined, ITEMS)).toBeNull();
  });
});
