"use client";

/**
 * Draws a member barcode (Code 128, the format the kiosk scanner reads) as an image, so a
 * member can hold up their phone instead of a printed card. Returns "" until it is drawn,
 * and stays "" if the value cannot be encoded: the page then shows the code as text only.
 */
import { useEffect, useState } from "react";
import { getAdaptiveBarcodeWidth } from "@/lib/utils";

export function useBarcodeImage(value: string | null | undefined): string {
  const [image, setImage] = useState<{ value: string; url: string } | null>(null);

  useEffect(() => {
    const code = value?.trim();
    if (!code) return;
    let cancelled = false;
    (async () => {
      try {
        const mod = await import("jsbarcode");
        const JsBarcode = (mod as unknown as { default?: typeof mod }).default ?? mod;
        const canvas = document.createElement("canvas");
        (JsBarcode as unknown as (target: HTMLCanvasElement, text: string, options: Record<string, unknown>) => void)(canvas, code, {
          format: "CODE128",
          width: getAdaptiveBarcodeWidth(code, 240),
          height: 56,
          displayValue: false,
          margin: 12,
          background: "#ffffff",
          lineColor: "#000000",
        });
        if (!cancelled) setImage({ value: code, url: canvas.toDataURL("image/png") });
      } catch {
        if (!cancelled) setImage({ value: code, url: "" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [value]);

  return image && image.value === value?.trim() ? image.url : "";
}
