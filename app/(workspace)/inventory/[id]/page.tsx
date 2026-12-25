import { ItemNotFound, ItemPage } from "@/components/workspace/inventory/item-page"
import { requireViewer } from "@/lib/client/access"
import { getEquipmentById } from "@/lib/db"

export const metadata = { title: "Item — Inventory Tracker" }

export default async function InventoryItemPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireViewer("/inventory")
  const { id } = await params
  const itemId = /^\d{1,15}$/.test(id) ? Number(id) : NaN
  const item = Number.isInteger(itemId) && itemId > 0 ? await getEquipmentById(itemId) : undefined
  if (!item) return <ItemNotFound />

  return (
    <ItemPage
      initialItem={item}
      viewer={{
        id: viewer.id,
        name: viewer.name,
        email: viewer.email,
        role: viewer.role,
        isAdmin: viewer.isAdmin,
        isMember: viewer.isMember,
      }}
    />
  )
}
