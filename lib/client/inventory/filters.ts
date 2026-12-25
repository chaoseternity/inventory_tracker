/**
 * The catalogue's search, filters and sort, and how they are kept in the URL
 * (`/inventory?status=checked-out&tag=Laptop&q=sony`). Pure functions only: the screen reads
 * the query from the address bar, asks this module which items match, and writes changes back.
 *
 * What is searched, filtered and sorted is the same as the previous equipment grid
 * (components/EquipmentGrid.tsx), plus condition, home location and "overdue".
 */
import type { Condition, Equipment, EquipmentStatus } from "@/lib/types";
import { parseDbDate, parseDueDate } from "@/lib/timezone";
import { parseEquipmentId, sortEquipmentById } from "@/lib/utils";

export const EQUIPMENT_STATUSES: EquipmentStatus[] = [
  "Available",
  "Checked Out",
  "In Event",
  "In Event (Rehearsal)",
  "Unavailable (In Repairs)",
  "Unavailable (Broken)",
  "Unavailable (Missing)",
  "Unavailable (Retired)",
];

export const CONDITIONS: Condition[] = ["Working", "Impaired", "Broken", "Missing", "Retired"];

export type InventorySort = "updated" | "id" | "name" | "status";
export const INVENTORY_SORTS: { value: InventorySort; label: string }[] = [
  { value: "updated", label: "Recently updated" },
  { value: "id", label: "Label code" },
  { value: "name", label: "Name (A–Z)" },
  { value: "status", label: "Status" },
];

export type InventoryView = "table" | "cards";

/** A status filter is one exact status, or one of two groups other pages link to. */
export type StatusFilter = EquipmentStatus | "overdue" | "unavailable";

/** URL value for each status filter (`?status=checked-out`). */
const STATUS_SLUGS: Record<StatusFilter, string> = {
  Available: "available",
  "Checked Out": "checked-out",
  "In Event": "in-event",
  "In Event (Rehearsal)": "in-rehearsal",
  "Unavailable (In Repairs)": "in-repairs",
  "Unavailable (Broken)": "broken",
  "Unavailable (Missing)": "missing",
  "Unavailable (Retired)": "retired",
  overdue: "overdue",
  unavailable: "unavailable",
};

/** Other spellings a link may use. */
const STATUS_ALIASES: Record<string, StatusFilter> = {
  out: "Checked Out",
  "on-loan": "Checked Out",
  loaned: "Checked Out",
  event: "In Event",
  rehearsal: "In Event (Rehearsal)",
  "in-event-rehearsal": "In Event (Rehearsal)",
  repairs: "Unavailable (In Repairs)",
  "in-repair": "Unavailable (In Repairs)",
  late: "overdue",
};

const slugify = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** Reads `?status=`: accepts the short form, the full status name in any case, and a few aliases. */
export function parseStatusFilter(raw: string | null | undefined): StatusFilter | null {
  if (!raw) return null;
  const slug = slugify(raw);
  if (!slug) return null;
  for (const [status, value] of Object.entries(STATUS_SLUGS) as [StatusFilter, string][]) {
    if (value === slug || slugify(status) === slug) return status;
  }
  return STATUS_ALIASES[slug] ?? null;
}

export function statusFilterSlug(status: StatusFilter): string {
  return STATUS_SLUGS[status];
}

export interface InventoryQuery {
  q: string;
  status: StatusFilter | null;
  tag: string | null;
  condition: Condition | null;
  /** Home location (where the item is stored), exact match. */
  location: string | null;
  /** Leading parts of the label code: ["SD"] or ["SD", "P"] (up to four, as in A-B-C-D). */
  idParts: string[];
  sort: InventorySort;
  view: InventoryView;
}

export const DEFAULT_INVENTORY_QUERY: InventoryQuery = {
  q: "",
  status: null,
  tag: null,
  condition: null,
  location: null,
  idParts: [],
  sort: "updated",
  view: "table",
};

type ParamSource = { get(name: string): string | null };

