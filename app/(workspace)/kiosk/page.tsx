import { KioskStation } from "@/components/workspace/kiosk/kiosk-station"
import { requireViewer } from "@/lib/client/access"
import { getAllEquipment, getAllNfcCards } from "@/lib/db"

export const metadata = {
  title: "Check out & return — Inventory Tracker",
  description: "Scan a member barcode, then the items to check out or return",
}

export default async function KioskPage() {
  // Members only: viewers are sent home, as on the old station.
  const viewer = await requireViewer("/kiosk")
  const [equipment, cards] = await Promise.all([getAllEquipment(), getAllNfcCards()])
  const user = viewer.session.user
  return (
    <KioskStation
      initialEquipment={equipment}
      initialCards={cards}
      viewer={{ id: viewer.id, name: viewer.name, isAdmin: viewer.isAdmin }}
      // Same key the old station used, so saved offline actions are shared between the two.
      offlineUserId={String(user.id ?? user.email ?? "")}
    />
  )
}
