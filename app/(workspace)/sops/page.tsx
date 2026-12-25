import { SopsHome } from "@/components/workspace/sops/sops-home"
import { requireViewer } from "@/lib/client/access"
import { getAllSOPDocuments } from "@/lib/db"

export const metadata = { title: "SOPs & assistant — Inventory Tracker" }

export default async function SopsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>
}) {
  const viewer = await requireViewer("/sops")
  const [{ tab }, documents] = await Promise.all([searchParams, getAllSOPDocuments()])

  return (
    <SopsHome
      initialDocuments={documents}
      initialTab={tab === "documents" ? "documents" : "ask"}
      userName={viewer.name || viewer.email || "there"}
      isAdmin={viewer.isAdmin}
    />
  )
}
