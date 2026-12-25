/**
 * Adding SOP documents, as plain data: which files are accepted, the list of documents being
 * prepared ("drafts"), clashes with documents already in the library, the checks before saving,
 * and the request each draft becomes. The browser work (reading files, calling the API) is in
 * extract.ts and use-upload.ts.
 */
import { DEFAULT_CATEGORY } from "@/lib/client/sops/documents";
import type { SOPDocument } from "@/lib/types";

// ---- What POST /api/sop and /api/sop/parse accept (see app/api/sop/upload-format.ts) ----------

export const MAX_SOP_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_TITLE_CHARS = 200;
export const MAX_CONTENT_CHARS = 500_000;

export const SOP_ACCEPT = ".docx,.pdf,.txt,.md,.markdown,.csv";
const SUPPORTED_EXTENSIONS = [".docx", ".pdf", ".txt", ".md", ".markdown", ".csv"];
const OFFICE_EXTENSIONS = [".doc", ".dot", ".docm", ".dotx", ".xls", ".xlsx", ".xlsm", ".ppt", ".pptx", ".pptm", ".rtf", ".odt"];
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// The server's own sentences, so the person reads the same thing whichever side says no.
export const FILE_TOO_LARGE_MESSAGE = "File size exceeds the 10MB upload limit.";
export const UNSUPPORTED_OFFICE_MESSAGE = "Unsupported format (.doc/.xlsx/.pptx) — please save as .docx or PDF.";
export const UNSUPPORTED_FORMAT_MESSAGE =
  "Unsupported file format. Please upload a PDF, Word document (.docx), or text document.";
export const TITLE_TOO_LONG_MESSAGE = "Title cannot exceed 200 characters";
export const CONTENT_TOO_LONG_MESSAGE = "Content cannot exceed 500,000 characters";
export const CONTENT_REQUIRED_MESSAGE = "Content is required";

export interface FileLike {
  name: string;
  type: string;
  size: number;
}

export function fileExtension(name: string): string {
  const lower = name.toLowerCase();
  return lower.includes(".") ? lower.slice(lower.lastIndexOf(".")) : "";
}

/** Same decision as the server's `checkUploadFormat`, returned as the message to show (or null if fine). */
export function unsupportedFormatMessage(fileName: string, fileType: string): string | null {
  const ext = fileExtension(fileName);
  const type = fileType.toLowerCase().split(";")[0].trim();
  if (SUPPORTED_EXTENSIONS.includes(ext)) return null;
  if (OFFICE_EXTENSIONS.includes(ext)) return UNSUPPORTED_OFFICE_MESSAGE;
  if (type === DOCX_MIME || type === "application/pdf" || type.endsWith("/pdf") || type.startsWith("text/")) return null;
  if (
    type.includes("officedocument") ||
    type.includes("msword") ||
    type.includes("ms-excel") ||
    type.includes("ms-powerpoint") ||
    type.includes("opendocument")
  ) {
    return UNSUPPORTED_OFFICE_MESSAGE;
  }
  return UNSUPPORTED_FORMAT_MESSAGE;
}

/** Why this file cannot be added, or null. */
export function checkSopFile(file: FileLike): string | null {
  if (file.size > MAX_SOP_FILE_BYTES) return FILE_TOO_LARGE_MESSAGE;
  return unsupportedFormatMessage(file.name, file.type);
}

/** "camera-setup_v2.pdf" becomes "camera setup v2". */
export function titleFromFileName(fileName: string): string {
  return fileName.replace(/\.[^/.]+$/, "").replace(/[-_]/g, " ");
}

// ---- Drafts ------------------------------------------------------------------------------------

/**
 * reading: text is being read out of the file. ready: text is here. deferred: the text could
 * not be read for a preview; the server reads the file itself when it is saved (the person can
 * also type the text in).
 */
export type DraftStatus = "reading" | "ready" | "deferred";

export interface SopDraft {
  id: string;
  source: "file" | "text";
  file: File | null;
  fileName: string | null;
  fileSize: number | null;
  title: string;
  category: string;
  content: string;
  status: DraftStatus;
  /** Why the text could not be read for a preview, in the server's words. */
  readError: string | null;
  /** The existing document this draft replaces; null adds a new document. */
  replaceId: number | null;
  /** Why the last attempt to save it failed. */
  saveError: string | null;
}

export function createFileDraft(file: File, id: string): SopDraft {
  return {
    id,
    source: "file",
    file,
    fileName: file.name,
    fileSize: file.size,
    title: titleFromFileName(file.name),
    category: DEFAULT_CATEGORY,
    content: "",
    status: "reading",
    readError: null,
    replaceId: null,
    saveError: null,
  };
}

export function createTextDraft(id = "text"): SopDraft {
  return {
    id,
    source: "text",
    file: null,
    fileName: null,
    fileSize: null,
    title: "",
    category: DEFAULT_CATEGORY,
    content: "",
    status: "ready",
    readError: null,
    replaceId: null,
    saveError: null,
  };
}

