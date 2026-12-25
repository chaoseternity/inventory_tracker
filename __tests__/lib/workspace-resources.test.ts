/**
 * Logic behind the workspace Resource bank (lib/client/resources/*): sections and search, who
 * may change what, which files are accepted, the details form, and reading the upload response.
 */
import { ApiError } from "@/lib/client/api";
import {
  canModifyResource,
  canUploadResources,
  checkResourceFile,
  countBySection,
  detailsOf,
  editBody,
  emptyDetails,
  fileTypeLabel,
  filterResources,
  isImageResource,
  isPdfResource,
  isPreviewable,
  isSection,
  MAX_RESOURCE_FILE_BYTES,
  resourceDetailsSchema,
  resourceFileUrl,
  sectionLabel,
  sortDate,
  titleFromFileName,
  uploadFields,
} from "@/lib/client/resources/resources";
import { buildUploadForm, readUploadResponse, uploadPercent } from "@/lib/client/resources/upload";
import type { ResourceItem } from "@/lib/types";

const item = (id: number, extra: Partial<ResourceItem> = {}): ResourceItem => ({
  id,
  title: `Resource ${id}`,
  description: null,
  section: "photo",
  session_date: null,
  file_name: `file-${id}.pdf`,
  file_type: "application/pdf",
  file_size: 1024,
  r2_key: `resources/${id}`,
  uploaded_by: 3,
  uploaded_by_name: "Mia Wong",
  created_at: "2026-12-20 10:00:00",
  updated_at: "2026-12-20 10:00:00",
  ...extra,
});

const bank = [
  item(1, { title: "Week 3 lighting slides", section: "photo", session_date: "2026-11-14", description: "Exposure triangle" }),
  item(2, { title: "Gimbal balancing", section: "video", file_name: "gimbal.mp4", file_type: "video/mp4", uploaded_by: 4, uploaded_by_name: "Ben Ong" }),
  item(3, { title: "Mixer cheat sheet", section: "av", file_name: "mixer.png", file_type: "image/png", uploaded_by: null, uploaded_by_name: null }),
];

describe("sections and search", () => {
  it("labels and recognises sections", () => {
    expect(sectionLabel("av")).toBe("AV");
    expect(sectionLabel("other")).toBe("other");
    expect(isSection("video")).toBe(true);
    expect(isSection("all")).toBe(false);
  });

  it("counts per section", () => {
    expect(countBySection(bank)).toEqual({ all: 3, photo: 1, video: 1, av: 1 });
    expect(countBySection([])).toEqual({ all: 0, photo: 0, video: 0, av: 0 });
  });

  it("searches title, notes, file name, uploader and session date within a section", () => {
    expect(filterResources(bank, "all", "")).toHaveLength(3);
    expect(filterResources(bank, "video", "").map((r) => r.id)).toEqual([2]);
    expect(filterResources(bank, "all", "EXPOSURE").map((r) => r.id)).toEqual([1]);
    expect(filterResources(bank, "all", "gimbal.mp4").map((r) => r.id)).toEqual([2]);
    expect(filterResources(bank, "all", "ben").map((r) => r.id)).toEqual([2]);
    expect(filterResources(bank, "all", "2026-11").map((r) => r.id)).toEqual([1]);
    expect(filterResources(bank, "av", "lighting")).toEqual([]);
  });
});

describe("who may do what", () => {
  it("lets verified members and admins upload", () => {
    expect(canUploadResources("viewer")).toBe(false);
    expect(canUploadResources(null)).toBe(false);
    expect(canUploadResources("verified")).toBe(true);
    expect(canUploadResources("admin")).toBe(true);
    expect(canUploadResources("developer")).toBe(true);
  });

  it("lets admins change anything and a verified member only their own uploads", () => {
    expect(canModifyResource("admin", 2, bank[1])).toBe(true);
    expect(canModifyResource("developer", 1, bank[2])).toBe(true);
    expect(canModifyResource("verified", 4, bank[1])).toBe(true);
    expect(canModifyResource("verified", 3, bank[1])).toBe(false);
    expect(canModifyResource("verified", 3, bank[2])).toBe(false);
    expect(canModifyResource("verified", null, bank[0])).toBe(false);
    expect(canModifyResource("viewer", 3, bank[0])).toBe(false);
  });
});

describe("files", () => {
  it("refuses what the server refuses, in its words", () => {
    expect(checkResourceFile(null)).toBe("A file upload is required.");
    expect(checkResourceFile({ name: "a.pdf", type: "application/pdf", size: 0 })).toBe("Uploaded file is empty.");
    expect(checkResourceFile({ name: "a.mp4", type: "video/mp4", size: MAX_RESOURCE_FILE_BYTES + 1 })).toBe("File size exceeds the 50MB upload limit.");
    expect(checkResourceFile({ name: "run.EXE", type: "", size: 10 })).toBe('File type ".exe" is not permitted in the Resource Bank.');
    expect(checkResourceFile({ name: "page", type: "text/html; charset=utf-8", size: 10 })).toBe('File type "text/html" is not permitted in the Resource Bank.');
    expect(checkResourceFile({ name: "logo.svg", type: "image/svg+xml", size: 10 })).toBe('File type ".svg" is not permitted in the Resource Bank.');
  });

  it("accepts ordinary files up to the limit", () => {
    expect(checkResourceFile({ name: "slides.pptx", type: "", size: MAX_RESOURCE_FILE_BYTES })).toBeNull();
    expect(checkResourceFile({ name: "photo.JPG", type: "image/jpeg", size: 2048 })).toBeNull();
  });

  it("labels the type and knows what opens in the browser", () => {
    expect(fileTypeLabel("slides.week3.pptx")).toBe("PPTX");
    expect(fileTypeLabel("README")).toBe("FILE");
    expect(fileTypeLabel("odd.")).toBe("FILE");
    expect(isPdfResource(bank[0])).toBe(true);
    expect(isPdfResource({ file_type: "application/octet-stream", file_name: "Scan.PDF" })).toBe(true);
    expect(isImageResource(bank[2])).toBe(true);
    expect(isImageResource({ file_type: "image/svg+xml" })).toBe(false);
    expect(isPreviewable(bank[0])).toBe(true);
    expect(isPreviewable(bank[1])).toBe(false);
    expect(isPreviewable(bank[2])).toBe(true);
  });

  it("builds the file links and a title from the file name", () => {
    expect(resourceFileUrl(7)).toBe("/api/resources/7/file");
    expect(resourceFileUrl(7, { download: true })).toBe("/api/resources/7/file?download=1");
    expect(titleFromFileName("week-3_lighting.pdf")).toBe("week 3 lighting");
  });
});

