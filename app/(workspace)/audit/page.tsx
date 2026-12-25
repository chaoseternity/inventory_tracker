import { AuditClient, type AuditCatalogueEntry } from "@/components/workspace/audit/audit-client"
import { requireViewer } from "@/lib/client/access"
import { listAuditSessions } from "@/lib/client/audit/history"
import type { ActiveAudit } from "@/lib/client/audit/tally"
import { getActiveAuditSession, getAllEquipment, getAuditSessionDetails } from "@/lib/db"

export const metadata = { title: "Stock audit — Inventory Tracker" }

export default async function AuditPage() {
  const viewer = await requireViewer("/audit")

  const [active, equipment, sessions] = await Promise.all([
    getActiveAuditSession(),
    getAllEquipment(),
    listAuditSessions(),
  ])
  const details = active ? await getAuditSessionDetails(active.id) : null
  const initialAudit: ActiveAudit | null = active
    ? { session: details?.session ?? active, records: details?.records ?? [] }
    : null

  const catalogue: AuditCatalogueEntry[] = equipment.map((item) => ({
    id: item.id,
    name: item.name,
    serial_number: item.serial_number,
    status: item.status,
    condition: item.condition,
  }))

  return (
    <AuditClient
      initialAudit={initialAudit}
      history={sessions.filter((session) => session.status !== "in_progress")}
      catalogue={catalogue}
      viewerName={viewer.name}
    />
  )
}
