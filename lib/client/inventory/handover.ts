"use client";

/**
 * Handing a loan over to another member: make a 15-minute code, show it as text and QR, count
 * down to its expiry and watch for the other person claiming it. Moved from HandoverModal with
 * the same calls and timing (one code per loan, poll every 3 seconds, stop when the code is
 * claimed, replaced, expired or no longer visible).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, errorMessage } from "@/lib/client/api";
import { createHandover, getHandover } from "@/lib/client/inventory/api";
import { generateHandoverQr } from "@/lib/client/inventory/labels";
import { parseDbDate } from "@/lib/timezone";
import type { HandoverCode } from "@/lib/types";

export const HANDOVER_POLL_MS = 3000;

/** Whole seconds until the code expires (never negative). */
export function secondsUntil(expiresAtMs: number, now: number): number {
  return Math.max(0, Math.floor((expiresAtMs - now) / 1000));
}

/** "14:07" */
export function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

/** When a code stored by the server expires, in ms. An unreadable value counts as "now". */
export function handoverExpiry(handover: Pick<HandoverCode, "expires_at">, now: number): number {
  return parseDbDate(handover.expires_at)?.getTime() ?? now;
}

export type HandoverPhase =
  /** Asking the server for a code. */
  | "loading"
  /** The server refused (not eligible, not checked out…): `error` says why. */
  | "error"
  /** A code is showing and can be claimed. */
  | "active"
  /** The 15 minutes ran out. */
  | "expired"
  /** The code was replaced or revoked elsewhere. */
  | "ended"
  /** The other person claimed it: the loan is theirs now. */
  | "claimed";

/** What a poll result means for the dialog. */
export function phaseForStatus(status: HandoverCode["status"] | string): HandoverPhase {
  if (status === "claimed") return "claimed";
  if (status === "active") return "active";
  if (status === "expired") return "expired";
  return "ended";
}

export interface HandoverState {
  phase: HandoverPhase;
  error: string | null;
  handover: HandoverCode | null;
  qrUrl: string;
  secondsLeft: number;
  /** Name of the member who claimed the code, when known. */
  claimedByName: string | null;
}

const IDLE: HandoverState = {
  phase: "loading",
  error: null,
  handover: null,
  qrUrl: "",
  secondsLeft: 0,
  claimedByName: null,
};

export function useHandover(options: { equipmentId: number; open: boolean; onClaimed?: () => void }) {
  const { equipmentId, open } = options;
  const [state, setState] = useState<HandoverState>(IDLE);
  /** Bumped to ask for a fresh code. */
  const [attempt, setAttempt] = useState(0);
  const expiresAtRef = useRef(0);
  const onClaimedRef = useRef(options.onClaimed);
  useEffect(() => {
    onClaimedRef.current = options.onClaimed;
  }, [options.onClaimed]);

  // Make a code when the dialog opens (and again for "New code").
  useEffect(() => {
    if (!open) {
      setState(IDLE);
      return;
    }
    let cancelled = false;
    setState(IDLE);
    (async () => {
      try {
        const handover = await createHandover(equipmentId);
        if (cancelled) return;
        const now = Date.now();
        expiresAtRef.current = handoverExpiry(handover, now);
        setState({
          phase: "active",
          error: null,
          handover,
          qrUrl: "",
          secondsLeft: secondsUntil(expiresAtRef.current, now),
          claimedByName: null,
        });
        const qrUrl = await generateHandoverQr(handover.code);
        if (!cancelled) setState((current) => (current.handover?.code === handover.code ? { ...current, qrUrl } : current));
      } catch (error) {
        if (!cancelled) setState({ ...IDLE, phase: "error", error: errorMessage(error, "Could not make a handover code.") });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, equipmentId, attempt]);

  const code = state.handover?.code ?? null;
  const phase = state.phase;

  // Countdown from the absolute expiry time, so it never drifts.
  useEffect(() => {
    if (!code || phase !== "active") return;
    const timer = setInterval(() => {
      const secondsLeft = secondsUntil(expiresAtRef.current, Date.now());
      setState((current) =>
        current.phase !== "active" ? current : { ...current, secondsLeft, phase: secondsLeft <= 0 ? "expired" : "active" }
      );
      if (secondsLeft <= 0) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [code, phase]);

  // Watch for the claim.
  useEffect(() => {
    if (!open || !code || phase !== "active") return;
    let cancelled = false;
    let inFlight = false;
    const poll = setInterval(async () => {
      if (Date.now() >= expiresAtRef.current) {
        clearInterval(poll);
        return;
      }
      if (inFlight) return;
      inFlight = true;
      try {
        const latest = await getHandover(code);
        if (cancelled) return;
        const next = phaseForStatus(latest.status);
        if (next !== "active") {
          clearInterval(poll);
          setState((current) => ({ ...current, phase: next, claimedByName: latest.claimed_by_name ?? null }));
          if (next === "claimed") onClaimedRef.current?.();
        }
      } catch (error) {
        // Not visible to us any more (or gone): stop asking. Anything else is a passing network problem.
        if (error instanceof ApiError && (error.status === 403 || error.status === 404)) clearInterval(poll);
      } finally {
        inFlight = false;
      }
    }, HANDOVER_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(poll);
    };
  }, [open, code, phase]);

  const regenerate = useCallback(() => setAttempt((value) => value + 1), []);

  return { ...state, regenerate };
}
