import { EventDetail, EventNotFound } from "@/components/workspace/events/event-detail"
import { requireViewer } from "@/lib/client/access"
import { initialSectionFor, type EventViewer } from "@/lib/client/events/permissions"
import { getEventById } from "@/lib/db"

export const metadata = { title: "Event — Inventory Tracker" }

export default async function EventPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ section?: string | string[] }>
}) {
  const viewer = await requireViewer("/events")
  const [{ id }, { section }] = await Promise.all([params, searchParams])
  const eventId = /^\d{1,15}$/.test(id) ? Number(id) : NaN
  const event = Number.isInteger(eventId) && eventId > 0 ? await getEventById(eventId) : undefined
  if (!event) return <EventNotFound />

  const eventViewer: EventViewer = { id: Number.isInteger(viewer.id) ? viewer.id : null, role: viewer.role }
  return (
    <EventDetail
      eventId={event.id}
      initialEvent={event}
      initialSection={initialSectionFor(event, eventViewer, typeof section === "string" ? section : null)}
      viewer={eventViewer}
    />
  )
}
