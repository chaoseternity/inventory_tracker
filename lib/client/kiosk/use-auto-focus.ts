"use client";

import { useEffect, type RefObject } from "react";

/**
 * Puts the cursor in the screen's main field whenever `active` turns true (the screen opened,
 * a dialog closed, a sync finished), so typing goes to the right place. Only on devices with
 * a mouse or trackpad: on a phone it would pop the on-screen keyboard over the page, and a
 * USB scanner does not need focus at all (see use-wedge-scanner).
 */
export function useAutoFocus(ref: RefObject<HTMLElement | null>, active: boolean) {
  useEffect(() => {
    if (!active) return;
    if (typeof window.matchMedia === "function" && !window.matchMedia("(pointer: fine)").matches) return;
    ref.current?.focus();
  }, [ref, active]);
}
