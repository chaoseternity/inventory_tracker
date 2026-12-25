/**
 * Logic behind adding, replacing and editing SOP documents in the workspace
 * (lib/client/sops/upload.ts, extract.ts, documents.ts, edit.ts): accepted files, the list being
 * prepared, clashes with the library, the checks before saving, the requests, and reading the library.
 */
import { checkUploadFormat } from "@/app/api/sop/upload-format";
import {
  ALL_CATEGORIES,
  categoryChoices,
  categoryFilterOptions,
  DOC_CATEGORIES,
  excerpt,
  filterDocuments,
  hasOriginalFile,
  isPdfDocument,
  locateSnippet,
  originalFileUrl,
  wordCount,
} from "@/lib/client/sops/documents";
import { duplicateTitleMessage, editBody, editValuesOf, sopEditSchema } from "@/lib/client/sops/edit";
import { docxXmlToText, isPlainTextFile } from "@/lib/client/sops/extract";
import {
  buildSaveRequest,
  checkSopFile,
  chooseStepBlocker,
  conflictMessage,
  CONTENT_REQUIRED_MESSAGE,
  CONTENT_TOO_LONG_MESSAGE,
  createFileDraft,
  createTextDraft,
  draftsReducer,
  fileExtension,
  FILE_TOO_LARGE_MESSAGE,
  findConflict,
  isTitleTaken,
  MAX_SOP_FILE_BYTES,
  planIncomingFiles,
  renameSuggestion,
  replaceWarning,
  summarizeResults,
  titleFromFileName,
  TITLE_TOO_LONG_MESSAGE,
  UNSUPPORTED_FORMAT_MESSAGE,
  UNSUPPORTED_OFFICE_MESSAGE,
  unsupportedFormatMessage,
  validateDrafts,
  type SopDraft,
} from "@/lib/client/sops/upload";
import type { SOPDocument } from "@/lib/types";

const doc = (id: number, title: string, extra: Partial<SOPDocument> = {}): SOPDocument => ({
  id,
  title,
  category: "General",
  content: `${title} text`,
  file_name: null,
  file_type: null,
  file_size: null,
  r2_key: null,
  uploaded_by: 2,
  uploaded_by_name: "Ada Lim",
  created_at: "2026-12-24 09:00:00",
  updated_at: "2026-12-24 09:00:00",
  ...extra,
});

const file = (name: string, type = "", size = 100) => ({ name, type, size }) as unknown as File;
const fileDraft = (name: string, changes: Partial<SopDraft> = {}): SopDraft => ({
  ...createFileDraft(file(name), name),
  status: "ready",
  content: "Some text",
  ...changes,
});
const textDraft = (changes: Partial<SopDraft> = {}): SopDraft => ({ ...createTextDraft(), title: "Typed", content: "Typed text", ...changes });

const library = [
  doc(1, "Returning damaged equipment", { category: "Safety & Handling" }),
  doc(2, "Wireless microphone kits", { category: "Audio/AV", file_name: "mics.pdf", file_type: "application/pdf", r2_key: "sop/mics.pdf" }),
  doc(3, "Event day checklist", { category: "Events" }),
];

