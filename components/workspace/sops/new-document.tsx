"use client"

import * as React from "react"
import Link from "next/link"
import useSWR from "swr"
import { ArrowLeftIcon, ArrowRightIcon, FileTextIcon, InfoIcon, RefreshCwIcon, XIcon } from "lucide-react"
import { toast } from "sonner"

import { Page, PageHeader } from "@/components/workspace/page"
import { FileDropzone } from "@/components/workspace/resources/file-dropzone"
import { DraftCard, DraftStatus } from "@/components/workspace/sops/draft-card"
import { StatusBadge } from "@/components/workspace/status"
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item"
import { Progress, ProgressLabel, ProgressValue } from "@/components/ui/progress"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { fetcher } from "@/lib/client/api"
import { formatFileSize, pluralize } from "@/lib/client/format"
import { DOC_CATEGORIES, SOP_LIST_KEY, wordCount } from "@/lib/client/sops/documents"
import { SOP_ACCEPT, summarizeResults, UPLOAD_STEPS, type UploadStep } from "@/lib/client/sops/upload"
import { useSopUpload, type SopUpload, type UploadMode } from "@/lib/client/sops/use-upload"
import type { SOPDocument } from "@/lib/types"

/**
 * Add SOPs in three steps: choose files or write text, review what was read (and decide whether
 * each one is new or replaces an existing document), save.
 */
