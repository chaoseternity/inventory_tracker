import { ReservationsClient } from "@/components/workspace/reservations/reservations-client"
import { requireViewer } from "@/lib/client/access"
import { getAllEquipment, getReservations } from "@/lib/db"

export const metadata = { title: "Reservations — Inventory Tracker" }

export default async function ReservationsPage() {
  // Developer-only preview, as before (lib/client/nav.ts decides who may open the page).
  const viewer = await requireViewer("/reservations")

  const [equipment, reservations] = await Promise.all([getAllEquipment(), getReservations()])

  return (
    <ReservationsClient
      initialReservations={reservations}
      equipment={equipment}
      viewerId={viewer.id}
      viewerName={viewer.name}
      isAdmin={viewer.isAdmin}
    />
  )
}