describe("which files are accepted", () => {
  const cases: [string, string][] = [
    ["a.docx", ""],
    ["a.pdf", "application/pdf"],
    ["a.txt", "text/plain"],
    ["a.md", ""],
    ["a.markdown", ""],
    ["a.csv", "text/csv"],
    ["a.doc", "application/msword"],
    ["a.xlsx", ""],
    ["a.pptx", ""],
    ["a.rtf", ""],
    ["a.odt", ""],
    ["a.png", "image/png"],
    ["noextension", ""],
    ["noextension", "application/pdf"],
    ["noextension", "text/plain; charset=utf-8"],
    ["weird.bin", "application/vnd.ms-excel"],
    ["weird.bin", "application/vnd.oasis.opendocument.text"],
    ["UPPER.PDF", ""],
  ];

  it.each(cases)("agrees with the server about %s (%s)", (name, type) => {
    const server = checkUploadFormat(name, type);
    expect(unsupportedFormatMessage(name, type)).toBe(server.ok ? null : server.error);
  });

  it("uses the server's sentences", () => {
    expect(checkSopFile({ name: "a.doc", type: "", size: 10 })).toBe(UNSUPPORTED_OFFICE_MESSAGE);
    expect(checkSopFile({ name: "a.png", type: "image/png", size: 10 })).toBe(UNSUPPORTED_FORMAT_MESSAGE);
    expect(checkSopFile({ name: "a.pdf", type: "application/pdf", size: MAX_SOP_FILE_BYTES + 1 })).toBe(FILE_TOO_LARGE_MESSAGE);
    expect(checkSopFile({ name: "a.pdf", type: "application/pdf", size: MAX_SOP_FILE_BYTES })).toBeNull();
  });

  it("reads extensions and makes a title from the file name", () => {
    expect(fileExtension("Report.Final.PDF")).toBe(".pdf");
    expect(fileExtension("README")).toBe("");
    expect(titleFromFileName("camera-care_guide.md")).toBe("camera care guide");
  });

  it("leaves out duplicates and refused files, one notice per reason", () => {
    const plan = planIncomingFiles(
      [{ fileName: "Camera.md" }],
      [file("camera.md"), file("new.pdf"), file("NEW.pdf"), file("old.doc"), file("deck.pptx"), file("pic.png", "image/png"), file("big.pdf", "", MAX_SOP_FILE_BYTES + 1)]
    );
    expect(plan.accepted.map((f) => f.name)).toEqual(["new.pdf"]);
    expect(plan.notices).toEqual([
      "Already in the list, so skipped: camera.md, NEW.pdf.",
      `Not added: old.doc, deck.pptx. ${UNSUPPORTED_OFFICE_MESSAGE}`,
      `Not added: pic.png. ${UNSUPPORTED_FORMAT_MESSAGE}`,
      `Not added: big.pdf. ${FILE_TOO_LARGE_MESSAGE}`,
    ]);
    expect(planIncomingFiles([], [file("ok.txt")]).notices).toEqual([]);
  });
});

describe("the list being prepared", () => {
  it("starts a file as being read, and typed text as ready", () => {
    const draft = createFileDraft(file("tripod-handling.docx", "", 692), "d1");
    expect(draft).toMatchObject({ id: "d1", source: "file", fileName: "tripod-handling.docx", fileSize: 692, title: "tripod handling", category: "General", status: "reading", replaceId: null });
    expect(createTextDraft()).toMatchObject({ id: "text", source: "text", file: null, status: "ready", title: "", content: "" });
  });

  it("adds, changes, removes, keeps and resets", () => {
    const a = fileDraft("a.txt");
    const b = fileDraft("b.txt");
    let list = draftsReducer([], { type: "add", drafts: [a, b] });
    list = draftsReducer(list, { type: "patch", id: "a.txt", changes: { title: "Renamed", replaceId: 3 } });
    expect(list[0]).toMatchObject({ title: "Renamed", replaceId: 3 });
    expect(list[1].title).toBe("b");
    expect(draftsReducer(list, { type: "remove", id: "a.txt" }).map((d) => d.id)).toEqual(["b.txt"]);
    expect(draftsReducer(list, { type: "keep", ids: ["a.txt"] }).map((d) => d.id)).toEqual(["a.txt"]);
    expect(draftsReducer(list, { type: "reset", drafts: [] })).toEqual([]);
  });

  it("says what stops the first step", () => {
    expect(chooseStepBlocker("file", [])).toBe("Choose at least one file to continue.");
    expect(chooseStepBlocker("file", [fileDraft("a.txt")])).toBeNull();
    expect(chooseStepBlocker("text", [createTextDraft()])).toBe("Title is required");
    expect(chooseStepBlocker("text", [textDraft({ content: "  " })])).toBe(CONTENT_REQUIRED_MESSAGE);
    expect(chooseStepBlocker("text", [textDraft()])).toBeNull();
  });
});

