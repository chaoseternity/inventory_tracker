import * as XLSX from "xlsx";
import type { Condition, Equipment } from "@/lib/types";
import { sortEquipmentById } from "@/lib/utils";

/** A cell that was blank in the sheet (see BatchUpsertItem.blank_fields in lib/db.ts). */
export type ParsedBlankField = "name" | "description" | "condition" | "location" | "tags";

export interface ParsedEquipmentItem {
  name: string;
  serial_number: string | null;
  tags: string[];
  description: string | null;
  /** The sheet's condition, or the default for a NEW item ("Working") when the cell was blank. */
  condition: Condition;
  /** The sheet's location, or the default for a NEW item when the cell was blank. */
  location: string;
  /**
   * Cells that were blank. For an item that already exists the import leaves these fields as
   * they are instead of overwriting them with the defaults above. Omitted when nothing is blank.
   */
  blank_fields?: ParsedBlankField[];
  /**
   * Set by the import dialog for rows without an ID (lib/import-match.ts): the existing item
   * this row was paired with, or null when the row is a new item.
   */
  match_id?: number | null;
}

/** Location given to a NEW item whose Location cell is blank. */
export const DEFAULT_IMPORT_LOCATION = "Media Room";

/**
 * What the Tag column says for items without any tag. The export writes it at the start of
 * the untagged group, because a blank Tag cell means "same tag as the row above": without the
 * marker, re-importing an export gave every untagged item the tags of the last tagged group.
 */
export const UNTAGGED_MARKER = "(untagged)";

function isUntaggedMarker(value: string): boolean {
  const v = value.trim().toLowerCase();
  return v === UNTAGGED_MARKER || v === "(none)" || v === "(no tag)" || v === "(no tags)";
}

export function normalizeCondition(val: unknown): Condition {
  if (!val) return "Working";
  const s = String(val).trim().toLowerCase();
  if (s === "missing" || s === "lost") return "Missing";
  if (s === "retired" || s === "decommissioned") return "Retired";
  if (s === "new" || s === "good" || s === "working") return "Working";
  if (s === "fair" || s === "impaired") return "Impaired";
  if (s === "in repairs" || s === "in repair" || s === "repair" || s === "repairs" || s === "poor" || s === "broken" || s === "damaged") {
    return "Broken";
  }
  return "Working";
}

/**
 * Sorts equipment by:
 * 1. Tag (alphabetical)
 * 2. Equipment ID hierarchical parts (partA, partB, partC...)
 * 3. Name (fallback)
 */
export function sortEquipmentForExcel(equipment: Equipment[]): Equipment[] {
  return [...equipment].sort((a, b) => {
    const tagA = (a.tags && a.tags.length > 0 ? a.tags.join(", ") : "").toLowerCase();
    const tagB = (b.tags && b.tags.length > 0 ? b.tags.join(", ") : "").toLowerCase();

    // 1. Tag grouping
    if (tagA !== tagB) {
      if (!tagA) return 1;
      if (!tagB) return -1;
      return tagA.localeCompare(tagB, undefined, { numeric: true, sensitivity: "base" });
    }

    // 2. ID sorting (hierarchical: partA -> partB -> partC)
    const cmpId = sortEquipmentById(a, b);
    if (cmpId !== 0) return cmpId;

    // 3. Name fallback
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  });
}

import { MAX_IMPORT_ROWS, BATCH_CHUNK_SIZE } from "./excel-constants";
export { MAX_IMPORT_ROWS, BATCH_CHUNK_SIZE };

const FORMULA_TRIGGER_RE = /^[=+\-@\t\r\n]/;

/**
 * Neutralizes CSV formula injection (CWE-1236) for **CSV/text** exports only.
 * Values starting with =, +, -, @, tab, or newline are prefixed with an apostrophe (') so
 * spreadsheet applications treat them as text when they parse a CSV.
 *
 * Do not use this for .xlsx export: cells written as explicit string cells (t: "s") are never
 * evaluated as formulas, and the apostrophe would show up literally.
 */
