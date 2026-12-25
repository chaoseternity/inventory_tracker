import { NextResponse } from "next/server";
import type { RetrievedR2File } from "./r2";

const SAFE_INLINE_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

function sanitizeDownloadName(name: string): string {
  const cleaned = name
    .replace(/[\r\n\t\0"\\]/g, "_")
    .replace(/^.*[\\/]/, "")
    .trim();
  return cleaned || "document";
}

function toAsciiFallback(name: string): string {
  return name.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_") || "document";
}

/** If-None-Match comparison (weak comparison, list or "*"), per RFC 9110. */
function etagMatches(ifNoneMatch: string, etag: string): boolean {
  const strip = (v: string) => v.trim().replace(/^W\//, "");
  const target = strip(etag);
  return ifNoneMatch.split(",").some((candidate) => {
    const c = candidate.trim();
    return c === "*" || strip(c) === target;
  });
}

/**
 * Builds a hardened HTTP response for streaming a stored R2 file.
 * Only PDFs (and optionally safe raster images) may render inline; HTML/SVG/XML/Office
 * files are always forced as attachments with `CSP: sandbox` and `nosniff`.
 */
export function buildStoredFileResponse(params: {
  stored: RetrievedR2File;
  fileName: string;
  mimeType?: string | null;
  forceDownload: boolean;
  allowInlineImages?: boolean;
  /** The request's If-None-Match header, so an unchanged file is answered with 304. */
  ifNoneMatch?: string | null;
}): NextResponse {
  const { stored, fileName, mimeType, forceDownload, allowInlineImages = false, ifNoneMatch } = params;
  const downloadName = sanitizeDownloadName(fileName);
  const asciiName = toAsciiFallback(downloadName);

  const rawType = (mimeType || stored.contentType || "application/octet-stream")
    .split(";")[0]
    .trim()
    .toLowerCase();
  const isPdf = rawType === "application/pdf" || downloadName.toLowerCase().endsWith(".pdf");
  const isSafeImage = allowInlineImages && SAFE_INLINE_IMAGE_TYPES.has(rawType);

  const dispositionType = !forceDownload && (isPdf || isSafeImage) ? "inline" : "attachment";
  const contentType = isPdf ? "application/pdf" : rawType || "application/octet-stream";

  const headers = new Headers();
  headers.set("Content-Type", contentType);
  headers.set(
    "Content-Disposition",
    `${dispositionType}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(downloadName)}`
  );
  headers.set("X-Content-Type-Options", "nosniff");
  // The URL is the same before and after a file is replaced (and after it is deleted or the
  // viewer loses access), so the browser must ask every time instead of showing its copy for
  // up to an hour. With the ETag the answer for an unchanged file is a body-less 304.
  headers.set("Cache-Control", "private, no-cache");
  if (stored.etag) {
    headers.set("ETag", stored.etag);
  }
  if (dispositionType === "attachment") {
    headers.set("Content-Security-Policy", "sandbox");
  }

  if (stored.etag && ifNoneMatch && etagMatches(ifNoneMatch, stored.etag)) {
    const body = stored.body as { cancel?: () => Promise<void> } | ArrayBuffer;
    if (body && typeof (body as { cancel?: unknown }).cancel === "function") {
      void (body as { cancel: () => Promise<void> }).cancel().catch(() => undefined);
    }
    return new NextResponse(null, { status: 304, headers });
  }

  if (stored.size > 0) {
    headers.set("Content-Length", String(stored.size));
  }

  return new NextResponse(stored.body as unknown as BodyInit, {
    status: 200,
    headers,
  });
}

