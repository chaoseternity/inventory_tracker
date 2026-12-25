import { redirect } from "next/navigation"

import { NewDocument } from "@/components/workspace/sops/new-document"
import { requireViewer } from "@/lib/client/access"
import { getAllSOPDocuments } from "@/lib/db"

export const metadata = { title: "Add SOP documents — Inventory Tracker" }

export default async function NewSopPage({
  searchParams,
}: {
  searchParams: Promise<{ replace?: string | string[] }>
}) {
  const viewer = await requireViewer("/sops")
  // Only admins may add or replace documents (same rule as POST /api/sop).
  if (!viewer.isAdmin) redirect("/sops")

  const [{ replace }, documents] = await Promise.all([searchParams, getAllSOPDocuments()])
  const wanted = typeof replace === "string" && /^[1-9]\d{0,15}$/.test(replace) ? Number(replace) : null
  const replaceId = wanted !== null && documents.some((doc) => doc.id === wanted) ? wanted : null

  return <NewDocument initialDocuments={documents} replaceId={replaceId} />
}