function parseIdParts(raw: string | null): string[] {
  if (!raw || !raw.trim()) return [];
  const parsed = parseEquipmentId(raw);
  return [parsed.partA, parsed.partB, parsed.partC, parsed.partD].filter(Boolean);
}

/** Reads the catalogue's state from the address bar. Anything unknown falls back to the default. */
export function parseInventoryQuery(params: ParamSource): InventoryQuery {
  const conditionRaw = (params.get("condition") ?? "").trim().toLowerCase();
  const sortRaw = params.get("sort");
  const viewRaw = params.get("view");
  return {
    q: params.get("q") ?? "",
    status: parseStatusFilter(params.get("status")),
    tag: params.get("tag")?.trim() || null,
    condition: CONDITIONS.find((c) => c.toLowerCase() === conditionRaw) ?? null,
    location: params.get("location")?.trim() || null,
    idParts: parseIdParts(params.get("id")),
    sort: INVENTORY_SORTS.some((s) => s.value === sortRaw) ? (sortRaw as InventorySort) : "updated",
    view: viewRaw === "cards" ? "cards" : "table",
  };
}

/** The query string for a state, without the leading "?". Defaults are left out so links stay short. */
export function serializeInventoryQuery(query: InventoryQuery): string {
  const params = new URLSearchParams();
  if (query.q.trim()) params.set("q", query.q.trim());
  if (query.status) params.set("status", STATUS_SLUGS[query.status]);
  if (query.tag) params.set("tag", query.tag);
  if (query.condition) params.set("condition", query.condition.toLowerCase());
  if (query.location) params.set("location", query.location);
  if (query.idParts.length > 0) params.set("id", query.idParts.join("-"));
  if (query.sort !== "updated") params.set("sort", query.sort);
  if (query.view !== "table") params.set("view", query.view);
  return params.toString();
}

/** A link to the catalogue with some filters set, for other pages. */
export function inventoryHref(filters: Partial<InventoryQuery> = {}): string {
  const qs = serializeInventoryQuery({ ...DEFAULT_INVENTORY_QUERY, ...filters });
  return qs ? `/inventory?${qs}` : "/inventory";
}

/** How many filters narrow the list (search and sort/view do not count). */
export function activeFilterCount(query: InventoryQuery): number {
  return (
    Number(!!query.status) +
    Number(!!query.tag) +
    Number(!!query.condition) +
    Number(!!query.location) +
    Number(query.idParts.length > 0)
  );
}

export function hasAnyFilter(query: InventoryQuery): boolean {
  return query.q.trim() !== "" || activeFilterCount(query) > 0;
}

/** Same filters cleared, keeping how the list is sorted and shown. */
export function clearFilters(query: InventoryQuery): InventoryQuery {
  return { ...DEFAULT_INVENTORY_QUERY, sort: query.sort, view: query.view };
}

/** A loan is overdue once its due moment has passed (a date-only due date lasts until the end of that day). */
export function isOverdue(item: Pick<Equipment, "status" | "expected_return_at">, now: number): boolean {
  if (item.status !== "Checked Out") return false;
  const due = parseDueDate(item.expected_return_at);
  return due !== null && now > due.getTime();
}

export function countOverdue(items: readonly Equipment[], now: number | null): number {
  if (now === null) return 0;
  return items.filter((item) => isOverdue(item, now)).length;
}

function matchesStatus(item: Equipment, status: StatusFilter | null, now: number | null): boolean {
  if (!status) return true;
  if (status === "unavailable") return item.status.startsWith("Unavailable");
  if (status === "overdue") {
    // Before the clock is known (first render) every loan with a due date is a candidate.
    if (now === null) return item.status === "Checked Out" && !!item.expected_return_at;
    return isOverdue(item, now);
  }
  return item.status === status;
}

