/**
 * Uploading one file to the resource bank with real progress. `fetch` cannot report how much
 * of a request body has been sent, so this one call uses XMLHttpRequest; errors come back as
 * the same `ApiError` the rest of the workspace uses.
 */
import { ApiError } from "@/lib/client/api";
import { RESOURCES_KEY } from "@/lib/client/resources/resources";
import type { ResourceItem } from "@/lib/types";

const UNREACHABLE_MESSAGE = "Could not reach the server. Check your connection and try again.";

/** 0–100, never 100 until the server has answered. */
export function uploadPercent(loaded: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  return Math.max(0, Math.min(99, Math.floor((loaded / total) * 100)));
}

/** Turns the raw response of POST /api/resources into the created resource, or throws `ApiError`. */
export function readUploadResponse(status: number, text: string): ResourceItem {
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  const body = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  if (status >= 200 && status < 300 && typeof body.id === "number") return body as unknown as ResourceItem;
  if (status === 0) throw new ApiError(0, UNREACHABLE_MESSAGE);
  const fromServer = typeof body.error === "string" ? body.error : typeof body.message === "string" ? body.message : "";
  const fallback =
    status === 413
      ? "File size exceeds the 50MB upload limit."
      : status >= 500
        ? "The server had a problem. Try again in a moment."
        : status >= 200 && status < 300
          ? "The server's answer could not be read. Refresh to see whether the file was saved."
          : `Upload failed (${status}).`;
  throw new ApiError(status, fromServer || fallback, body);
}

export function buildUploadForm(file: File, fields: Record<string, string>): FormData {
  const form = new FormData();
  form.append("file", file);
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  return form;
}

export function uploadResource(
  file: File,
  fields: Record<string, string>,
  onProgress: (percent: number) => void
): Promise<ResourceItem> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", RESOURCES_KEY);
    request.setRequestHeader("Accept", "application/json");
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(uploadPercent(event.loaded, event.total));
    };
    request.onload = () => {
      try {
        resolve(readUploadResponse(request.status, request.responseText));
      } catch (error) {
        reject(error);
      }
    };
    request.onerror = () => reject(new ApiError(0, UNREACHABLE_MESSAGE));
    request.onabort = () => reject(new ApiError(0, "The upload was cancelled."));
    request.send(buildUploadForm(file, fields));
  });
}
