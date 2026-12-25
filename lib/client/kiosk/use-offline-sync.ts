"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { createKeyBlocker } from "@/lib/client/scan/wedge";
import type { SyncTrigger } from "@/lib/client/kiosk/station";
import {
  acknowledgeRejectedActions,
  getOfflineQueue,
  getRejectedActions,
  isOnline,
  processSyncQueue,
  setOfflineUser,
  type QueuedAction,
  type RejectedAction,
  type SyncResult,
} from "@/lib/offlineSync";

/** Queued actions are retried this often while the station is online. */
export const AUTO_SYNC_INTERVAL_MS = 45_000;

export interface SyncProgress {
  processed: number;
  total: number;
  /** Description of the action being sent right now. */
  current?: string;
}

export interface OfflineSyncOptions {
  /** The signed-in station account. The queue, the refusals and the member cache belong to it. */
  userId: string;
  /** A live request is in flight: no sync may start (it would race it). */
  isBusy: () => boolean;
  /** Someone is in the middle of a list or a dialog: background syncs wait. */
  isMidFlow: () => boolean;
  onResult: (result: SyncResult, trigger: SyncTrigger) => void;
  onWentOffline: () => void;
}

export interface OfflineSync {
  online: boolean;
  /** Actions waiting to be sent, oldest first. */
  queue: QueuedAction[];
  /** Actions the server refused for good; they stay until acknowledged. */
  rejected: RejectedAction[];
  /** True while saved actions are being replayed: the whole station is locked. */
  syncing: boolean;
  isSyncing: () => boolean;
  progress: SyncProgress | null;
  runSync: (trigger: SyncTrigger) => Promise<SyncResult | null>;
  acknowledge: (ids?: string[]) => void;
  /** Re-read the queue from storage (after queueing something). */
  refreshQueue: () => void;
}

/**
 * The station's connection to lib/offlineSync.ts: who the queue belongs to, whether we are
 * online, what is waiting, replaying it (on load, when the connection returns, when the tab
 * becomes visible, every 45 seconds, and before each live action), and locking the station
 * while that happens so a replay and a new scan can never interleave.
 */
export function useOfflineSync(options: OfflineSyncOptions): OfflineSync {
  const [online, setOnline] = useState(true);
  const [queue, setQueue] = useState<QueuedAction[]>([]);
  const [rejected, setRejected] = useState<RejectedAction[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [progress, setProgress] = useState<SyncProgress | null>(null);
  const syncingRef = useRef(false);

  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });

  const refreshQueue = useCallback(() => setQueue(getOfflineQueue()), []);

  // Bind the offline store to this account (first, before anything reads it), then follow it.
  useEffect(() => {
    setOfflineUser(options.userId);
    const readQueue = () => setQueue(getOfflineQueue());
    const readRejected = () => setRejected(getRejectedActions());
    readQueue();
    readRejected();
    setOnline(isOnline());

    const onOnline = () => setOnline(true);
    const onOffline = () => {
      setOnline(false);
      optionsRef.current.onWentOffline();
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("inventory-tracker-offline-queue-changed", readQueue);
    window.addEventListener("inventory-tracker-offline-rejections-changed", readRejected);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("inventory-tracker-offline-queue-changed", readQueue);
      window.removeEventListener("inventory-tracker-offline-rejections-changed", readRejected);
    };
  }, [options.userId]);

  // The lock is taken synchronously in `canStart` (right before the first replay request) and
  // always released in `finally`; every replay request has a timeout, so it cannot get stuck.
  const runSync = useCallback(async (trigger: SyncTrigger): Promise<SyncResult | null> => {
    if (syncingRef.current) return null;
    if (getOfflineQueue().length === 0) return null;

    let locked = false;
    let result: SyncResult | null = null;
    try {
      result = await processSyncQueue(undefined, {
        canStart: () => {
          const { isBusy, isMidFlow } = optionsRef.current;
          if (trigger === "auto" && (isBusy() || isMidFlow())) return false;
          if (trigger === "manual" && isBusy()) return false;
          locked = true;
          syncingRef.current = true;
          setSyncing(true);
          setProgress({ processed: 0, total: getOfflineQueue().length });
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
          return true;
        },
      });
    } catch (error) {
      console.error("Offline sync failed unexpectedly:", error);
    } finally {
      if (locked) {
        syncingRef.current = false;
        setSyncing(false);
        setProgress(null);
      }
      setQueue(getOfflineQueue());
      setRejected(getRejectedActions());
    }
    if (result) optionsRef.current.onResult(result, trigger);
    return result;
  }, []);

  useEffect(() => {
    const attempt = () => {
      if (isOnline() && getOfflineQueue().length > 0) void runSync("auto");
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") attempt();
    };
    window.addEventListener("online", attempt);
    document.addEventListener("visibilitychange", onVisibility);
    const interval = window.setInterval(attempt, AUTO_SYNC_INTERVAL_MS);
    attempt();
    return () => {
      window.removeEventListener("online", attempt);
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(interval);
    };
  }, [runSync]);

  // Progress of the replay, for the lock screen.
  useEffect(() => {
    const onStatus = (event: Event) => {
      const detail = (event as CustomEvent).detail as
        | { isSyncing?: boolean; processed?: number; total?: number; currentDescription?: string }
        | undefined;
      if (!syncingRef.current || !detail?.isSyncing) return;
      setProgress({ processed: detail.processed ?? 0, total: detail.total ?? 0, current: detail.currentDescription });
    };
    window.addEventListener("inventory-tracker-sync-status-changed", onStatus);
    return () => window.removeEventListener("inventory-tracker-sync-status-changed", onStatus);
  }, []);

  // While locked, every key is swallowed before anything else sees it: typing, Enter, Escape
  // and scanner bursts. Scans are dropped, not kept for later.
  useEffect(() => {
    const blocker = createKeyBlocker();
    const onKeyDown = (event: KeyboardEvent) => {
      if (blocker.shouldBlock(syncingRef.current, Date.now())) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  const acknowledge = useCallback((ids?: string[]) => {
    acknowledgeRejectedActions(ids);
    setRejected(getRejectedActions());
  }, []);

  const isSyncing = useCallback(() => syncingRef.current, []);

  return { online, queue, rejected, syncing, isSyncing, progress, runSync, acknowledge, refreshQueue };
}