describe("clashes with documents already in the library", () => {
  it("finds a clash by title (any case) before one by file name", () => {
    expect(findConflict(library, { title: " wireless MICROPHONE kits ", fileName: "x.pdf", replaceId: null })).toMatchObject({ reason: "title", document: { id: 2 } });
    expect(findConflict(library, { title: "Something new", fileName: "MICS.pdf", replaceId: null })).toMatchObject({ reason: "file", document: { id: 2 } });
    expect(findConflict(library, { title: "Something new", fileName: "new.pdf", replaceId: null })).toBeNull();
    expect(findConflict(library, { title: "Something new", fileName: null, replaceId: null })).toBeNull();
  });

  it("is settled once the draft is set to replace a document", () => {
    expect(findConflict(library, { title: "Wireless microphone kits", fileName: "mics.pdf", replaceId: 2 })).toBeNull();
  });

  it("words each kind of clash and suggests a new name", () => {
    expect(conflictMessage({ document: library[1], reason: "title" })).toBe("A document titled “Wireless microphone kits” already exists. Replace it, or give this one another title.");
    expect(conflictMessage({ document: library[1], reason: "file" })).toMatch(/file with the same name \(mics\.pdf\)/);
    expect(renameSuggestion(" Camera care ")).toBe("Camera care (v2)");
    expect(isTitleTaken(library, "camera care (v2)")).toBe(false);
    expect(isTitleTaken(library, "event day checklist")).toBe(true);
    expect(isTitleTaken(library, "event day checklist", 3)).toBe(false);
    expect(isTitleTaken(library, "  ")).toBe(false);
  });

  it("warns that typed text removes the stored original", () => {
    expect(replaceWarning({ source: "text", replaceId: 2 }, library)).toBe(
      "Replacing with typed text removes the stored original file (mics.pdf). Only the new text is kept."
    );
    expect(replaceWarning({ source: "file", replaceId: 2 }, library)).toBe("The stored original file (mics.pdf) is replaced by the new file.");
    expect(replaceWarning({ source: "text", replaceId: 1 }, library)).toBeNull();
    expect(replaceWarning({ source: "text", replaceId: null }, library)).toBeNull();
    expect(replaceWarning({ source: "text", replaceId: 99 }, library)).toBeNull();
  });
});

describe("checks before saving", () => {
  const messages = (drafts: SopDraft[]) => validateDrafts(drafts, library).map((i) => i.message);

  it("passes a clean list", () => {
    expect(validateDrafts([fileDraft("new-guide.pdf"), textDraft()], library)).toEqual([]);
  });

  it("needs at least one document", () => {
    expect(validateDrafts([], library)).toEqual([{ draftId: null, message: "Choose at least one document to add." }]);
  });

  it("waits for files that are still being read", () => {
    expect(messages([fileDraft("slow.pdf", { status: "reading", content: "" })])).toEqual(["slow.pdf is still being read."]);
  });

  it("needs a title within the limit, unique in the list", () => {
    expect(messages([fileDraft("a.pdf", { title: " " })])).toEqual(["Give a.pdf a title."]);
    expect(messages([textDraft({ title: "" })])).toEqual(["Title is required"]);
    expect(messages([textDraft({ title: "x".repeat(201) })])).toEqual([TITLE_TOO_LONG_MESSAGE]);
    const twice = messages([fileDraft("a.pdf", { title: "Same" }), fileDraft("b.pdf", { title: "same" })]);
    expect(twice).toHaveLength(2);
    expect(twice[0]).toMatch(/More than one document in this list is titled “Same”/);
  });

  it("needs text for typed documents, but lets the server read a file it could not preview", () => {
    expect(messages([textDraft({ content: "  " })])).toEqual([CONTENT_REQUIRED_MESSAGE]);
    expect(messages([fileDraft("scan.pdf", { status: "deferred", content: "", readError: "Could not extract text from this document." })])).toEqual([]);
    expect(messages([textDraft({ content: "x".repeat(500_001) })])).toEqual([CONTENT_TOO_LONG_MESSAGE]);
  });

  it("blocks an unresolved clash and accepts an explicit replace", () => {
    expect(messages([fileDraft("x.pdf", { title: "Event day checklist" })])).toEqual([conflictMessage({ document: library[2], reason: "title" })]);
    expect(messages([fileDraft("mics.pdf", { title: "Mic kits 2027" })])).toEqual([conflictMessage({ document: library[1], reason: "file" })]);
    expect(messages([fileDraft("x.pdf", { title: "Event day checklist", replaceId: 3 })])).toEqual([]);
  });

  it("blocks replacing a document that is gone, or the same document twice", () => {
    expect(messages([fileDraft("x.pdf", { replaceId: 99 })])).toEqual(["The document to replace no longer exists. Choose another, or add this as a new document."]);
    const both = messages([fileDraft("x.pdf", { replaceId: 3 }), fileDraft("y.pdf", { replaceId: 3 })]);
    expect(both).toEqual(Array(2).fill("More than one document in this list is set to replace “Event day checklist”."));
  });
});

