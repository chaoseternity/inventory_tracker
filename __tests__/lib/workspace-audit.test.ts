/** Stock audit: reading scanned codes, the scan queue, tallying, and the finish review. */
import { completeAudit, recordScan, startAudit, startAuditSchema } from "@/lib/client/audit/api";
import { extractIdentifier, type CatalogueEntry } from "@/lib/client/audit/scan-code";
import { createScanDebouncer, ScanQueue, type ScanJob } from "@/lib/client/audit/scan-queue";
import {
  applyScanResult,
  auditContributors,
  auditCounts,
  auditDuration,
  auditProblem,
  cataloguePlace,
  filterAuditRecords,
  filterCounts,
  finishReview,
  normalizeActiveAudit,
  recentScans,
  scanMethodLabel,
  withCatalogueStatus,
  type ActiveAudit,
} from "@/lib/client/audit/tally";
import type { AuditRecord, AuditSession } from "@/lib/types";

const catalogue: CatalogueEntry[] = [
  { id: 1, name: "Sony A7 IV", serial_number: "LP-KAM-001" },
  { id: 2, name: "Tripod", serial_number: null },
  { id: 12, name: "EQ-2", serial_number: "77" },
];

const session: AuditSession = {
  id: 5,
  name: "Year-end count",
  started_by: 2,
  started_by_name: "Ada Lim",
  status: "in_progress",
  started_at: "2026-12-24 02:00:00",
  completed_at: null,
  total_items: 4,
  found_count: 1,
  missing_count: 3,
  notes: null,
};

function record(id: number, overrides: Partial<AuditRecord> = {}): AuditRecord {
  return {
    id,
    session_id: 5,
    equipment_id: id,
    status: "missing",
    scanned_at: null,
    scanned_by: null,
    scanned_by_name: null,
    method: null,
    equipment_name: `Item ${id}`,
    equipment_serial_number: `SN-${id}`,
    equipment_location: "Media Room",
    equipment_condition: "Working",
    equipment_status: "Available",
    ...overrides,
  };
}

describe("extractIdentifier", () => {
  test("a serial number is sent as the catalogue spells it", () => {
    expect(extractIdentifier("  lp-kam-001 ", catalogue)).toBe("LP-KAM-001");
  });

  test("an exact name becomes that item's serial, or its id when it has none", () => {
    expect(extractIdentifier("sony a7 iv", catalogue)).toBe("LP-KAM-001");
    expect(extractIdentifier("Tripod", catalogue)).toBe("2");
  });

  test("a printed EQ-<id> label is passed through for the server, even when an item is named like it", () => {
    expect(extractIdentifier("EQ-2", catalogue)).toBe("EQ-2");
    expect(extractIdentifier("eq-0002", catalogue)).toBe("eq-0002");
  });

  test("a bare number is sent as it is, unless it is a serial", () => {
    expect(extractIdentifier("9", catalogue)).toBe("9");
    expect(extractIdentifier("77", catalogue)).toBe("77");
  });

  test("a link gives up its id, serial or last path segment", () => {
    expect(extractIdentifier("https://club.test/dashboard/equipment?id=14", catalogue)).toBe("14");
    expect(extractIdentifier("https://club.test/x?serial=LP-KAM-001", catalogue)).toBe("LP-KAM-001");
    expect(extractIdentifier("https://club.test/x?eq=ABC", catalogue)).toBe("ABC");
    expect(extractIdentifier("https://club.test/inventory/14", catalogue)).toBe("14");
    expect(extractIdentifier("https://club.test/item/lp-kam-001/", catalogue)).toBe("lp-kam-001");
    expect(extractIdentifier("https://club.test/item/EQ-2", catalogue)).toBe("EQ-2");
  });

  test("anything else, including a link that names nothing known, goes to the server unchanged", () => {
    expect(extractIdentifier("https://club.test/about", catalogue)).toBe("https://club.test/about");
    expect(extractIdentifier("UNKNOWN-1", catalogue)).toBe("UNKNOWN-1");
    expect(extractIdentifier("   ", catalogue)).toBe("");
  });
});

