"use client";

/**
 * The "add a document" flow: choose files or write text, review what was read, save.
 * All decisions are in upload.ts; this hook holds the state and makes the calls.
 */
import { useCallback, useMemo, useReducer, useRef, useState } from "react";

import { api, errorMessage } from "@/lib/client/api";
import { extractFileText } from "@/lib/client/sops/extract";
import {
  buildSaveRequest,
  chooseStepBlocker,
  createFileDraft,
  createTextDraft,
  draftsReducer,
  planIncomingFiles,
  validateDrafts,
  type DraftChanges,
  type DraftIssue,
  type SaveRequest,
  type SaveResult,
  type SopDraft,
  type UploadStep,
} from "@/lib/client/sops/upload";
import type { SOPDocument } from "@/lib/types";

export type UploadMode = "file" | "text";

export interface SaveProgress {
  current: number;
  total: number;
  name: string;
}

export interface SopUpload {
  step: UploadStep;
  mode: UploadMode;
  /** The drafts of the current mode: the chosen files, or the one piece of typed text. */
  drafts: SopDraft[];
  notices: string[];
  /** Everything that must be fixed before saving. */
  issues: DraftIssue[];
  /** What stops the first step, or null. */
  chooseBlocker: string | null;
  saving: boolean;
  progress: SaveProgress | null;
  results: SaveResult[] | null;
  setMode: (mode: UploadMode) => void;
  goTo: (step: "choose" | "review") => void;
  addFiles: (files: File[]) => void;
  patch: (id: string, changes: DraftChanges) => void;
  remove: (id: string) => void;
  clearFiles: () => void;
  dismissNotices: () => void;
  /** Saves every draft in turn. Resolves with the outcome, or null when there was nothing to do. */
  save: () => Promise<SaveResult[] | null>;
  startOver: () => void;
}

function toFormData(request: Extract<SaveRequest, { kind: "form" }>): FormData {
  const form = new FormData();
  form.append("file", request.file);
  for (const [name, value] of Object.entries(request.fields)) form.append(name, value);
  return form;
}

export function useSopUpload(options: {
  documents: SOPDocument[];
  /** Preselects "replace this document" (from the document page). */
  replaceId: number | null;
  /** Called after saving so lists show the new documents. */
  refresh: () => Promise<unknown>;
}): SopUpload {
  const { documents, replaceId, refresh } = options;
  const [step, setStep] = useState<UploadStep>("choose");
  const [mode, setMode] = useState<UploadMode>("file");
  const [fileDrafts, dispatchFiles] = useReducer(draftsReducer, []);
  const [textDrafts, dispatchText] = useReducer(draftsReducer, undefined, () => [
    { ...createTextDraft(), replaceId },
  ]);
  const [notices, setNotices] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState<SaveProgress | null>(null);
  const [results, setResults] = useState<SaveResult[] | null>(null);
  const sequence = useRef(0);

  const drafts = mode === "file" ? fileDrafts : textDrafts;
  const issues = useMemo(() => validateDrafts(drafts, documents), [drafts, documents]);
  const chooseBlocker = chooseStepBlocker(mode, drafts);

  const addFiles = useCallback(
    (files: File[]) => {
      if (files.length === 0) return;
      const plan = planIncomingFiles(fileDrafts, files);
      setNotices(plan.notices);
      if (plan.accepted.length === 0) return;

      const replaceTaken = fileDrafts.some((d) => d.replaceId !== null);
      const added = plan.accepted.map((file, index) => {
        const draft = createFileDraft(file, `${file.name}-${file.size}-${Date.now()}-${++sequence.current}`);
        return index === 0 && replaceId !== null && !replaceTaken ? { ...draft, replaceId } : draft;
      });
      dispatchFiles({ type: "add", drafts: added });

      // One at a time, in order, so a slow PDF does not hold up the rest out of order.
      void (async () => {
        for (const draft of added) {
          if (!draft.file) continue;
          const text = await extractFileText(draft.file);
          dispatchFiles({
            type: "patch",
            id: draft.id,
            changes: { content: text.content, status: text.deferred ? "deferred" : "ready", readError: text.reason },
          });
        }
      })();
    },
    [fileDrafts, replaceId]
  );

  const patch = useCallback(
    (id: string, changes: DraftChanges) => {
      const action = { type: "patch" as const, id, changes: { saveError: null, ...changes } };
      if (mode === "file") dispatchFiles(action);
      else dispatchText(action);
    },
    [mode]
  );

  const remove = useCallback(
    (id: string) => {
      if (mode === "file") dispatchFiles({ type: "remove", id });
      else dispatchText({ type: "reset", drafts: [{ ...createTextDraft(), replaceId }] });
    },
    [mode, replaceId]
  );

  const clearFiles = useCallback(() => {
    dispatchFiles({ type: "reset", drafts: [] });
    setNotices([]);
  }, []);

  const goTo = useCallback(
    (next: "choose" | "review") => {
      if (saving) return;
      if (next === "review" && chooseBlocker) return;
      setResults(null);
      setStep(next);
    },
    [saving, chooseBlocker]
  );

  const save = useCallback(async () => {
    if (saving || issues.length > 0) return null;
    const list = drafts;
    setStep("save");
    setSaving(true);
    setResults(null);
    const outcome: SaveResult[] = [];

    for (let i = 0; i < list.length; i++) {
      const draft = list[i];
      setProgress({ current: i + 1, total: list.length, name: draft.fileName ?? draft.title });
      try {
        const request = buildSaveRequest(draft);
        const saved = await api<SOPDocument>(
          "/api/sop",
          request.kind === "form" ? { form: toFormData(request) } : { json: request.body }
        );
        outcome.push({
          draftId: draft.id,
          title: saved?.title ?? draft.title.trim(),
          ok: true,
          replaced: draft.replaceId !== null,
          documentId: saved?.id ?? null,
          message: null,
        });
      } catch (error) {
        outcome.push({
          draftId: draft.id,
          title: draft.title.trim(),
          ok: false,
          replaced: draft.replaceId !== null,
          documentId: null,
          message: errorMessage(error, "This document could not be saved."),
        });
      }
    }

    // Only what failed stays in the list, each with the server's reason.
    const failed = outcome.filter((r) => !r.ok);
    if (mode === "file") {
      dispatchFiles({ type: "keep", ids: failed.map((r) => r.draftId) });
      for (const r of failed) dispatchFiles({ type: "patch", id: r.draftId, changes: { saveError: r.message } });
    } else if (failed.length > 0) {
      dispatchText({ type: "patch", id: failed[0].draftId, changes: { saveError: failed[0].message } });
    } else {
      dispatchText({ type: "reset", drafts: [createTextDraft()] });
    }

    setResults(outcome);
    setProgress(null);
    setSaving(false);
    try {
      await refresh();
    } catch {
      // The list refreshes on its own later; the result is already on screen.
    }
    return outcome;
  }, [saving, issues, drafts, mode, refresh]);

  const startOver = useCallback(() => {
    setResults(null);
    setNotices([]);
    setStep("choose");
  }, []);

  const dismissNotices = useCallback(() => setNotices([]), []);

  return {
    step,
    mode,
    drafts,
    notices,
    issues,
    chooseBlocker,
    saving,
    progress,
    results,
    setMode,
    goTo,
    addFiles,
    patch,
    remove,
    clearFiles,
    dismissNotices,
    save,
    startOver,
  };
}
