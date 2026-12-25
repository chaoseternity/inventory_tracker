import { TagsManager } from "@/components/workspace/inventory/tags-manager"
import { requireViewer } from "@/lib/client/access"
import { getAllEquipment, getAllTags } from "@/lib/db"

export const metadata = { title: "Tags — Inventory Tracker" }

export default async function TagsPage() {
  await requireViewer("/tags")
  const [tags, equipment] = await Promise.all([getAllTags(), getAllEquipment()])

  return <TagsManager initialTags={tags} initialEquipment={equipment} />
}