export type DraftChanges = Partial<Omit<SopDraft, "id" | "source" | "file" | "fileName" | "fileSize">>;

export type DraftAction =
  | { type: "add"; drafts: SopDraft[] }
  | { type: "patch"; id: string; changes: DraftChanges }
  | { type: "remove"; id: string }
  | { type: "keep"; ids: string[] }
  | { type: "reset"; drafts: SopDraft[] };

export function draftsReducer(state: SopDraft[], action: DraftAction): SopDraft[] {
  switch (action.type) {
    case "add":
      return [...state, ...action.drafts];
    case "patch":
      return state.map((draft) => (draft.id === action.id ? { ...draft, ...action.changes } : draft));
    case "remove":
      return state.filter((draft) => draft.id !== action.id);
    case "keep":
      return state.filter((draft) => action.ids.includes(draft.id));
    case "reset":
      return action.drafts;
  }
}

export interface IncomingPlan<T extends FileLike> {
  accepted: T[];
  /** One sentence per reason something was left out, for a notice above the list. */
  notices: string[];
}

/**
 * Decides which of the chosen files join the list. A file already in the list (same name, any
 * case) is skipped, as is one the server would refuse (too large, wrong format). Drag and drop
 * bypasses the file picker's filter, so the format is checked here too.
 */
export function planIncomingFiles<T extends FileLike>(current: Pick<SopDraft, "fileName">[], incoming: T[]): IncomingPlan<T> {
  const taken = new Set(current.map((d) => d.fileName?.toLowerCase()).filter((n): n is string => Boolean(n)));
  const accepted: T[] = [];
  const duplicates: string[] = [];
  const refused = new Map<string, string[]>();

  for (const file of incoming) {
    const lower = file.name.toLowerCase();
    const problem = checkSopFile(file);
    if (problem) {
      refused.set(problem, [...(refused.get(problem) ?? []), file.name]);
    } else if (taken.has(lower)) {
      duplicates.push(file.name);
    } else {
      taken.add(lower);
      accepted.push(file);
    }
  }

  const notices: string[] = [];
  if (duplicates.length > 0) notices.push(`Already in the list, so skipped: ${duplicates.join(", ")}.`);
  for (const [problem, names] of refused) notices.push(`Not added: ${names.join(", ")}. ${problem}`);
  return { accepted, notices };
}

// ---- Clashes with the library ------------------------------------------------------------------

export interface DraftConflict {
  document: SOPDocument;
  /** "file": the server refuses a second document made from a file with the same name. */
  reason: "title" | "file";
}

/** The existing document the server would refuse this draft for (same title or same file name). */
export function findConflict(
  documents: SOPDocument[],
  draft: Pick<SopDraft, "title" | "fileName" | "replaceId">
): DraftConflict | null {
  if (draft.replaceId !== null) return null;
  const title = draft.title.trim().toLowerCase();
  const fileName = draft.fileName?.trim().toLowerCase() ?? "";
  if (title) {
    const byTitle = documents.find((doc) => doc.title.trim().toLowerCase() === title);
    if (byTitle) return { document: byTitle, reason: "title" };
  }
  if (fileName) {
    const byFile = documents.find((doc) => doc.file_name && doc.file_name.trim().toLowerCase() === fileName);
    if (byFile) return { document: byFile, reason: "file" };
  }
  return null;
}

/** "Camera care" becomes "Camera care (v2)", the starting point when keeping both. */
export function renameSuggestion(title: string): string {
  return `${title.trim()} (v2)`;
}

export function isTitleTaken(documents: Pick<SOPDocument, "id" | "title">[], title: string, exceptId?: number | null): boolean {
  const clean = title.trim().toLowerCase();
  if (!clean) return false;
  return documents.some((doc) => doc.id !== exceptId && doc.title.trim().toLowerCase() === clean);
}

/** Replacing a document with typed text deletes its stored original file; say so before saving. */
export function replaceWarning(draft: Pick<SopDraft, "source" | "replaceId">, documents: SOPDocument[]): string | null {
  if (draft.replaceId === null) return null;
  const target = documents.find((doc) => doc.id === draft.replaceId);
  if (!target) return null;
  if (draft.source === "text" && target.r2_key) {
    return `Replacing with typed text removes the stored original file${target.file_name ? ` (${target.file_name})` : ""}. Only the new text is kept.`;
  }
  if (draft.source === "file" && target.r2_key) {
    return `The stored original file${target.file_name ? ` (${target.file_name})` : ""} is replaced by the new file.`;
  }
  return null;
}

// ---- Checks before saving ----------------------------------------------------------------------

export interface DraftIssue {
  /** null: about the list as a whole. */
  draftId: string | null;
  message: string;
}

function nameOf(draft: SopDraft): string {
  return draft.fileName ?? (draft.title.trim() || "This document");
}

