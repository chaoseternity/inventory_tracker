/** Spreadsheet import: the step-by-step flow, what each row will do, and how rows are sent. */
import { ApiError } from "@/lib/client/api";
import {
  buildBatchItems,
  buildImportPlan,
  chunkItems,
  deleteMissingRequest,
  describeParsedRows,
  diffImportRow,
  filterPlanRows,
  importOutcome,
  importOutcomeTitle,
  importReducer,
  INITIAL_IMPORT_STATE,
  isAmbiguous,
  needsAttention,
  normaliseFailed,
  pairImportRows,
  runImport,
  stepIndex,
  type ImportState,
  type ImportSummary,
} from "@/lib/client/inventory/import-wizard";
import { BATCH_CHUNK_SIZE, MAX_IMPORT_ROWS } from "@/lib/excel-constants";
import type { ParsedEquipmentItem } from "@/lib/excel";
import { matchImportRows } from "@/lib/import-match";
import type { Equipment } from "@/lib/types";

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

function row(name: string, serial: string | null = null, overrides: Partial<ParsedEquipmentItem> = {}): ParsedEquipmentItem {
  return {
    name,
    serial_number: serial,
    tags: ["Camera"],
    description: null,
    condition: "Working",
    location: "Media Room",
    ...overrides,
  };
}

const FILE = { name: "gear.xlsx", size: 1234 };

describe("import flow", () => {
  const withRows = (rows: ParsedEquipmentItem[]): ImportState =>
    importReducer(INITIAL_IMPORT_STATE, { type: "file-read", file: FILE, rows });

  test("starts at choosing a file", () => {
    expect(INITIAL_IMPORT_STATE.step).toBe("choose");
    expect(stepIndex("choose")).toBe(0);
    expect(stepIndex("review")).toBe(1);
    expect(stepIndex("confirm")).toBe(2);
    expect(stepIndex("running")).toBe(2);
    expect(stepIndex("result")).toBe(3);
  });

  test("reading a file", () => {
    const reading = importReducer(INITIAL_IMPORT_STATE, { type: "file-reading", file: FILE });
    expect(reading).toMatchObject({ step: "choose", reading: true, file: FILE });
    const read = importReducer(reading, { type: "file-read", file: FILE, rows: [row("Cam")] });
    expect(read).toMatchObject({ step: "review", reading: false, fileError: null });
    expect(read.rows).toHaveLength(1);
  });

  test("a file without rows stays on the first step and says why", () => {
    const state = withRows([]);
    expect(state.step).toBe("choose");
    expect(state.fileError).toMatch(/No equipment rows were found/);
    expect(importReducer(state, { type: "go", step: "review" })).toBe(state);
  });

  test("a file that cannot be read", () => {
    const state = importReducer(INITIAL_IMPORT_STATE, { type: "file-failed", file: FILE, error: "Bad file" });
    expect(state).toMatchObject({ step: "choose", fileError: "Bad file", reading: false, rows: [] });
  });

  test("a very long sheet is cut off with a notice", () => {
    expect(describeParsedRows([row("a")])).toEqual({ error: null, notice: null });
    const many = Array.from({ length: MAX_IMPORT_ROWS }, () => row("a"));
    expect(describeParsedRows(many).notice).toMatch(/Only the first 5,000 rows/);
    expect(withRows(many).step).toBe("review");
  });

  test("choosing a new file forgets the previous choices", () => {
    let state = withRows([row("Cam")]);
    state = importReducer(state, { type: "choose-match", row: 0, id: 4 });
    state = importReducer(state, { type: "set-delete-missing", value: true });
    state = importReducer(state, { type: "file-read", file: FILE, rows: [row("Other")] });
    expect(state.choices).toEqual({});
    expect(state.deleteMissing).toBe(false);
  });

  test("pairing by hand is only for rows without an ID", () => {
    let state = withRows([row("Cam"), row("Lens", "L-1")]);
    state = importReducer(state, { type: "choose-match", row: 0, id: 4 });
    expect(state.choices).toEqual({ 0: 4 });
    state = importReducer(state, { type: "choose-match", row: 0, id: null });
    expect(state.choices).toEqual({ 0: null });
    expect(importReducer(state, { type: "choose-match", row: 1, id: 9 })).toBe(state);
    expect(importReducer(state, { type: "choose-match", row: 5, id: 9 })).toBe(state);
    state = importReducer(state, { type: "clear-match", row: 0 });
    expect(state.choices).toEqual({});
    expect(importReducer(state, { type: "clear-match", row: 0 })).toBe(state);
  });

  test("moving between steps, sending and finishing", () => {
    let state = withRows([row("Cam")]);
    // Sending starts only from the confirm step.
    expect(importReducer(state, { type: "start" })).toBe(state);
    state = importReducer(state, { type: "go", step: "confirm" });
    expect(state.step).toBe("confirm");
    state = importReducer(state, { type: "go", step: "review" });
    state = importReducer(state, { type: "go", step: "confirm" });
    state = importReducer(state, { type: "start" });
    expect(state.step).toBe("running");

    // Nothing can change while rows are being sent.
    expect(importReducer(state, { type: "go", step: "review" })).toBe(state);
    expect(importReducer(state, { type: "set-delete-missing", value: true })).toBe(state);
    expect(importReducer(state, { type: "reset" })).toBe(state);
    expect(importReducer(state, { type: "file-reading", file: FILE })).toBe(state);

    state = importReducer(state, { type: "progress", progress: { sent: 1, total: 1, label: "Sending 1 row…" } });
    expect(state.progress?.sent).toBe(1);
    const summary = { created: 1 } as ImportSummary;
    state = importReducer(state, { type: "finished", summary });
    expect(state).toMatchObject({ step: "result", progress: null, summary });

    // The result is final: start over with a new file.
    expect(importReducer(state, { type: "go", step: "review" })).toBe(state);
    expect(importReducer(state, { type: "reset" })).toEqual(INITIAL_IMPORT_STATE);
  });

  test("progress and results are ignored unless rows are being sent", () => {
    const state = withRows([row("Cam")]);
    expect(importReducer(state, { type: "progress", progress: { sent: 1, total: 1, label: "" } })).toBe(state);
    expect(importReducer(state, { type: "finished", summary: {} as ImportSummary })).toBe(state);
  });
});

