import { EventsList } from "@/components/workspace/events/events-list"
import { requireViewer } from "@/lib/client/access"
import { parseEventFilter } from "@/lib/client/events/schedule"
import { getAllEvents } from "@/lib/db"

export const metadata = { title: "Events — Inventory Tracker" }

export default async function EventsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string | string[] }>
}) {
  const viewer = await requireViewer("/events")
  const [{ status }, events] = await Promise.all([searchParams, getAllEvents()])
  return (
    <EventsList
      initialEvents={events}
      initialFilter={parseEventFilter(typeof status === "string" ? status : null)}
      viewer={{ id: Number.isInteger(viewer.id) ? viewer.id : null, role: viewer.role }}
    />
  )
}
