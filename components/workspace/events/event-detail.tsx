"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useSWRConfig } from "swr"
import { toast } from "sonner"
import { CalendarX2Icon, CircleAlertIcon, PencilIcon, Trash2Icon } from "lucide-react"

import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ConfirmDialog } from "@/components/workspace/confirm-dialog"
import { EventFormDialog } from "@/components/workspace/events/event-form-dialog"
import { Fact } from "@/components/workspace/events/fact"
import { PeopleChips } from "@/components/workspace/events/person"
import { SectionPanel } from "@/components/workspace/events/section-panel"
import { Page, PageHeader } from "@/components/workspace/page"
import { StatusBadge } from "@/components/workspace/status"
import { ApiError, errorMessage } from "@/lib/client/api"
import { deleteEvent } from "@/lib/client/events/actions"
import { EVENTS_KEY, useEvent } from "@/lib/client/events/hooks"
import { eventPermissions, type EventViewer } from "@/lib/client/events/permissions"
import {
  EVENT_SECTIONS,
  EVENT_STATUS_TONE,
  SECTION_LABELS,
  eventStatusAt,
  formatEventRange,
  isEventSection,
} from "@/lib/client/events/schedule"
import type { AppEvent, EventSection } from "@/lib/types"
import { useNow } from "@/lib/use-now"

/** Shown when the address points at an event that does not exist (or no longer exists). */
export function EventNotFound({ message }: { message?: string }) {
  return (
    <Page width="wide">
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <CalendarX2Icon />
          </EmptyMedia>
          <EmptyTitle>Event not found</EmptyTitle>
          <EmptyDescription>{message ?? "It may have been deleted, or the link is wrong."}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button nativeButton={false} render={<Link href="/events" />}>
            Back to events
          </Button>
        </EmptyContent>
      </Empty>
    </Page>
  )
}

/**
 * The event page: what, when, where and who is in charge, then one tab per section with its
 * crew, equipment and rehearsal options. Replaces the event detail modal and the three
 * section modals of the previous UI.
 */
export function EventDetail({
  eventId,
  initialEvent,
  initialSection,
  viewer,
}: {
  eventId: number
  initialEvent: AppEvent
  initialSection: EventSection
  viewer: EventViewer
}) {
  const router = useRouter()
  const { mutate: mutateCache } = useSWRConfig()
  const { data, error, isLoading, mutate } = useEvent(eventId, initialEvent)
  const now = useNow()
  const [section, setSection] = React.useState<EventSection>(initialSection)
  const [editOpen, setEditOpen] = React.useState(false)
  const [deleteOpen, setDeleteOpen] = React.useState(false)

  const event = data ?? initialEvent
  const gone = error instanceof ApiError && error.status === 404
  if (gone) return <EventNotFound />

  const permissions = eventPermissions(event, viewer)
  const status = eventStatusAt(event, now)

  /** Every change answers with the updated event; show it at once and let the list refetch. */
  const applyEvent = (updated: AppEvent) => {
    void mutate(updated, { revalidate: false })
    void mutateCache(EVENTS_KEY)
  }

  const changeSection = (value: unknown) => {
    if (!isEventSection(value)) return
    setSection(value)
    const url = new URL(window.location.href)
    url.searchParams.set("section", value)
    window.history.replaceState(null, "", url)
  }

  return (
    <Page width="wide">
      <PageHeader
        title={event.name}
        description={event.description || undefined}
        backHref="/events"
        backLabel="Events"
        actions={
          <>
            {permissions.canEditDetails ? (
              <Button variant="outline" onClick={() => setEditOpen(true)}>
                <PencilIcon data-icon="inline-start" />
                Edit
              </Button>
            ) : null}
            {permissions.canDelete ? (
              <Button variant="destructive" onClick={() => setDeleteOpen(true)}>
                <Trash2Icon data-icon="inline-start" />
                Delete
              </Button>
            ) : null}
          </>
        }
      />

      {error ? (
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>This page could not be refreshed</AlertTitle>
          <AlertDescription>{errorMessage(error)}</AlertDescription>
          <AlertAction>
            <Button variant="outline" size="xs" onClick={() => void mutate()}>
              Retry
            </Button>
          </AlertAction>
        </Alert>
      ) : null}

      <Card>
        <CardContent>
          {isLoading && !data ? (
            <Skeleton className="h-16 w-full" />
          ) : (
            <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
              <Fact label="Status">
                <StatusBadge tone={EVENT_STATUS_TONE[status]}>{status}</StatusBadge>
              </Fact>
              <Fact label="When">{formatEventRange(event.start_time, event.end_time)}</Fact>
              <Fact label="Where">{event.location}</Fact>
              <Fact label="Rehearsal">
                {event.has_rehearsal ? (
                  formatEventRange(event.rehearsal_start_time, event.rehearsal_end_time)
                ) : (
                  <span className="text-muted-foreground">No rehearsal</span>
                )}
              </Fact>
              <Fact label="Overall in-charges (OICs)" className="sm:col-span-2 lg:col-span-4">
                <PeopleChips people={event.oics} linked={permissions.isAdmin} empty="None assigned" />
              </Fact>
            </dl>
          )}
        </CardContent>
      </Card>

      <Tabs value={section} onValueChange={changeSection}>
        <TabsList className="w-full sm:w-fit">
          {EVENT_SECTIONS.map((value) => (
            <TabsTrigger key={value} value={value} className="sm:px-3">
              {SECTION_LABELS[value]}
              <span className="text-xs text-muted-foreground tabular-nums">
                {event.section_deployments[value]?.length ?? 0}
              </span>
            </TabsTrigger>
          ))}
        </TabsList>
        {EVENT_SECTIONS.map((value) => (
          <TabsContent key={value} value={value}>
            <SectionPanel
              event={event}
              section={value}
              canManage={permissions.canManageSection[value]}
              linkPeople={permissions.isAdmin}
              onEvent={applyEvent}
            />
          </TabsContent>
        ))}
      </Tabs>

      <EventFormDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        event={event}
        canRename={permissions.canRename}
        canAssignOics={permissions.canAssignOics}
        onSaved={(saved) => {
          setEditOpen(false)
          applyEvent(saved)
        }}
      />

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={`Delete "${event.name}"?`}
        description="The event, its crew list with everyone's answers, and its equipment list are removed. Invitation links stop working. This cannot be undone."
        confirmLabel="Delete event"
        destructive
        onConfirm={async () => {
          try {
            await deleteEvent(event.id)
            toast.success(`"${event.name}" deleted`)
            void mutateCache(EVENTS_KEY)
            router.push("/events")
          } catch (cause) {
            toast.error(errorMessage(cause))
            throw cause
          }
        }}
      />
    </Page>
  )
}
