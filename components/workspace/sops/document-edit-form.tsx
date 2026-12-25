"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { zodResolver } from "@hookform/resolvers/zod"
import { InfoIcon } from "lucide-react"
import { Controller, useForm, useWatch } from "react-hook-form"
import { useSWRConfig } from "swr"
import { toast } from "sonner"

import { Page, PageHeader } from "@/components/workspace/page"
import { SopMarkdown } from "@/components/workspace/sops/sop-markdown"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardFooter } from "@/components/ui/card"
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { api, errorMessage } from "@/lib/client/api"
import { pluralize } from "@/lib/client/format"
import { categoryChoices, hasOriginalFile, SOP_LIST_KEY, wordCount } from "@/lib/client/sops/documents"
import { duplicateTitleMessage, editBody, editValuesOf, sopEditSchema, type SopEditValues } from "@/lib/client/sops/edit"
import type { SOPDocument } from "@/lib/types"

/** Correct the title, category or text of a document without touching its stored original file. */
export function DocumentEditForm({
  document: doc,
  otherTitles,
}: {
  document: SOPDocument
  /** Every document's id and title, to warn about a title that is already used. */
  otherTitles: Pick<SOPDocument, "id" | "title">[]
}) {
  const router = useRouter()
  const { mutate } = useSWRConfig()
  const form = useForm<SopEditValues>({ resolver: zodResolver(sopEditSchema), defaultValues: editValuesOf(doc) })
  const { errors, isSubmitting, isDirty } = form.formState
  const content = useWatch({ control: form.control, name: "content" })
  const [failure, setFailure] = React.useState<string | null>(null)
  const categories = categoryChoices(doc.category)
  const back = `/sops/${doc.id}`

  const submit = form.handleSubmit(async (values) => {
    setFailure(null)
    const duplicate = duplicateTitleMessage(otherTitles, values.title, doc.id)
    if (duplicate) {
      form.setError("title", { message: duplicate }, { shouldFocus: true })
      return
    }
    try {
      await api(`${SOP_LIST_KEY}/${doc.id}`, { method: "PUT", json: editBody(values) })
    } catch (error) {
      setFailure(errorMessage(error, "Failed to update SOP document"))
      toast.error(errorMessage(error, "Failed to update SOP document"))
      return
    }
    toast.success("Changes saved")
    await Promise.all([mutate(SOP_LIST_KEY), mutate(`${SOP_LIST_KEY}/${doc.id}`)])
    router.push(back)
    router.refresh()
  })

  return (
    <Page width="narrow">
      <PageHeader title="Edit document" description={doc.title} backHref={back} backLabel="Document" />
      <form onSubmit={submit} noValidate>
        <Card>
          <CardContent>
            <FieldGroup>
              {hasOriginalFile(doc) ? (
                <Alert>
                  <InfoIcon />
                  <AlertTitle>The original file stays as it is</AlertTitle>
                  <AlertDescription>
                    Editing changes the text people read and the assistant uses. {doc.file_name ?? "The stored file"} can
                    still be downloaded unchanged. To swap the file, use “Replace with a new version” on the document
                    page.
                  </AlertDescription>
                </Alert>
              ) : null}
              <Field data-invalid={!!errors.title}>
                <FieldLabel htmlFor="sop-edit-title">Title</FieldLabel>
                <Input id="sop-edit-title" aria-invalid={!!errors.title} autoComplete="off" {...form.register("title")} />
                <FieldError errors={[errors.title]} />
              </Field>
              <Field data-invalid={!!errors.category}>
                <FieldLabel htmlFor="sop-edit-category">Category</FieldLabel>
                <Controller
                  control={form.control}
                  name="category"
                  render={({ field }) => (
                    <Select
                      value={field.value}
                      onValueChange={(value) => field.onChange(String(value))}
                      items={categories.map((c) => ({ value: c, label: c }))}
                    >
                      <SelectTrigger id="sop-edit-category" className="w-full sm:w-60" aria-invalid={!!errors.category}>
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
                  )}
                />
                <FieldError errors={[errors.category]} />
              </Field>
              <Field data-invalid={!!errors.content}>
                <FieldLabel htmlFor="sop-edit-content">Text</FieldLabel>
                <Tabs defaultValue="write">
                  <TabsList>
                    <TabsTrigger value="write">Write</TabsTrigger>
                    <TabsTrigger value="preview">Preview</TabsTrigger>
                  </TabsList>
                  <TabsContent value="write">
                    <Textarea
                      id="sop-edit-content"
                      className="max-h-[60dvh] min-h-60"
                      aria-invalid={!!errors.content}
                      {...form.register("content")}
                    />
                  </TabsContent>
                  <TabsContent value="preview" className="rounded-lg border p-3">
                    <SopMarkdown>{content || "Nothing to preview yet."}</SopMarkdown>
                  </TabsContent>
                </Tabs>
                <FieldDescription>
                  {pluralize(wordCount(content ?? ""), "word")}. Markdown is supported (headings, lists, tables).
                </FieldDescription>
                <FieldError errors={[errors.content]} />
              </Field>
              {failure ? <FieldError>{failure}</FieldError> : null}
            </FieldGroup>
          </CardContent>
          <CardFooter className="justify-end gap-2">
            <Button variant="outline" nativeButton={false} render={<Link href={back} />}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting || !isDirty}>
              {isSubmitting ? <Spinner data-icon="inline-start" /> : null}
              Save changes
            </Button>
          </CardFooter>
        </Card>
      </form>
    </Page>
  )
}
