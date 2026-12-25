/**
 * What a scanned or typed code means on the Scan page: an equipment item, a handover code, or
 * nothing we know. Pure functions moved out of the old QRScannerClient, same rules.
 */
import { findEquipmentByCode } from "@/lib/equipment-code";
import type { Role } from "@/lib/types";

type CodeItem = { id: number; name: string; serial_number?: string | null };

/** Ignore repeat decodes of the same code within this window. */
export const SAME_CODE_DEDUPE_MS = 3000;

/** Handover codes are "HD-" followed by 6 digits (e.g. "HD-482913"). */
const HANDOVER_CODE_RE = /^HD-\d{6}$/i;
/** Bare 6-digit form ("482913"), also accepted by the server. */
const BARE_HANDOVER_DIGITS_RE = /^\d{6}$/;
/** QR payload types: the server generates "INVENTORY_TRACKER_HANDOVER"; "HANDOVER" is kept for older payloads. */
const HANDOVER_QR_TYPES = new Set(["INVENTORY_TRACKER_HANDOVER", "HANDOVER"]);

/**
 * Serial number, printed "EQ-<id>" label, name, bare database id (lib/equipment-code.ts), and
 * finally a link that carries the item (`?id=12`, `?eq=SD-V-01`, `?serial=SD-V-01`).
 */
export function resolveEquipmentCode<T extends CodeItem>(list: readonly T[], rawCode: string): T | undefined {
  const code = rawCode.trim();
  if (!code) return undefined;

  const direct = findEquipmentByCode(list, code);
  if (direct) return direct;

  if (code.startsWith("http://") || code.startsWith("https://")) {
    try {
      const url = new URL(code);
      const urlId = url.searchParams.get("id");
      if (urlId) {
        const found = list.find((e) => e.id === Number(urlId));
        if (found) return found;
      }
      const urlSerial = url.searchParams.get("eq") || url.searchParams.get("serial");
      if (urlSerial) {
        const found = list.find((e) => !!e.serial_number && e.serial_number.toLowerCase() === urlSerial.toLowerCase());
        if (found) return found;
      }
    } catch {
      // Not a usable link.
    }
  }
  return undefined;
}

/**
 * The normalised "HD-XXXXXX" code when `code` is an explicit handover code ("HD-123456", or
 * a JSON QR payload of a handover type), else null. Bare 6 digits are decided by
 * `classifyScan`, so they cannot shadow an equipment id.
 */
export function extractHandoverCode(rawCode: string): string | null {
  const code = rawCode.trim();
  if (HANDOVER_CODE_RE.test(code)) return code.toUpperCase();
  if (code.startsWith("{") && code.includes("HANDOVER")) {
    try {
      const parsed = JSON.parse(code) as { type?: unknown; code?: unknown } | null;
      if (parsed && typeof parsed.type === "string" && HANDOVER_QR_TYPES.has(parsed.type) && typeof parsed.code === "string") {
        const inner = parsed.code.trim().toUpperCase();
        if (HANDOVER_CODE_RE.test(inner)) return inner;
        if (BARE_HANDOVER_DIGITS_RE.test(inner)) return `HD-${inner}`;
      }
    } catch {
      // Not JSON.
    }
  }
  return null;
}

/** Someone is part-way through typing a handover code: "HD", "hd-48", "HD-4829"… */
const HANDOVER_PREFIX_RE = /^H(D(-\d{0,5})?)?$/i;

/**
 * What typed text means for handover codes, for the hint shown while typing: a complete
 * explicit code ("HD-482913"), the start of one, or nothing to do with handovers. Bare digits
 * are left to `classifyScan`, which knows whether they are an item.
 */
export function handoverTyping(rawText: string): { state: "complete"; code: string } | { state: "partial" } | null {
  const text = rawText.trim();
  const code = extractHandoverCode(text);
  if (code) return { state: "complete", code };
  return HANDOVER_PREFIX_RE.test(text) ? { state: "partial" } : null;
}

export type ScanMeaning<T> =
  | { kind: "empty" }
  | { kind: "handover"; code: string }
  | { kind: "equipment"; item: T }
  | { kind: "unknown"; code: string };

/** Explicit handover codes always claim; a bare 6-digit code claims only if it is not an item. */
export function classifyScan<T extends CodeItem>(list: readonly T[], rawCode: string): ScanMeaning<T> {
  const code = rawCode.trim();
  if (!code) return { kind: "empty" };
  const item = resolveEquipmentCode(list, code);
  const handover = extractHandoverCode(code) ?? (!item && BARE_HANDOVER_DIGITS_RE.test(code) ? `HD-${code}` : null);
  if (handover) return { kind: "handover", code: handover };
  if (item) return { kind: "equipment", item };
  return { kind: "unknown", code };
}

/** Who may do what with a found item. Same rules as the old item dialog; the server decides in the end. */
export function itemActions(role: Role, status: string): { canCheckOut: boolean; canReturn: boolean } {
  const isMember = role !== "viewer";
  return {
    canCheckOut: isMember && status === "Available",
    canReturn: isMember && status === "Checked Out",
  };
}

export type CameraProblem = "denied" | "unavailable" | "load";

/** Why the camera could not start, from whatever the browser or the scanner library threw. */
export function cameraProblem(error: unknown): CameraProblem {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /NotAllowed|PermissionDenied|Permission denied/i.test(text) ? "denied" : "unavailable";
}

export const CAMERA_PROBLEM_TEXT: Record<CameraProblem, { title: string; description: string }> = {
  denied: {
    title: "Camera access is blocked",
    description:
      "Allow camera access for this site in your browser settings, then try again. You can still type the code or use a USB or Bluetooth scanner.",
  },
  unavailable: {
    title: "No camera available",
    description: "This device has no camera we can use right now. Type the code or use a USB or Bluetooth scanner.",
  },
  load: {
    title: "The scanner did not load",
    description: "Check your connection and try again, or type the code instead.",
  },
};

export interface ZoomRange {
  min: number;
  max: number;
  step: number;
}

/** Zoom presets offered for small labels: 1x, 2x and, when the lens allows, 3x. */
export function zoomPresets(range: ZoomRange | null): number[] {
  if (!range || range.max <= 1.2) return [];
  return [1, 2, ...(range.max >= 3 ? [3] : [])];
}

export function clampZoom(target: number, range: ZoomRange): number {
  return Math.max(range.min, Math.min(target, range.max));
}

/** The preset the current zoom level is closest to (within 0.2), for showing which one is on. */
export function activeZoomPreset(level: number, presets: number[]): number | null {
  return presets.find((z) => Math.abs(level - z) < 0.2) ?? null;
}

/** Scan area inside the camera picture: wide enough for 1D barcodes, never larger than the picture. */
export function scanBox(viewWidth: number, viewHeight: number): { width: number; height: number } {
  const w = Math.min(Math.floor(viewWidth * 0.85), 320);
  const h = Math.min(Math.floor(viewHeight * 0.65), 200);
  return {
    width: Math.min(w, Math.max(50, viewWidth - 20)),
    height: Math.min(h, Math.max(50, viewHeight - 20)),
  };
}