describe("the details form", () => {
  const messagesFor = (values: unknown) => {
    const result = resourceDetailsSchema.safeParse(values);
    return result.success ? [] : result.error.issues.map((i) => i.message);
  };
  const good = { title: "Slides", section: "photo", session_date: "", description: "" };

  it("accepts good details and applies the server's rules", () => {
    expect(messagesFor(good)).toEqual([]);
    expect(messagesFor({ ...good, session_date: "2026-11-14" })).toEqual([]);
    expect(messagesFor({ ...good, title: "  " })).toEqual(["Title is required"]);
    expect(messagesFor({ ...good, title: "x".repeat(201) })).toEqual(["Title cannot exceed 200 characters"]);
    expect(messagesFor({ ...good, section: "lighting" })).toEqual(["Section must be one of: photo, video, av"]);
    expect(messagesFor({ ...good, session_date: "14/11/2026" })).toEqual(["Session date must be in YYYY-MM-DD format"]);
    expect(messagesFor({ ...good, description: "x".repeat(2001) })).toEqual(["Description cannot exceed 2000 characters"]);
  });

  it("starts in the section being looked at", () => {
    expect(emptyDetails("all").section).toBe("photo");
    expect(emptyDetails("av")).toEqual({ title: "", section: "av", session_date: "", description: "" });
    expect(detailsOf(bank[0])).toEqual({ title: "Week 3 lighting slides", section: "photo", session_date: "2026-11-14", description: "Exposure triangle" });
    expect(detailsOf(bank[1])).toMatchObject({ session_date: "", description: "" });
  });

  it("leaves blank optional fields out of an upload and clears them in an edit", () => {
    expect(uploadFields({ title: " Slides ", section: "video", session_date: " ", description: "" })).toEqual({ title: "Slides", section: "video" });
    expect(uploadFields({ title: "Slides", section: "av", session_date: "2026-11-14", description: " Notes " })).toEqual({
      title: "Slides",
      section: "av",
      session_date: "2026-11-14",
      description: "Notes",
    });
    expect(editBody({ title: " Slides ", section: "photo", session_date: "", description: " " })).toEqual({
      title: "Slides",
      section: "photo",
      session_date: null,
      description: null,
    });
  });

  it("shows the session date when there is one, else when it was added", () => {
    expect(sortDate(bank[0])).toBe("2026-11-14");
    expect(sortDate(bank[1])).toBe("2026-12-20 10:00:00");
  });
});

describe("uploading", () => {
  it("never shows 100% before the server answers", () => {
    expect(uploadPercent(0, 1000)).toBe(0);
    expect(uploadPercent(500, 1000)).toBe(50);
    expect(uploadPercent(1000, 1000)).toBe(99);
    expect(uploadPercent(10, 0)).toBe(0);
    expect(uploadPercent(10, Number.NaN)).toBe(0);
  });

  it("reads the created resource", () => {
    expect(readUploadResponse(201, JSON.stringify(bank[0]))).toEqual(bank[0]);
  });

  const failure = (status: number, text: string): ApiError => {
    try {
      readUploadResponse(status, text);
    } catch (error) {
      return error as ApiError;
    }
    throw new Error("expected a failure");
  };

  it("passes on the server's own words", () => {
    const noStorage = failure(503, JSON.stringify({ error: "Cloudflare R2 storage (SOP_BUCKET) is not configured in this environment." }));
    expect(noStorage).toBeInstanceOf(ApiError);
    expect(noStorage.status).toBe(503);
    expect(noStorage.message).toBe("Cloudflare R2 storage (SOP_BUCKET) is not configured in this environment.");
    expect(failure(403, JSON.stringify({ error: "Verified access required" })).message).toBe("Verified access required");
  });

  it("falls back to a plain sentence when the answer cannot be read", () => {
    expect(failure(413, "<html>too big</html>").message).toBe("File size exceeds the 50MB upload limit.");
    expect(failure(502, "").message).toBe("The server had a problem. Try again in a moment.");
    expect(failure(0, "").message).toBe("Could not reach the server. Check your connection and try again.");
    expect(failure(0, "").isNetwork).toBe(true);
    expect(failure(418, "").message).toBe("Upload failed (418).");
    expect(failure(200, "{}").message).toMatch(/could not be read/);
  });

  it("puts the file and the fields into one form", () => {
    const file = new File(["abc"], "a.txt", { type: "text/plain" });
    const form = buildUploadForm(file, { title: "A", section: "photo" });
    expect((form.get("file") as File).name).toBe("a.txt");
    expect(form.get("title")).toBe("A");
    expect(form.get("section")).toBe("photo");
  });
});
