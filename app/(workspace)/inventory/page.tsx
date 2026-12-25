import { Suspense } from "react"

import { InventoryCatalogue } from "@/components/workspace/inventory/inventory-catalogue"
import { requireViewer } from "@/lib/client/access"
import { getAllEquipment } from "@/lib/db"

export const metadata = { title: "Inventory — Inventory Tracker" }

export default async function InventoryPage() {
  const viewer = await requireViewer("/inventory")
  const equipment = await getAllEquipment()

  return (
    // The catalogue reads its filters from the address bar.
    <Suspense fallback={null}>
      <InventoryCatalogue initialItems={equipment} viewer={{ id: viewer.id, isAdmin: viewer.isAdmin }} />
    </Suspense>
  )
}