export function validateDrafts(drafts: SopDraft[], documents: SOPDocument[]): DraftIssue[] {
  if (drafts.length === 0) return [{ draftId: null, message: "Choose at least one document to add." }];
  const issues: DraftIssue[] = [];
  const titleCount = new Map<string, number>();
  const replaceCount = new Map<number, number>();
  for (const draft of drafts) {
    const title = draft.title.trim().toLowerCase();
    if (title) titleCount.set(title, (titleCount.get(title) ?? 0) + 1);
    if (draft.replaceId !== null) replaceCount.set(draft.replaceId, (replaceCount.get(draft.replaceId) ?? 0) + 1);
  }

  for (const draft of drafts) {
    const add = (message: string) => issues.push({ draftId: draft.id, message });
    const title = draft.title.trim();

    if (draft.status === "reading") add(`${nameOf(draft)} is still being read.`);
    if (!title) add(draft.fileName ? `Give ${draft.fileName} a title.` : "Title is required");
    else if (title.length > MAX_TITLE_CHARS) add(TITLE_TOO_LONG_MESSAGE);
    else if ((titleCount.get(title.toLowerCase()) ?? 0) > 1) {
      add(`More than one document in this list is titled “${title}”. Rename or remove the extra ones.`);
    }

    if (draft.content.length > MAX_CONTENT_CHARS) add(CONTENT_TOO_LONG_MESSAGE);
    // A file without text is still fine: the server reads the file itself when it is saved.
    if (!draft.content.trim() && draft.source === "text") add(CONTENT_REQUIRED_MESSAGE);

    if (draft.replaceId !== null) {
      const target = documents.find((doc) => doc.id === draft.replaceId);
      if (!target) add("The document to replace no longer exists. Choose another, or add this as a new document.");
      else if ((replaceCount.get(draft.replaceId) ?? 0) > 1) add(`More than one document in this list is set to replace “${target.title}”.`);
    } else {
      const conflict = findConflict(documents, draft);
      if (conflict) add(conflictMessage(conflict));
    }
  }
  return issues;
}

export function conflictMessage(conflict: DraftConflict): string {
  return conflict.reason === "title"
    ? `A document titled “${conflict.document.title}” already exists. Replace it, or give this one another title.`
    : `“${conflict.document.title}” was made from a file with the same name (${conflict.document.file_name}). Replace it, or remove this file.`;
}

// ---- The request each draft becomes ------------------------------------------------------------

export type SaveRequest =
  | { kind: "form"; file: File; fields: Record<string, string> }
  | {
      kind: "json";
      body: {
        title: string;
        category: string;
        content: string;
        file_name: null;
        file_type: null;
        file_size: null;
        overwrite_id: number | null;
      };
    };

/**
 * A file is always sent as multipart so the original can be archived; text already read in the
 * browser goes along so the server does not parse the file again. Typed text is sent as JSON.
 */
export function buildSaveRequest(draft: SopDraft): SaveRequest {
  if (draft.source === "file" && draft.file) {
    const fields: Record<string, string> = { title: draft.title.trim(), category: draft.category };
    const content = draft.content.trim();
    if (content) fields.content = content;
    if (draft.replaceId !== null) fields.overwrite_id = String(draft.replaceId);
    return { kind: "form", file: draft.file, fields };
  }
  return {
    kind: "json",
    body: {
      title: draft.title.trim(),
      category: draft.category,
      content: draft.content.trim(),
      file_name: null,
      file_type: null,
      file_size: null,
      overwrite_id: draft.replaceId,
    },
  };
}

// ---- Results -----------------------------------------------------------------------------------

export interface SaveResult {
  draftId: string;
  title: string;
  ok: boolean;
  replaced: boolean;
  documentId: number | null;
  /** The server's reason when it failed. */
  message: string | null;
}

export function summarizeResults(results: SaveResult[]): { saved: number; failed: number; headline: string } {
  const saved = results.filter((r) => r.ok).length;
  const failed = results.length - saved;
  const noun = (n: number) => (n === 1 ? "document" : "documents");
  const headline =
    failed === 0
      ? `Saved ${saved} ${noun(saved)}.`
      : saved === 0
        ? `Nothing was saved. ${failed} ${noun(failed)} could not be saved.`
        : `Saved ${saved} of ${results.length} documents. ${failed} could not be saved.`;
  return { saved, failed, headline };
}

// ---- Steps -------------------------------------------------------------------------------------

export type UploadStep = "choose" | "review" | "save";
export const UPLOAD_STEPS: { id: UploadStep; label: string }[] = [
  { id: "choose", label: "Choose" },
  { id: "review", label: "Review" },
  { id: "save", label: "Save" },
];

/** What stops the person leaving the first step, or null. */
export function chooseStepBlocker(mode: "file" | "text", drafts: SopDraft[]): string | null {
  if (mode === "file") return drafts.length === 0 ? "Choose at least one file to continue." : null;
  const draft = drafts[0];
  if (!draft || !draft.title.trim()) return "Title is required";
  if (!draft.content.trim()) return CONTENT_REQUIRED_MESSAGE;
  return null;
}