describe("ScanQueue", () => {
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  test("sends scans one at a time, in order, and reports how many wait", async () => {
    const started: string[] = [];
    const release: (() => void)[] = [];
    const pending: number[] = [];
    const queue = new ScanQueue(
      (job: ScanJob) =>
        new Promise<void>((resolve) => {
          started.push(job.code);
          release.push(resolve);
        }),
      (count) => pending.push(count)
    );

    queue.enqueue("A", "manual");
    queue.enqueue("B", "qr");
    queue.enqueue("C", "manual");
    expect(started).toEqual(["A"]); // B and C wait for A
    expect(queue.pending).toBe(2);

    release[0]();
    await flush();
    expect(started).toEqual(["A", "B"]);
    release[1]();
    await flush();
    release[2]();
    await flush();
    expect(started).toEqual(["A", "B", "C"]);
    expect(queue.pending).toBe(0);
    expect(pending[pending.length - 1]).toBe(0);
  });

  test("ignores blank codes and keeps going after a failed scan", async () => {
    const seen: string[] = [];
    const queue = new ScanQueue(async (job) => {
      seen.push(job.code);
      if (job.code === "bad") throw new Error("boom");
    });
    queue.enqueue("   ", "manual");
    queue.enqueue("bad", "manual");
    queue.enqueue("good", "manual");
    await flush();
    await flush();
    expect(seen).toEqual(["bad", "good"]);
  });

  test("clear drops what is waiting; stop also refuses new scans", async () => {
    const seen: string[] = [];
    let releaseFirst: () => void = () => {};
    const queue = new ScanQueue(
      (job) =>
        new Promise<void>((resolve) => {
          seen.push(job.code);
          if (job.code === "A") releaseFirst = resolve;
          else resolve();
        })
    );
    queue.enqueue("A", "manual");
    queue.enqueue("B", "manual");
    queue.clear();
    releaseFirst();
    await flush();
    expect(seen).toEqual(["A"]);

    queue.stop();
    queue.enqueue("C", "manual");
    await flush();
    expect(seen).toEqual(["A"]);
  });
});

describe("createScanDebouncer", () => {
  test("the same code is ignored for 1.8 s, other codes are not", () => {
    let now = 1_000;
    const accept = createScanDebouncer(1800, () => now);
    expect(accept("X")).toBe(true);
    now += 1_000;
    expect(accept("X")).toBe(false);
    expect(accept("Y")).toBe(true);
    now += 900; // 1.9 s after X was accepted
    expect(accept("X")).toBe(true);
  });
});

describe("normalizeActiveAudit", () => {
  const records = [record(1)];

  test("reads the GET answer, the POST answer and the server-loaded pair", () => {
    expect(normalizeActiveAudit({ active: session, session, records, ...session })).toEqual({ session, records });
    expect(normalizeActiveAudit({ ...session, session, records })).toEqual({ session, records });
    expect(normalizeActiveAudit({ session, records })).toEqual({ session, records });
    expect(normalizeActiveAudit({ active: session })).toEqual({ session, records: [] });
  });

  test("no audit, or one that is not running, is null", () => {
    expect(normalizeActiveAudit({ active: null, session: null, records: [] })).toBeNull();
    expect(normalizeActiveAudit(null)).toBeNull();
    expect(normalizeActiveAudit("nope")).toBeNull();
    expect(normalizeActiveAudit({ session: { ...session, status: "completed" }, records })).toBeNull();
  });
});

describe("tallying", () => {
  const records = [
    record(1, { status: "exists", scanned_at: "2026-12-24 02:05:00", scanned_by_name: "Ada Lim", method: "qr" }),
    record(2, { status: "exists", scanned_at: "2026-12-24T02:07:00.000Z", scanned_by_name: "Dev Patel", method: "manual" }),
    record(3, { status: "exists", scanned_at: "2026-12-24 02:06:00", scanned_by_name: null, method: "nfc" }),
    record(4),
    record(5, { equipment_name: "Røde mic", equipment_serial_number: "MIC-9" }),
  ];

  test("counts and percent come from the records", () => {
    expect(auditCounts(records)).toEqual({ total: 5, counted: 3, notCounted: 2, percent: 60 });
    expect(auditCounts([])).toEqual({ total: 0, counted: 0, notCounted: 0, percent: 0 });
  });

  test("recent scans are newest first and limited", () => {
    expect(recentScans(records, 2).map((r) => r.id)).toEqual([2, 3]);
    expect(recentScans(records).map((r) => r.id)).toEqual([2, 3, 1]);
  });

  test("contributors are grouped by name, nameless scans as Admin, and you are marked", () => {
    expect(auditContributors(records, "ada lim")).toEqual([
      { name: "Ada Lim", count: 1, methods: ["qr"], isCurrent: true },
      { name: "Dev Patel", count: 1, methods: ["manual"], isCurrent: false },
      { name: "Admin", count: 1, methods: ["nfc"], isCurrent: false },
    ]);
  });

  test("filters by list and searches name or serial", () => {
    expect(filterAuditRecords(records, "not_counted").map((r) => r.id)).toEqual([4, 5]);
    expect(filterAuditRecords(records, "counted").map((r) => r.id)).toEqual([1, 2, 3]);
    expect(filterAuditRecords(records, "all", "mic-9").map((r) => r.id)).toEqual([5]);
    expect(filterAuditRecords(records, "all", " RØDE ").map((r) => r.id)).toEqual([5]);
    expect(filterAuditRecords(records, "counted", "mic")).toEqual([]);
  });

  test("scan methods read as words", () => {
    expect(scanMethodLabel("qr")).toBe("Camera");
    expect(scanMethodLabel("nfc")).toBe("NFC");
    expect(scanMethodLabel("manual")).toBe("Scanner or typed");
    expect(scanMethodLabel(null)).toBe("Scanner or typed");
  });
});

