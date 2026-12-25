/**
 * The spreadsheet import as a step-by-step flow: choose a file → review every row → confirm →
 * result. This module holds the flow's state machine, works out what each row will do, and
 * sends the rows. No markup lives here.
 *
 * Reading the file (lib/excel.ts) and deciding which existing item a row refers to
 * (lib/import-match.ts) are the same code the server uses, so the review shows what will happen.
 * Sending follows the previous upload dialog exactly: chunks of BATCH_CHUNK_SIZE rows, every row
 * without an ID carries the item it was paired with (`match_id`), and "delete missing" ids ride
 * on the last chunk only when every earlier row was applied.
 */
import { errorMessage } from "@/lib/client/api";
import { BATCH_CHUNK_SIZE, MAX_IMPORT_ROWS } from "@/lib/excel-constants";
import type { ParsedBlankField, ParsedEquipmentItem } from "@/lib/excel";
import { createImportMatcher, matchImportRows, type ImportMatch } from "@/lib/import-match";
import type { Equipment } from "@/lib/types";

// ───────────────────────────── state machine ─────────────────────────────

export type ImportStep = "choose" | "review" | "confirm" | "running" | "result";

export const IMPORT_STEPS: { id: Exclude<ImportStep, "running">; label: string }[] = [
  { id: "choose", label: "Choose file" },
  { id: "review", label: "Review rows" },
  { id: "confirm", label: "Confirm" },
  { id: "result", label: "Result" },
];

/** Position of a step in the stepper (sending shows under "Confirm"). */
export function stepIndex(step: ImportStep): number {
  return IMPORT_STEPS.findIndex((s) => s.id === (step === "running" ? "confirm" : step));
}

export interface ImportFileInfo {
  name: string;
  size: number;
}

export interface ImportProgress {
  /** Rows sent so far (including the chunk in flight). */
  sent: number;
  total: number;
  label: string;
}

/** One row the server could not create or update. */
export interface FailedImportItem {
  label: string;
  reason: string;
}

export interface ImportSummary {
  created: number;
  updated: number;
  failed: FailedImportItem[];
  retired: number;
  deleted: number;
  notices: string[];
  /** Rows never sent because an earlier request failed outright. */
  notSent: number;
  /** Set when "delete missing" was asked for but withheld. */
  deleteSkippedReason: string | null;
  /** The failure (server refusal or no connection) that stopped the import. */
  fatalError: string | null;
  /** True when at least one request was applied, so the catalogue changed. */
  anyApplied: boolean;
}

export interface ImportState {
  step: ImportStep;
  file: ImportFileInfo | null;
  /** True while the chosen file is being read. */
  reading: boolean;
  rows: ParsedEquipmentItem[];
  /** Why the file cannot be imported. */
  fileError: string | null;
  /** Something to know about the file that does not stop the import. */
  fileNotice: string | null;
  /** The admin's own pairing for rows without an ID: row index → item id, or null for "new item". */
  choices: Record<number, number | null>;
  deleteMissing: boolean;
  progress: ImportProgress | null;
  summary: ImportSummary | null;
}

export const INITIAL_IMPORT_STATE: ImportState = {
  step: "choose",
  file: null,
  reading: false,
  rows: [],
  fileError: null,
  fileNotice: null,
  choices: {},
  deleteMissing: false,
  progress: null,
  summary: null,
};

export type ImportAction =
  | { type: "file-reading"; file: ImportFileInfo }
  | { type: "file-read"; file: ImportFileInfo; rows: ParsedEquipmentItem[] }
  | { type: "file-failed"; file: ImportFileInfo; error: string }
  | { type: "choose-match"; row: number; id: number | null }
  | { type: "clear-match"; row: number }
  | { type: "set-delete-missing"; value: boolean }
  | { type: "go"; step: "choose" | "review" | "confirm" }
  | { type: "start" }
  | { type: "progress"; progress: ImportProgress }
  | { type: "finished"; summary: ImportSummary }
  | { type: "reset" };

const fmt = (n: number) => n.toLocaleString("en-US");

/** What to tell the admin about a freshly read file. */
export function describeParsedRows(rows: readonly ParsedEquipmentItem[]): { error: string | null; notice: string | null } {
  if (rows.length === 0) {
    return {
      error:
        "No equipment rows were found in this file. Check that the first row has the column headers Tag, ID, Name, Description, Condition, Location.",
      notice: null,
    };
  }
  if (rows.length >= MAX_IMPORT_ROWS) {
    return {
      error: null,
      notice: `Only the first ${fmt(MAX_IMPORT_ROWS)} rows of this sheet were read. Split larger sheets into several files.`,
    };
  }
  return { error: null, notice: null };
}

