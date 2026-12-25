"use client";

/**
 * The running audit as the screen sees it: kept fresh for every admin counting at the same
 * time, with scans sent in order and the start / finish calls.
 *
 * Behaviour carried over from the previous audit screen:
 *  - the audit is re-read every 3.5 s while the tab is visible, and straight away when the
 *    tab becomes visible again (SWR `refreshInterval` + `revalidateOnFocus`);
 *  - an answer to a poll that was sent before a local change finished is thrown away, so a
 *    slow poll can never undo a scan that was just counted (SWR does this for `mutate`);
 *  - scans go through a queue, one request at a time;
 *  - an audit started by someone else is joined automatically, and one finished or replaced
 *    by someone else is reported.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import useSWR from "swr";

import { errorMessage } from "@/lib/client/api";
import {
  AUDIT_SESSION_KEY,
  completeAudit,
  fetchActiveAudit,
  recordScan,
  startAudit,
  type StartAuditValues,
} from "@/lib/client/audit/api";
import { playAuditBeep } from "@/lib/client/audit/beep";
import { extractIdentifier, type CatalogueEntry } from "@/lib/client/audit/scan-code";
import { ScanQueue, type ScanJob, type ScanMethod } from "@/lib/client/audit/scan-queue";
import { applyScanResult, type ActiveAudit } from "@/lib/client/audit/tally";
import type { AuditSession } from "@/lib/types";

export const AUDIT_POLL_MS = 3500;

export interface ScanOutcome {
  /** Increases with every scan, so two identical results in a row are still two events. */
  id: number;
  kind: "counted" | "already" | "error";
  /** Item name for a match, the server's message for an error. */
  text: string;
}

export interface UseAuditSessionOptions {
  /** The running audit as loaded by the page on the server (null when none). */
  initial: ActiveAudit | null;
  catalogue: readonly CatalogueEntry[];
  /** Called once per processed scan (for a toast). */
  onScanOutcome?: (outcome: ScanOutcome) => void;
}

