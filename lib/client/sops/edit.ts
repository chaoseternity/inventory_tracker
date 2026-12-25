/**
 * Editing an existing SOP in place (PUT /api/sop/[id]): the form's rules, in the same words the
 * server uses, and the request body. The stored original file is not touched by an edit.
 */
import { z } from "zod";

import {
  CONTENT_REQUIRED_MESSAGE,
  CONTENT_TOO_LONG_MESSAGE,
  isTitleTaken,
  MAX_CONTENT_CHARS,
  MAX_TITLE_CHARS,
  TITLE_TOO_LONG_MESSAGE,
} from "@/lib/client/sops/upload";
import type { SOPDocument } from "@/lib/types";

export const sopEditSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(MAX_TITLE_CHARS, TITLE_TOO_LONG_MESSAGE),
  category: z.string().trim().min(1, "Choose a category").max(100, "Category cannot exceed 100 characters"),
  content: z.string().trim().min(1, CONTENT_REQUIRED_MESSAGE).max(MAX_CONTENT_CHARS, CONTENT_TOO_LONG_MESSAGE),
});

export type SopEditValues = z.infer<typeof sopEditSchema>;

export function editValuesOf(doc: Pick<SOPDocument, "title" | "category" | "content">): SopEditValues {
  return { title: doc.title, category: doc.category, content: doc.content };
}

/** Another document already carrying this title would make the two indistinguishable in search and to the assistant. */
export function duplicateTitleMessage(
  others: Pick<SOPDocument, "id" | "title">[],
  title: string,
  ownId: number
): string | null {
  return isTitleTaken(others, title, ownId) ? `Another document is already titled “${title.trim()}”. Choose a different title.` : null;
}

export function editBody(values: SopEditValues): SopEditValues {
  return { title: values.title.trim(), category: values.category.trim(), content: values.content.trim() };
}
