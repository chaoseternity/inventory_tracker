/**
 * SERVER ONLY (imported by app/(workspace)/audit/page.tsx, never by a client component).
 * The list of past audits, read through lib/db.ts.
 */
import { getAuditSessions } from "@/lib/db";
import type { AuditSession } from "@/lib/types";

export async function listAuditSessions(limit = 200): Promise<AuditSession[]> {
  return getAuditSessions(limit);
}
