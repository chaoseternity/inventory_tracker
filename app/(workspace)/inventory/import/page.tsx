import { redirect } from "next/navigation"

import { ImportWizard } from "@/components/workspace/inventory/import-wizard"
import { requireViewer } from "@/lib/client/access"
import { getAllEquipment } from "@/lib/db"

export const metadata = { title: "Import equipment — Inventory Tracker" }

export default async function InventoryImportPage() {
  const viewer = await requireViewer("/inventory/import")
  // Importing changes the whole inventory: admins only, like the upload it replaces.
  if (!viewer.isAdmin) redirect("/inventory")

  return <ImportWizard initialItems={await getAllEquipment()} />
}
