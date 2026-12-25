/**
 * Everything the audit screens work out from the list of audit records: progress, who counted
 * what, which list an item belongs in, and what finishing the audit will do. No markup, no
 * network — plain functions over the shapes the audit API returns.
 */
import { parseDbDate } from "@/lib/timezone";
import type { AuditRecord, AuditSession, Condition, EquipmentStatus } from "@/lib/types";

export interface ActiveAudit {
  session: AuditSession;
  records: AuditRecord[];
}

/**
 * GET /api/audit/session answers `{ active, session, records, ...session }` while an audit is
 * running and `{ active: null, session: null, records: [] }` otherwise; POST answers the new
 * session with `session` and `records` on top. All of them, and the `{ session, records }`
 * pair the page loads on the server, come out of here in one shape.
 */
export function normalizeActiveAudit(data: unknown): ActiveAudit | null {
  if (!data || typeof data !== "object") return null;
  const body = data as Record<string, unknown>;
  const candidate = (body.session ?? body.active ?? (typeof body.id === "number" ? body : null)) as AuditSession | null;
  if (!candidate || typeof candidate !== "object" || typeof candidate.id !== "number") return null;
  if (candidate.status !== "in_progress") return null;
  const records = Array.isArray(body.records) ? (body.records as AuditRecord[]) : [];
  return { session: candidate, records };
}

export interface AuditCounts {
  total: number;
  counted: number;
  notCounted: number;
  /** Whole percent of items counted, 0 when the audit has no items. */
  percent: number;
}

export function auditCounts(records: readonly AuditRecord[]): AuditCounts {
  const total = records.length;
  const counted = records.filter((r) => r.status === "exists").length;
  return {
    total,
    counted,
    notCounted: total - counted,
    percent: total > 0 ? Math.round((counted / total) * 100) : 0,
  };
}

/** An item's status and condition as the equipment list reports them. */
export interface CatalogueStatus {
  id: number;
  status: EquipmentStatus;
  condition: Condition;
}

/**
 * Audit records carry the status stored on the item, which never says "In Event": that status
 * is worked out from the running events when the equipment list is read. Laying the equipment
 * list's status over the records makes "in an event" visible, so the lists and the finish
 * review agree with what the server skips. Items no longer in the list keep what they had.
 */
export function withCatalogueStatus(
  records: readonly AuditRecord[],
  catalogue: readonly CatalogueStatus[] | null | undefined
): AuditRecord[] {
  if (!catalogue || catalogue.length === 0) return [...records];
  const byId = new Map(catalogue.map((entry) => [entry.id, entry]));
  return records.map((record) => {
    const live = byId.get(record.equipment_id);
    if (!live || (live.status === record.equipment_status && live.condition === record.equipment_condition)) {
      return record;
    }
    return { ...record, equipment_status: live.status, equipment_condition: live.condition };
  });
}

/**
 * Where the catalogue says an item is, as far as an audit cares.
 * "shelf" items are the ones a count is expected to find.
 */
export type CataloguePlace = "shelf" | "on_loan" | "in_event" | "in_repairs" | "missing" | "retired";

export function cataloguePlace(record: Pick<AuditRecord, "equipment_status" | "equipment_condition">): CataloguePlace {
  const status = record.equipment_status ?? "";
  const condition = record.equipment_condition ?? "";
  if (status === "Checked Out") return "on_loan";
  if (status.startsWith("In Event")) return "in_event";
  if (status === "Unavailable (In Repairs)") return "in_repairs";
  if (status === "Unavailable (Retired)" || condition === "Retired") return "retired";
  if (status === "Unavailable (Missing)" || condition === "Missing") return "missing";
  return "shelf";
}

const PLACE_WORDS: Record<Exclude<CataloguePlace, "shelf">, string> = {
  on_loan: "on loan",
  in_event: "in an event",
  in_repairs: "in repairs",
  missing: "missing",
  retired: "retired",
};

/**
 * A counted item the catalogue places somewhere else: it was scanned in the room although it
 * is recorded as on loan, in an event, missing or retired. Returns the sentence to show, or
 * null when there is nothing odd about the record.
 */
export function auditProblem(record: AuditRecord): string | null {
  if (record.status !== "exists") return null;
  const place = cataloguePlace(record);
  if (place === "shelf" || place === "in_repairs") return null;
  return `Counted here, but the catalogue says it is ${PLACE_WORDS[place]}`;
}

export type AuditListFilter = "all" | "not_counted" | "counted" | "problems";

function matchesFilter(record: AuditRecord, filter: AuditListFilter): boolean {
  if (filter === "not_counted") return record.status === "missing";
  if (filter === "counted") return record.status === "exists";
  if (filter === "problems") return auditProblem(record) !== null;
  return true;
}

