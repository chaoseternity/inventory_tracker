"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import {
  cameraProblem,
  clampZoom,
  scanBox,
  type CameraProblem,
  type ZoomRange,
} from "@/lib/client/scan/codes";
import { vibrate } from "@/lib/client/scan/sounds";

type Html5QrcodeModule = typeof import("html5-qrcode");
type Scanner = InstanceType<Html5QrcodeModule["Html5Qrcode"]>;

/** Camera settings browsers expose on phones but TypeScript's DOM types do not know yet. */
interface CameraCapabilities {
  torch?: boolean;
  zoom?: { min?: number; max?: number; step?: number };
  focusMode?: string[];
  pointsOfInterest?: unknown;
}
type CameraConstraint = Record<string, unknown>;

function applyCamera(track: MediaStreamTrack, constraint: CameraConstraint): Promise<void> {
  return track.applyConstraints({ advanced: [constraint] } as unknown as MediaTrackConstraints);
}

function capabilitiesOf(track: MediaStreamTrack): CameraCapabilities {
  return (typeof track.getCapabilities === "function" ? track.getCapabilities() : {}) as CameraCapabilities;
}

export type CameraState = "starting" | "scanning" | "error";

export interface FocusMark {
  /** Position inside the viewfinder, in pixels. */
  x: number;
  y: number;
  status: "focusing" | "locked";
}

export interface CameraScanner {
  state: CameraState;
  problem: CameraProblem | null;
  /** Start again after a problem (also re-asks for permission). */
  restart: () => void;
  /** Stop reading codes while a result is on screen; the picture freezes. */
  pause: () => void;
  resume: () => void;
  hasTorch: boolean;
  torchOn: boolean;
  toggleTorch: () => void;
  zoomRange: ZoomRange | null;
  zoomLevel: number;
  setZoom: (level: number) => void;
  focusMark: FocusMark | null;
  /** Refocus at a point given in page coordinates (a tap), or the centre when omitted. */
  focusAt: (clientX?: number, clientY?: number) => void;
}

