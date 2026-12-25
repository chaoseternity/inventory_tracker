import { ScanClient } from "@/components/workspace/scan/scan-client"
import { requireViewer } from "@/lib/client/access"
import { getAllEquipment } from "@/lib/db"

export const metadata = { title: "Scan — Inventory Tracker" }

export default async function ScanPage() {
  const viewer = await requireViewer("/scan")
  const equipment = await getAllEquipment()
  return (
    <ScanClient
      initialEquipment={equipment}
      viewer={{ id: viewer.id, name: viewer.name, role: viewer.role, isAdmin: viewer.isAdmin }}
    />
  )
}
