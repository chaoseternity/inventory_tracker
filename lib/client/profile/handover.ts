"use client";

/**
 * Peer-to-peer handover of a loan, as a hook: asks the server for a temporary code
 * (POST /api/equipment/:id/handover), turns it into a QR code, counts down to its expiry and
 * polls GET /api/handover/:code every 3 seconds until the other person has claimed it.
 * Same behaviour as the previous HandoverModal; only the markup lives elsewhere.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, errorMessage } from "@/lib/client/api";
import { parseDbDate } from "@/lib/timezone";
import type { HandoverCode } from "@/lib/types";

export const HANDOVER_POLL_MS = 3000;
/** How long the "transferred" confirmation stays up before the dialog closes itself. */
export const HANDOVER_SUCCESS_MS = 2500;
/** Under this many seconds the countdown is shown as urgent. */
export const HANDOVER_URGENT_SECONDS = 120;

/** Whole seconds until `expiresAt` (ms), never negative. */
export function secondsUntil(expiresAt: number, now: number): number {
  return Math.max(0, Math.floor((expiresAt - now) / 1000));
}

/** 754 → "12:34". */
export function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

/** What a poll result means for the waiting screen. */
export function pollOutcome(result: { ok: true; status: HandoverCode["status"] } | { ok: false; httpStatus: number }): "claimed" | "stop" | "wait" {
  if (result.ok) {
    if (result.status === "claimed") return "claimed";
    return result.status === "active" ? "wait" : "stop"; // expired / revoked: nothing left to wait for
  }
  // Not visible to us (or gone): stop rather than hammering the API. Other errors are transient.
  return result.httpStatus === 403 || result.httpStatus === 404 ? "stop" : "wait";
}

export type HandoverPhase = "loading" | "error" | "ready" | "claimed";

export interface HandoverState {
  phase: HandoverPhase;
  error: string | null;
  code: string | null;
  qrDataUrl: string;
  secondsRemaining: number;
  countdown: string;
  urgent: boolean;
  expired: boolean;
  copied: boolean;
  copy: () => void;
  /** Call when the person closes the dialog. */
  close: () => void;
}

export function useHandover({
  equipmentId,
  open,
  onClose,
  onHandoverComplete,
}: {
  equipmentId: number;
  open: boolean;
  onClose: () => void;
  onHandoverComplete?: () => void;
}): HandoverState {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [handover, setHandover] = useState<HandoverCode | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [secondsRemaining, setSecondsRemaining] = useState(15 * 60);
  const [claimed, setClaimed] = useState(false);

  // Expiry (ms) of the current code; read by the timers without being a dependency.
  const expiresAtRef = useRef(0);
  // Latest callbacks, so the timers do not restart when the parent re-renders.
  const onCloseRef = useRef(onClose);
  const onCompleteRef = useRef(onHandoverComplete);
  useEffect(() => {
    onCloseRef.current = onClose;
    onCompleteRef.current = onHandoverComplete;
  }, [onClose, onHandoverComplete]);
  // onHandoverComplete fires at most once per claimed code.
  const notifiedRef = useRef(false);

  // Ask for a code whenever the dialog opens.
  useEffect(() => {
    if (!open) {
      setHandover(null);
      setQrDataUrl("");
      setClaimed(false);
      setError(null);
      return;
    }
    let cancelled = false;
    notifiedRef.current = false;

    (async () => {
      try {
        setLoading(true);
        setError(null);
        const data = await api<HandoverCode>(`/api/equipment/${equipmentId}/handover`, { method: "POST" });
        if (cancelled) return;
        // SQLite timestamps have no zone designator; parseDbDate reads them as UTC.
        const expiresAt = parseDbDate(data.expires_at)?.getTime() ?? Date.now();
        expiresAtRef.current = expiresAt;
        setSecondsRemaining(secondsUntil(expiresAt, Date.now()));
        setHandover(data);

        // The QR code encodes the plain "HD-XXXXXX" code.
        const mod = await import("qrcode");
        const QRCode = (mod as unknown as { default?: typeof mod }).default ?? mod;
        const url = await QRCode.toDataURL(data.code, { width: 260, margin: 1.5, color: { dark: "#000000", light: "#ffffff" } });
        if (!cancelled) setQrDataUrl(url);
      } catch (cause) {
        if (!cancelled) setError(errorMessage(cause, "Failed to initiate handover."));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, equipmentId]);

  const activeCode = handover?.code ?? null;

  // Countdown: one interval per code, derived from the absolute expiry so it never drifts.
  useEffect(() => {
    if (!activeCode || claimed) return;
    const timer = setInterval(() => {
      const remaining = secondsUntil(expiresAtRef.current, Date.now());
      setSecondsRemaining(remaining);
      if (remaining <= 0) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [activeCode, claimed]);

  // Poll for the claim.
  useEffect(() => {
    if (!open || !activeCode || claimed) return;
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
        let outcome: ReturnType<typeof pollOutcome>;
        try {
          const data = await api<HandoverCode>(`/api/handover/${encodeURIComponent(activeCode)}`);
          outcome = pollOutcome({ ok: true, status: data.status });
        } catch (cause) {
          outcome = pollOutcome({ ok: false, httpStatus: cause instanceof ApiError ? cause.status : 0 });
        }
        if (cancelled) return;
        if (outcome === "claimed") {
          clearInterval(poll);
          setClaimed(true);
        } else if (outcome === "stop") {
          clearInterval(poll);
        }
      } finally {
        inFlight = false;
      }
    }, HANDOVER_POLL_MS);

    return () => {
      cancelled = true;
      clearInterval(poll);
    };
  }, [open, activeCode, claimed]);

  // After a claim, show the confirmation briefly, then close.
  useEffect(() => {
    if (!claimed) return;
    const timer = setTimeout(() => {
      if (!notifiedRef.current) {
        notifiedRef.current = true;
        onCompleteRef.current?.();
      }
      onCloseRef.current();
    }, HANDOVER_SUCCESS_MS);
    return () => clearTimeout(timer);
  }, [claimed]);

  const close = useCallback(() => {
    // Closing the confirmation early still lets the parent refresh.
    if (claimed && !notifiedRef.current) {
      notifiedRef.current = true;
      onCompleteRef.current?.();
    }
    onCloseRef.current();
  }, [claimed]);

  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    },
    []
  );
  const copy = useCallback(() => {
    if (!activeCode) return;
    navigator.clipboard.writeText(activeCode).catch(() => {});
    setCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
  }, [activeCode]);

  const phase: HandoverPhase = loading ? "loading" : error ? "error" : claimed ? "claimed" : handover ? "ready" : "loading";

  return {
    phase,
    error,
    code: activeCode,
    qrDataUrl,
    secondsRemaining,
    countdown: formatCountdown(secondsRemaining),
    urgent: secondsRemaining < HANDOVER_URGENT_SECONDS,
    expired: phase === "ready" && secondsRemaining <= 0,
    copied,
    copy,
    close,
  };
}