describe("pairing rows with existing items", () => {
  const existing = [
    eq(1, { name: "SD Card", serial_number: "SD-1" }),
    eq(2, { name: "Tripod" }),
    eq(3, { name: "Tripod" }),
    eq(4, { name: "Mixer" }),
  ];

  test("without any choice it is exactly the shared matcher", () => {
    const rows = [row("SD Card", "SD-1"), row("Tripod"), row("Tripod"), row("Tripod"), row("New thing"), row("x", "NEW-1")];
    expect(pairImportRows(rows, existing)).toEqual(matchImportRows(rows, existing));
    expect(pairImportRows(rows, existing).map((match) => match.id)).toEqual([1, 2, 3, null, null, null]);
  });

  test("a row paired by hand keeps its item, and the others take what is left", () => {
    const rows = [row("Tripod"), row("Tripod")];
    // Automatic: row 1 → item 2, row 2 → item 3. The admin says row 2 is item 2.
    expect(pairImportRows(rows, existing, { 1: 2 }).map((match) => match.id)).toEqual([3, 2]);
    // "New item" for the first row frees item 2 for the second.
    expect(pairImportRows(rows, existing, { 0: null }).map((match) => match.id)).toEqual([null, 2]);
  });

  test("a choice for a row with an ID is ignored: the ID decides", () => {
    const rows = [row("SD Card", "SD-1")];
    expect(pairImportRows(rows, existing, { 0: 4 })).toEqual(matchImportRows(rows, existing));
  });

  test("pairing is one-to-one for rows without an ID", () => {
    const rows = [row("Mixer"), row("Mixer"), row("Mixer")];
    expect(pairImportRows(rows, existing).map((match) => match.id)).toEqual([4, null, null]);
  });
});