/** Same search as before: item name or serial number, case-insensitive. */
export function filterAuditRecords(
  records: readonly AuditRecord[],
  filter: AuditListFilter,
  search = ""
): AuditRecord[] {
  const needle = search.trim().toLowerCase();
  return records.filter((record) => {
    if (!matchesFilter(record, filter)) return false;
    if (!needle) return true;
    return (
      (record.equipment_name || "").toLowerCase().includes(needle) ||
      (record.equipment_serial_number || "").toLowerCase().includes(needle)
    );
  });
}

export function filterCounts(records: readonly AuditRecord[]): Record<AuditListFilter, number> {
  const counts = auditCounts(records);
  return {
    all: counts.total,
    not_counted: counts.notCounted,
    counted: counts.counted,
    problems: records.filter((r) => auditProblem(r) !== null).length,
  };
}

/** The most recently counted items, newest first. */
export function recentScans(records: readonly AuditRecord[], limit = 6): AuditRecord[] {
  return records
    .filter((r) => r.status === "exists" && r.scanned_at)
    .map((record) => ({ record, at: parseDbDate(record.scanned_at)?.getTime() ?? 0 }))
    .sort((a, b) => b.at - a.at || b.record.id - a.record.id)
    .slice(0, limit)
    .map((entry) => entry.record);
}

export interface AuditContributor {
  name: string;
  count: number;
  methods: string[];
  isCurrent: boolean;
}

/** Who has counted how many items so far (people without a name are grouped as "Admin"). */
export function auditContributors(records: readonly AuditRecord[], currentUserName: string): AuditContributor[] {
  const byName = new Map<string, { count: number; methods: Set<string> }>();
  for (const record of records) {
    if (record.status !== "exists") continue;
    const name = record.scanned_by_name || "Admin";
    const entry = byName.get(name) ?? { count: 0, methods: new Set<string>() };
    entry.count += 1;
    if (record.method) entry.methods.add(record.method);
    byName.set(name, entry);
  }
  return [...byName.entries()].map(([name, entry]) => ({
    name,
    count: entry.count,
    methods: [...entry.methods],
    isCurrent: name.toLowerCase() === currentUserName.toLowerCase(),
  }));
}

export function scanMethodLabel(method: AuditRecord["method"]): string {
  if (method === "qr") return "Camera";
  if (method === "nfc") return "NFC";
  return "Scanner or typed";
}

/**
 * Puts the record returned by a scan into the audit the screen is showing. A repeat scan
 * ("already counted") changes nothing; a scan for another session is ignored.
 */
export function applyScanResult(
  audit: ActiveAudit | null,
  sessionId: number,
  record: AuditRecord | undefined,
  alreadyScanned = false
): ActiveAudit | null {
  if (!audit || audit.session.id !== sessionId || !record || alreadyScanned) return audit;
  const known = audit.records.some((r) => r.id === record.id);
  const records = known
    ? audit.records.map((r) => (r.id === record.id ? { ...r, ...record } : r))
    : [...audit.records, record];
  const counts = auditCounts(records);
  return {
    session: {
      ...audit.session,
      total_items: counts.total,
      found_count: counts.counted,
      missing_count: counts.notCounted,
    },
    records,
  };
}

export interface FinishReview {
  counts: AuditCounts;
  /** Not counted, and the catalogue expects them on the shelf. */
  unexplained: AuditRecord[];
  /** Not counted, but on loan, in an event or in repairs: "mark missing" skips these. */
  accountedFor: AuditRecord[];
  /** Not counted and already missing or retired in the catalogue: left as they are. */
  alreadyWrittenOff: AuditRecord[];
}

/**
 * What finishing the audit will report. With "mark missing" switched on the server sets
 * exactly the `unexplained` items to Missing; it skips items on loan, in a running event or
 * in repairs, and leaves items that are already Missing or Retired alone. The server decides
 * on its own, newer data when the audit is finished — this is the preview.
 */
export function finishReview(records: readonly AuditRecord[]): FinishReview {
  const review: FinishReview = {
    counts: auditCounts(records),
    unexplained: [],
    accountedFor: [],
    alreadyWrittenOff: [],
  };
  for (const record of records) {
    if (record.status === "exists") continue;
    const place = cataloguePlace(record);
    if (place === "shelf") review.unexplained.push(record);
    else if (place === "missing" || place === "retired") review.alreadyWrittenOff.push(record);
    else review.accountedFor.push(record);
  }
  return review;
}

/** "1 h 25 min" between two timestamps, or null when either is missing. */
export function auditDuration(session: Pick<AuditSession, "started_at" | "completed_at">): string | null {
  const start = parseDbDate(session.started_at);
  const end = parseDbDate(session.completed_at);
  if (!start || !end) return null;
  const minutes = Math.max(0, Math.round((end.getTime() - start.getTime()) / 60_000));
  if (minutes < 1) return "less than a minute";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}
