"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useSWRConfig } from "swr"
import { toast } from "sonner"
import {
  CalendarDaysIcon,
  CircleAlertIcon,
  EllipsisIcon,
  PencilIcon,
  PlusIcon,
  SquareArrowOutUpRightIcon,
  Trash2Icon,
} from "lucide-react"

import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ConfirmDialog } from "@/components/workspace/confirm-dialog"
import { DataTable, type DataTableColumn } from "@/components/workspace/data-table"
import { EventFormDialog } from "@/components/workspace/events/event-form-dialog"
import { Page, PageHeader } from "@/components/workspace/page"
import { StatusBadge } from "@/components/workspace/status"
import { errorMessage } from "@/lib/client/api"
import { deleteEvent } from "@/lib/client/events/actions"
import { eventKey, useEvents } from "@/lib/client/events/hooks"
import { canCreateEvents, eventPermissions, type EventViewer } from "@/lib/client/events/permissions"
import {
  EVENT_FILTERS,
  EVENT_STATUS_TONE,
  countEventsByFilter,
  crewSummary,
  eventStatusAt,
  eventTotals,
  filterEvents,
  formatEventRange,
  parseEventFilter,
  sortEventsForList,
  type EventFilter,
} from "@/lib/client/events/schedule"
import { pluralize } from "@/lib/client/format"
import { parseDbDate } from "@/lib/timezone"
import type { AppEvent } from "@/lib/types"
import { useNow } from "@/lib/use-now"

