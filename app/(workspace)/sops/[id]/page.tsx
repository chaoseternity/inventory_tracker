import Link from "next/link"
import { FileQuestionIcon } from "lucide-react"

import { Page, PageHeader } from "@/components/workspace/page"
import { DocumentDetail } from "@/components/workspace/sops/document-detail"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { requireViewer } from "@/lib/client/access"
import { getSOPDocumentById } from "@/lib/db"

export const metadata = { title: "SOP — Inventory Tracker" }

export default async function SopDocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireViewer("/sops")
  const { id } = await params
  const docId = Number(id)
  const doc = Number.isInteger(docId) && docId > 0 ? await getSOPDocumentById(docId) : undefined

  if (!doc) {
    return (
      <Page width="narrow">
        <PageHeader title="Document not found" backHref="/sops?tab=documents" backLabel="SOPs" />
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileQuestionIcon />
            </EmptyMedia>
            <EmptyTitle>This document is not in the library</EmptyTitle>
            <EmptyDescription>It may have been deleted or replaced.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button nativeButton={false} render={<Link href="/sops?tab=documents" />}>
              See all documents
            </Button>
          </EmptyContent>
        </Empty>
      </Page>
    )
  }

  return <DocumentDetail initialDocument={doc} isAdmin={viewer.isAdmin} />
}