export function importReducer(state: ImportState, action: ImportAction): ImportState {
  // Nothing may change while rows are being sent, except progress and the result.
  if (state.step === "running" && action.type !== "progress" && action.type !== "finished") return state;

  switch (action.type) {
    case "file-reading":
      return { ...INITIAL_IMPORT_STATE, file: action.file, reading: true };
    case "file-read": {
      const { error, notice } = describeParsedRows(action.rows);
      return {
        ...INITIAL_IMPORT_STATE,
        file: action.file,
        rows: error ? [] : action.rows,
        fileError: error,
        fileNotice: notice,
        // A readable file goes straight to the review; a bad one stays here with the reason.
        step: error ? "choose" : "review",
      };
    }
    case "file-failed":
      return { ...INITIAL_IMPORT_STATE, file: action.file, fileError: action.error };
    case "choose-match":
      if (action.row < 0 || action.row >= state.rows.length || state.rows[action.row].serial_number) return state;
      return { ...state, choices: { ...state.choices, [action.row]: action.id } };
    case "clear-match": {
      if (!(action.row in state.choices)) return state;
      const choices = { ...state.choices };
      delete choices[action.row];
      return { ...state, choices };
    }
    case "set-delete-missing":
      return { ...state, deleteMissing: action.value };
    case "go":
      if (state.step === "result") return state;
      if (action.step !== "choose" && state.rows.length === 0) return state;
      return { ...state, step: action.step };
    case "start":
      if (state.step !== "confirm" || state.rows.length === 0) return state;
      return { ...state, step: "running", summary: null, progress: null };
    case "progress":
      return state.step === "running" ? { ...state, progress: action.progress } : state;
    case "finished":
      return state.step === "running" ? { ...state, step: "result", progress: null, summary: action.summary } : state;
    case "reset":
      return INITIAL_IMPORT_STATE;
    default:
      return state;
  }
}

// ───────────────────────────── what each row will do ─────────────────────────────

const norm = (value: string | null | undefined) => (typeof value === "string" ? value.trim().toLowerCase() : "");
const tagKey = (value: string) => value.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Pairs every row with an existing item or with "new item".
 *
 * Without any choice by the admin this is exactly `matchImportRows` (sheet order). Rows the
 * admin paired by hand are settled first, then the rest in sheet order, so a hand-picked item
 * is never taken by an earlier row. The result is one-to-one for rows without an ID, and is
 * sent to the server as `match_id`, which reproduces it.
 */
export function pairImportRows(
  rows: readonly ParsedEquipmentItem[],
  existing: readonly Equipment[],
  choices: Readonly<Record<number, number | null>> = {}
): ImportMatch[] {
  const chosen = rows.map((row, index) => !row.serial_number && index in choices);
  if (!chosen.some(Boolean)) return matchImportRows(rows, existing);

  const matcher = createImportMatcher(existing);
  const result = new Array<ImportMatch>(rows.length);
  rows.forEach((row, index) => {
    if (chosen[index]) result[index] = matcher.match({ ...row, match_id: choices[index] });
  });
  rows.forEach((row, index) => {
    if (!chosen[index]) result[index] = matcher.match({ name: row.name, serial_number: row.serial_number });
  });
  return result;
}

export type ImportRowKind = "new" | "update" | "unchanged";

export interface ImportFieldChange {
  field: "name" | "description" | "condition" | "location" | "tags";
  label: string;
  from: string;
  to: string;
}

export interface ImportPlanRow {
  /** Position among the rows read from the file (0-based); shown as #index+1. */
  index: number;
  row: ParsedEquipmentItem;
  kind: ImportRowKind;
  match: ImportMatch;
  /** The item this row updates, when there is one. */
  item: Equipment | null;
  /** For updates: what will change. */
  changes: ImportFieldChange[];
  /** Cells that were blank, so the existing item keeps its value for them. */
  kept: ParsedBlankField[];
  /**
   * For a row without an ID: the items with the same name it could refer to (those not already
   * claimed by a row with an ID). One or more means the admin can choose.
   */
  candidates: Equipment[];
  /** True when the admin paired this row by hand. */
  chosen: boolean;
  /** Things worth a second look. They never block the import; the server has the last word. */
  warnings: string[];
}