describe("the request each document becomes", () => {
  it("sends a file as multipart with the text that was read and the document it replaces", () => {
    const draft = fileDraft("guide.pdf", { title: "  Guide ", category: "Photo", content: " text ", replaceId: 2 });
    const request = buildSaveRequest(draft);
    expect(request.kind).toBe("form");
    expect(request.kind === "form" && request.file).toBe(draft.file);
    expect(request.kind === "form" && request.fields).toEqual({ title: "Guide", category: "Photo", content: "text", overwrite_id: "2" });
  });

  it("leaves the text out when there is none, so the server reads the file", () => {
    const request = buildSaveRequest(fileDraft("scan.pdf", { content: "  ", status: "deferred" }));
    expect(request.kind === "form" && request.fields).toEqual({ title: "scan", category: "General" });
  });

  it("sends typed text as JSON with no file details", () => {
    expect(buildSaveRequest(textDraft({ title: " Typed ", replaceId: 2 }))).toEqual({
      kind: "json",
      body: { title: "Typed", category: "General", content: "Typed text", file_name: null, file_type: null, file_size: null, overwrite_id: 2 },
    });
    expect(buildSaveRequest(textDraft()).kind === "json").toBe(true);
  });

  it("sums up what happened", () => {
    const ok = { draftId: "a", title: "A", ok: true, replaced: false, documentId: 7, message: null };
    const bad = { draftId: "b", title: "B", ok: false, replaced: false, documentId: null, message: "The text file is empty." };
    expect(summarizeResults([ok])).toEqual({ saved: 1, failed: 0, headline: "Saved 1 document." });
    expect(summarizeResults([ok, ok])).toMatchObject({ headline: "Saved 2 documents." });
    expect(summarizeResults([bad])).toMatchObject({ saved: 0, failed: 1, headline: "Nothing was saved. 1 document could not be saved." });
    expect(summarizeResults([ok, ok, ok, bad, bad])).toMatchObject({ headline: "Saved 3 of 5 documents. 2 could not be saved." });
  });
});

describe("reading text out of a file in the browser", () => {
  it("turns Word XML into paragraphs", () => {
    const xml =
      '<w:document><w:body><w:p><w:r><w:t>Tripod handling</w:t></w:r></w:p><w:p w:rsidR="1"><w:r><w:t xml:space="preserve">Lock the legs &amp; check </w:t><w:tab/><w:t>the plate.</w:t><w:br/><w:t>&lt;Done&gt;</w:t></w:r></w:p></w:body></w:document>';
    expect(docxXmlToText(xml)).toBe("Tripod handling\nLock the legs & check \tthe plate.\n<Done>");
  });

  it("knows which files are plain text", () => {
    expect(isPlainTextFile({ name: "A.TXT", type: "" })).toBe(true);
    expect(isPlainTextFile({ name: "a.md", type: "" })).toBe(true);
    expect(isPlainTextFile({ name: "a.csv", type: "text/csv" })).toBe(true);
    expect(isPlainTextFile({ name: "a.pdf", type: "application/pdf" })).toBe(false);
  });
});

