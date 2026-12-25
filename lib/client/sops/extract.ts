/**
 * Reading the text out of a chosen file before it is saved, so it can be checked and corrected:
 * Word (.docx) and plain text are read in the browser, everything else (PDF) is sent to
 * POST /api/sop/parse.
 */
import { api, errorMessage } from "@/lib/client/api";
import { wordCount } from "@/lib/client/sops/documents";

/** Turns the XML of word/document.xml into plain text: paragraphs, tabs and line breaks kept. */
export function docxXmlToText(xml: string): string {
  return xml
    .replace(/<w:p[^>]*>/g, "\n")
    .replace(/<w:tab[^>]*\/>/g, "\t")
    .replace(/<w:br[^>]*\/>/g, "\n")
    .replace(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/\n\s*\n/g, "\n\n")
    .trim();
}

export function isPlainTextFile(file: { name: string; type: string }): boolean {
  const name = file.name.toLowerCase();
  return name.endsWith(".txt") || name.endsWith(".md") || name.endsWith(".markdown") || file.type.includes("text");
}

export interface ExtractedText {
  content: string;
  wordCount: number;
  /** True when the text could not be read now; the server reads the file itself when it is saved. */
  deferred: boolean;
  /** Why it could not be read now, in the server's words (only when `deferred`). */
  reason: string | null;
}

async function readDocx(file: File): Promise<string> {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const entry = zip.file("word/document.xml");
  return entry ? docxXmlToText(await entry.async("text")) : "";
}

/**
 * Never throws. When neither the browser nor the parse service can read the file, the result is
 * `deferred`: the file can still be saved, the server extracts the text then, and a real
 * problem with the file (scanned PDF, password) is reported by that save.
 */
export async function extractFileText(file: File): Promise<ExtractedText> {
  const name = file.name.toLowerCase();

  if (name.endsWith(".docx")) {
    try {
      const content = await readDocx(file);
      if (content.length > 0) return { content, wordCount: wordCount(content), deferred: false, reason: null };
    } catch {
      // Not readable here; let the server try.
    }
  }

  if (isPlainTextFile(file)) {
    try {
      const content = (await file.text()).trim();
      return { content, wordCount: wordCount(content), deferred: false, reason: null };
    } catch {
      // Fall through to the server.
    }
  }

  const form = new FormData();
  form.append("file", file);
  try {
    const parsed = await api<{ content?: string; wordCount?: number }>("/api/sop/parse", { form });
    const content = typeof parsed?.content === "string" ? parsed.content : "";
    return { content, wordCount: parsed?.wordCount || wordCount(content), deferred: false, reason: null };
  } catch (error) {
    return { content: "", wordCount: 0, deferred: true, reason: errorMessage(error, "The text could not be read from this file.") };
  }
}
