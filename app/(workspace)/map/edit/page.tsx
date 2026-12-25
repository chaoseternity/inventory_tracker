import { StorageMap } from "@/components/workspace/map/storage-map"
import { requireViewer } from "@/lib/client/access"
import { flattenCabinets, itemFromParam } from "@/lib/client/map/model"
import { getStorageMapData } from "@/lib/db"

export const metadata = {
  title: "Arrange the storage map — Inventory Tracker",
  description: "Place equipment in the boxes of the studio wall",
}

/** The map editor of the new UI: drag items between boxes or use "Move to…". */
export default async function StorageMapEditPage({
  searchParams,
}: {
  searchParams: Promise<{ item?: string | string[] }>
}) {
  const viewer = await requireViewer("/map/edit")
  const [data, params] = await Promise.all([getStorageMapData(), searchParams])
  const items = flattenCabinets(data)

  return (
    <StorageMap mode="edit" role={viewer.role} initialItems={items} initialItemId={itemFromParam(params.item, items)?.id ?? null} />
  )
}