describe("applyScanResult", () => {
  const audit: ActiveAudit = { session, records: [record(1, { status: "exists" }), record(2), record(3), record(4)] };

  test("marks the scanned record and recounts the session", () => {
    const scanned = record(2, { status: "exists", scanned_by_name: "Ada Lim", method: "manual" });
    const next = applyScanResult(audit, 5, scanned)!;
    expect(next.records[1]).toMatchObject({ status: "exists", scanned_by_name: "Ada Lim" });
    expect(next.session).toMatchObject({ total_items: 4, found_count: 2, missing_count: 2 });
    expect(audit.records[1].status).toBe("missing"); // the original is untouched
  });

  test("an item added to the catalogue after the audit started is appended", () => {
    const next = applyScanResult(audit, 5, record(9, { status: "exists" }))!;
    expect(next.records).toHaveLength(5);
    expect(next.session.total_items).toBe(5);
  });

  test("a repeat scan, a scan for another audit, or no record changes nothing", () => {
    expect(applyScanResult(audit, 5, record(1, { status: "exists" }), true)).toBe(audit);
    expect(applyScanResult(audit, 6, record(2, { status: "exists" }))).toBe(audit);
    expect(applyScanResult(audit, 5, undefined)).toBe(audit);
    expect(applyScanResult(null, 5, record(2))).toBeNull();
  });
});

