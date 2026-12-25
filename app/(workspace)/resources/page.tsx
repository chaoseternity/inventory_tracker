import { ResourcesClient } from "@/components/workspace/resources/resources-client"
import { requireViewer } from "@/lib/client/access"
import { getAllResources } from "@/lib/db"

export const metadata = { title: "Resources — Inventory Tracker" }

export default async function ResourcesPage() {
  const viewer = await requireViewer("/resources")
  const resources = await getAllResources()

  return (
    <ResourcesClient
      initialResources={resources}
      role={viewer.role}
      userId={Number.isInteger(viewer.id) && viewer.id > 0 ? viewer.id : null}
      isAdmin={viewer.isAdmin}
    />
  )
}
