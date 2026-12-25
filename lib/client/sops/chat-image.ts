/**
 * Pictures attached to a question are shrunk in the browser before they are sent (the chat
 * route accepts at most 7 MB of image data, and a phone photo is far larger than the model needs).
 */
import type { ChatImage } from "@/lib/client/sops/chat";

export const CHAT_IMAGE_MAX_SIDE = 1200;
export const CHAT_IMAGE_QUALITY = 0.85;
export const NOT_AN_IMAGE_MESSAGE = "Please upload a valid image file (JPEG, PNG, WebP, GIF).";

/** Scales a size down so its longer side is at most `maxSide`. Never scales up. */
export function fitWithin(width: number, height: number, maxSide = CHAT_IMAGE_MAX_SIDE): { width: number; height: number } {
  if (width <= maxSide && height <= maxSide) return { width, height };
  if (width > height) return { width: maxSide, height: Math.round((height * maxSide) / width) };
  return { width: Math.round((width * maxSide) / height), height: maxSide };
}

export function isImageFile(file: { type: string }): boolean {
  return file.type.startsWith("image/");
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("That picture could not be read."));
    reader.readAsDataURL(file);
  });
}

/** Returns a JPEG data URL no larger than 1200px. If the browser cannot redraw it, the original is used. */
export async function prepareChatImage(file: File): Promise<ChatImage> {
  if (!isImageFile(file)) throw new Error(NOT_AN_IMAGE_MESSAGE);
  const original = await readAsDataUrl(file);
  const dataUrl = await new Promise<string>((resolve) => {
    const img = new window.Image();
    img.onload = () => {
      const { width, height } = fitWithin(img.width, img.height);
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return resolve(original);
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL("image/jpeg", CHAT_IMAGE_QUALITY));
    };
    img.onerror = () => resolve(original);
    img.src = original;
  });
  return { dataUrl, name: file.name || "Attached image" };
}

/** The first picture on the clipboard, if the person pasted one. */
export function imageFromClipboard(items: DataTransferItemList | null | undefined): File | null {
  if (!items) return null;
  for (const item of Array.from(items)) {
    if (item.type.startsWith("image/")) {
      const file = item.getAsFile();
      if (file) return file;
    }
  }
  return null;
}