describe("catalogue status and the finish review", () => {
  test("the equipment list's status is laid over the records", () => {
    const records = [record(1), record(2), record(3)];
    const overlaid = withCatalogueStatus(records, [
      { id: 1, status: "In Event", condition: "Working" },
      { id: 2, status: "Available", condition: "Working" },
    ]);
    expect(overlaid[0].equipment_status).toBe("In Event");
    expect(overlaid[1]).toBe(records[1]); // unchanged records keep their identity
    expect(overlaid[2]).toBe(records[2]); // not in the list any more: left as it was
    expect(withCatalogueStatus(records, null)).toEqual(records);
  });

  test("where the catalogue places an item", () => {
    expect(cataloguePlace(record(1))).toBe("shelf");
    expect(cataloguePlace(record(1, { equipment_condition: "Impaired" }))).toBe("shelf");
    expect(cataloguePlace(record(1, { equipment_status: "Unavailable (Broken)", equipment_condition: "Broken" }))).toBe("shelf");
    expect(cataloguePlace(record(1, { equipment_status: "Checked Out" }))).toBe("on_loan");
    expect(cataloguePlace(record(1, { equipment_status: "In Event (Rehearsal)" }))).toBe("in_event");
    expect(cataloguePlace(record(1, { equipment_status: "Unavailable (In Repairs)" }))).toBe("in_repairs");
    expect(cataloguePlace(record(1, { equipment_status: "Unavailable (Missing)", equipment_condition: "Missing" }))).toBe("missing");
    expect(cataloguePlace(record(1, { equipment_status: "Unavailable (Retired)", equipment_condition: "Retired" }))).toBe("retired");
  });

  test("a counted item that should be elsewhere needs a look", () => {
    expect(auditProblem(record(1, { status: "exists" }))).toBeNull();
    expect(auditProblem(record(1, { status: "missing", equipment_status: "Checked Out" }))).toBeNull();
    expect(auditProblem(record(1, { status: "exists", equipment_status: "Unavailable (In Repairs)" }))).toBeNull();
    expect(auditProblem(record(1, { status: "exists", equipment_status: "Checked Out" }))).toBe(
      "Counted here, but the catalogue says it is on loan"
    );
    expect(auditProblem(record(1, { status: "exists", equipment_condition: "Missing" }))).toContain("missing");
  });

  test("the review separates what 'mark missing' would change from what it skips", () => {
    const records = [
      record(1, { status: "exists" }),
      record(2), // on the shelf, not counted → would be marked Missing
      record(3, { equipment_status: "Checked Out" }), // skipped: on loan
      record(4, { equipment_status: "In Event" }), // skipped: in a running event
      record(5, { equipment_status: "Unavailable (In Repairs)" }), // skipped: in repairs
      record(6, { equipment_status: "Unavailable (Missing)", equipment_condition: "Missing" }), // already missing
      record(7, { equipment_status: "Unavailable (Retired)", equipment_condition: "Retired" }), // retired
      record(8, { status: "exists", equipment_status: "Checked Out" }),
    ];
    const review = finishReview(records);
    expect(review.counts).toEqual({ total: 8, counted: 2, notCounted: 6, percent: 25 });
    expect(review.unexplained.map((r) => r.id)).toEqual([2]);
    expect(review.accountedFor.map((r) => r.id)).toEqual([3, 4, 5]);
    expect(review.alreadyWrittenOff.map((r) => r.id)).toEqual([6, 7]);
    expect(filterCounts(records)).toEqual({ all: 8, not_counted: 6, counted: 2, problems: 1 });
    expect(filterAuditRecords(records, "problems").map((r) => r.id)).toEqual([8]);
  });

  test("how long an audit took", () => {
    expect(auditDuration({ started_at: "2026-12-24 02:00:00", completed_at: "2026-12-24T03:25:00.000Z" })).toBe("1 h 25 min");
    expect(auditDuration({ started_at: "2026-12-24 02:00:00", completed_at: "2026-12-24 02:40:00" })).toBe("40 min");
    expect(auditDuration({ started_at: "2026-12-24 02:00:00", completed_at: "2026-12-24 04:00:00" })).toBe("2 h");
    expect(auditDuration({ started_at: "2026-12-24 02:00:00", completed_at: "2026-12-24 02:00:10" })).toBe("less than a minute");
    expect(auditDuration({ started_at: "2026-12-24 02:00:00", completed_at: null })).toBeNull();
  });
});

describe("audit API calls", () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });
  const respond = (status: number, body: unknown) => {
    global.fetch = jest.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  };
  const sentBody = () => JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);

  test("a scan sends both spellings of every key, like the previous screen", async () => {
    respond(200, { success: true });
    await recordScan(5, "LP-KAM-001", "qr");
    expect((global.fetch as jest.Mock).mock.calls[0][0]).toBe("/api/audit/scan");
    expect(sentBody()).toEqual({ sessionId: 5, session_id: 5, identifier: "LP-KAM-001", code: "LP-KAM-001", method: "qr" });
  });

  test("finishing sends the mark-missing choice and returns the finished session", async () => {
    respond(200, { success: true, session: { ...session, status: "completed" } });
    await expect(completeAudit(5, true)).resolves.toMatchObject({ id: 5, status: "completed" });
    expect(sentBody()).toEqual({ sessionId: 5, session_id: 5, markMissingInCatalog: true, mark_missing_in_catalog: true });
  });

  test("starting sends notes, a name only when given, and replace_existing only when asked", async () => {
    respond(201, { ...session, session, records: [] });
    await expect(startAudit({ name: "", notes: "Locker 3" })).resolves.toEqual({ session, records: [] });
    expect(sentBody()).toEqual({ notes: "Locker 3" });

    respond(201, { ...session, session, records: [] });
    await startAudit({ name: "Year-end", notes: "" }, true);
    expect(sentBody()).toEqual({ notes: "", name: "Year-end", replace_existing: true });
  });

  test("a refused start keeps the server's status and words", async () => {
    respond(409, { error: 'An inventory audit is already in progress ("Year-end count", started by Ada Lim). Complete it before starting a new one.' });
    await expect(startAudit({ name: "", notes: "" })).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('"Year-end count", started by Ada Lim'),
    });
  });

  test("the start form has the server's length limits", () => {
    expect(startAuditSchema.safeParse({ name: "  A  ", notes: "" })).toMatchObject({ success: true, data: { name: "A", notes: "" } });
    expect(startAuditSchema.safeParse({ name: "x".repeat(201), notes: "" }).success).toBe(false);
    expect(startAuditSchema.safeParse({ name: "", notes: "x".repeat(1001) }).success).toBe(false);
  });
});