export function EventsList({
  initialEvents,
  initialFilter,
  viewer,
}: {
  initialEvents: AppEvent[]
  initialFilter: EventFilter
  viewer: EventViewer
}) {
  const router = useRouter()
  const { mutate: mutateCache } = useSWRConfig()
  const { data, error, mutate } = useEvents(initialEvents)
  const events = React.useMemo(() => data ?? [], [data])
  const now = useNow()

  const [filter, setFilter] = React.useState<EventFilter>(initialFilter)
  const [creating, setCreating] = React.useState(false)
  // The event stays set while its dialog closes, so the dialog does not change under the person.
  const [editing, setEditing] = React.useState<AppEvent | null>(null)
  const [editOpen, setEditOpen] = React.useState(false)
  const [deleting, setDeleting] = React.useState<AppEvent | null>(null)
  const [deleteOpen, setDeleteOpen] = React.useState(false)
  const openEdit = (event: AppEvent) => {
    setEditing(event)
    setEditOpen(true)
  }
  const openDelete = (event: AppEvent) => {
    setDeleting(event)
    setDeleteOpen(true)
  }

  const canCreate = canCreateEvents(viewer.role)
  const counts = React.useMemo(() => countEventsByFilter(events, now), [events, now])
  const rows = React.useMemo(
    () => sortEventsForList(filterEvents(events, filter, now), now),
    [events, filter, now]
  )

  const changeFilter = (value: unknown) => {
    const next = parseEventFilter(String(value))
    setFilter(next)
    // Keep the choice in the address so "Back" from an event returns to the same list.
    const url = new URL(window.location.href)
    if (next === "All") url.searchParams.delete("status")
    else url.searchParams.set("status", next.toLowerCase())
    window.history.replaceState(null, "", url)
  }

  const columns: DataTableColumn<AppEvent>[] = [
    {
      id: "name",
      header: "Event",
      sortValue: (event) => event.name,
      cell: (event) => (
        <div className="flex min-w-0 flex-col gap-0.5">
          <Link href={`/events/${event.id}`} className="truncate font-medium underline-offset-4 hover:underline">
            {event.name}
          </Link>
          <span className="truncate text-xs text-muted-foreground md:hidden">
            {formatEventRange(event.start_time, event.end_time)}
          </span>
          <span className="truncate text-xs text-muted-foreground lg:hidden">{event.location}</span>
        </div>
      ),
      className: "max-w-48 sm:max-w-none",
    },
    {
      id: "when",
      header: "When",
      sortValue: (event) => parseDbDate(event.start_time),
      cell: (event) => formatEventRange(event.start_time, event.end_time),
      className: "hidden md:table-cell",
    },
    {
      id: "where",
      header: "Where",
      sortValue: (event) => event.location,
      cell: (event) => event.location,
      className: "hidden lg:table-cell",
    },
    {
      id: "status",
      header: "Status",
      cell: (event) => {
        const status = eventStatusAt(event, now)
        return <StatusBadge tone={EVENT_STATUS_TONE[status]}>{status}</StatusBadge>
      },
    },
    {
      id: "crew",
      header: "Crew",
      sortValue: (event) => eventTotals(event).crew.total,
      cell: (event) => {
        const { crew } = eventTotals(event)
        return <span className={crew.total === 0 ? "text-muted-foreground" : undefined}>{crewSummary(crew)}</span>
      },
      className: "hidden md:table-cell",
    },
    {
      id: "equipment",
      header: "Equipment",
      sortValue: (event) => eventTotals(event).equipment,
      cell: (event) => {
        const { equipment } = eventTotals(event)
        return equipment === 0 ? (
          <span className="text-muted-foreground">None yet</span>
        ) : (
          pluralize(equipment, "item")
        )
      },
      className: "hidden lg:table-cell",
    },
    {
      id: "actions",
      header: <span className="sr-only">Actions</span>,
      align: "right",
      className: "w-10",
      cell: (event) => {
        const permissions = eventPermissions(event, viewer)
        return (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for ${event.name}`} />}
            >
              <EllipsisIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-44">
              <DropdownMenuGroup>
                <DropdownMenuItem render={<Link href={`/events/${event.id}`} />}>
                  <SquareArrowOutUpRightIcon />
                  Open event
                </DropdownMenuItem>
                {permissions.canEditDetails ? (
                  <DropdownMenuItem onClick={() => openEdit(event)}>
                    <PencilIcon />
                    Edit details
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuGroup>
              {permissions.canDelete ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onClick={() => openDelete(event)}>
                    <Trash2Icon />
                    Delete event
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        )
      },
    },
  ]

  const newEventButton = canCreate ? (
    <Button onClick={() => setCreating(true)}>
      <PlusIcon data-icon="inline-start" />
      New event
    </Button>
  ) : null

  return (
    <Page>
      <PageHeader
        title="Events"
        description="Who is in charge, who is crewing, what equipment is going and whether there is a rehearsal."
        actions={newEventButton}
      />

      {error ? (
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>The list could not be refreshed</AlertTitle>
          <AlertDescription>{errorMessage(error)}</AlertDescription>
          <AlertAction>
            <Button variant="outline" size="xs" onClick={() => void mutate()}>
              Retry
            </Button>
          </AlertAction>
        </Alert>
      ) : null}

      {events.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CalendarDaysIcon />
            </EmptyMedia>
            <EmptyTitle>No events yet</EmptyTitle>
            <EmptyDescription>
              {canCreate
                ? "Create the first event, then add its crew and equipment."
                : "Events appear here once an admin creates them."}
            </EmptyDescription>
          </EmptyHeader>
          {newEventButton ? <EmptyContent>{newEventButton}</EmptyContent> : null}
        </Empty>
      ) : (
        <Tabs value={filter} onValueChange={changeFilter}>
          <TabsList className="w-full sm:w-fit">
            {EVENT_FILTERS.map((value) => (
              <TabsTrigger key={value} value={value}>
                {value}
                <span className="text-xs text-muted-foreground tabular-nums">{counts[value]}</span>
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value={filter}>
            {rows.length === 0 ? (
              <Empty className="border">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <CalendarDaysIcon />
                  </EmptyMedia>
                  <EmptyTitle>No {filter.toLowerCase()} events</EmptyTitle>
                  <EmptyDescription>Nothing is in this state right now.</EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button variant="outline" onClick={() => changeFilter("All")}>
                    Show all events
                  </Button>
                </EmptyContent>
              </Empty>
            ) : (
              <DataTable
                columns={columns}
                rows={rows}
                getRowId={(event) => String(event.id)}
                onRowClick={(event) => router.push(`/events/${event.id}`)}
                noun={["event", "events"]}
              />
            )}
          </TabsContent>
        </Tabs>
      )}

      <EventFormDialog
        open={creating}
        onOpenChange={setCreating}
        onSaved={(created) => {
          setCreating(false)
          void mutate()
          void mutateCache(eventKey(created.id), created, { revalidate: false })
          router.push(`/events/${created.id}`)
        }}
      />

      <EventFormDialog
        open={editOpen && editing !== null}
        onOpenChange={setEditOpen}
        event={editing}
        canRename={editing ? eventPermissions(editing, viewer).canRename : false}
        canAssignOics={editing ? eventPermissions(editing, viewer).canAssignOics : false}
        onSaved={(saved) => {
          setEditOpen(false)
          void mutate()
          void mutateCache(eventKey(saved.id), saved, { revalidate: false })
        }}
      />

      <ConfirmDialog
        open={deleteOpen && deleting !== null}
        onOpenChange={setDeleteOpen}
        title={deleting ? `Delete "${deleting.name}"?` : "Delete this event?"}
        description="The event, its crew list with everyone's answers, and its equipment list are removed. Invitation links stop working. This cannot be undone."
        confirmLabel="Delete event"
        destructive
        onConfirm={async () => {
          if (!deleting) return
          try {
            await deleteEvent(deleting.id)
            toast.success(`"${deleting.name}" deleted`)
            await mutate()
          } catch (cause) {
            toast.error(errorMessage(cause))
            throw cause
          }
        }}
      />
    </Page>
  )
}