describe("reading the library", () => {
  it("offers All, the standard categories, then unusual ones", () => {
    expect(categoryFilterOptions(library)).toEqual([ALL_CATEGORIES, ...DOC_CATEGORIES]);
    expect(categoryFilterOptions([...library, doc(9, "X", { category: "Lighting" }), doc(10, "Y", { category: "lighting" }), doc(11, "Z", { category: "Archive" })])).toEqual([
      ALL_CATEGORIES,
      ...DOC_CATEGORIES,
      "Archive",
      "Lighting",
    ]);
    expect(categoryChoices("Lighting")).toEqual([...DOC_CATEGORIES, "Lighting"]);
    expect(categoryChoices("audio/av")).toEqual(DOC_CATEGORIES);
    expect(categoryChoices(null)).toEqual(DOC_CATEGORIES);
  });

  it("searches title, text and file name, within a category", () => {
    expect(filterDocuments(library, "", ALL_CATEGORIES)).toHaveLength(3);
    expect(filterDocuments(library, "MICS.PDF", ALL_CATEGORIES).map((d) => d.id)).toEqual([2]);
    expect(filterDocuments(library, "checklist text", ALL_CATEGORIES).map((d) => d.id)).toEqual([3]);
    expect(filterDocuments(library, "", "events").map((d) => d.id)).toEqual([3]);
    expect(filterDocuments(library, "microphone", "Events")).toEqual([]);
  });

  it("counts words and makes a short plain excerpt", () => {
    expect(wordCount("  one two\n\nthree ")).toBe(3);
    expect(wordCount("")).toBe(0);
    expect(excerpt("# Title\n\n**Bold** text")).toBe("Title Bold text");
    const long = excerpt("word ".repeat(100), 40);
    expect(long.endsWith("…")).toBe(true);
    expect(long.length).toBeLessThanOrEqual(41);
  });

  it("knows about stored originals", () => {
    expect(hasOriginalFile(library[1])).toBe(true);
    expect(hasOriginalFile(library[0])).toBe(false);
    expect(isPdfDocument(library[1])).toBe(true);
    expect(isPdfDocument({ file_type: "application/octet-stream", file_name: "Scan.PDF" })).toBe(true);
    expect(isPdfDocument({ file_type: "text/plain", file_name: "a.txt" })).toBe(false);
    expect(originalFileUrl(6)).toBe("/api/sop/6/file");
    expect(originalFileUrl(6, { download: true })).toBe("/api/sop/6/file?download=1");
  });

  it("finds a cited passage whatever its case", () => {
    expect(locateSnippet("Kits live in Cabinet C, shelf 1.", "cabinet c")).toEqual({ before: "Kits live in ", match: "Cabinet C", after: ", shelf 1." });
    expect(locateSnippet("Kits live in Cabinet C.", "Cabinet D")).toBeNull();
    expect(locateSnippet("text", "  ")).toBeNull();
    expect(locateSnippet("text", null)).toBeNull();
  });
});

describe("editing a document in place", () => {
  it("applies the server's rules in its words", () => {
    const messagesFor = (values: unknown) => {
      const result = sopEditSchema.safeParse(values);
      return result.success ? [] : result.error.issues.map((i) => i.message);
    };
    expect(messagesFor({ title: "T", category: "General", content: "C" })).toEqual([]);
    expect(messagesFor({ title: " ", category: "General", content: "C" })).toEqual(["Title is required"]);
    expect(messagesFor({ title: "x".repeat(201), category: "General", content: "C" })).toEqual([TITLE_TOO_LONG_MESSAGE]);
    expect(messagesFor({ title: "T", category: "General", content: "  " })).toEqual([CONTENT_REQUIRED_MESSAGE]);
    expect(messagesFor({ title: "T", category: "", content: "C" })).toEqual(["Choose a category"]);
  });

  it("starts from the document, refuses another document's title, and trims the body", () => {
    expect(editValuesOf(library[2])).toEqual({ title: "Event day checklist", category: "Events", content: "Event day checklist text" });
    expect(duplicateTitleMessage(library, " returning damaged equipment ", 3)).toBe("Another document is already titled “returning damaged equipment”. Choose a different title.");
    expect(duplicateTitleMessage(library, "Event day checklist", 3)).toBeNull();
    expect(editBody({ title: " T ", category: " Events ", content: " C " })).toEqual({ title: "T", category: "Events", content: "C" });
  });
});