export interface ImportPlan {
  rows: ImportPlanRow[];
  counts: { total: number; new: number; update: number; unchanged: number; attention: number };
  /** Items in the inventory that no row refers to. */
  missing: Equipment[];
  /** How many of those are on loan (the server keeps them even when asked to delete). */
  missingOnLoan: number;
}

const FIELD_LABELS: Record<ImportFieldChange["field"], string> = {
  name: "Name",
  description: "Description",
  condition: "Condition",
  location: "Location",
  tags: "Tags",
};

function sameTags(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a.map(tagKey).filter(Boolean));
  const right = new Set(b.map(tagKey).filter(Boolean));
  return left.size === right.size && [...left].every((tag) => right.has(tag));
}

/** What a row would change on the item it is paired with. Blank cells change nothing. */
export function diffImportRow(row: ParsedEquipmentItem, item: Equipment): ImportFieldChange[] {
  const blank = new Set<ParsedBlankField>(row.blank_fields ?? []);
  const changes: ImportFieldChange[] = [];
  const add = (field: ImportFieldChange["field"], from: string, to: string) =>
    changes.push({ field, label: FIELD_LABELS[field], from: from || "—", to: to || "—" });

  if (!blank.has("name") && row.name.trim() !== item.name.trim()) add("name", item.name, row.name);
  const description = (row.description ?? "").trim();
  if (!blank.has("description") && description !== (item.description ?? "").trim()) {
    add("description", item.description ?? "", description);
  }
  if (!blank.has("condition") && row.condition !== item.condition) add("condition", item.condition, row.condition);
  if (!blank.has("location") && row.location.trim() !== item.location.trim()) add("location", item.location, row.location);
  if (!blank.has("tags") && !sameTags(row.tags, item.tags)) add("tags", item.tags.join(", "), row.tags.join(", "));
  return changes;
}

export function isOnLoan(item: Pick<Equipment, "active_checkout_id" | "status">): boolean {
  return item.active_checkout_id !== null || item.status === "Checked Out";
}

export function buildImportPlan(
  rows: readonly ParsedEquipmentItem[],
  existing: readonly Equipment[],
  choices: Readonly<Record<number, number | null>> = {}
): ImportPlan {
  const matches = pairImportRows(rows, existing, choices);
  const byId = new Map(existing.map((item) => [item.id, item]));

  // Items a row refers to by ID are spoken for: they are not offered to rows without an ID.
  const claimedBySerial = new Set<number>();
  rows.forEach((row, index) => {
    const id = matches[index]?.id;
    if (row.serial_number && id !== null && id !== undefined) claimedBySerial.add(id);
  });
  const byName = new Map<string, Equipment[]>();
  for (const item of [...existing].sort((a, b) => a.id - b.id)) {
    const key = norm(item.name);
    if (!key || claimedBySerial.has(item.id)) continue;
    byName.set(key, [...(byName.get(key) ?? []), item]);
  }

  // Rows that end up on the same item (e.g. the same ID twice) overwrite each other.
  const rowsByItem = new Map<number, number[]>();
  matches.forEach((match, index) => {
    if (match.id === null) return;
    rowsByItem.set(match.id, [...(rowsByItem.get(match.id) ?? []), index]);
  });
  // Two new rows with the same ID: the second one updates what the first one creates.
  const newRowsBySerial = new Map<string, number[]>();
  rows.forEach((row, index) => {
    const serial = norm(row.serial_number);
    if (serial && matches[index].id === null) {
      newRowsBySerial.set(serial, [...(newRowsBySerial.get(serial) ?? []), index]);
    }
  });

  const planRows: ImportPlanRow[] = rows.map((row, index) => {
    const match = matches[index];
    const item = match.id !== null ? byId.get(match.id) ?? null : null;
    const changes = item ? diffImportRow(row, item) : [];
    const kind: ImportRowKind = !item ? "new" : changes.length > 0 ? "update" : "unchanged";
    const blank = row.blank_fields ?? [];
    const warnings: string[] = [];

    const sharing = [
      ...(match.id !== null ? rowsByItem.get(match.id) ?? [] : []),
      ...(norm(row.serial_number) && match.id === null ? newRowsBySerial.get(norm(row.serial_number)) ?? [] : []),
    ].filter((other) => other !== index);
    if (sharing.length > 0) {
      const others = sharing.map((other) => `#${other + 1}`).join(", ");
      warnings.push(
        `Row${sharing.length === 1 ? "" : "s"} ${others} ${sharing.length === 1 ? "refers" : "refer"} to the same item. The later row wins.`
      );
    }
    if (!item && blank.includes("name")) {
      warnings.push("The Name cell is blank, so the new item will be named after its ID.");
    }

    return {
      index,
      row,
      kind,
      match,
      item,
      changes,
      kept: item ? blank : [],
      candidates: row.serial_number ? [] : byName.get(norm(row.name)) ?? [],
      chosen: !row.serial_number && index in choices,
      warnings,
    };
  });

  const matchedIds = new Set(matches.map((match) => match.id).filter((id): id is number => id !== null));
  const missing = existing.filter((item) => !matchedIds.has(item.id));

  return {
    rows: planRows,
    counts: {
      total: planRows.length,
      new: planRows.filter((r) => r.kind === "new").length,
      update: planRows.filter((r) => r.kind === "update").length,
      unchanged: planRows.filter((r) => r.kind === "unchanged").length,
      attention: planRows.filter(needsAttention).length,
    },
    missing,
    missingOnLoan: missing.filter(isOnLoan).length,
  };
}

