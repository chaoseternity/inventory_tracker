/**
 * The resource bank as plain data: sections, search, who may change what, which files the
 * server accepts, and the upload/edit requests. Pure functions only (tested in
 * __tests__/lib/workspace-resources.test.ts).
 */
import { z } from "zod";

import type { EventSection, ResourceItem, Role } from "@/lib/types";
import { isAdminRole, isVerifiedOrHigher } from "@/lib/utils";

export const RESOURCES_KEY = "/api/resources";

export type SectionFilter = EventSection | "all";

export const SECTIONS: { id: EventSection; label: string; fullName: string }[] = [
  { id: "photo", label: "Photo", fullName: "Photography" },
  { id: "video", label: "Video", fullName: "Videography" },
  { id: "av", label: "AV", fullName: "Audio / AV" },
];

export function sectionLabel(section: EventSection | string): string {
  return SECTIONS.find((s) => s.id === section)?.label ?? String(section);
}

export function isSection(value: unknown): value is EventSection {
  return SECTIONS.some((s) => s.id === value);
}

export function countBySection(resources: Pick<ResourceItem, "section">[]): Record<SectionFilter, number> {
  const counts: Record<SectionFilter, number> = { all: resources.length, photo: 0, video: 0, av: 0 };
  for (const item of resources) {
    if (isSection(item.section)) counts[item.section]++;
  }
  return counts;
}

/** Search looks at the title, notes, file name, uploader and session date. */
export function filterResources<T extends Pick<ResourceItem, "section" | "title" | "description" | "file_name" | "uploaded_by_name" | "session_date">>(
  resources: T[],
  section: SectionFilter,
  query: string
): T[] {
  const q = query.trim().toLowerCase();
  return resources.filter((item) => {
    if (section !== "all" && item.section !== section) return false;
    if (!q) return true;
    return (
      item.title.toLowerCase().includes(q) ||
      Boolean(item.description && item.description.toLowerCase().includes(q)) ||
      item.file_name.toLowerCase().includes(q) ||
      Boolean(item.uploaded_by_name && item.uploaded_by_name.toLowerCase().includes(q)) ||
      Boolean(item.session_date && item.session_date.includes(q))
    );
  });
}

// ---- Who may do what (same rules as app/api/resources) ----------------------------------------

/** Verified members and admins may upload. */
export function canUploadResources(role: Role | null | undefined): boolean {
  return isVerifiedOrHigher(role);
}

/** Admins may change anything; a verified member only what they uploaded themselves. */
export function canModifyResource(
  role: Role | null | undefined,
  userId: number | null,
  item: Pick<ResourceItem, "uploaded_by">
): boolean {
  if (isAdminRole(role)) return true;
  if (role !== "verified") return false;
  return userId !== null && item.uploaded_by !== null && item.uploaded_by === userId;
}

// ---- Files -------------------------------------------------------------------------------------

export const MAX_RESOURCE_FILE_BYTES = 50 * 1024 * 1024;

/** What the file picker offers. Drag and drop is not filtered by it; the server has the last word. */
export const RESOURCE_ACCEPT =
  ".pdf,.ppt,.pptx,.key,.odp,.doc,.docx,.txt,.md,.csv,.xls,.xlsx,.png,.jpg,.jpeg,.webp,.gif,.mp3,.wav,.mp4,.mov,.zip";

const BLOCKED_EXTENSIONS = new Set([
  ".exe", ".bat", ".cmd", ".com", ".msi", ".dll", ".scr", ".pif",
  ".sh", ".bash", ".zsh", ".ps1", ".psm1", ".vbs", ".vbe",
  ".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx",
  ".html", ".htm", ".xhtml", ".svg", ".svgz",
  ".php", ".py", ".rb", ".pl", ".jar", ".app", ".dmg",
]);
const BLOCKED_TYPES = new Set(["text/html", "image/svg+xml", "application/javascript", "text/javascript"]);

