"use client"

import * as React from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { FileIcon, TriangleAlertIcon } from "lucide-react"
import { Controller, useForm } from "react-hook-form"
import { toast } from "sonner"

import { FileDropzone } from "@/components/workspace/resources/file-dropzone"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item"
import { Progress, ProgressLabel, ProgressValue } from "@/components/ui/progress"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { api, errorMessage } from "@/lib/client/api"
import { formatFileSize } from "@/lib/client/format"
import {
  checkResourceFile,
  detailsOf,
  editBody,
  emptyDetails,
  RESOURCE_ACCEPT,
  resourceDetailsSchema,
  RESOURCES_KEY,
  SECTIONS,
  titleFromFileName,
  uploadFields,
  type ResourceDetails,
  type SectionFilter,
} from "@/lib/client/resources/resources"
import { uploadResource } from "@/lib/client/resources/upload"
import type { ResourceItem } from "@/lib/types"

/**
 * Upload a file to the resource bank, or (with `item`) edit the details of one that is already
 * there. The file itself cannot be swapped when editing: delete and upload again for that.
 */
export function ResourceFormDialog({
  open,
  onOpenChange,
  item,
  defaultSection,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The resource being edited; leave out to upload a new file. */
  item?: ResourceItem | null
  /** The section tab the person is on, preselected for an upload. */
  defaultSection: SectionFilter
  onSaved: (saved: ResourceItem) => void | Promise<void>
}) {
  const editing = Boolean(item)
  const form = useForm<ResourceDetails>({
    resolver: zodResolver(resourceDetailsSchema),
    defaultValues: item ? detailsOf(item) : emptyDetails(defaultSection),
  })
  const { errors, isSubmitting } = form.formState
  const [file, setFile] = React.useState<File | null>(null)
  const [fileError, setFileError] = React.useState<string | null>(null)
  const [failure, setFailure] = React.useState<string | null>(null)
  const [percent, setPercent] = React.useState<number | null>(null)

  // Start clean each time the dialog opens (for another row, or another upload).
  React.useEffect(() => {
    if (!open) return
    form.reset(item ? detailsOf(item) : emptyDetails(defaultSection))
    setFile(null)
    setFileError(null)
    setFailure(null)
    setPercent(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when it opens
  }, [open, item?.id])

  const chooseFile = (files: File[]) => {
    const chosen = files[0]
    if (!chosen) return
    setFailure(null)
    setFile(chosen)
    setFileError(checkResourceFile(chosen))
    // Suggest a title from the file name, unless the person has typed their own.
    const current = form.getValues("title").trim()
    if (!current || (file && current === titleFromFileName(file.name))) {
      form.setValue("title", titleFromFileName(chosen.name), { shouldValidate: true })
    }
  }

  const submit = form.handleSubmit(async (values) => {
    setFailure(null)
    try {
      let saved: ResourceItem
      if (item) {
        saved = await api<ResourceItem>(`${RESOURCES_KEY}/${item.id}`, { method: "PATCH", json: editBody(values) })
      } else {
        const problem = checkResourceFile(file)
        if (problem || !file) {
          setFileError(problem)
          return
        }
        setPercent(0)
        saved = await uploadResource(file, uploadFields(values), setPercent)
      }
      toast.success(item ? "Details saved" : `Uploaded “${saved.title}”`)
      await onSaved(saved)
      onOpenChange(false)
    } catch (error) {
      const message = errorMessage(error, item ? "Failed to update resource." : "Failed to upload session material.")
      setFailure(message)
      toast.error(message)
    } finally {
      setPercent(null)
    }
  })

  return (
    <Dialog open={open} onOpenChange={(next) => (isSubmitting ? undefined : onOpenChange(next))}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-[calc(100%-2rem)] overflow-y-auto sm:max-w-lg">
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>{editing ? "Edit details" : "Upload a file"}</DialogTitle>
            <DialogDescription>
              {editing
                ? `Change how ${item?.file_name ?? "this file"} is listed. The file itself stays the same.`
                : "Slides, handouts, pictures, audio, video or a ZIP, up to 50 MB. Every signed-in member can open and download it."}
            </DialogDescription>
          </DialogHeader>

          <FieldGroup>
            <Field data-invalid={!!errors.section}>
              <FieldLabel id="resource-section-label">Section</FieldLabel>
              <Controller
                control={form.control}
                name="section"
                render={({ field }) => (
                  <ToggleGroup
                    variant="outline"
                    spacing={0}
                    className="w-full"
                    aria-labelledby="resource-section-label"
                    value={[field.value]}
                    onValueChange={(value) => {
                      // One section is always chosen; pressing the active one again keeps it.
                      const next = value[0]
                      if (next) field.onChange(next)
                    }}
                  >
                    {SECTIONS.map((section) => (
                      <ToggleGroupItem key={section.id} value={section.id} className="flex-1" aria-label={section.fullName}>
                        {section.label}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                )}
              />
              <FieldError errors={[errors.section]} />
            </Field>

            {!editing ? (
              <Field data-invalid={!!fileError}>
                <FieldLabel>File</FieldLabel>
                {file ? (
                  <Item variant="outline" size="sm">
                    <ItemMedia variant="icon">
                      <FileIcon />
                    </ItemMedia>
                    <ItemContent className="min-w-0">
                      <ItemTitle className="w-full">
                        <span className="truncate">{file.name}</span>
                      </ItemTitle>
                      <ItemDescription>{formatFileSize(file.size)}</ItemDescription>
                    </ItemContent>
                  </Item>
                ) : null}
                <FileDropzone
                  accept={RESOURCE_ACCEPT}
                  onFiles={chooseFile}
                  disabled={isSubmitting}
                  inputLabel="File to upload"
                  buttonLabel={file ? "Choose another file" : "Choose file"}
                  title={file ? "Drop another file to swap it" : "Drop a file here, or choose one"}
                  description={file ? undefined : "PPTX, PDF, Keynote, DOCX, pictures, audio, video or ZIP, up to 50 MB"}
                />
                <FieldError>{fileError}</FieldError>
              </Field>
            ) : null}

            <Field data-invalid={!!errors.title}>
              <FieldLabel htmlFor="resource-title">Title</FieldLabel>
              <Input
                id="resource-title"
                placeholder="e.g. Week 3 lighting and exposure slides"
                maxLength={200}
                autoComplete="off"
                aria-invalid={!!errors.title}
                {...form.register("title")}
              />
              <FieldError errors={[errors.title]} />
            </Field>

            <Field data-invalid={!!errors.session_date}>
              <FieldLabel htmlFor="resource-date">Session date</FieldLabel>
              <Input
                id="resource-date"
                type="date"
                className="w-full sm:w-48"
                aria-invalid={!!errors.session_date}
                {...form.register("session_date")}
              />
              <FieldDescription>Optional. The day of the session this file belongs to.</FieldDescription>
              <FieldError errors={[errors.session_date]} />
            </Field>

            <Field data-invalid={!!errors.description}>
              <FieldLabel htmlFor="resource-notes">Notes</FieldLabel>
              <Textarea
                id="resource-notes"
                placeholder="What this covers, in a sentence or two"
                maxLength={2000}
                className="max-h-40"
                aria-invalid={!!errors.description}
                {...form.register("description")}
              />
              <FieldDescription>Optional.</FieldDescription>
              <FieldError errors={[errors.description]} />
            </Field>

            {percent !== null ? (
              <Progress value={percent}>
                <ProgressLabel>{percent >= 99 ? "Saving the file…" : "Uploading…"}</ProgressLabel>
                <ProgressValue />
              </Progress>
            ) : null}

            {failure ? (
              <Alert variant="destructive">
                <TriangleAlertIcon />
                <AlertTitle>{editing ? "The details were not saved" : "The file was not uploaded"}</AlertTitle>
                <AlertDescription>{failure}</AlertDescription>
              </Alert>
            ) : null}
          </FieldGroup>

          <DialogFooter>
            <Button type="button" variant="outline" disabled={isSubmitting} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting || (!editing && (!file || !!fileError))}>
              {isSubmitting ? <Spinner data-icon="inline-start" /> : null}
              {editing ? "Save changes" : "Upload file"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