/** A row with a warning, or one paired by name alone while several items share that name. */
export function needsAttention(row: ImportPlanRow): boolean {
  return row.warnings.length > 0 || isAmbiguous(row);
}

/** Paired by name although more than one item has that name, and the admin has not confirmed it. */
export function isAmbiguous(row: ImportPlanRow): boolean {
  return !row.chosen && !row.row.serial_number && row.match.sameNameCount > 1;
}

export type ImportRowFilter = "all" | "new" | "update" | "unchanged" | "attention";

export function filterPlanRows(rows: readonly ImportPlanRow[], filter: ImportRowFilter): ImportPlanRow[] {
  if (filter === "all") return [...rows];
  if (filter === "attention") return rows.filter(needsAttention);
  return rows.filter((row) => row.kind === filter);
}

/** The ids to delete when "delete missing" is ticked, and why that may not be possible. */
export function deleteMissingRequest(
  plan: Pick<ImportPlan, "missing">,
  deleteMissing: boolean
): { ids: number[]; problem: string | null } {
  if (!deleteMissing || plan.missing.length === 0) return { ids: [], problem: null };
  const ids = plan.missing.map((item) => item.id);
  if (ids.length > BATCH_CHUNK_SIZE) {
    return {
      ids: [],
      problem: `Too many missing items to delete in one import (${fmt(ids.length)}; the limit is ${fmt(
        BATCH_CHUNK_SIZE
      )}). Leave "delete missing" off, or remove items in smaller steps.`,
    };
  }
  return { ids, problem: null };
}

// ───────────────────────────── sending ─────────────────────────────

/** The rows as sent: a row without an ID carries its pairing so every chunk is paired as reviewed. */
export function buildBatchItems(
  rows: readonly ParsedEquipmentItem[],
  matches: readonly ImportMatch[]
): ParsedEquipmentItem[] {
  return rows.map((row, index) => {
    const match = matches[index];
    if (!match || row.serial_number) return row; // rows with an ID are matched by that ID
    return { ...row, match_id: match.id }; // null = "this row is a new item"
  });
}

export function chunkItems<T>(items: readonly T[], size: number = BATCH_CHUNK_SIZE): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

function num(...values: unknown[]): number {
  for (const value of values) if (typeof value === "number" && Number.isFinite(value)) return value;
  return 0;
}

/** The server's `failed` entries (strings or objects), labelled by their row in the whole file. */
export function normaliseFailed(raw: unknown, chunk: readonly ParsedEquipmentItem[], offset: number): FailedImportItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((entry, i) => {
    if (typeof entry === "string") return { label: "Item", reason: entry };
    const e = (entry ?? {}) as Record<string, unknown>;
    // "delete" failures carry an index into deleteMissingIds, not into the rows.
    const idx = typeof e.index === "number" && e.kind !== "delete" ? e.index : null;
    const src = idx !== null ? chunk[idx] : undefined;
    const name = (typeof e.name === "string" && e.name) || src?.name;
    const serial = (typeof e.serial_number === "string" && e.serial_number) || src?.serial_number;
    const position = idx !== null ? `#${offset + idx + 1}` : "";
    const label = [position, name, serial ? `(${serial})` : ""].filter(Boolean).join(" ") || `Item ${offset + i + 1}`;
    const reason =
      (typeof e.error === "string" && e.error) ||
      (typeof e.reason === "string" && e.reason) ||
      (typeof e.message === "string" && e.message) ||
      "Failed";
    return { label, reason };
  });
}

