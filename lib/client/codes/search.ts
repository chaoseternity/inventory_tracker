/**
 * Suggestions for a typed code or name. The matching and ranking is Fuse.js (typo-tolerant,
 * earlier matches and shorter fields first); this file only says which fields to search and
 * adds the app's own rules: codes are also compared by `codeKey`, so "sdp1", "SD P 01" and
 * "SD-P-O1" all find "SD-P-01", and entries the caller marks `later` sink below equally good
 * matches (already counted, already in the list…).
 */
import Fuse, { type FuseResultMatch } from "fuse.js";

import { codeKey } from "@/lib/client/codes/keys";

export interface CodeEntry<T> {
  item: T;
  /** The scannable code as printed, "" when there is none. */
  code: string;
  name: string;
  /** Other words people type to find it (tags). Searched like the name. */
  keywords?: readonly string[];
  /** Other exact labels for the same thing ("EQ-12", the item number). Only an exact match counts. */
  aliases?: readonly string[];
  /** Still shown, but below equally good matches. */
  later?: boolean;
}

/** [start, end] character positions (inclusive) that matched, for emphasis. */
export type MatchRange = readonly [number, number];

export interface CodeMatch<T> {
  item: T;
  code: string;
  name: string;
  /** 0 is a perfect match; higher is worse. */
  score: number;
  codeRanges: MatchRange[];
  nameRanges: MatchRange[];
}

interface Row<T> extends CodeEntry<T> {
  key: string;
}

export const DEFAULT_SUGGESTION_LIMIT = 8;
/**
 * How much worse a `later` entry is treated. Fuse scores a perfect match at the start of a
 * field 0, adds a little for a match further in and about 0.17–0.3 for a typo, so this
 * re-orders equally good matches without letting a typo match overtake a real one.
 */
const LATER_PENALTY = 0.05;
/** Typos are only forgiven from this many characters on: shorter text would match almost anything. */
const FUZZY_FROM_LENGTH = 4;

type Field = "code" | "name" | "keywords" | "key";
const FIELDS: readonly Field[] = ["code", "name", "keywords", "key"];

function rangesOf(matches: readonly FuseResultMatch[] | undefined, minLength: number): MatchRange[] {
  return (matches ?? [])
    .flatMap((match) => match.indices)
    .filter(([start, end]) => end - start + 1 >= minLength)
    .map(([start, end]) => [start, end] as const);
}

/**
 * Builds the search once for a list; the returned function answers each keystroke without a
 * network request. Results are best first, at most `limit`, in a stable order.
 */
export function createCodeSearch<T>(entries: readonly CodeEntry<T>[]): (query: string, limit?: number) => CodeMatch<T>[] {
  const rows: Row<T>[] = entries.map((entry) => ({ ...entry, key: codeKey(entry.code) }));
  // One Fuse per field, so a score always means the same thing. `threshold` is how many
  // mistakes are forgiven: none for short text, about one character in three otherwise.
  // `distance` keeps a match at the start of a field ahead of one further in.
  const build = (fuzzy: boolean) =>
    FIELDS.map(
      (field) =>
        new Fuse(rows, {
          keys: [field],
          includeScore: true,
          includeMatches: field === "code" || field === "name",
          // Tags are shared by many items: a typo there would pull in whole groups.
          threshold: fuzzy && field !== "keywords" ? 0.34 : 0.1,
          distance: 1000,
          ignoreFieldNorm: true,
        })
    );
  const built: { strict?: Fuse<Row<T>>[]; fuzzy?: Fuse<Row<T>>[] } = {};

  return (query, limit = DEFAULT_SUGGESTION_LIMIT) => {
    const text = query.trim();
    if (!text) return [];
    const lower = text.toLowerCase();
    const key = codeKey(text);
    const engines = text.length >= FUZZY_FROM_LENGTH ? (built.fuzzy ??= build(true)) : (built.strict ??= build(false));

    const hits = new Map<number, { score: number; code?: readonly FuseResultMatch[]; name?: readonly FuseResultMatch[] }>();
    FIELDS.forEach((field, at) => {
      const pattern = field === "key" ? key : text;
      if (!pattern) return;
      for (const result of engines[at].search(pattern)) {
        const hit = hits.get(result.refIndex) ?? { score: 1 };
        hit.score = Math.min(hit.score, result.score ?? 1);
        if (field === "code" || field === "name") hit[field] = result.matches;
        hits.set(result.refIndex, hit);
      }
    });
    // The whole code, name or another label of the entry, typed exactly: always on top.
    const exact = (row: Row<T>) =>
      row.code.toLowerCase() === lower ||
      row.name.toLowerCase() === lower ||
      (key.length > 0 && row.key === key) ||
      !!row.aliases?.some((alias) => alias.toLowerCase() === lower);
    rows.forEach((row, index) => {
      if (exact(row)) hits.set(index, { ...hits.get(index), score: 0 });
    });

    const minRange = Math.min(2, text.length);
    const found: (CodeMatch<T> & { order: number; rank: number })[] = [];
    for (const [index, hit] of hits) {
      const row = rows[index];
      const isExact = hit.score === 0 && exact(row);
      found.push({
        item: row.item,
        code: row.code,
        name: row.name,
        score: hit.score,
        codeRanges: rangesOf(hit.code, minRange),
        nameRanges: rangesOf(hit.name, minRange),
        order: index,
        rank: isExact ? -1 : hit.score + (row.later ? LATER_PENALTY : 0),
      });
    }
    // Equal matches: the shorter (closer to exactly what was typed) first, then by name.
    found.sort(
      (a, b) =>
        a.rank - b.rank ||
        a.code.length + a.name.length - (b.code.length + b.name.length) ||
        a.name.localeCompare(b.name, undefined, { numeric: true }) ||
        a.order - b.order
    );
    return found.slice(0, limit).map(({ item, code, name, score, codeRanges, nameRanges }) => ({ item, code, name, score, codeRanges, nameRanges }));
  };
}

/** Cuts `text` into plain and matched pieces for display. */
export function splitByRanges(text: string, ranges: readonly MatchRange[]): { text: string; match: boolean }[] {
  const parts: { text: string; match: boolean }[] = [];
  let at = 0;
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    if (start < at || start >= text.length) continue;
    if (start > at) parts.push({ text: text.slice(at, start), match: false });
    parts.push({ text: text.slice(start, end + 1), match: true });
    at = end + 1;
  }
  if (at < text.length) parts.push({ text: text.slice(at), match: false });
  return parts;
}
