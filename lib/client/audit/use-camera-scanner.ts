"use client";

/**
 * Phone / laptop camera as a continuous barcode and QR reader (html5-qrcode), moved from the
 * previous audit screen with the same behaviour:
 *  - reads QR, Code 128, Code 39, EAN-13/8, UPC-A/E and ITF without tapping;
 *  - falls back to the other camera when the wanted one is not there;
 *  - the same code is ignored for 1.8 s after it was read;
 *  - torch, 1x/2x/3x zoom and tap-to-focus where the device supports them;
 *  - a start that was overtaken by a stop, a flip or leaving the page releases its stream.
 *
 * The camera image is drawn by html5-qrcode into the element with id `elementId`; the
 * component only has to render that empty element while `isOpen` is true.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { createScanDebouncer } from "@/lib/client/audit/scan-queue";

export type CameraFacing = "environment" | "user";
export type FocusState = "idle" | "focusing" | "locked";

interface ZoomRange {
  min: number;
  max: number;
  step: number;
}

/** Camera controls that are not in the standard TypeScript DOM types yet. */
type CameraCapabilities = MediaTrackCapabilities & {
  torch?: boolean;
  zoom?: Partial<ZoomRange>;
  focusMode?: string[];
  pointsOfInterest?: unknown;
};
type CameraSettings = MediaTrackSettings & { zoom?: number };

function advanced(constraint: Record<string, unknown>): MediaTrackConstraints {
  return { advanced: [constraint] } as unknown as MediaTrackConstraints;
}

function vibrate(ms: number) {
  try {
    if (typeof navigator !== "undefined" && navigator.vibrate) navigator.vibrate(ms);
  } catch {
    // Not supported: nothing to do.
  }
}

interface ScannerInstance {
  isScanning: boolean;
  start: (
    camera: { facingMode: CameraFacing },
    config: unknown,
    onSuccess: (decodedText: string) => void,
    onError: undefined
  ) => Promise<unknown>;
  stop: () => Promise<void>;
  clear: () => void;
}

