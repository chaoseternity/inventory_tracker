/**
 * Storage map, the non-visual part: which wall box an item belongs to, what is not on the
 * wall, where something is "in words", filters, and what a move changes. The wall layout
 * itself (the list of boxes) is passed in, so this file has no markup and no React.
 *
 * An item's place is its `location` text. A box on the wall is the location
 * "<cabinet> - <shelf>"; anything else (a room name, a free-typed place) is off the wall.
 */
import type { Equipment, StorageCabinet } from "@/lib/types";

export interface WallBox {
  id: string;
  label: string;
  subtitle?: string;
  cabinet: string;
  shelf: string;
}

export interface WallSection {
  id: string;
  title: string;
  boxes: WallBox[];
}

/** Rooms offered when taking something off the wall (same list as the item form). */
export const OFF_WALL_ROOMS = ["Media Room", "Showroom", "Control Room"] as const;

export function boxLocation(box: Pick<WallBox, "cabinet" | "shelf">): string {
  return `${box.cabinet} - ${box.shelf}`;
}

export function locationKey(location: string | null | undefined): string {
  return (location ?? "").trim().toLowerCase();
}

export function findBox(location: string | null | undefined, boxes: WallBox[]): WallBox | undefined {
  const key = locationKey(location);
  if (!key) return undefined;
  return boxes.find((box) => locationKey(boxLocation(box)) === key);
}

/** Every item once, by name. The server groups items by cabinet; the wall needs a flat list. */
export function flattenCabinets(cabinets: StorageCabinet[]): Equipment[] {
  const seen = new Map<number, Equipment>();
  for (const cabinet of cabinets) {
    for (const shelf of cabinet.shelves) {
      for (const item of shelf.items) if (!seen.has(item.id)) seen.set(item.id, item);
    }
  }
  return sortItems([...seen.values()]);
}

export function sortItems(items: Equipment[]): Equipment[] {
  return [...items].sort(
    (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) || a.id - b.id
  );
}

export interface Placement {
  /** Items in each box, keyed by box id. Every box has an entry, empty or not. */
  byBox: Map<string, Equipment[]>;
  /** Items whose location is not a box on the wall. */
  offWall: Equipment[];
}

export function placeItems(items: Equipment[], boxes: WallBox[]): Placement {
  const byKey = new Map<string, string>();
  const byBox = new Map<string, Equipment[]>();
  for (const box of boxes) {
    byKey.set(locationKey(boxLocation(box)), box.id);
    byBox.set(box.id, []);
  }
  const offWall: Equipment[] = [];
  for (const item of sortItems(items)) {
    const boxId = byKey.get(locationKey(item.location));
    if (boxId) byBox.get(boxId)!.push(item);
    else offWall.push(item);
  }
  return { byBox, offWall };
}

/** "Dry Cab 1 (Top)" reads better in a narrow box as "Dry Cab 1" with "Top" underneath. */
export function boxHeading(box: WallBox): { title: string; detail: string | null } {
  if (box.subtitle) return { title: box.label, detail: box.subtitle };
  const match = /^(.*\S)\s*\(([^()]+)\)$/.exec(box.label);
  return match ? { title: match[1], detail: match[2] } : { title: box.label, detail: null };
}

export function sectionOf(box: WallBox, sections: WallSection[]): WallSection | undefined {
  return sections.find((section) => section.boxes.some((candidate) => candidate.id === box.id));
}

export interface Whereabouts {
  onWall: boolean;
  boxId: string | null;
  /** "Dry Cab 1 (Top), in B. Dry Cabinets & Open Shelf" or "Not on the wall map. Recorded location: Media Room." */
  text: string;
  /** Short form for lists: "Dry Cabinets · Unit 1 Top" or "Media Room". */
  short: string;
}

export function whereabouts(item: Pick<Equipment, "location">, boxes: WallBox[], sections: WallSection[]): Whereabouts {
  const box = findBox(item.location, boxes);
  if (box) {
    const section = sectionOf(box, sections);
    return {
      onWall: true,
      boxId: box.id,
      text: section ? `${box.label}, in ${section.title}` : box.label,
      short: `${box.cabinet} · ${box.shelf}`,
    };
  }
  const recorded = (item.location ?? "").trim();
  return {
    onWall: false,
    boxId: null,
    text: recorded ? `Not on the wall map. Recorded location: ${recorded}.` : "Not on the wall map, and no location is recorded.",
    short: recorded || "No location",
  };
}

/** Whether the item is physically away right now, in words; null when it should be in its place. */
export function awayNote(
  item: Pick<Equipment, "status" | "checked_out_by_name" | "active_event_name">
): string | null {
  if (item.status === "Checked Out") {
    return item.checked_out_by_name ? `Checked out to ${item.checked_out_by_name}` : "Checked out";
  }
  if (item.status.startsWith("In Event")) {
    return item.active_event_name ? `Out at ${item.active_event_name}` : "Out at an event";
  }
  if (item.status === "Unavailable (Missing)") return "Marked missing";
  if (item.status === "Unavailable (In Repairs)") return "Away for repairs";
  return null;
}

