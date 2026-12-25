/** The audit API calls, with the same request bodies the previous screen sent. */
import { z } from "zod";

import { api } from "@/lib/client/api";
import type { ScanMethod } from "@/lib/client/audit/scan-queue";
import { normalizeActiveAudit, type ActiveAudit } from "@/lib/client/audit/tally";
import type { AuditRecord, AuditSession } from "@/lib/types";

export const AUDIT_SESSION_KEY = "/api/audit/session";

/** For `useSWR(AUDIT_SESSION_KEY, fetchActiveAudit)`: the running audit, or null. */
export async function fetchActiveAudit(): Promise<ActiveAudit | null> {
  return normalizeActiveAudit(await api<unknown>(AUDIT_SESSION_KEY));
}

/** Same limits as the server (app/api/audit/session/route.ts). */
export const startAuditSchema = z.object({
  name: z.string().trim().max(200, "Keep the name under 200 characters"),
  notes: z.string().trim().max(1000, "Keep the notes under 1000 characters"),
});
export type StartAuditValues = z.infer<typeof startAuditSchema>;

/**
 * Starts an audit. While another one is running the server refuses with 409 and a message
 * naming it; `replaceExisting` cancels that one and starts over.
 */
export async function startAudit(values: StartAuditValues, replaceExisting = false): Promise<ActiveAudit | null> {
  const body: Record<string, unknown> = { notes: values.notes };
  if (values.name) body.name = values.name;
  if (replaceExisting) body.replace_existing = true;
  return normalizeActiveAudit(await api<unknown>(AUDIT_SESSION_KEY, { method: "POST", json: body }));
}

export interface ScanResponse {
  success: boolean;
  record?: AuditRecord;
  alreadyScanned?: boolean;
}

export function recordScan(sessionId: number, identifier: string, method: ScanMethod): Promise<ScanResponse> {
  return api<ScanResponse>("/api/audit/scan", {
    method: "POST",
    json: { sessionId, session_id: sessionId, identifier, code: identifier, method },
  });
}

export async function completeAudit(sessionId: number, markMissingInCatalog: boolean): Promise<AuditSession | null> {
  const result = await api<{ success: boolean; session?: AuditSession }>("/api/audit/complete", {
    method: "POST",
    json: {
      sessionId,
      session_id: sessionId,
      markMissingInCatalog,
      mark_missing_in_catalog: markMissingInCatalog,
    },
  });
  return result.session ?? null;
}
