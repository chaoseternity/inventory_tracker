/**
 * "What would the next label be?" Codes in this app come in numbered series ("SD-P-01" …
 * "SD-P-15", "M-0003"). Given the codes in use, these work out the next free number of a
 * series, keeping its zero padding.
 */
import { codeKey, sameCode } from "@/lib/client/codes/keys";

export interface SeriesSuggestion {
  /** The next free code, e.g. "SD-P-16". */
  code: string;
  /** The series it continues, e.g. "SD-P-". */
  prefix: string;
  /** The highest code in use in that series, e.g. "SD-P-15". */
  after: string;
  /** How many codes the series has. */
  size: number;
}

interface Series {
  prefix: string;
  taken: Set<number>;
  max: number;
  maxCode: string;
  /** Digits to pad to; 0 when the series does not pad ("EQ-7", "EQ-12"). */
  width: number;
}

/** "SD-P-015" → prefix "SD-P-", number 15, digits "015". Null when the code does not end in a number. */
export function splitCode(raw: string): { prefix: string; number: number; digits: string } | null {
  const match = /^(.*?)(\d{1,9})$/.exec(raw.trim());
  if (!match) return null;
  return { prefix: match[1], number: Number(match[2]), digits: match[2] };
}

function collectSeries(codes: readonly (string | null | undefined)[]): Map<string, Series> {
  const all = new Map<string, Series>();
  for (const raw of codes) {
    const parts = raw ? splitCode(raw) : null;
    if (!parts) continue;
    const id = parts.prefix.toLowerCase();
    let series = all.get(id);
    if (!series) {
      series = { prefix: parts.prefix, taken: new Set(), max: -1, maxCode: "", width: 0 };
      all.set(id, series);
    }
    series.taken.add(parts.number);
    if (parts.number > series.max) {
      series.max = parts.number;
      series.maxCode = (raw as string).trim();
      series.prefix = parts.prefix;
    }
    // A leading zero means the series pads: keep the widest padding seen.
    if (parts.digits.length > 1 && parts.digits.startsWith("0")) series.width = Math.max(series.width, parts.digits.length);
  }
  return all;
}

function nextOf(series: Series): SeriesSuggestion {
  let next = series.max + 1;
  while (series.taken.has(next)) next += 1;
  const digits = series.width > 0 ? String(next).padStart(series.width, "0") : String(next);
  return { code: `${series.prefix}${digits}`, prefix: series.prefix, after: series.maxCode, size: series.taken.size };
}

/**
 * The next free code of each series in use, most relevant first:
 *  1. series whose prefix fits what has been typed so far (when anything has);
 *  2. series used by `like` (codes of similar items: same tag, similar name), most used first;
 *  3. the biggest series.
 * With something typed, only series that fit it are returned, and never the typed code itself.
 */
export function suggestNextCodes(
  codes: readonly (string | null | undefined)[],
  options: { typed?: string; like?: readonly (string | null | undefined)[]; limit?: number } = {}
): SeriesSuggestion[] {
  const all = collectSeries(codes);
  if (all.size === 0) return [];

  const likeCount = new Map<string, number>();
  for (const raw of options.like ?? []) {
    const parts = raw ? splitCode(raw) : null;
    if (!parts) continue;
    const id = parts.prefix.toLowerCase();
    likeCount.set(id, (likeCount.get(id) ?? 0) + 1);
  }

  const typedKey = codeKey(options.typed);
  const typedPrefixKey = codeKey(splitCode(options.typed ?? "")?.prefix ?? options.typed);
  const ranked: { id: string; series: Series; fits: boolean }[] = [];
  for (const [id, series] of all) {
    const prefixKey = codeKey(series.prefix);
    // "sd" fits "SD-P-"; "SD-P-1" (prefix "SD-P-") fits "SD-P-" too.
    const fits = typedKey.length > 0 && (prefixKey.startsWith(typedKey) || (prefixKey.length > 0 && prefixKey === typedPrefixKey));
    if (typedKey.length > 0 && !fits) continue;
    ranked.push({ id, series, fits });
  }

  ranked.sort(
    (a, b) =>
      (likeCount.get(b.id) ?? 0) - (likeCount.get(a.id) ?? 0) ||
      b.series.taken.size - a.series.taken.size ||
      a.series.prefix.localeCompare(b.series.prefix)
  );
  return ranked
    .map((entry) => nextOf(entry.series))
    .filter((next) => !sameCode(next.code, options.typed))
    .slice(0, options.limit ?? 4);
}

/** The single best next code, or null when no code in use ends in a number. */
export function nextFreeCode(
  codes: readonly (string | null | undefined)[],
  options: { typed?: string; like?: readonly (string | null | undefined)[] } = {}
): SeriesSuggestion | null {
  return suggestNextCodes(codes, { ...options, limit: 1 })[0] ?? null;
}
