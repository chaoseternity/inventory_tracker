import { StorageMap } from "@/components/workspace/map/storage-map"
import { requireViewer } from "@/lib/client/access"
import { flattenCabinets, itemFromParam } from "@/lib/client/map/model"
import { getStorageMapData } from "@/lib/db"

export const metadata = { title: "Storage map — Inventory Tracker" }

/**
 * The storage map of the new UI: the studio wall with what is kept in each box. `?item=<id>`
 * opens it pointing at that item. The previous screen stays at /dashboard/map.
 */
export default async function StorageMapPage({
  searchParams,
}: {
  searchParams: Promise<{ item?: string | string[] }>
}) {
  const viewer = await requireViewer("/map")
  const [data, params] = await Promise.all([getStorageMapData(), searchParams])
  const items = flattenCabinets(data)

  return (
    <StorageMap mode="view" role={viewer.role} initialItems={items} initialItemId={itemFromParam(params.item, items)?.id ?? null} />
  )
}