export type StatusGroup = "available" | "out" | "event" | "unavailable";

export const STATUS_GROUPS: { value: StatusGroup; label: string }[] = [
  { value: "available", label: "Available" },
  { value: "out", label: "Checked out" },
  { value: "event", label: "In an event" },
  { value: "unavailable", label: "Unavailable" },
];

export function statusGroup(status: string): StatusGroup {
  if (status === "Available") return "available";
  if (status === "Checked Out") return "out";
  if (status.startsWith("In Event")) return "event";
  return "unavailable";
}

export interface MapFilter {
  status: StatusGroup | null;
  tag: string | null;
}

export const NO_FILTER: MapFilter = { status: null, tag: null };

export function isFiltering(filter: MapFilter): boolean {
  return filter.status !== null || filter.tag !== null;
}

export function matchesFilter(item: Pick<Equipment, "status" | "tags">, filter: MapFilter): boolean {
  if (filter.status && statusGroup(item.status) !== filter.status) return false;
  if (filter.tag && !item.tags.some((tag) => tag.toLowerCase() === filter.tag!.toLowerCase())) return false;
  return true;
}

export function tagsOf(items: Pick<Equipment, "tags">[]): string[] {
  const seen = new Map<string, string>();
  for (const item of items) for (const tag of item.tags) if (!seen.has(tag.toLowerCase())) seen.set(tag.toLowerCase(), tag);
  return [...seen.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

/** Off-wall items grouped by the place that is recorded for them, biggest group first. */
export function groupOffWall(items: Equipment[]): { location: string; items: Equipment[] }[] {
  const groups = new Map<string, { location: string; items: Equipment[] }>();
  for (const item of items) {
    const location = (item.location ?? "").trim() || "No location";
    const key = location.toLowerCase();
    if (!groups.has(key)) groups.set(key, { location, items: [] });
    groups.get(key)!.items.push(item);
  }
  return [...groups.values()].sort((a, b) => b.items.length - a.items.length || a.location.localeCompare(b.location));
}

export interface MapStats {
  total: number;
  onWall: number;
  offWall: number;
  boxes: number;
  boxesInUse: number;
}

export function mapStats(placement: Placement): MapStats {
  let onWall = 0;
  let boxesInUse = 0;
  for (const items of placement.byBox.values()) {
    onWall += items.length;
    if (items.length > 0) boxesInUse += 1;
  }
  return {
    total: onWall + placement.offWall.length,
    onWall,
    offWall: placement.offWall.length,
    boxes: placement.byBox.size,
    boxesInUse,
  };
}

export function statsLine(stats: MapStats): string {
  const items = `${stats.total} ${stats.total === 1 ? "item" : "items"}`;
  if (stats.total === 0) return "No equipment yet.";
  if (stats.offWall === 0) return `${items}, all placed on the wall.`;
  if (stats.onWall === 0) return `${items}, none placed on the wall yet.`;
  return `${items}: ${stats.onWall} on the wall in ${stats.boxesInUse} of ${stats.boxes} boxes, ${stats.offWall} not placed yet.`;
}

/** The list after an item has moved. Returns the same array when nothing changes. */
export function applyMove(items: Equipment[], id: number, location: string): Equipment[] {
  const target = items.find((item) => item.id === id);
  if (!target || target.location === location) return items;
  return items.map((item) => (item.id === id ? { ...item, location } : item));
}

/** Whether moving `item` to `location` would change anything. */
export function isSamePlace(item: Pick<Equipment, "location">, location: string): boolean {
  return locationKey(item.location) === locationKey(location);
}

/** The message shown after a move. */
export function moveMessage(name: string, location: string, boxes: WallBox[]): string {
  const box = findBox(location, boxes);
  return box ? `Moved ${name} to ${box.label}` : `Took ${name} off the wall (${location})`;
}

/**
 * What the search matches on. The matching itself is done by the command list (cmdk):
 * `value` is the main text, `keywords` are extra words that also count.
 */
export function searchText(item: Equipment, short: string): { value: string; keywords: string[] } {
  return {
    value: [item.name, item.serial_number ?? "", `#${item.id}`].filter(Boolean).join(" "),
    keywords: [...item.tags, short, item.status, item.checked_out_by_name ?? ""].filter(Boolean),
  };
}

/** `?item=12` in the address: the item to point at when the page opens. */
export function itemFromParam(param: string | string[] | undefined, items: Equipment[]): Equipment | null {
  const raw = Array.isArray(param) ? param[0] : param;
  if (!raw || !/^[1-9]\d{0,15}$/.test(raw.trim())) return null;
  const id = Number(raw.trim());
  return items.find((item) => item.id === id) ?? null;
}