export function useAuditSession({ initial, catalogue, onScanOutcome }: UseAuditSessionOptions) {
  const [queued, setQueued] = useState(0);
  const [lastScan, setLastScan] = useState<ScanOutcome | null>(null);
  const [endedElsewhere, setEndedElsewhere] = useState<AuditSession | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  const auditRef = useRef<ActiveAudit | null>(initial);
  /** Id of the audit this browser finished or replaced itself (so it is not reported as "ended elsewhere"). */
  const endedHereRef = useRef<number | null>(null);
  const outcomeIdRef = useRef(0);

  const { data, error, mutate } = useSWR<ActiveAudit | null>(AUDIT_SESSION_KEY, fetchActiveAudit, {
    fallbackData: initial,
    refreshInterval: AUDIT_POLL_MS,
    revalidateOnFocus: true,
    // SWR pauses `refreshInterval` while the last request failed and retries with a growing
    // back-off instead. A count in progress must come back as soon as the connection does, so
    // keep retrying at the normal poll pace (as the old screen's poll did).
    onErrorRetry: (_error, _key, _config, revalidate, { retryCount }) => {
      setTimeout(() => void revalidate({ retryCount }), AUDIT_POLL_MS);
    },
    onSuccess: (next) => {
      const previous = auditRef.current;
      if (!previous) return;
      const gone = !next || next.session.id !== previous.session.id;
      if (gone && endedHereRef.current !== previous.session.id) setEndedElsewhere(previous.session);
    },
  });
  const audit = data ?? null;

  useEffect(() => {
    auditRef.current = audit;
  }, [audit]);

  const catalogueRef = useRef(catalogue);
  const onScanOutcomeRef = useRef(onScanOutcome);
  useEffect(() => {
    catalogueRef.current = catalogue;
    onScanOutcomeRef.current = onScanOutcome;
  });

  const processScan = useCallback(
    async (job: ScanJob) => {
      const current = auditRef.current;
      const code = job.code.trim();
      if (!current || !code) return;
      const sessionId = current.session.id;
      const identifier = extractIdentifier(code, catalogueRef.current);

      let kind: ScanOutcome["kind"];
      let text: string;
      try {
        const result = await recordScan(sessionId, identifier, job.method);
        text = result.record?.equipment_name || identifier;
        if (result.alreadyScanned) {
          kind = "already";
        } else {
          kind = "counted";
          await mutate(
            (cached) => applyScanResult(cached === undefined ? auditRef.current : cached, sessionId, result.record),
            { revalidate: false }
          );
        }
      } catch (e) {
        kind = "error";
        text = errorMessage(e, "That item was not recognised.");
      }

      playAuditBeep(kind !== "error");
      const outcome: ScanOutcome = { id: ++outcomeIdRef.current, kind, text };
      setLastScan(outcome);
      onScanOutcomeRef.current?.(outcome);
    },
    [mutate]
  );

  // One queue for the life of the screen; it always calls the latest `processScan`.
  const processRef = useRef(processScan);
  useEffect(() => {
    processRef.current = processScan;
  }, [processScan]);
  const queueRef = useRef<ScanQueue | null>(null);
  useEffect(() => {
    const queue = new ScanQueue((job) => processRef.current(job), setQueued);
    queueRef.current = queue;
    return () => {
      queue.stop();
      queueRef.current = null;
    };
  }, []);

  // No audit (finished here or elsewhere): nothing left to send.
  const hasAudit = audit !== null;
  useEffect(() => {
    if (!hasAudit) queueRef.current?.clear();
  }, [hasAudit]);

  const submitScan = useCallback((code: string, method: ScanMethod) => {
    queueRef.current?.enqueue(code, method);
  }, []);

  /** Re-reads the audit now (the "Refresh" button). */
  const sync = useCallback(async () => {
    setIsSyncing(true);
    try {
      await mutate();
    } finally {
      setIsSyncing(false);
    }
  }, [mutate]);

  /**
   * Starts an audit. Throws the server's error unchanged — a 409 means another audit is
   * running; call again with `replaceExisting` to cancel that one and start over.
   */
  const start = useCallback(
    async (values: StartAuditValues, replaceExisting = false) => {
      const replacedId = replaceExisting ? (auditRef.current?.session.id ?? null) : null;
      if (replacedId !== null) endedHereRef.current = replacedId;
      try {
        const created = await startAudit(values, replaceExisting);
        queueRef.current?.clear();
        setEndedElsewhere(null);
        setLastScan(null);
        await mutate(created, { revalidate: false });
        return created;
      } catch (e) {
        if (replacedId !== null) endedHereRef.current = null;
        throw e;
      }
    },
    [mutate]
  );

  /** Finishes the running audit and returns it as completed. Scans still waiting are dropped. */
  const finish = useCallback(
    async (markMissingInCatalog: boolean): Promise<AuditSession | null> => {
      const current = auditRef.current;
      if (!current) return null;
      const sessionId = current.session.id;
      queueRef.current?.clear();
      endedHereRef.current = sessionId;
      try {
        const completed = await completeAudit(sessionId, markMissingInCatalog);
        await mutate(null, { revalidate: false });
        return completed ?? current.session;
      } catch (e) {
        endedHereRef.current = null;
        void mutate();
        throw e;
      }
    },
    [mutate]
  );

  return {
    audit,
    /** Set while the regular re-read is failing; the last known audit stays on screen. */
    syncError: error ? errorMessage(error) : null,
    isSyncing,
    sync,
    queued,
    lastScan,
    submitScan,
    start,
    finish,
    /** The audit this screen was showing was finished or replaced by another admin. */
    endedElsewhere,
    dismissEndedElsewhere: useCallback(() => setEndedElsewhere(null), []),
  };
}
