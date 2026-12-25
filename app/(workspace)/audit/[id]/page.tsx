import { notFound, redirect } from "next/navigation"

import { AuditReport } from "@/components/workspace/audit/audit-report"
import { requireViewer } from "@/lib/client/access"
import { withCatalogueStatus } from "@/lib/client/audit/tally"
import { getAllEquipment, getAuditSessionDetails } from "@/lib/db"

export const metadata = { title: "Audit report — Inventory Tracker" }

export default async function AuditReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const viewer = await requireViewer(`/audit/${id}`)

  const sessionId = Number(id)
  if (!Number.isInteger(sessionId) || sessionId <= 0) notFound()

  const [details, equipment] = await Promise.all([getAuditSessionDetails(sessionId), getAllEquipment()])
  if (!details) notFound()
  // The audit that is running is counted on /audit, not read as a report.
  if (details.session.status === "in_progress") redirect("/audit")

  return (
    <AuditReport
      session={details.session}
      records={withCatalogueStatus(details.records, equipment)}
      viewerName={viewer.name}
    />
  )
}
