/**
 * Keyboard-wedge scanners (USB / Bluetooth "guns") type the code as very fast keystrokes and
 * finish with Enter. This buffer tells such a burst apart from a person typing: keys further
 * apart than `gapMs` start a new code, and Enter only yields a code of at least `minLength`.
 *
 * Same rules as the old station and scanner (100 ms gap, 2 characters), kept in one place.
 */

/** Keystrokes closer together than this belong to the same scanner burst. */
export const SCAN_BURST_GAP_MS = 100;
/** Shortest code a burst may produce. */
export const SCAN_MIN_LENGTH = 2;

export interface ScanBuffer {
  /**
   * Feed one `KeyboardEvent.key`. Returns the scanned code when this key is the Enter that
   * completes a burst, otherwise null.
   */
  feed(key: string, at: number): string | null;
  /** Drop whatever has been collected (station locked, focus moved into a text field…). */
  reset(): void;
}

export function createScanBuffer(gapMs: number = SCAN_BURST_GAP_MS, minLength: number = SCAN_MIN_LENGTH): ScanBuffer {
  let buffer = "";
  let lastKeyAt = Number.NEGATIVE_INFINITY;
  return {
    feed(key, at) {
      if (at - lastKeyAt > gapMs) buffer = "";
      lastKeyAt = at;
      if (key === "Enter") {
        const scanned = buffer.length >= minLength ? buffer.trim() : "";
        buffer = "";
        return scanned.length > 0 ? scanned : null;
      }
      // Printable keys only: Shift, Tab, arrows and friends have longer names.
      if (key.length === 1) buffer += key;
      return null;
    },
    reset() {
      buffer = "";
    },
  };
}

/**
 * Swallows every key while a lock is held, plus the tail of a scanner burst that straddles the
 * moment the lock is released (otherwise half a barcode would be typed into the page).
 */
export function createKeyBlocker(gapMs: number = SCAN_BURST_GAP_MS) {
  let lastBlockedAt = Number.NEGATIVE_INFINITY;
  return {
    shouldBlock(locked: boolean, at: number): boolean {
      if (locked || at - lastBlockedAt < gapMs) {
        lastBlockedAt = at;
        return true;
      }
      return false;
    },
  };
}

/** Ignores repeats of the same code inside a time window (a camera decodes ~15 times a second). */
export function createDedupe(windowMs: number) {
  let last: { code: string; at: number } | null = null;
  return {
    isRepeat(code: string, at: number): boolean {
      return last !== null && last.code === code && at - last.at < windowMs;
    },
    remember(code: string, at: number) {
      last = { code, at };
    },
    /** Restart the window for the last code: its result was just dismissed and it is probably still in view. */
    extend(at: number) {
      if (last) last = { code: last.code, at };
    },
    /** An explicit action (typing, pulling a scanner's trigger) may repeat a code straight away. */
    forget() {
      last = null;
    },
  };
}
