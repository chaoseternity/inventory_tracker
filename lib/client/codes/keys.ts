/**
 * Comparing codes the way people (mis)type them.
 *
 * `codeKey` is a search key, never a stored value: two codes with the same key are "the same
 * to the eye": they differ only in case, spaces, dashes and other punctuation, leading zeros
 * of a number ("SD-P-01" / "sd p 1"), or the classic slips O/0 and I/L/1.
 */
export function codeKey(raw: string | null | undefined): string {
  return (raw ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .replace(/o/g, "0")
    .replace(/[il]/g, "1")
    .replace(/(^|[^0-9])0+(?=[0-9])/g, "$1");
}

/** The server's own rule for "the same code": surrounding spaces and case do not count. */
export function sameCode(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = (a ?? "").trim().toLowerCase();
  return left.length > 0 && left === (b ?? "").trim().toLowerCase();
}

export type CodeClash<T> =
  /** Exactly this code is in use: the server would refuse it. */
  | { kind: "taken"; owner: T }
  /** A code that reads the same is in use (see `codeKey`): allowed, but easy to mix up. */
  | { kind: "lookalike"; owner: T }
  | null;

/**
 * Is the typed code already in use? `entries` are the existing owners; `except` leaves one
 * out (the item being edited keeps its own code).
 */
export function findCodeClash<T>(
  typed: string,
  entries: readonly T[],
  getCode: (entry: T) => string | null | undefined,
  except?: (entry: T) => boolean
): CodeClash<T> {
  const value = typed.trim();
  if (!value) return null;
  const key = codeKey(value);
  let lookalike: T | undefined;
  for (const entry of entries) {
    if (except?.(entry)) continue;
    const code = getCode(entry);
    if (!code) continue;
    if (sameCode(code, value)) return { kind: "taken", owner: entry };
    if (!lookalike && key.length > 0 && codeKey(code) === key) lookalike = entry;
  }
  return lookalike ? { kind: "lookalike", owner: lookalike } : null;
}