describe("what each row will do", () => {
  const existing = [
    eq(1, { name: "SD Card", serial_number: "SD-1", location: "Showroom", tags: ["SD Card (Photo)"], description: "32 GB" }),
    eq(2, { name: "Tripod" }),
    eq(3, { name: "Tripod", location: "Showroom" }),
    eq(4, { name: "Mixer", status: "Checked Out", active_checkout_id: 8 }),
    eq(5, { name: "Old lamp" }),
  ];

  test("new, update, unchanged", () => {
    const plan = buildImportPlan(
      [
        row("SD Card", "SD-1", { location: "Media Room", tags: ["sd card (photo)"], description: "32 GB" }),
        row("Mixer"),
        row("Drone", "DR-1"),
      ],
      existing
    );
    expect(plan.rows.map((r) => r.kind)).toEqual(["update", "unchanged", "new"]);
    expect(plan.rows[0].item?.id).toBe(1);
    expect(plan.rows[0].changes).toEqual([{ field: "location", label: "Location", from: "Showroom", to: "Media Room" }]);
    expect(plan.rows[2].item).toBeNull();
    expect(plan.counts).toEqual({ total: 3, new: 1, update: 1, unchanged: 1, attention: 0 });
  });

  test("items no row refers to are missing; those on loan are counted", () => {
    const plan = buildImportPlan([row("SD Card", "SD-1")], existing);
    expect(plan.missing.map((item) => item.id)).toEqual([2, 3, 4, 5]);
    expect(plan.missingOnLoan).toBe(1);
  });

  test("blank cells keep what the item has", () => {
    const item = existing[0];
    const blankRow = row("SD Card", "SD-1", {
      location: "Media Room",
      tags: ["Untagged"],
      description: null,
      blank_fields: ["location", "tags", "description"],
    });
    expect(diffImportRow(blankRow, item)).toEqual([]);
    const plan = buildImportPlan([blankRow], existing);
    expect(plan.rows[0].kind).toBe("unchanged");
    expect(plan.rows[0].kept).toEqual(["location", "tags", "description"]);
    // The same cells, not blank, are changes.
    expect(diffImportRow({ ...blankRow, blank_fields: undefined }, item).map((change) => change.field)).toEqual([
      "description",
      "location",
      "tags",
    ]);
  });

  test("every kind of change is listed", () => {
    const changes = diffImportRow(
      row("SD Card 2", "SD-1", { description: "64 GB", condition: "Broken", location: "Showroom", tags: ["A", "B"] }),
      existing[0]
    );
    expect(changes).toEqual([
      { field: "name", label: "Name", from: "SD Card", to: "SD Card 2" },
      { field: "description", label: "Description", from: "32 GB", to: "64 GB" },
      { field: "condition", label: "Condition", from: "Working", to: "Broken" },
      { field: "tags", label: "Tags", from: "SD Card (Photo)", to: "A, B" },
    ]);
  });

  test("a row without an ID whose name several items share needs a look, until the admin chooses", () => {
    const rows = [row("Tripod")];
    const plan = buildImportPlan(rows, existing);
    expect(plan.rows[0].candidates.map((item) => item.id)).toEqual([2, 3]);
    expect(isAmbiguous(plan.rows[0])).toBe(true);
    expect(needsAttention(plan.rows[0])).toBe(true);
    expect(plan.counts.attention).toBe(1);

    const chosen = buildImportPlan(rows, existing, { 0: 3 });
    expect(chosen.rows[0].item?.id).toBe(3);
    expect(chosen.rows[0].chosen).toBe(true);
    expect(chosen.rows[0].kind).toBe("update");
    expect(isAmbiguous(chosen.rows[0])).toBe(false);
    expect(chosen.counts.attention).toBe(0);

    const asNew = buildImportPlan(rows, existing, { 0: null });
    expect(asNew.rows[0].kind).toBe("new");
    expect(asNew.missing.map((item) => item.id)).toContain(2);
  });

  test("items claimed by an ID row are not offered to rows without an ID", () => {
    const plan = buildImportPlan([row("SD Card", "SD-1"), row("SD Card")], existing);
    expect(plan.rows[1].candidates).toEqual([]);
    expect(plan.rows[1].kind).toBe("new");
    expect(plan.rows[0].candidates).toEqual([]);
  });

  test("two rows for the same item are flagged", () => {
    const plan = buildImportPlan([row("SD Card", "SD-1"), row("SD Card again", "sd-1")], existing);
    expect(plan.rows[0].warnings[0]).toMatch(/Row #2 refers to the same item/);
    expect(plan.rows[1].warnings[0]).toMatch(/Row #1 refers to the same item/);
    expect(plan.counts.attention).toBe(2);
    const twice = buildImportPlan([row("Drone", "DR-1"), row("Drone", "DR-1")], existing);
    expect(twice.rows.map((r) => r.warnings.length)).toEqual([1, 1]);
  });

  test("a new item without a name is flagged", () => {
    const plan = buildImportPlan([row("DR-9", "DR-9", { blank_fields: ["name"] })], existing);
    expect(plan.rows[0].warnings).toEqual(["The Name cell is blank, so the new item will be named after its ID."]);
  });

  test("filtering the review", () => {
    const plan = buildImportPlan([row("SD Card", "SD-1"), row("Mixer"), row("Drone", "DR-1"), row("Tripod")], existing);
    expect(filterPlanRows(plan.rows, "all")).toHaveLength(4);
    expect(filterPlanRows(plan.rows, "new").map((r) => r.index)).toEqual([2]);
    expect(filterPlanRows(plan.rows, "update").map((r) => r.index)).toEqual([0]);
    expect(filterPlanRows(plan.rows, "unchanged").map((r) => r.index)).toEqual([1, 3]);
    expect(filterPlanRows(plan.rows, "attention").map((r) => r.index)).toEqual([3]);
  });

  test("delete missing: off, on, and too many", () => {
    const plan = buildImportPlan([row("SD Card", "SD-1")], existing);
    expect(deleteMissingRequest(plan, false)).toEqual({ ids: [], problem: null });
    expect(deleteMissingRequest(plan, true)).toEqual({ ids: [2, 3, 4, 5], problem: null });
    expect(deleteMissingRequest({ missing: [] }, true)).toEqual({ ids: [], problem: null });
    const tooMany = { missing: Array.from({ length: BATCH_CHUNK_SIZE + 1 }, (_, i) => eq(i + 1)) };
    const refused = deleteMissingRequest(tooMany, true);
    expect(refused.ids).toEqual([]);
    expect(refused.problem).toMatch(/Too many missing items/);
  });
});

describe("sending the rows", () => {
  test("rows without an ID carry their pairing; rows with an ID do not", () => {
    const rows = [row("SD Card", "SD-1"), row("Tripod"), row("Brand new")];
    const items = buildBatchItems(rows, [
      { id: 1, by: "serial", sameNameCount: 0 },
      { id: 2, by: "name", sameNameCount: 2 },
      { id: null, by: "new", sameNameCount: 0 },
    ]);
    expect(items[0]).not.toHaveProperty("match_id");
    expect(items[1].match_id).toBe(2);
    expect(items[2].match_id).toBeNull();
  });

  test("chunks", () => {
    expect(chunkItems([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunkItems([], 2)).toEqual([]);
  });

  test("one clean request", async () => {
    const post = jest.fn().mockResolvedValue({ createdCount: 2, updatedCount: 1, deletedCount: 1, retiredCount: 1, notices: ["Kept X"] });
    const progress: string[] = [];
    const summary = await runImport({
      items: [row("a"), row("b"), row("c")],
      deleteIds: [7, 8],
      post,
      onProgress: (p) => progress.push(p.label),
    });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0].deleteMissingIds).toEqual([7, 8]);
    expect(summary).toMatchObject({
      created: 2,
      updated: 1,
      deleted: 1,
      retired: 1,
      failed: [],
      notices: ["Kept X"],
      notSent: 0,
      fatalError: null,
      deleteSkippedReason: null,
      anyApplied: true,
    });
    expect(progress).toEqual(["Sending 3 rows…"]);
    expect(importOutcome(summary)).toBe("clean");
    expect(importOutcomeTitle("clean")).toBe("Import complete");
  });

  test("several chunks: deletes ride on the last one only", async () => {
    const post = jest.fn().mockResolvedValue({ createdCount: 2 });
    const summary = await runImport({
      items: [row("a"), row("b"), row("c"), row("d"), row("e")],
      deleteIds: [9],
      post,
      chunkSize: 2,
    });
    expect(post).toHaveBeenCalledTimes(3);
    expect(post.mock.calls.map((call) => call[0].deleteMissingIds)).toEqual([undefined, undefined, [9]]);
    expect(post.mock.calls.map((call) => call[0].items.length)).toEqual([2, 2, 1]);
    expect(summary.created).toBe(6);
  });

  test("nothing is deleted when an earlier row failed", async () => {
    const post = jest
      .fn()
      .mockResolvedValueOnce({ createdCount: 1, partial: true, failedCount: 1, failed: [{ kind: "item", index: 1, name: "b", error: "Bad location" }] })
      .mockResolvedValueOnce({ createdCount: 1 });
    const summary = await runImport({ items: [row("a"), row("b"), row("c")], deleteIds: [9], post, chunkSize: 2 });
    expect(post.mock.calls[1][0].deleteMissingIds).toBeUndefined();
    expect(summary.failed).toEqual([{ label: "#2 b", reason: "Bad location" }]);
    expect(summary.deleteSkippedReason).toMatch(/NOT deleted because some rows failed/);
    expect(importOutcome(summary)).toBe("problems");
  });

  test("a failure in the final chunk itself does not hide that deletes were sent", async () => {
    const post = jest.fn().mockResolvedValue({ createdCount: 0, failed: [{ kind: "delete", index: 0, id: 9, name: "Lamp", error: "On loan" }] });
    const summary = await runImport({ items: [row("a")], deleteIds: [9], post });
    expect(post.mock.calls[0][0].deleteMissingIds).toEqual([9]);
    // A failed delete is labelled by the item, not by a row of the sheet.
    expect(summary.failed).toEqual([{ label: "Lamp", reason: "On loan" }]);
    expect(summary.deleteSkippedReason).toBeNull();
  });

  test("a request that fails outright stops the import and reports what was not sent", async () => {
    const post = jest
      .fn()
      .mockResolvedValueOnce({ createdCount: 2 })
      .mockRejectedValueOnce(new ApiError(403, "Forbidden", { error: "Forbidden" }));
    const summary = await runImport({ items: [row("a"), row("b"), row("c"), row("d"), row("e")], deleteIds: [9], post, chunkSize: 2 });
    expect(post).toHaveBeenCalledTimes(2);
    expect(summary.created).toBe(2);
    expect(summary.fatalError).toBe("Rows 3–4: Forbidden");
    expect(summary.notSent).toBe(3);
    expect(summary.anyApplied).toBe(true);
    expect(summary.deleteSkippedReason).toMatch(/did not complete/);
    expect(importOutcome(summary)).toBe("stopped");
  });

  test("when the first request fails nothing was applied", async () => {
    const post = jest.fn().mockRejectedValue(new Error("offline"));
    const summary = await runImport({ items: [row("a")], deleteIds: [], post });
    expect(summary).toMatchObject({ anyApplied: false, notSent: 1, fatalError: "offline", deleteSkippedReason: null });
  });

  test("older response shapes are understood", async () => {
    const post = jest.fn().mockResolvedValue({ created: 1, updated: 2, errors: ["note"], failed: ["plain reason"] });
    const summary = await runImport({ items: [row("a")], deleteIds: [], post });
    expect(summary).toMatchObject({ created: 1, updated: 2, notices: ["note"] });
    expect(summary.failed).toEqual([{ label: "Item", reason: "plain reason" }]);
  });

  test("failed rows are labelled by their place in the whole file", () => {
    const chunk = [row("a", "A-1"), row("b")];
    expect(normaliseFailed([{ kind: "item", index: 0, error: "Bad" }, { index: 1, reason: "Worse" }, {}], chunk, 500)).toEqual([
      { label: "#501 a (A-1)", reason: "Bad" },
      { label: "#502 b", reason: "Worse" },
      { label: "Item 503", reason: "Failed" },
    ]);
    expect(normaliseFailed(undefined, chunk, 0)).toEqual([]);
  });
});
