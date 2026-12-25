import { redirect } from "next/navigation"

import { DocumentEditForm } from "@/components/workspace/sops/document-edit-form"
import { requireViewer } from "@/lib/client/access"
import { getAllSOPDocuments } from "@/lib/db"

export const metadata = { title: "Edit SOP — Inventory Tracker" }

export default async function SopEditPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireViewer("/sops")
  const { id } = await params
  const docId = Number(id)
  // Only admins may change documents (same rule as PUT /api/sop/[id]).
  const documentPath = Number.isInteger(docId) && docId > 0 ? `/sops/${docId}` : "/sops"
  if (!viewer.isAdmin) redirect(documentPath)

  const documents = await getAllSOPDocuments()
  const doc = documents.find((d) => d.id === docId)
  if (!doc) redirect(documentPath)

  return <DocumentEditForm document={doc} otherTitles={documents.map((d) => ({ id: d.id, title: d.title }))} />
}