export function NewDocument({
  initialDocuments,
  replaceId,
}: {
  initialDocuments: SOPDocument[]
  replaceId: number | null
}) {
  const { data, mutate } = useSWR<SOPDocument[]>(SOP_LIST_KEY, fetcher, { fallbackData: initialDocuments })
  const documents = Array.isArray(data) ? data : initialDocuments
  const refresh = React.useCallback(() => mutate(), [mutate])
  const upload = useSopUpload({ documents, replaceId, refresh })
  const replaceTarget = replaceId !== null ? documents.find((doc) => doc.id === replaceId) : undefined
  const finished = upload.step === "save" && upload.results !== null && upload.results.every((r) => r.ok)

  const stepDisabled = (step: UploadStep) => {
    if (upload.saving) return step !== "save"
    if (step === "save") return upload.step !== "save"
    if (step === "review") return upload.chooseBlocker !== null
    return false
  }

  const save = async () => {
    const results = await upload.save()
    if (!results) return
    const summary = summarizeResults(results)
    if (summary.failed > 0) toast.error(summary.headline)
    else toast.success(summary.headline)
  }

  return (
    <Page width="narrow">
      <PageHeader
        title={replaceTarget ? `Replace “${replaceTarget.title}”` : "Add documents"}
        description={
          replaceTarget
            ? "Choose the new file or write the new text. Nothing changes until you save."
            : "Upload files or write text. You check what was read before anything is saved."
        }
        backHref={replaceTarget ? `/sops/${replaceTarget.id}` : "/sops?tab=documents"}
        backLabel={replaceTarget ? "Document" : "SOPs"}
      />

      <Tabs
        value={upload.step}
        onValueChange={(value) => {
          if (value === "choose" || value === "review") upload.goTo(value)
        }}
        className="gap-6"
      >
        <TabsList variant="line" className="w-full justify-start border-b" aria-label="Steps">
          {UPLOAD_STEPS.map((step, index) => (
            <TabsTrigger key={step.id} value={step.id} disabled={stepDisabled(step.id)} className="flex-none px-3">
              {index + 1}. {step.label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="choose" className="flex flex-col gap-4">
          <ChooseStep upload={upload} />
        </TabsContent>

        <TabsContent value="review" className="flex flex-col gap-4">
          <ReviewStep upload={upload} documents={documents} onSave={save} />
        </TabsContent>

        <TabsContent value="save" className="flex flex-col gap-4">
          <SaveStep upload={upload} finished={finished} />
        </TabsContent>
      </Tabs>
    </Page>
  )
}

function ChooseStep({ upload }: { upload: SopUpload }) {
  const textDraft = upload.mode === "text" ? upload.drafts[0] : undefined
  return (
    <>
      <RadioGroup
        value={upload.mode}
        onValueChange={(value) => upload.setMode(value as UploadMode)}
        className="grid gap-3 sm:grid-cols-2"
        aria-label="How do you want to add the document?"
      >
        <FieldLabel htmlFor="sop-mode-file">
          <Field orientation="horizontal">
            <FieldContent>
              <FieldTitle>Upload files</FieldTitle>
              <FieldDescription>Word, PDF, Markdown or text. The text is read out for you to check.</FieldDescription>
            </FieldContent>
            <RadioGroupItem value="file" id="sop-mode-file" />
          </Field>
        </FieldLabel>
        <FieldLabel htmlFor="sop-mode-text">
          <Field orientation="horizontal">
            <FieldContent>
              <FieldTitle>Write or paste text</FieldTitle>
              <FieldDescription>Type a procedure straight in, or paste it from somewhere else.</FieldDescription>
            </FieldContent>
            <RadioGroupItem value="text" id="sop-mode-text" />
          </Field>
        </FieldLabel>
      </RadioGroup>

      {upload.mode === "file" ? (
        <>
          {upload.notices.length > 0 ? (
            <Alert>
              <InfoIcon />
              <AlertTitle>Some files were left out</AlertTitle>
              <AlertDescription>
                {upload.notices.map((notice) => (
                  <p key={notice}>{notice}</p>
                ))}
              </AlertDescription>
              <AlertAction>
                <Button variant="ghost" size="icon-xs" aria-label="Dismiss" onClick={upload.dismissNotices}>
                  <XIcon />
                </Button>
              </AlertAction>
            </Alert>
          ) : null}
          <FileDropzone
            multiple
            accept={SOP_ACCEPT}
            onFiles={upload.addFiles}
            inputLabel="SOP files"
            buttonLabel={upload.drafts.length > 0 ? "Add more files" : "Choose files"}
            title="Drop files here, or choose them"
            description="Word (.docx), PDF, Markdown (.md) or text (.txt, .csv), up to 10 MB each. Older .doc files must be saved as .docx or PDF first."
          />
          {upload.drafts.length > 0 ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium">{pluralize(upload.drafts.length, "file")} chosen</span>
                <Button variant="ghost" size="sm" onClick={upload.clearFiles}>
                  Remove all
                </Button>
              </div>
              <ItemGroup className="gap-2">
                {upload.drafts.map((draft) => (
                  <Item key={draft.id} variant="outline" size="sm" role="listitem">
                    <ItemMedia variant="icon">
                      <FileTextIcon />
                    </ItemMedia>
                    <ItemContent className="min-w-0">
                      <ItemTitle className="w-full">
                        <span className="truncate">{draft.fileName}</span>
                      </ItemTitle>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
                        <span>{formatFileSize(draft.fileSize)}</span>
                        <DraftStatus draft={draft} />
                      </div>
                      {draft.status === "deferred" && draft.readError ? (
                        <ItemDescription className="line-clamp-none">{draft.readError}</ItemDescription>
                      ) : null}
                    </ItemContent>
                    <ItemActions>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove ${draft.fileName}`}
                        onClick={() => upload.remove(draft.id)}
                      >
                        <XIcon />
                      </Button>
                    </ItemActions>
                  </Item>
                ))}
              </ItemGroup>
            </div>
          ) : null}
        </>
      ) : textDraft ? (
        <Card>
          <CardContent>
            <FieldGroup>
              <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_12rem]">
                <Field>
                  <FieldLabel htmlFor="sop-text-title">Title</FieldLabel>
                  <Input
                    id="sop-text-title"
                    placeholder="e.g. Sony camera setup and battery care"
                    autoComplete="off"
                    value={textDraft.title}
                    onChange={(event) => upload.patch(textDraft.id, { title: event.target.value })}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="sop-text-category">Category</FieldLabel>
                  <Select
                    value={textDraft.category}
                    onValueChange={(value) => upload.patch(textDraft.id, { category: String(value) })}
                    items={DOC_CATEGORIES.map((c) => ({ value: c, label: c }))}
                  >
                    <SelectTrigger id="sop-text-category" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {DOC_CATEGORIES.map((c) => (
                          <SelectItem key={c} value={c}>
                            {c}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              </div>
              <Field>
                <FieldLabel htmlFor="sop-text-content">Text</FieldLabel>
                <Textarea
                  id="sop-text-content"
                  className="max-h-[50dvh] min-h-48"
                  placeholder="Type or paste the guidelines, safety rules and step-by-step instructions here."
                  value={textDraft.content}
                  onChange={(event) => upload.patch(textDraft.id, { content: event.target.value })}
                />
                <FieldDescription>
                  {pluralize(wordCount(textDraft.content), "word")}. Markdown is supported (headings, lists, tables).
                </FieldDescription>
              </Field>
            </FieldGroup>
          </CardContent>
        </Card>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-3">
        {upload.chooseBlocker ? <span className="text-sm text-muted-foreground">{upload.chooseBlocker}</span> : null}
        <Button disabled={upload.chooseBlocker !== null} onClick={() => upload.goTo("review")}>
          Review
          <ArrowRightIcon data-icon="inline-end" />
        </Button>
      </div>
    </>
  )
}

function ReviewStep({
  upload,
  documents,
  onSave,
}: {
  upload: SopUpload
  documents: SOPDocument[]
  onSave: () => void
}) {
  const general = upload.issues.filter((issue) => issue.draftId === null)
  const replacing = upload.drafts.filter((draft) => draft.replaceId !== null).length
  const adding = upload.drafts.length - replacing
  return (
    <>
      {general.length > 0 ? (
        <Alert>
          <InfoIcon />
          <AlertTitle>Nothing to save yet</AlertTitle>
          <AlertDescription>{general.map((issue) => issue.message).join(" ")}</AlertDescription>
        </Alert>
      ) : null}

      {upload.drafts.map((draft) => (
        <DraftCard
          key={draft.id}
          draft={draft}
          documents={documents}
          issues={upload.issues.filter((issue) => issue.draftId === draft.id).map((issue) => issue.message)}
          onChange={(changes) => upload.patch(draft.id, changes)}
          onRemove={upload.mode === "file" ? () => upload.remove(draft.id) : null}
        />
      ))}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="outline" onClick={() => upload.goTo("choose")}>
          <ArrowLeftIcon data-icon="inline-start" />
          Back
        </Button>
        <div className="flex flex-wrap items-center justify-end gap-3">
          <span className="text-sm text-muted-foreground">
            {upload.issues.length > 0
              ? `${pluralize(upload.issues.length, "thing")} to fix before saving`
              : [adding > 0 ? `${adding} new` : "", replacing > 0 ? `${replacing} replacing an existing document` : ""]
                  .filter(Boolean)
                  .join(", ")}
          </span>
          <Button disabled={upload.issues.length > 0 || upload.saving} onClick={onSave}>
            {upload.drafts.length === 1 ? "Save document" : `Save ${upload.drafts.length} documents`}
          </Button>
        </div>
      </div>
    </>
  )
}

function SaveStep({ upload, finished }: { upload: SopUpload; finished: boolean }) {
  const { progress, results } = upload
  if (!results) {
    const percent = progress ? Math.round(((progress.current - 1) / progress.total) * 100) : 0
    return (
      <Card>
        <CardContent className="flex flex-col gap-2">
          <Progress value={percent}>
            <ProgressLabel>
              {progress ? `Saving ${progress.current} of ${progress.total}` : "Saving"}
            </ProgressLabel>
            <ProgressValue />
          </Progress>
          <p className="truncate text-sm text-muted-foreground">{progress?.name ?? "Starting…"}</p>
        </CardContent>
      </Card>
    )
  }

  const summary = summarizeResults(results)
  const saved = results.filter((r) => r.ok)
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>{summary.headline}</CardTitle>
          <CardDescription>
            {finished
              ? "The assistant uses the new text from now on."
              : "What failed is still in your list, with the reason. Fix it and save again."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ItemGroup className="gap-2">
            {results.map((result) => (
              <Item key={result.draftId} variant="outline" size="sm" role="listitem">
                <ItemContent className="min-w-0">
                  <ItemTitle className="w-full">
                    <span className="truncate">{result.title || "Untitled"}</span>
                  </ItemTitle>
                  {result.message ? (
                    <ItemDescription className="line-clamp-none">{result.message}</ItemDescription>
                  ) : null}
                </ItemContent>
                <ItemActions>
                  <StatusBadge tone={result.ok ? "green" : "red"}>
                    {result.ok ? (result.replaced ? "Replaced" : "Saved") : "Not saved"}
                  </StatusBadge>
                  {result.ok && result.documentId ? (
                    <Button variant="outline" size="sm" nativeButton={false} render={<Link href={`/sops/${result.documentId}`} />}>
                      Open
                    </Button>
                  ) : null}
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
        </CardContent>
      </Card>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {finished ? (
          <>
            <Button variant="outline" onClick={upload.startOver}>
              Add more
            </Button>
            <Button
              nativeButton={false}
              render={
                <Link href={saved.length === 1 && saved[0].documentId ? `/sops/${saved[0].documentId}` : "/sops?tab=documents"} />
              }
            >
              {saved.length === 1 ? "Open the document" : "See all documents"}
            </Button>
          </>
        ) : (
          <>
            <Button variant="outline" nativeButton={false} render={<Link href="/sops?tab=documents" />}>
              See all documents
            </Button>
            <Button onClick={() => upload.goTo("review")}>
              <RefreshCwIcon data-icon="inline-start" />
              Review what failed
            </Button>
          </>
        )}
      </div>
    </>
  )
}