export const RESOURCE_TOO_LARGE_MESSAGE = "File size exceeds the 50MB upload limit.";
export const RESOURCE_EMPTY_MESSAGE = "Uploaded file is empty.";
export const RESOURCE_FILE_REQUIRED_MESSAGE = "A file upload is required.";

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot).toLowerCase() : "";
}

/** Why the server would refuse this file, in its own words, or null. Checked before uploading. */
export function checkResourceFile(file: { name: string; type: string; size: number } | null | undefined): string | null {
  if (!file) return RESOURCE_FILE_REQUIRED_MESSAGE;
  if (file.size <= 0) return RESOURCE_EMPTY_MESSAGE;
  if (file.size > MAX_RESOURCE_FILE_BYTES) return RESOURCE_TOO_LARGE_MESSAGE;
  const ext = extensionOf(file.name);
  const type = (file.type || "application/octet-stream").split(";")[0].trim();
  if (BLOCKED_EXTENSIONS.has(ext) || BLOCKED_TYPES.has(type)) {
    return `File type "${ext || type}" is not permitted in the Resource Bank.`;
  }
  return null;
}

/** "PDF", "PPTX", or "FILE" when the name has no extension. */
export function fileTypeLabel(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  if (dot < 0 || dot === fileName.length - 1) return "FILE";
  return fileName.slice(dot + 1).toUpperCase().slice(0, 6);
}

/** PDFs and common images open in the browser; everything else is download only. */
export function isPreviewable(item: Pick<ResourceItem, "file_type" | "file_name">): boolean {
  return isPdfResource(item) || isImageResource(item);
}

export function isPdfResource(item: Pick<ResourceItem, "file_type" | "file_name">): boolean {
  return item.file_type.toLowerCase() === "application/pdf" || item.file_name.toLowerCase().endsWith(".pdf");
}

export function isImageResource(item: Pick<ResourceItem, "file_type">): boolean {
  return ["image/png", "image/jpeg", "image/webp", "image/gif"].includes(item.file_type.toLowerCase());
}

export function resourceFileUrl(id: number, options: { download?: boolean } = {}): string {
  return `/api/resources/${id}/file${options.download ? "?download=1" : ""}`;
}

export function titleFromFileName(fileName: string): string {
  return fileName.replace(/\.[^/.]+$/, "").replace(/[-_]/g, " ");
}

// ---- The details form (upload and edit share it) ------------------------------------------------

export const resourceDetailsSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(200, "Title cannot exceed 200 characters"),
  section: z.enum(["photo", "video", "av"], { error: "Section must be one of: photo, video, av" }),
  session_date: z
    .string()
    .trim()
    .refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), "Session date must be in YYYY-MM-DD format"),
  description: z.string().trim().max(2000, "Description cannot exceed 2000 characters"),
});

export type ResourceDetails = z.infer<typeof resourceDetailsSchema>;

export function emptyDetails(section: SectionFilter): ResourceDetails {
  return { title: "", section: section === "all" ? "photo" : section, session_date: "", description: "" };
}

export function detailsOf(item: ResourceItem): ResourceDetails {
  return {
    title: item.title,
    section: item.section,
    session_date: item.session_date ?? "",
    description: item.description ?? "",
  };
}

/** The multipart fields for POST /api/resources (optional fields are left out when blank). */
export function uploadFields(details: ResourceDetails): Record<string, string> {
  const fields: Record<string, string> = { title: details.title.trim(), section: details.section };
  if (details.session_date.trim()) fields.session_date = details.session_date.trim();
  if (details.description.trim()) fields.description = details.description.trim();
  return fields;
}

/** The JSON body for PATCH /api/resources/[id] (blank optional fields are cleared with null). */
export function editBody(details: ResourceDetails): {
  title: string;
  section: EventSection;
  session_date: string | null;
  description: string | null;
} {
  return {
    title: details.title.trim(),
    section: details.section,
    session_date: details.session_date.trim() || null,
    description: details.description.trim() || null,
  };
}

/** What the date column shows: the session date when there is one, else when it was added. */
export function sortDate(item: Pick<ResourceItem, "session_date" | "created_at">): string {
  return item.session_date || item.created_at;
}