function subscribeToVisibility(onChange: () => void): () => void {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

/** False while the browser tab is in the background or the screen is locked. */
function usePageVisible(): boolean {
  return useSyncExternalStore(
    subscribeToVisibility,
    () => !document.hidden,
    () => true
  );
}

/**
 * Runs html5-qrcode in the element with id `elementId` for as long as the component is
 * mounted, `enabled` is true and the browser tab is the one in front. In a background tab
 * the camera is neither asked for nor kept on; it comes back when the tab does. Reads QR codes and the common 1D barcodes, prefers the back
 * camera and falls back to the front one (laptops), releases the camera on unmount, and
 * exposes torch / zoom / tap-to-focus where the device has them.
 */
export function useCameraScanner(
  elementId: string,
  viewfinderRef: React.RefObject<HTMLElement | null>,
  onCode: (code: string) => void,
  enabled = true
): CameraScanner {
  const [state, setState] = useState<CameraState>("starting");
  const [problem, setProblem] = useState<CameraProblem | null>(null);
  const [hasTorch, setHasTorch] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [zoomRange, setZoomRange] = useState<ZoomRange | null>(null);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [focusMark, setFocusMark] = useState<FocusMark | null>(null);
  const [attempt, setAttempt] = useState(0);

  const scannerRef = useRef<Scanner | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const pausedRef = useRef(false);
  const zoomLevelRef = useRef(1);
  const torchRef = useRef(false);
  const zoomRangeRef = useRef<ZoomRange | null>(null);
  // Incremented on every start/stop so a start that is still pending knows it was superseded.
  const generationRef = useRef(0);
  const focusTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const onCodeRef = useRef(onCode);
  useEffect(() => {
    onCodeRef.current = onCode;
  });

  const clearFocusTimers = useCallback(() => {
    focusTimers.current.forEach(clearTimeout);
    focusTimers.current = [];
  }, []);

  const stopScanner = useCallback(
    async (scanner: Scanner | null) => {
      if (scanner) {
        try {
          if (scanner.isScanning) await scanner.stop();
          scanner.clear();
        } catch {
          // Already stopped.
        }
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
      clearFocusTimers();
    },
    [clearFocusTimers]
  );

  const pageVisible = usePageVisible();

  useEffect(() => {
    if (!enabled || !pageVisible) return;
    const generation = ++generationRef.current;
    const isStale = () => generation !== generationRef.current;
    let scanner: Scanner | null = null;

    setState("starting");
    setProblem(null);
    setHasTorch(false);
    setTorchOn(false);
    torchRef.current = false;
    setZoomRange(null);
    zoomRangeRef.current = null;
    setZoomLevel(1);
    zoomLevelRef.current = 1;
    setFocusMark(null);
    pausedRef.current = false;

    const fail = (kind: CameraProblem) => {
      setProblem(kind);
      setState("error");
    };

    (async () => {
      let mod: Html5QrcodeModule;
      try {
        mod = await import("html5-qrcode");
      } catch {
        if (!isStale()) fail("load");
        return;
      }
      if (isStale()) return;

      const formats = [
        mod.Html5QrcodeSupportedFormats.QR_CODE,
        mod.Html5QrcodeSupportedFormats.CODE_128,
        mod.Html5QrcodeSupportedFormats.CODE_39,
        mod.Html5QrcodeSupportedFormats.EAN_13,
        mod.Html5QrcodeSupportedFormats.EAN_8,
        mod.Html5QrcodeSupportedFormats.UPC_A,
        mod.Html5QrcodeSupportedFormats.UPC_E,
        mod.Html5QrcodeSupportedFormats.ITF,
      ];
      const create = () => new mod.Html5Qrcode(elementId, { formatsToSupport: formats, verbose: false });
      const config = { fps: 20, qrbox: scanBox };
      const onDecoded = (text: string) => {
        if (pausedRef.current) return;
        onCodeRef.current(text);
      };

      try {
        scanner = create();
        scannerRef.current = scanner;
        let startError: unknown = null;
        try {
          await scanner.start({ facingMode: "environment" }, config, onDecoded, undefined);
        } catch (error) {
          startError = error;
        }

        // No back camera (a laptop): try the front one before giving up.
        if (startError && !isStale()) {
          try {
            try {
              scanner.clear();
            } catch {
              // Nothing to clear.
            }
            scanner = create();
            scannerRef.current = scanner;
            await scanner.start({ facingMode: "user" }, config, onDecoded, undefined);
            startError = null;
          } catch {
            throw startError;
          }
        }

        // Unmounted or restarted while the camera was opening: release it now, or the stream
        // would stay on (React StrictMode mounts twice in development).
        if (isStale()) {
          if (scannerRef.current === scanner) scannerRef.current = null;
          await stopScanner(scanner);
          return;
        }

        setState("scanning");
        const video = document.getElementById(elementId)?.querySelector("video");
        if (video?.srcObject instanceof MediaStream) {
          streamRef.current = video.srcObject;
          const track = video.srcObject.getVideoTracks()[0];
          if (track) {
            const cap = capabilitiesOf(track);
            if (cap.torch) setHasTorch(true);
            if (cap.zoom && (cap.zoom.max ?? 1) > 1.2) {
              const range = { min: cap.zoom.min || 1, max: cap.zoom.max || 1, step: cap.zoom.step || 0.1 };
              zoomRangeRef.current = range;
              setZoomRange(range);
            }
            if (cap.focusMode?.includes("continuous")) {
              applyCamera(track, { focusMode: "continuous" }).catch(() => {});
            }
          }
        }
      } catch (error) {
        if (isStale()) {
          await stopScanner(scanner);
          return;
        }
        fail(cameraProblem(error));
      }
    })();

    return () => {
      generationRef.current += 1;
      const current = scannerRef.current;
      scannerRef.current = null;
      void stopScanner(current);
    };
  }, [elementId, enabled, pageVisible, attempt, stopScanner]);

  const restart = useCallback(() => setAttempt((n) => n + 1), []);

  const pause = useCallback(() => {
    pausedRef.current = true;
    try {
      if (scannerRef.current?.isScanning) scannerRef.current.pause(true);
    } catch {
      // Not scanning.
    }
  }, []);

  const resume = useCallback(() => {
    pausedRef.current = false;
    try {
      scannerRef.current?.resume();
    } catch {
      // Was not paused.
    }
  }, []);

  const toggleTorch = useCallback(() => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchRef.current;
    applyCamera(track, { torch: next })
      .then(() => {
        torchRef.current = next;
        setTorchOn(next);
      })
      .catch(() => {});
  }, []);

  const setZoom = useCallback((level: number) => {
    const track = streamRef.current?.getVideoTracks()[0];
    const range = zoomRangeRef.current;
    if (!track || !range) return;
    const clamped = clampZoom(level, range);
    applyCamera(track, { zoom: clamped })
      .then(() => {
        zoomLevelRef.current = clamped;
        setZoomLevel(clamped);
        vibrate(15);
      })
      .catch(() => {});
  }, []);

  const focusAt = useCallback(
    (clientX?: number, clientY?: number) => {
      const view = viewfinderRef.current;
      if (!view) return;
      const rect = view.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width, (clientX ?? rect.left + rect.width / 2) - rect.left));
      const y = Math.max(0, Math.min(rect.height, (clientY ?? rect.top + rect.height / 2) - rect.top));

      vibrate(25);
      clearFocusTimers();
      setFocusMark({ x, y, status: "focusing" });
      focusTimers.current.push(
        setTimeout(() => setFocusMark((mark) => (mark ? { ...mark, status: "locked" } : null)), 350),
        setTimeout(() => setFocusMark(null), 1500)
      );

      const track = streamRef.current?.getVideoTracks()[0];
      if (!track) return;
      const cap = capabilitiesOf(track);
      const settings = (typeof track.getSettings === "function" ? track.getSettings() : {}) as { zoom?: number };

      // 1. Tell the camera where to look, where that is supported.
      if (cap.pointsOfInterest) {
        applyCamera(track, {
          pointsOfInterest: [{ x: x / Math.max(1, rect.width), y: y / Math.max(1, rect.height) }],
        }).catch(() => {});
      }
      // 2. Kick the autofocus: one shot, or manual and straight back to continuous.
      if (cap.focusMode?.includes("single-shot")) {
        applyCamera(track, { focusMode: "single-shot" }).catch(() => {});
      } else if (cap.focusMode?.includes("continuous") && cap.focusMode.includes("manual")) {
        applyCamera(track, { focusMode: "manual" })
          .then(() => {
            // Not one of the mark timers: a second tap must not cancel the way back to autofocus.
            setTimeout(() => void applyCamera(track, { focusMode: "continuous" }).catch(() => {}), 80);
          })
          .catch(() => {});
      }
      // 3. A tiny zoom nudge and back makes phone cameras re-measure focus and contrast.
      if (cap.zoom && (cap.zoom.max ?? 1) > 1.05) {
        const max = cap.zoom.max ?? 1;
        const current = settings.zoom || zoomLevelRef.current || 1;
        const nudged = current < max - 0.05 ? current + 0.04 : Math.max(1, current - 0.04);
        applyCamera(track, { zoom: nudged })
          .then(() => {
            setTimeout(() => void applyCamera(track, { zoom: current }).catch(() => {}), 120);
          })
          .catch(() => {});
      }
    },
    [viewfinderRef, clearFocusTimers]
  );

  return {
    state,
    problem,
    restart,
    pause,
    resume,
    hasTorch,
    torchOn,
    toggleTorch,
    zoomRange,
    zoomLevel,
    setZoom,
    focusMark,
    focusAt,
  };
}
