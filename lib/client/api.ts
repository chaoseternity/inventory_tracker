/**
 * The one way the workspace UI talks to the server: JSON in, JSON out, errors as `ApiError`
 * carrying the server's own message so screens can show it unchanged.
 */

export class ApiError extends Error {
  readonly status: number;
  /** The parsed error body, e.g. `{ error, candidates, ambiguous_name }`. */
  readonly body: Record<string, unknown>;

  constructor(status: number, message: string, body: Record<string, unknown> = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }

  /** The request never reached the server (offline, DNS, aborted). */
  get isNetwork(): boolean {
    return this.status === 0;
  }
}

export interface ApiOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Sent as JSON. Use `form` for uploads. */
  json?: unknown;
  form?: FormData;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

const FALLBACK_MESSAGES: Record<number, string> = {
  0: "Could not reach the server. Check your connection and try again.",
  401: "You are signed out. Sign in again to continue.",
  403: "You do not have permission to do that.",
  404: "That was not found. It may have been removed.",
  409: "That conflicts with something that changed. Refresh and try again.",
  413: "That file is too large.",
  429: "Too many requests. Wait a moment and try again.",
};

function messageFor(status: number, body: Record<string, unknown>): string {
  const fromServer = typeof body.error === "string" ? body.error : typeof body.message === "string" ? body.message : "";
  if (fromServer) return fromServer;
  return FALLBACK_MESSAGES[status] ?? (status >= 500 ? "The server had a problem. Try again in a moment." : `Request failed (${status}).`);
}

export async function api<T = unknown>(path: string, options: ApiOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json", ...options.headers };
  let body: BodyInit | undefined;
  if (options.form) {
    body = options.form;
  } else if (options.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.json);
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method ?? (body ? "POST" : "GET"),
      headers,
      body,
      signal: options.signal,
      credentials: "same-origin",
    });
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === "AbortError") throw cause;
    throw new ApiError(0, FALLBACK_MESSAGES[0]);
  }

  const text = response.status === 204 ? "" : await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    const errorBody = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
    throw new ApiError(response.status, messageFor(response.status, errorBody), errorBody);
  }
  return parsed as T;
}

/** For `useSWR(key, fetcher)`. */
export const fetcher = <T = unknown>(path: string): Promise<T> => api<T>(path);

/** The text to show a person for any thrown value. */
export function errorMessage(error: unknown, fallback = "Something went wrong. Try again."): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