export function useCameraScanner({
  elementId,
  onDecode,
}: {
  elementId: string;
  /** Called for every accepted read (already debounced). */
  onDecode: (code: string) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [facing, setFacing] = useState<CameraFacing>("environment");
  const [error, setError] = useState<string | null>(null);
  const [hasTorch, setHasTorch] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [zoomRange, setZoomRange] = useState<ZoomRange | null>(null);
  const [focusState, setFocusState] = useState<FocusState>("idle");

  const scannerRef = useRef<ScannerInstance | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  /** Every start/stop bumps this; a start that finds a newer value gives up and releases. */
  const generationRef = useRef(0);
  const unmountedRef = useRef(false);
  const startTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focusLockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focusHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const zoomRef = useRef(1);
  const acceptRef = useRef(createScanDebouncer(1800));

  const onDecodeRef = useRef(onDecode);
  useEffect(() => {
    onDecodeRef.current = onDecode;
  });

  /** Stops the reader and the camera stream and resets the controls. */
  const release = useCallback(async () => {
    for (const timer of [startTimerRef, focusLockTimerRef, focusHideTimerRef]) {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    }
    const scanner = scannerRef.current;
    scannerRef.current = null;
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
    if (unmountedRef.current) return;
    setTorchOn(false);
    setHasTorch(false);
    setZoomRange(null);
    setZoom(1);
    zoomRef.current = 1;
    setFocusState("idle");
  }, []);

  const stop = useCallback(async () => {
    generationRef.current += 1; // cancels a start that is still pending
    await release();
    if (unmountedRef.current) return;
    setIsOpen(false);
    setError(null);
  }, [release]);

  const start = useCallback(
    async (wanted: CameraFacing) => {
      const generation = ++generationRef.current;
      const isStale = () => generation !== generationRef.current || unmountedRef.current;

      await release();
      if (isStale()) return;
      setError(null);
      setFacing(wanted);
      setIsOpen(true);

      // Give the viewfinder element time to mount.
      startTimerRef.current = setTimeout(async () => {
        startTimerRef.current = null;
        if (isStale()) return;

        let mod: typeof import("html5-qrcode");
        try {
          mod = await import("html5-qrcode");
        } catch {
          if (!isStale()) setError("The camera scanner could not be loaded.");
          return;
        }
        if (isStale() || !document.getElementById(elementId)) return;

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
        const createScanner = () =>
          new mod.Html5Qrcode(elementId, { formatsToSupport: formats, verbose: false }) as unknown as ScannerInstance;

        let scanner = createScanner();
        scannerRef.current = scanner;

        try {
          const config = {
            fps: 20,
            qrbox: (width: number, height: number) => {
              const edge = Math.min(260, Math.max(50, Math.floor(Math.min(width, height) * 0.8)));
              return { width: edge, height: edge };
            },
            aspectRatio: 1.0,
          };
          const onSuccess = (decodedText: string) => {
            if (acceptRef.current(decodedText)) onDecodeRef.current(decodedText);
          };

          let startError: unknown = null;
          try {
            await scanner.start({ facingMode: wanted }, config, onSuccess, undefined);
          } catch (e) {
            startError = e;
          }

          // The wanted camera is not there (e.g. the back camera on a laptop): try the other one.
          if (startError && !isStale()) {
            try {
              try {
                scanner.clear();
              } catch {
                // ignore
              }
              scanner = createScanner();
              scannerRef.current = scanner;
              const other: CameraFacing = wanted === "environment" ? "user" : "environment";
              await scanner.start({ facingMode: other }, config, onSuccess, undefined);
              setFacing(other);
              startError = null;
            } catch {
              throw startError;
            }
          }

          // Stopped, restarted or left the page while the camera was starting: release it now.
          if (isStale()) {
            if (scannerRef.current === scanner) scannerRef.current = null;
            try {
              if (scanner.isScanning) await scanner.stop();
              scanner.clear();
            } catch {
              // ignore
            }
            return;
          }

          const video = document.querySelector<HTMLVideoElement>(`#${elementId} video`);
          if (video?.srcObject instanceof MediaStream) {
            streamRef.current = video.srcObject;
            const track = video.srcObject.getVideoTracks()[0];
            if (track) {
              const cap = (track.getCapabilities ? track.getCapabilities() : {}) as CameraCapabilities;
              if (cap.torch) setHasTorch(true);
              if (cap.zoom && (cap.zoom.max ?? 1) > 1.2) {
                setZoomRange({ min: cap.zoom.min || 1, max: cap.zoom.max || 1, step: cap.zoom.step || 0.1 });
              }
              if (cap.focusMode?.includes("continuous") && track.applyConstraints) {
                track.applyConstraints(advanced({ focusMode: "continuous" })).catch(() => {});
              }
            }
          }
        } catch (e) {
          if (isStale()) return;
          console.error("Camera start failed:", e);
          setError(
            /NotAllowed|PermissionDenied/i.test(String(e))
              ? "Camera permission was denied. Allow camera access for this site in your browser, then try again."
              : "No camera is available on this device. You can still use a barcode scanner or type the code."
          );
        }
      }, 150);
    },
    [elementId, release]
  );

  // In a background tab (or with the screen locked) the camera is let go, and it is not asked
  // for again until the tab is back in front. It reopens only if it was open before.
  const openRef = useRef({ isOpen, facing });
  useEffect(() => {
    openRef.current = { isOpen, facing };
  });
  useEffect(() => {
    let reopen: CameraFacing | null = null;
    function onVisibilityChange() {
      if (document.hidden) {
        if (openRef.current.isOpen) {
          reopen = openRef.current.facing;
          void stop();
        }
      } else if (reopen) {
        const wanted = reopen;
        reopen = null;
        void start(wanted);
      }
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [start, stop]);

  const flip = useCallback(() => {
    void start(facing === "environment" ? "user" : "environment");
  }, [facing, start]);

  const retry = useCallback(() => {
    void start(facing);
  }, [facing, start]);

  const toggleTorch = useCallback(async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      const next = !torchOn;
      await track.applyConstraints(advanced({ torch: next }));
      setTorchOn(next);
    } catch (e) {
      console.warn("Failed to toggle the torch:", e);
    }
  }, [torchOn]);

  const applyZoom = useCallback(
    async (target: number) => {
      const track = streamRef.current?.getVideoTracks()[0];
      if (!track || !zoomRange) return;
      try {
        const clamped = Math.max(zoomRange.min, Math.min(target, zoomRange.max));
        await track.applyConstraints(advanced({ zoom: clamped }));
        setZoom(clamped);
        zoomRef.current = clamped;
        vibrate(15);
      } catch (e) {
        console.warn("Failed to apply zoom:", e);
      }
    },
    [zoomRange]
  );

  /**
   * Refocuses at a point given as a fraction (0–1) of the viewfinder's width and height.
   * `focusState` goes "focusing" → "locked" → "idle" so the screen can say what is happening.
   */
  const focusAt = useCallback(async (fractionX: number, fractionY: number) => {
    const x = Math.max(0, Math.min(1, fractionX));
    const y = Math.max(0, Math.min(1, fractionY));
    vibrate(25);

    if (focusLockTimerRef.current) clearTimeout(focusLockTimerRef.current);
    if (focusHideTimerRef.current) clearTimeout(focusHideTimerRef.current);
    setFocusState("focusing");
    focusLockTimerRef.current = setTimeout(() => setFocusState((s) => (s === "idle" ? s : "locked")), 350);
    focusHideTimerRef.current = setTimeout(() => setFocusState("idle"), 1500);

    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const cap = (track.getCapabilities ? track.getCapabilities() : {}) as CameraCapabilities;
    const settings = (track.getSettings ? track.getSettings() : {}) as CameraSettings;
    try {
      // 1. Point of interest.
      if (cap.pointsOfInterest) {
        await track.applyConstraints(advanced({ pointsOfInterest: [{ x, y }] })).catch(() => {});
      }
      // 2. Kick the focus mode.
      if (cap.focusMode?.includes("single-shot")) {
        await track.applyConstraints(advanced({ focusMode: "single-shot" })).catch(() => {});
      } else if (cap.focusMode?.includes("continuous") && cap.focusMode.includes("manual")) {
        await track.applyConstraints(advanced({ focusMode: "manual" })).catch(() => {});
        setTimeout(() => {
          track.applyConstraints(advanced({ focusMode: "continuous" })).catch(() => {});
        }, 80);
      }
      // 3. A momentary zoom nudge makes phone cameras re-run their autofocus.
      const maxZoom = cap.zoom?.max ?? 1;
      if (cap.zoom && maxZoom > 1.05) {
        const current = settings.zoom || zoomRef.current || 1.0;
        const nudge = current < maxZoom - 0.05 ? current + 0.04 : Math.max(1.0, current - 0.04);
        track
          .applyConstraints(advanced({ zoom: nudge }))
          .then(() => {
            setTimeout(() => {
              track.applyConstraints(advanced({ zoom: current })).catch(() => {});
            }, 120);
          })
          .catch(() => {});
      }
    } catch {
      // Unsupported constraint: the visual feedback is all that happens.
    }
  }, []);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      generationRef.current += 1;
      void release();
    };
  }, [release]);

  /** Zoom steps the device can do: 1x, 2x and, when it reaches that far, 3x. */
  const zoomLevels = zoomRange && zoomRange.max > 1.2 ? [1, 2, ...(zoomRange.max >= 3 ? [3] : [])] : [];

  return {
    isOpen,
    facing,
    error,
    hasTorch,
    torchOn,
    zoom,
    zoomLevels,
    focusState,
    start,
    stop,
    flip,
    retry,
    toggleTorch,
    applyZoom,
    focusAt,
  };
}
