"use client";

import { useEffect, useRef } from "react";

import { createScanBuffer } from "@/lib/client/scan/wedge";

function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLInputElement) {
    return !["button", "submit", "reset", "checkbox", "radio", "range", "file", "color"].includes(target.type);
  }
  return false;
}

/**
 * Listens for a USB / Bluetooth scanner anywhere on the page. A burst that ends with Enter is
 * handed to `onScan` and the Enter is swallowed, so it cannot press whatever button has focus.
 *
 * Keys typed into a text field are left alone: the field's own form receives the whole code
 * (scanner or person), which avoids reading only the last few characters of fast typing.
 * `isPaused` is asked on every key; while it answers true nothing is collected.
 */
export function useWedgeScanner(onScan: (code: string) => void, isPaused?: () => boolean) {
  const onScanRef = useRef(onScan);
  const isPausedRef = useRef(isPaused);
  useEffect(() => {
    onScanRef.current = onScan;
    isPausedRef.current = isPaused;
  });

  useEffect(() => {
    const buffer = createScanBuffer();
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || isPausedRef.current?.() || isTextEntry(event.target)) {
        buffer.reset();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const code = buffer.feed(event.key, Date.now());
      if (code) {
        event.preventDefault();
        onScanRef.current(code);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
