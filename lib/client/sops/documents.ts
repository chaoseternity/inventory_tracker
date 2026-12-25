/**
 * Reading the SOP library: search, categories, links to the stored original file, and finding
 * the passage an assistant answer cites. Pure functions only.
 */
import type { SOPDocument } from "@/lib/types";

export const SOP_LIST_KEY = "/api/sop";

/** Categories offered when adding or editing a document. */
export const DOC_CATEGORIES = ["General", "Photo", "Video", "Audio/AV", "Safety & Handling", "Events"];
export const DEFAULT_CATEGORY = "General";
export const ALL_CATEGORIES = "All";

/** The filter choices: "All", the standard categories, then any other category a document carries. */
export function categoryFilterOptions(documents: Pick<SOPDocument, "category">[]): string[] {
  const known = new Set(DOC_CATEGORIES.map((c) => c.toLowerCase()));
  const extras: string[] = [];
  for (const doc of documents) {
    const category = doc.category?.trim();
    if (!category || known.has(category.toLowerCase())) continue;
    known.add(category.toLowerCase());
    extras.push(category);
  }
  return [ALL_CATEGORIES, ...DOC_CATEGORIES, ...extras.sort((a, b) => a.localeCompare(b))];
}

/** The choices for a document's own category: the standard ones plus its current value if unusual. */
export function categoryChoices(current?: string | null): string[] {
  const value = current?.trim();
  if (!value || DOC_CATEGORIES.some((c) => c.toLowerCase() === value.toLowerCase())) return DOC_CATEGORIES;
  return [...DOC_CATEGORIES, value];
}

/** Matches the title, the text and the original file name; the category must match exactly (any case). */
export function filterDocuments<T extends Pick<SOPDocument, "title" | "content" | "file_name" | "category">>(
  documents: T[],
  query: string,
  category: string
): T[] {
  const q = query.trim().toLowerCase();
  const wanted = category.toLowerCase();
  return documents.filter((doc) => {
    if (category !== ALL_CATEGORIES && doc.category.toLowerCase() !== wanted) return false;
    if (!q) return true;
    return (
      doc.title.toLowerCase().includes(q) ||
      doc.content.toLowerCase().includes(q) ||
      (doc.file_name ? doc.file_name.toLowerCase().includes(q) : false)
    );
  });
}

export function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** A short plain-text taste of a document for list rows. */
export function excerpt(content: string, maxChars = 160): string {
  const flat = content
    .replace(/[#*_`>|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (flat.length <= maxChars) return flat;
  const cut = flat.slice(0, maxChars);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > maxChars * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

export function hasOriginalFile(doc: Pick<SOPDocument, "r2_key">): boolean {
  return Boolean(doc.r2_key);
}

/** Only PDFs are opened in the browser; other originals are downloaded. */
export function isPdfDocument(doc: Pick<SOPDocument, "file_type" | "file_name">): boolean {
  return doc.file_type === "application/pdf" || Boolean(doc.file_name?.toLowerCase().endsWith(".pdf"));
}

export function originalFileUrl(id: number, options: { download?: boolean } = {}): string {
  return `/api/sop/${id}/file${options.download ? "?download=1" : ""}`;
}

export interface SnippetLocation {
  before: string;
  match: string;
  after: string;
}

/** Where a cited passage sits in the document text (any case). `null` when it is not there word for word. */
export function locateSnippet(content: string, snippet: string | null | undefined): SnippetLocation | null {
  const clean = snippet?.trim();
  if (!clean) return null;
  const index = content.toLowerCase().indexOf(clean.toLowerCase());
  if (index === -1) return null;
  return {
    before: content.slice(0, index),
    match: content.slice(index, index + clean.length),
    after: content.slice(index + clean.length),
  };
}
