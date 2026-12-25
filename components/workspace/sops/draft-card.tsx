"use client"

import { TriangleAlertIcon, XIcon } from "lucide-react"

import { SopMarkdown } from "@/components/workspace/sops/sop-markdown"
import { StatusBadge } from "@/components/workspace/status"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { formatFileSize, pluralize } from "@/lib/client/format"
import { categoryChoices, wordCount } from "@/lib/client/sops/documents"
import {
  conflictMessage,
  findConflict,
  isTitleTaken,
  renameSuggestion,
  replaceWarning,
  type DraftChanges,
  type SopDraft,
} from "@/lib/client/sops/upload"
import { formatDate } from "@/lib/timezone"
import type { SOPDocument } from "@/lib/types"

const ADD_AS_NEW = "new"

export function DraftStatus({ draft }: { draft: SopDraft }) {
  if (draft.status === "reading") {
    return (
      <span className="inline-flex items-center gap-1.5">
        <Spinner className="size-3" />
        Reading the text…
      </span>
    )
  }
  if (draft.content.trim()) return <StatusBadge tone="green">{pluralize(wordCount(draft.content), "word")} read</StatusBadge>
  return <StatusBadge tone="amber">No preview, text is read when saved</StatusBadge>
}

/**
 * One document in the review step: what was read from the file (or typed), open to correction,
 * and the explicit choice between adding it and replacing a document that already exists.
 */
export function DraftCard({
  draft,
  documents,
  issues,
  onChange,
  onRemove,
}: {
  draft: SopDraft
  documents: SOPDocument[]
  /** What still has to be fixed on this draft before saving. */
  issues: string[]
  onChange: (changes: DraftChanges) => void
  onRemove: (() => void) | null
}) {
  const conflict = findConflict(documents, draft)
  const warning = replaceWarning(draft, documents)
  const categories = categoryChoices(draft.category)
  const fieldId = (name: string) => `draft-${draft.id}-${name}`.replace(/[^a-zA-Z0-9_-]/g, "_")
  const saveAs = draft.replaceId === null ? ADD_AS_NEW : String(draft.replaceId)
  const saveAsItems = [
    { value: ADD_AS_NEW, label: "Add as a new document" },
    ...documents.map((doc) => ({ value: String(doc.id), label: `Replace “${doc.title}”` })),
  ]
  const otherIssues = conflict ? issues.filter((message) => message !== conflictMessage(conflict)) : issues
  const suggestion = renameSuggestion(draft.title)

  return (
    <Card>
      <CardHeader>
        <CardTitle className="break-all">{draft.fileName ?? "Typed text"}</CardTitle>
        <CardDescription className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {draft.fileSize ? <span>{formatFileSize(draft.fileSize)}</span> : null}
          <DraftStatus draft={draft} />
        </CardDescription>
        {onRemove ? (
          <CardAction>
            <Button variant="ghost" size="sm" onClick={onRemove}>
              <XIcon data-icon="inline-start" />
              Remove
            </Button>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent>
        <FieldGroup>
          {draft.saveError ? (
            <Alert variant="destructive">
              <TriangleAlertIcon />
              <AlertTitle>This was not saved</AlertTitle>
              <AlertDescription>{draft.saveError}</AlertDescription>
            </Alert>
          ) : null}

          <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_12rem]">
            <Field data-invalid={!draft.title.trim() || undefined}>
              <FieldLabel htmlFor={fieldId("title")}>Title</FieldLabel>
              <Input
                id={fieldId("title")}
                value={draft.title}
                autoComplete="off"
                aria-invalid={!draft.title.trim() || undefined}
                onChange={(event) => onChange({ title: event.target.value })}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={fieldId("category")}>Category</FieldLabel>
              <Select
                value={draft.category}
                onValueChange={(value) => onChange({ category: String(value) })}
                items={categories.map((c) => ({ value: c, label: c }))}
              >
                <SelectTrigger id={fieldId("category")} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {categories.map((c) => (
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
            <FieldLabel htmlFor={fieldId("save-as")}>When saved</FieldLabel>
            <Select
              value={saveAs}
              onValueChange={(value) => onChange({ replaceId: value === ADD_AS_NEW ? null : Number(value) })}
              items={saveAsItems}
            >
              <SelectTrigger id={fieldId("save-as")} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {saveAsItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            {warning ? <FieldDescription>{warning}</FieldDescription> : null}
          </Field>

          {conflict ? (
            <Alert>
              <TriangleAlertIcon />
              <AlertTitle>
                {conflict.reason === "title" ? "A document with this title already exists" : "A document from this file already exists"}
              </AlertTitle>
              <AlertDescription>
                <p>
                  {conflictMessage(conflict)} The existing one is in {conflict.document.category}
                  {conflict.document.file_name ? `, from ${conflict.document.file_name}` : ", written in the app"}, updated{" "}
                  {formatDate(conflict.document.updated_at)}.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => onChange({ replaceId: conflict.document.id })}>
                    Replace the existing document
                  </Button>
                  {conflict.reason === "title" && !isTitleTaken(documents, suggestion) ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-auto max-w-full py-1 text-left whitespace-normal"
                      onClick={() => onChange({ title: suggestion })}
                    >
                      Keep both, rename this to “{suggestion}”
                    </Button>
                  ) : null}
                  {onRemove ? (
                    <Button size="sm" variant="ghost" onClick={onRemove}>
                      Skip this file
                    </Button>
                  ) : null}
                </div>
              </AlertDescription>
            </Alert>
          ) : null}

          <Field>
            <FieldLabel htmlFor={fieldId("content")}>Text</FieldLabel>
            {draft.status === "reading" ? (
              <Skeleton className="h-40 w-full" />
            ) : (
              <Tabs defaultValue="text">
                <TabsList>
                  <TabsTrigger value="text">Text</TabsTrigger>
                  <TabsTrigger value="preview">Preview</TabsTrigger>
                </TabsList>
                <TabsContent value="text">
                  <Textarea
                    id={fieldId("content")}
                    className="max-h-80 min-h-32"
                    value={draft.content}
                    placeholder={
                      draft.source === "file"
                        ? "The text read from the file appears here. You can correct it before saving."
                        : "Type or paste the procedure here."
                    }
                    onChange={(event) => onChange({ content: event.target.value })}
                  />
                </TabsContent>
                <TabsContent value="preview" className="max-h-80 overflow-y-auto rounded-lg border p-3">
                  <SopMarkdown>{draft.content || "Nothing to preview yet."}</SopMarkdown>
                </TabsContent>
              </Tabs>
            )}
            <FieldDescription>
              {draft.status === "deferred" && !draft.content.trim()
                ? `No preview: ${draft.readError ?? "the text could not be read here."} The file is read again when you save, and you are told if that fails too. You can also type or paste the text here.`
                : `${pluralize(wordCount(draft.content), "word")}, ${pluralize(draft.content.length, "character")}. This is what people read and what the assistant answers from.`}
            </FieldDescription>
          </Field>

          {otherIssues.length > 0 ? <FieldError errors={otherIssues.map((message) => ({ message }))} /> : null}
        </FieldGroup>
      </CardContent>
    </Card>
  )
}