export function sanitizeExcelCell(val: string | null | undefined): string {
  if (!val) return "";
  const str = String(val);
  if (FORMULA_TRIGGER_RE.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * Reverses {@link sanitizeExcelCell} for values that came from a CSV export.
 * Not used for .xlsx import, where a leading apostrophe is genuine cell text.
 */
export function desanitizeExcelCell(val: unknown): string {
  if (val === null || val === undefined) return "";
  const str = String(val).trim();
  if (str.startsWith("'") && FORMULA_TRIGGER_RE.test(str.slice(1))) {
    return str.slice(1);
  }
  return str;
}

/** Reads a cell value from an .xlsx import as plain text (a leading apostrophe is kept). */
function cellText(val: unknown): string {
  if (val === null || val === undefined) return "";
  return String(val).trim();
}

/** Builds a worksheet in which every cell is an explicit string cell (never a formula). */
function stringSheet(rows: string[][]): XLSX.WorkSheet {
  const ws: XLSX.WorkSheet = {};
  let maxCol = 0;
  rows.forEach((row, r) => {
    maxCol = Math.max(maxCol, row.length);
    row.forEach((value, c) => {
      ws[XLSX.utils.encode_cell({ r, c })] = { t: "s", v: value ?? "" };
    });
  });
  ws["!ref"] = XLSX.utils.encode_range({
    s: { r: 0, c: 0 },
    e: { r: Math.max(rows.length - 1, 0), c: Math.max(maxCol - 1, 0) },
  });
  return ws;
}

/**
 * Generates an Excel workbook buffer from equipment data.
 * Columns: Tag - ID - Name - Description - Condition - Location
 * Subsequent items with the same tag leave the Tag cell empty.
 */
export function generateEquipmentExcel(equipment: Equipment[]): Uint8Array {
  const sorted = sortEquipmentForExcel(equipment);

  const header = ["Tag", "ID", "Name", "Description", "Condition", "Location"];
  const rows: string[][] = [header];

  let lastTag: string | null = null;

  for (const item of sorted) {
    // Items with no tag form a group of their own, labelled with UNTAGGED_MARKER, so the
    // "blank cell = same as the row above" rule cannot hand them another group's tags.
    const currentTag = item.tags && item.tags.length > 0 ? item.tags.join(", ") : UNTAGGED_MARKER;
    // Only show tag on first row of tag group; subsequent rows in group have empty cell
    const displayTag = currentTag !== lastTag ? currentTag : "";
    lastTag = currentTag;

    // Written as explicit string cells, so values like "=SUM(...)" or "- charger" are stored
    // verbatim as text and never evaluated as formulas (no apostrophe prefix needed).
    rows.push([
      displayTag,
      item.serial_number ?? "",
      item.name ?? "",
      item.description ?? "",
      item.condition ?? "",
      item.location ?? "",
    ]);
  }

  const wb = XLSX.utils.book_new();
  const ws = stringSheet(rows);

  // Set friendly column widths
  ws["!cols"] = [
    { wch: 18 }, // Tag
    { wch: 16 }, // ID
    { wch: 28 }, // Name
    { wch: 45 }, // Description
    { wch: 14 }, // Condition
    { wch: 18 }, // Location
  ];

  XLSX.utils.book_append_sheet(wb, ws, "Equipment");

  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Uint8Array;
}

/**
 * Parses an Excel file (.xlsx / .xls) buffer into equipment items (at most MAX_IMPORT_ROWS).
 * If a tag cell is empty, it inherits the nearest non-empty tag above; "(untagged)" ends the
 * current tag group. Blank cells are reported in `blank_fields` so that an import never
 * overwrites an existing item's data with a default.
 */
export function parseEquipmentExcel(data: ArrayBuffer | Uint8Array): ParsedEquipmentItem[] {
  const wb = XLSX.read(data, { type: "array" });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) return [];

  const ws = wb.Sheets[sheetName];
  const rows: unknown[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });

  if (rows.length < 2) return [];

  // Identify column indices from header
  const headerRow = (rows[0] || []).map((h) => String(h).trim().toLowerCase());

  let colTag = headerRow.findIndex((h) => h === "tag" || h.startsWith("tag"));
  let colId = headerRow.findIndex((h) => h === "id" || h === "equipment id" || h === "serial number" || h === "serial");
  let colName = headerRow.findIndex((h) => h === "name" || h === "equipment name");
  let colDesc = headerRow.findIndex((h) => h.includes("desc"));
  let colCond = headerRow.findIndex((h) => h.includes("cond"));
  let colLoc = headerRow.findIndex((h) => h.includes("loc"));

  // Fallbacks if a header was not detected: the template's position for that column, unless a
  // detected header already owns that position. (A sheet with just "Name | ID" used to read the
  // Name column as the Tag column as well, tagging every item with its own name.) A column that
  // is still missing stays -1 and reads as blank.
  const claimed = new Set([colTag, colId, colName, colDesc, colCond, colLoc].filter((c) => c >= 0));
  const fallback = (detected: number, position: number): number => {
    if (detected !== -1) return detected;
    if (claimed.has(position)) return -1;
    claimed.add(position);
    return position;
  };
  colTag = fallback(colTag, 0);
  colId = fallback(colId, 1);
  colName = fallback(colName, 2);
  colDesc = fallback(colDesc, 3);
  colCond = fallback(colCond, 4);
  colLoc = fallback(colLoc, 5);

  const parsedItems: ParsedEquipmentItem[] = [];
  let currentTag = "";
  // True once a Tag cell said something (a tag or the untagged marker). Until then the sheet
  // has said nothing about tags, and existing items keep theirs.
  let tagStated = false;
  const maxRows = Math.min(rows.length, MAX_IMPORT_ROWS + 1); // header + MAX_IMPORT_ROWS data rows

  for (let r = 1; r < maxRows; r++) {
    const rawRow = rows[r];
    if (!rawRow || rawRow.length === 0) continue;

    // Strictly ignore any columns past column F (indices 0..5)
    const row = rawRow.slice(0, 6);

    // Check if row (columns A through F) is empty
    const isEmpty = row.every((c) => c === null || c === undefined || String(c).trim() === "");
    if (isEmpty) continue;

    const rawTag = cellText(row[colTag]);
    if (rawTag) {
      currentTag = isUntaggedMarker(rawTag) ? "" : rawTag.slice(0, 100);
      tagStated = true;
    }

    const rawId = cellText(row[colId]);
    const rawName = cellText(row[colName]);
    const rawDesc = cellText(row[colDesc]);
    const rawCond = cellText(row[colCond]);
    const rawLoc = cellText(row[colLoc]);

    const serialNumber = rawId ? rawId.slice(0, 100) : "";
    const name = rawName ? rawName.slice(0, 200) : "";

    // If both name and serialNumber are empty, skip row
    if (!name && !serialNumber) continue;

    const tags = currentTag
      ? currentTag.split(",").map((t) => t.trim().slice(0, 50)).filter(Boolean).slice(0, 20)
      : [];

    const condition = normalizeCondition(rawCond);
    const location = rawLoc ? rawLoc.slice(0, 200) : DEFAULT_IMPORT_LOCATION;

    const blank: ParsedBlankField[] = [];
    if (!name) blank.push("name");
    if (!rawDesc) blank.push("description");
    if (!rawCond) blank.push("condition");
    if (!rawLoc) blank.push("location");
    if (!tagStated) blank.push("tags");

    parsedItems.push({
      name: name || serialNumber,
      serial_number: serialNumber || null,
      tags,
      description: rawDesc ? rawDesc.slice(0, 2000) : null,
      condition,
      location,
      ...(blank.length > 0 ? { blank_fields: blank } : {}),
    });
  }

  return parsedItems;
}