function matchesSearch(item: Equipment, q: string): boolean {
  if (!q) return true;
  const id = parseEquipmentId(item.serial_number);
  return (
    item.name.toLowerCase().includes(q) ||
    (!!item.serial_number && item.serial_number.toLowerCase().includes(q)) ||
    id.partA.toLowerCase().includes(q) ||
    id.partB.toLowerCase().includes(q) ||
    id.partC.toLowerCase().includes(q) ||
    id.partD.toLowerCase().includes(q) ||
    `eq-${item.id}` === q ||
    item.location.toLowerCase().includes(q) ||
    item.tags.some((tag) => tag.toLowerCase().includes(q)) ||
    (!!item.checked_out_by_name && item.checked_out_by_name.toLowerCase().includes(q))
  );
}

function matchesIdParts(item: Equipment, parts: readonly string[]): boolean {
  if (parts.length === 0) return true;
  const id = parseEquipmentId(item.serial_number);
  const own = [id.partA, id.partB, id.partC, id.partD];
  return parts.every((part, index) => own[index] === part);
}

export function filterEquipment(items: readonly Equipment[], query: InventoryQuery, now: number | null): Equipment[] {
  const q = query.q.trim().toLowerCase();
  return items.filter(
    (item) =>
      matchesSearch(item, q) &&
      matchesStatus(item, query.status, now) &&
      (!query.tag || item.tags.includes(query.tag)) &&
      (!query.condition || item.condition === query.condition) &&
      (!query.location || item.location === query.location) &&
      matchesIdParts(item, query.idParts)
  );
}

export function sortEquipment(items: readonly Equipment[], sort: InventorySort): Equipment[] {
  const sorted = [...items];
  if (sort === "id") return sorted.sort(sortEquipmentById);
  if (sort === "name") return sorted.sort((a, b) => a.name.localeCompare(b.name));
  if (sort === "status") return sorted.sort((a, b) => a.status.localeCompare(b.status));
  return sorted.sort(
    (a, b) => (parseDbDate(b.updated_at)?.getTime() ?? 0) - (parseDbDate(a.updated_at)?.getTime() ?? 0)
  );
}

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/** Every tag in use, A–Z. */
export function tagOptions(items: readonly Equipment[]): string[] {
  return Array.from(new Set(items.flatMap((item) => item.tags))).sort();
}

/** Every home location in use, A–Z. */
export function locationOptions(items: readonly Equipment[]): string[] {
  return Array.from(new Set(items.map((item) => item.location).filter(Boolean))).sort(natural);
}

/**
 * The cascading label-code filter: the choices for each level given what is picked above it.
 * `levels[0]` are all first parts; `levels[1]` exists once a first part is picked, and so on
 * (at most four levels). A level with no choices ends the cascade.
 */
export function idPartLevels(items: readonly Equipment[], selected: readonly string[]): string[][] {
  const parsed = items.map((item) => {
    const id = parseEquipmentId(item.serial_number);
    return [id.partA, id.partB, id.partC, id.partD];
  });
  const levels: string[][] = [];
  for (let level = 0; level < 4; level++) {
    if (level > selected.length) break;
    const options = Array.from(
      new Set(
        parsed
          .filter((parts) => selected.slice(0, level).every((part, index) => parts[index] === part))
          .map((parts) => parts[level])
          .filter((part) => part && part !== "UNASSIGNED")
      )
    ).sort(natural);
    if (options.length === 0) break;
    levels.push(options);
  }
  return levels;
}

/** Picking a part at one level clears every level below it. `null` clears from that level down. */
export function setIdPart(selected: readonly string[], level: number, value: string | null): string[] {
  const next = selected.slice(0, level);
  if (value) next.push(value);
  return next;
}

/**
 * Where an item is right now: with the borrower while on loan, at the event's venue during an
 * event, otherwise at its home location.
 */
export function currentWhereabouts(item: Equipment): string {
  if (item.status === "Checked Out") {
    return item.checkout_location || (item.checked_out_by_name ? `With ${item.checked_out_by_name}` : item.location);
  }
  if (item.status === "In Event" || item.status === "In Event (Rehearsal)") {
    return item.active_event_location || item.location;
  }
  return item.location;
}