export type BatchPost = (body: {
  items: ParsedEquipmentItem[];
  deleteMissingIds?: number[];
}) => Promise<Record<string, unknown> | null>;

export const EMPTY_IMPORT_SUMMARY: ImportSummary = {
  created: 0,
  updated: 0,
  failed: [],
  retired: 0,
  deleted: 0,
  notices: [],
  notSent: 0,
  deleteSkippedReason: null,
  fatalError: null,
  anyApplied: false,
};

/**
 * Sends the rows chunk by chunk and adds up what the server reports. `post` performs one
 * request and throws when it fails outright (the import then stops and reports what was not sent).
 */
export async function runImport(options: {
  items: readonly ParsedEquipmentItem[];
  deleteIds: readonly number[];
  post: BatchPost;
  onProgress?: (progress: ImportProgress) => void;
  chunkSize?: number;
}): Promise<ImportSummary> {
  const { items, deleteIds, post, onProgress } = options;
  const chunkSize = options.chunkSize ?? BATCH_CHUNK_SIZE;
  const total = items.length;
  const chunks = chunkItems(items, chunkSize);
  const result: ImportSummary = { ...EMPTY_IMPORT_SUMMARY, failed: [], notices: [] };
  let allChunksClean = true;

  for (let c = 0; c < chunks.length; c++) {
    const chunk = chunks[c];
    const offset = c * chunkSize;
    const isFinal = c === chunks.length - 1;
    onProgress?.({
      sent: offset + chunk.length,
      total,
      label:
        chunks.length > 1
          ? `Sending rows ${fmt(offset + 1)}–${fmt(offset + chunk.length)} of ${fmt(total)}…`
          : `Sending ${fmt(total)} row${total === 1 ? "" : "s"}…`,
    });

    // Deleting "missing" items is only safe once every other row has been applied.
    const sendDeletes = isFinal && deleteIds.length > 0 && allChunksClean;
    if (isFinal && deleteIds.length > 0 && !allChunksClean) {
      result.deleteSkippedReason =
        "Missing equipment was NOT deleted because some rows failed. Fix the failed rows and import again.";
    }

    let data: Record<string, unknown>;
    try {
      data = (await post({ items: chunk, deleteMissingIds: sendDeletes ? [...deleteIds] : undefined })) ?? {};
    } catch (error) {
      const message = errorMessage(error, "The import request failed.");
      result.fatalError =
        chunks.length > 1 ? `Rows ${fmt(offset + 1)}–${fmt(offset + chunk.length)}: ${message}` : message;
      result.notSent = total - offset;
      break;
    }

    result.anyApplied = true;
    const failed = normaliseFailed(data.failed, chunk, offset);
    result.created += num(data.createdCount, data.created);
    result.updated += num(data.updatedCount, data.updated);
    result.retired += num(data.retiredCount);
    result.deleted += num(data.deletedCount);
    result.failed.push(...failed);
    // `errors` is failures followed by notices; failures are already listed row by row.
    const notices = Array.isArray(data.notices) ? data.notices : Array.isArray(data.errors) ? data.errors : [];
    result.notices.push(...notices.filter((n): n is string => typeof n === "string"));
    const failedCount = Math.max(failed.length, num(data.failedCount));
    if (data.partial === true || failedCount > 0) allChunksClean = false;
  }

  if (result.fatalError && deleteIds.length > 0 && !result.deleteSkippedReason) {
    result.deleteSkippedReason = "Missing equipment was NOT deleted because the import did not complete.";
  }
  return result;
}

export type ImportOutcome = "clean" | "problems" | "stopped";

export function importOutcome(summary: ImportSummary): ImportOutcome {
  if (summary.fatalError) return "stopped";
  if (summary.failed.length > 0 || summary.deleteSkippedReason) return "problems";
  return "clean";
}

export function importOutcomeTitle(outcome: ImportOutcome): string {
  if (outcome === "clean") return "Import complete";
  if (outcome === "stopped") return "Import stopped before finishing";
  return "Import finished with problems";
}

/** Reads a chosen file into rows. Loads the spreadsheet library on demand. */
export async function readImportFile(file: File): Promise<ParsedEquipmentItem[]> {
  const buffer = await file.arrayBuffer();
  const { parseEquipmentExcel } = await import("@/lib/excel");
  return parseEquipmentExcel(buffer);
}

export const IMPORT_FILE_ACCEPT = ".xlsx,.xls";
export const IMPORT_READ_ERROR = "This file could not be read. Make sure it is a valid .xlsx or .xls spreadsheet.";
