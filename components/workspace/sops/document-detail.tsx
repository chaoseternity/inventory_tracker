"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import useSWR, { useSWRConfig } from "swr"
import {
  DownloadIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  PencilIcon,
  RefreshCwIcon,
  Trash2Icon,
} from "lucide-react"
import { toast } from "sonner"

import { ConfirmDialog } from "@/components/workspace/confirm-dialog"
import { Page, PageHeader } from "@/components/workspace/page"
import { SopMarkdown } from "@/components/workspace/sops/sop-markdown"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { api, errorMessage, fetcher } from "@/lib/client/api"
import { formatFileSize, pluralize } from "@/lib/client/format"
import { hasOriginalFile, isPdfDocument, originalFileUrl, SOP_LIST_KEY, wordCount } from "@/lib/client/sops/documents"
import { formatDateTime } from "@/lib/timezone"
import type { SOPDocument } from "@/lib/types"

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  )
}

/** One SOP on its own page: the text, the facts about it, and what this person may do with it. */
export function DocumentDetail({ initialDocument, isAdmin }: { initialDocument: SOPDocument; isAdmin: boolean }) {
  const router = useRouter()
  const { mutate } = useSWRConfig()
  const { data } = useSWR<SOPDocument>(`${SOP_LIST_KEY}/${initialDocument.id}`, fetcher, {
    fallbackData: initialDocument,
  })
  const doc = data ?? initialDocument
  const [confirmDelete, setConfirmDelete] = React.useState(false)
  const stored = hasOriginalFile(doc)

  const remove = async () => {
    try {
      await api(`${SOP_LIST_KEY}/${doc.id}`, { method: "DELETE" })
    } catch (error) {
      toast.error(errorMessage(error, "Failed to delete document"))
      throw error
    }
    toast.success(`Deleted “${doc.title}”`)
    void mutate(SOP_LIST_KEY)
    router.push("/sops?tab=documents")
  }

  return (
    <Page width="wide">
      <PageHeader
        title={doc.title}
        backHref="/sops?tab=documents"
        backLabel="SOPs"
        description={`Updated ${formatDateTime(doc.updated_at)}`}
        actions={
          <>
            {stored && isPdfDocument(doc) ? (
              <Button
                variant="outline"
                nativeButton={false}
                render={<a href={originalFileUrl(doc.id)} target="_blank" rel="noopener noreferrer" />}
              >
                <ExternalLinkIcon data-icon="inline-start" />
                View original
              </Button>
            ) : null}
            {stored ? (
              <Button
                variant="outline"
                nativeButton={false}
                render={<a href={originalFileUrl(doc.id, { download: true })} download />}
              >
                <DownloadIcon data-icon="inline-start" />
                Download original
              </Button>
            ) : null}
            {isAdmin ? (
              <>
                <Button variant="outline" nativeButton={false} render={<Link href={`/sops/${doc.id}/edit`} />}>
                  <PencilIcon data-icon="inline-start" />
                  Edit
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger render={<Button variant="outline" size="icon" aria-label="More actions" />}>
                    <EllipsisIcon />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-56">
                    <DropdownMenuGroup>
                      <DropdownMenuItem render={<Link href={`/sops/new?replace=${doc.id}`} />}>
                        <RefreshCwIcon />
                        Replace with a new version
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                    <DropdownMenuSeparator />
                    <DropdownMenuGroup>
                      <DropdownMenuItem variant="destructive" onClick={() => setConfirmDelete(true)}>
                        <Trash2Icon />
                        Delete
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            ) : null}
          </>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <Card className="order-last lg:order-first">
          <CardContent>
            <SopMarkdown>{doc.content}</SopMarkdown>
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader>
            <CardTitle>Details</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
              <Fact label="Category">
                <Badge variant="outline" className="font-normal">
                  {doc.category}
                </Badge>
              </Fact>
              <Fact label="Added by">
                {doc.uploaded_by_name ? (
                  isAdmin && doc.uploaded_by ? (
                    <Link href={`/profile?id=${doc.uploaded_by}`} className="underline underline-offset-4">
                      {doc.uploaded_by_name}
                    </Link>
                  ) : (
                    doc.uploaded_by_name
                  )
                ) : (
                  "—"
                )}
              </Fact>
              <Fact label="Added">{formatDateTime(doc.created_at)}</Fact>
              <Fact label="Updated">{formatDateTime(doc.updated_at)}</Fact>
              <Fact label="Length">{pluralize(wordCount(doc.content), "word")}</Fact>
              <Fact label="Source">{doc.file_name ?? "Written in the app"}</Fact>
              {doc.file_name ? (
                <>
                  <Fact label="File size">{formatFileSize(doc.file_size)}</Fact>
                  <Fact label="Original">{stored ? "Stored, can be downloaded" : "Not stored, text only"}</Fact>
                </>
              ) : null}
            </dl>
          </CardContent>
        </Card>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete “${doc.title}”?`}
        description={
          stored
            ? "The document and its stored original file are removed, and the assistant stops using it. This cannot be undone."
            : "The document is removed and the assistant stops using it. This cannot be undone."
        }
        confirmLabel="Delete document"
        destructive
        onConfirm={remove}
      />
    </Page>
  )
}
