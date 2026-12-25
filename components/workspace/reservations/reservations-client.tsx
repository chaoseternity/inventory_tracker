"use client"

import * as React from "react"
import Link from "next/link"
import {
  ArrowRightLeftIcon,
  BanIcon,
  CalendarClockIcon,
  CalendarDaysIcon,
  EllipsisIcon,
  EyeIcon,
  ListIcon,
  PlusIcon,
  SearchIcon,
  SearchXIcon,
  TriangleAlertIcon,
} from "lucide-react"
import useSWR from "swr"
import { toast } from "sonner"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { Card, CardContent, CardFooter } from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { ConfirmDialog } from "@/components/workspace/confirm-dialog"
import { DataTable, type DataTableColumn } from "@/components/workspace/data-table"
import { Page, PageHeader } from "@/components/workspace/page"
import {
  ReservationDetails,
  ReservationStatusBadge,
  ReservedBy,
} from "@/components/workspace/reservations/reservation-details"
import { ReservationFormDialog } from "@/components/workspace/reservations/reservation-form-dialog"
import { errorMessage, fetcher } from "@/lib/client/api"
import { cancelReservation, fulfilReservation, RESERVATIONS_KEY } from "@/lib/client/reservations/api"
import { defaultPeriod, fulfilFailureHint } from "@/lib/client/reservations/availability"
import {
  appDateKey,
  bookedDayKeys,
  buildAgenda,
  calendarDateToDayKey,
  dayKeyToCalendarDate,
  filterReservations,
  formatDayKey,
  reservationSpan,
  type ReservationScope,
  type ReservationStatusFilter,
} from "@/lib/client/reservations/schedule"
import { formatDateTime } from "@/lib/timezone"
import type { Equipment, Reservation } from "@/lib/types"
import { useNow } from "@/lib/use-now"

const STATUS_OPTIONS: { value: ReservationStatusFilter; label: string }[] = [
  { value: "all", label: "Any status" },
  { value: "confirmed", label: "Confirmed" },
  { value: "fulfilled", label: "Checked out" },
  { value: "cancelled", label: "Cancelled" },
]

const reservationId = (reservation: Reservation) => String(reservation.id)

function periodText(reservation: Reservation): string {
  return `${formatDateTime(reservation.start_time)} → ${formatDateTime(reservation.end_time)}`
}

/** "View details", and for a confirmed reservation "Check out" and "Cancel". */
function ReservationMenu({
  reservation,
  canManage,
  busy,
  onOpen,
  onFulfil,
  onCancel,
}: {
  reservation: Reservation
  canManage: boolean
  busy: boolean
  onOpen: (reservation: Reservation) => void
  onFulfil: (reservation: Reservation) => void
  onCancel: (reservation: Reservation) => void
}) {
  const manageable = canManage && reservation.status === "confirmed"
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Actions for the reservation of ${reservation.equipment_name ?? "this item"}`}
          />
        }
      >
        <EllipsisIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        <DropdownMenuGroup>
          <DropdownMenuItem onClick={() => onOpen(reservation)}>
            <EyeIcon />
            View details
          </DropdownMenuItem>
          {manageable ? (
            <DropdownMenuItem disabled={busy} onClick={() => onFulfil(reservation)}>
              <ArrowRightLeftIcon />
              Check out now
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuGroup>
        {manageable ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" disabled={busy} onClick={() => onCancel(reservation)}>
              <BanIcon />
              Cancel reservation…
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function ReservationsClient({
  initialReservations,
  equipment: initialEquipment,
  viewerId,
  viewerName,
  isAdmin,
}: {
  initialReservations: Reservation[]
  equipment: Equipment[]
  viewerId: number
  viewerName: string
  isAdmin: boolean
}) {
  const {
    data: reservations = initialReservations,
    error: loadError,
    isValidating,
    mutate,
  } = useSWR<Reservation[]>(RESERVATIONS_KEY, fetcher, { fallbackData: initialReservations })
  // Item statuses change when a reservation is checked out, so the list is kept fresh too.
  const { data: equipment = initialEquipment, mutate: refreshEquipment } = useSWR<Equipment[]>(
    "/api/equipment",
    fetcher,
    { fallbackData: initialEquipment, revalidateOnFocus: false }
  )

  // Same rule as before: managing and creating reservations is for admins (the page itself is
  // a developer-only preview, so today everyone who sees it may do both).
  const canManage = isAdmin
  const canCreate = isAdmin

  const [search, setSearch] = React.useState("")
  const [status, setStatus] = React.useState<ReservationStatusFilter>("all")
  const [scope, setScope] = React.useState<ReservationScope>("everyone")
  const [view, setView] = React.useState<"agenda" | "list">("agenda")

  // "Today" depends on the clock, so the calendar is drawn after mount (server and browser agree).
  const now = useNow()
  const todayKey = now !== null ? appDateKey(now) : null
  const [pickedDay, setPickedDay] = React.useState<string | null>(null)
  const [month, setMonth] = React.useState<Date | null>(null)
  const selectedDay = pickedDay ?? todayKey

  const [form, setForm] = React.useState<{ open: boolean; key: number; period: { start: string; end: string } }>({
    open: false,
    key: 0,
    period: { start: "", end: "" },
  })
  const [detail, setDetail] = React.useState<{ open: boolean; id: number | null }>({ open: false, id: null })
  const [cancelTarget, setCancelTarget] = React.useState<Reservation | null>(null)
  const [fulfillingId, setFulfillingId] = React.useState<number | null>(null)

  const filtered = React.useMemo(
    () => filterReservations(reservations, { search, status, scope, viewerId }),
    [reservations, search, status, scope, viewerId]
  )
  const filtersActive = search.trim() !== "" || status !== "all" || scope !== "everyone"
  const bookedDates = React.useMemo(() => bookedDayKeys(filtered).map(dayKeyToCalendarDate), [filtered])
  const agenda = React.useMemo(
    () => (selectedDay ? buildAgenda(filtered, selectedDay) : []),
    [filtered, selectedDay]
  )
  const detailReservation = reservations.find((reservation) => reservation.id === detail.id) ?? null

  const clearFilters = () => {
    setSearch("")
    setStatus("all")
    setScope("everyone")
  }

  const openForm = () => {
    void mutate() // check against the newest reservations
    setForm((current) => ({
      open: true,
      key: current.key + 1,
      period: defaultPeriod(Date.now(), selectedDay),
    }))
  }

  const openDetails = (reservation: Reservation) => setDetail({ open: true, id: reservation.id })

  const goToDay = (dayKey: string) => {
    setPickedDay(dayKey)
    setMonth(dayKeyToCalendarDate(dayKey))
  }

  const created = async (reservation: Reservation) => {
    setForm((current) => ({ ...current, open: false }))
    const span = reservationSpan(reservation)
    if (span) goToDay(span.startKey)
    await mutate((current) => [...(current ?? []).filter((r) => r.id !== reservation.id), reservation], {
      revalidate: true,
    })
  }

  const fulfil = async (reservation: Reservation) => {
    setFulfillingId(reservation.id)
    try {
      await fulfilReservation(reservation.id)
      toast.success(`Checked out to ${reservation.reserved_by_name}`, {
        description: `${reservation.equipment_name ?? "The item"} is now on loan, due back ${formatDateTime(reservation.end_time)}.`,
      })
    } catch (e) {
      const message = errorMessage(e)
      toast.error(message, { description: fulfilFailureHint(message) ?? undefined })
    } finally {
      setFulfillingId(null)
      void mutate()
      void refreshEquipment()
    }
  }

  const cancel = async () => {
    if (!cancelTarget) return
    try {
      await cancelReservation(cancelTarget.id)
      toast.success("Reservation cancelled", {
        description: `${cancelTarget.equipment_name ?? "The item"} is free again for ${periodText(cancelTarget)}.`,
      })
      void mutate()
    } catch (e) {
      toast.error(errorMessage(e))
      void mutate()
      throw e
    }
  }

  const columns: DataTableColumn<Reservation>[] = [
    {
      id: "item",
      header: "Item",
      sortValue: (reservation) => reservation.equipment_name ?? "",
      cell: (reservation) => (
        <div className="flex min-w-0 flex-col gap-0.5 whitespace-normal">
          <Link
            href={`/inventory/${reservation.equipment_id}`}
            className="font-medium underline-offset-4 hover:underline"
          >
            {reservation.equipment_name ?? `Item #${reservation.equipment_id}`}
          </Link>
          <span className="text-xs text-muted-foreground">
            {reservation.equipment_serial_number || `#${reservation.equipment_id}`}
          </span>
          <span className="text-xs text-muted-foreground md:hidden">{periodText(reservation)}</span>
        </div>
      ),
    },
    {
      id: "from",
      header: "From",
      className: "hidden md:table-cell",
      sortValue: (reservation) => reservation.start_time,
      cell: (reservation) => formatDateTime(reservation.start_time),
    },
    {
      id: "until",
      header: "Until",
      className: "hidden md:table-cell",
      sortValue: (reservation) => reservation.end_time,
      cell: (reservation) => formatDateTime(reservation.end_time),
    },
    {
      id: "reserved_by",
      header: "Reserved by",
      className: "hidden sm:table-cell",
      sortValue: (reservation) => reservation.reserved_by_name,
      cell: (reservation) => <ReservedBy reservation={reservation} linked={isAdmin} />,
    },
    {
      id: "purpose",
      header: "Purpose",
      className: "hidden lg:table-cell",
      cell: (reservation) => (
        <span className="line-clamp-1 max-w-64 whitespace-normal text-muted-foreground">{reservation.notes || "—"}</span>
      ),
    },
    {
      id: "status",
      header: "Status",
      sortValue: (reservation) => reservation.status,
      cell: (reservation) => <ReservationStatusBadge status={reservation.status} />,
    },
    {
      id: "actions",
      header: <span className="sr-only">Actions</span>,
      align: "right",
      className: "w-10",
      cell: (reservation) => (
        <ReservationMenu
          reservation={reservation}
          canManage={canManage}
          busy={fulfillingId === reservation.id}
          onOpen={openDetails}
          onFulfil={(target) => void fulfil(target)}
          onCancel={setCancelTarget}
        />
      ),
    },
  ]

  const nothingAtAll = reservations.length === 0
  const noMatches = (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SearchXIcon />
        </EmptyMedia>
        <EmptyTitle>No reservation matches</EmptyTitle>
        <EmptyDescription>Nothing fits the search and filters you have set.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" onClick={clearFilters}>
          Clear search and filters
        </Button>
      </EmptyContent>
    </Empty>
  )

  return (
    <Page width="wide">
      <PageHeader
        title="Reservations"
        description="Book equipment ahead of time. While a reservation is confirmed, nobody else can check that item out for a time that overlaps it."
        actions={
          canCreate && !nothingAtAll ? (
            <Button onClick={openForm}>
              <PlusIcon data-icon="inline-start" />
              New reservation
            </Button>
          ) : null
        }
      />

      {loadError ? (
        <Alert variant="destructive">
          <TriangleAlertIcon />
          <AlertTitle>Reservations could not be refreshed</AlertTitle>
          <AlertDescription>{errorMessage(loadError)} What you see may be out of date.</AlertDescription>
        </Alert>
      ) : null}

      {nothingAtAll ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CalendarClockIcon />
            </EmptyMedia>
            <EmptyTitle>No reservations yet</EmptyTitle>
            <EmptyDescription>
              Reserve cameras, lenses and other gear for an upcoming shoot or event, so it is there when you need it.
            </EmptyDescription>
          </EmptyHeader>
          {canCreate ? (
            <EmptyContent>
              <Button onClick={openForm}>
                <PlusIcon data-icon="inline-start" />
                New reservation
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <Tabs value={view} onValueChange={(value) => setView(value as "agenda" | "list")} className="gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <TabsList>
              <TabsTrigger value="agenda" className="px-2.5">
                <CalendarDaysIcon />
                Calendar
              </TabsTrigger>
              <TabsTrigger value="list" className="px-2.5">
                <ListIcon />
                List
              </TabsTrigger>
            </TabsList>
            <InputGroup className="w-full sm:w-64">
              <InputGroupAddon>
                <SearchIcon />
              </InputGroupAddon>
              <InputGroupInput
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search item, person or purpose"
                aria-label="Search reservations"
              />
            </InputGroup>
            <ToggleGroup
              variant="outline"
              spacing={0}
              value={[scope]}
              onValueChange={(value) => {
                const next = value[0] as ReservationScope | undefined
                if (next) setScope(next)
              }}
              aria-label="Whose reservations"
            >
              <ToggleGroupItem value="everyone">Everyone&apos;s</ToggleGroupItem>
              <ToggleGroupItem value="mine">Mine</ToggleGroupItem>
            </ToggleGroup>
            <Select
              value={status}
              onValueChange={(value) => setStatus(value as ReservationStatusFilter)}
              items={STATUS_OPTIONS}
            >
              <SelectTrigger className="w-36" aria-label="Status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {STATUS_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <TabsContent value="agenda">
            <div className="grid items-start gap-6 md:grid-cols-[auto_1fr]">
              <Card className="mx-auto w-fit md:mx-0">
                <CardContent>
                  {selectedDay && todayKey ? (
                    <Calendar
                      mode="single"
                      required
                      selected={dayKeyToCalendarDate(selectedDay)}
                      onSelect={(date: Date) => setPickedDay(calendarDateToDayKey(date))}
                      month={month ?? dayKeyToCalendarDate(selectedDay)}
                      onMonthChange={setMonth}
                      today={dayKeyToCalendarDate(todayKey)}
                      modifiers={{ booked: bookedDates }}
                      modifiersClassNames={{ booked: "[&>button]:font-semibold [&>button]:underline [&>button]:underline-offset-4" }}
                      className="p-0 [--cell-size:--spacing(9)]"
                    />
                  ) : (
                    <Skeleton className="size-64" />
                  )}
                </CardContent>
                <CardFooter className="justify-between gap-3">
                  <span className="text-xs text-muted-foreground">Underlined days have reservations.</span>
                  <Button variant="outline" size="sm" disabled={!todayKey} onClick={() => todayKey && goToDay(todayKey)}>
                    Today
                  </Button>
                </CardFooter>
              </Card>

              <div className="flex min-w-0 flex-col gap-6">
                {!selectedDay ? (
                  <div className="flex flex-col gap-2">
                    <Skeleton className="h-5 w-40" />
                    <Skeleton className="h-16 w-full" />
                    <Skeleton className="h-16 w-full" />
                  </div>
                ) : filtered.length === 0 && filtersActive ? (
                  noMatches
                ) : (
                  agenda.map((day, index) => (
                    <section key={day.dayKey} className="flex flex-col gap-2" aria-label={formatDayKey(day.dayKey)}>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-medium">{formatDayKey(day.dayKey)}</h3>
                        {day.dayKey === todayKey ? <Badge variant="secondary">Today</Badge> : null}
                        {index > 0 ? (
                          <Button variant="link" size="sm" className="h-auto p-0" onClick={() => goToDay(day.dayKey)}>
                            Show this day
                          </Button>
                        ) : null}
                      </div>
                      {day.entries.length === 0 ? (
                        <Empty className="border p-4">
                          <EmptyHeader>
                            <EmptyTitle>Nothing is booked on this day</EmptyTitle>
                            <EmptyDescription>
                              {filtersActive
                                ? "No reservation that fits your search and filters covers it."
                                : "Every item is free of reservations."}
                            </EmptyDescription>
                          </EmptyHeader>
                        </Empty>
                      ) : (
                        <ItemGroup className="gap-2">
                          {day.entries.map(({ reservation, startedEarlier }) => (
                            <Item key={reservation.id} variant="outline">
                              <ItemContent className="min-w-0">
                                <ItemTitle>
                                  <Link
                                    href={`/inventory/${reservation.equipment_id}`}
                                    className="underline-offset-4 hover:underline"
                                  >
                                    {reservation.equipment_name ?? `Item #${reservation.equipment_id}`}
                                  </Link>
                                </ItemTitle>
                                <ItemDescription className="line-clamp-none">
                                  {startedEarlier ? "Continues: " : ""}
                                  {periodText(reservation)}
                                </ItemDescription>
                                <ItemDescription className="line-clamp-none">
                                  For <ReservedBy reservation={reservation} linked={isAdmin} />
                                  {reservation.notes ? ` · ${reservation.notes}` : ""}
                                </ItemDescription>
                              </ItemContent>
                              <ItemActions>
                                <ReservationStatusBadge status={reservation.status} />
                                <ReservationMenu
                                  reservation={reservation}
                                  canManage={canManage}
                                  busy={fulfillingId === reservation.id}
                                  onOpen={openDetails}
                                  onFulfil={(target) => void fulfil(target)}
                                  onCancel={setCancelTarget}
                                />
                              </ItemActions>
                            </Item>
                          ))}
                        </ItemGroup>
                      )}
                    </section>
                  ))
                )}
              </div>
            </div>
          </TabsContent>

          <TabsContent value="list">
            <DataTable
              columns={columns}
              rows={filtered}
              getRowId={reservationId}
              onRowClick={openDetails}
              initialSort={{ columnId: "from", direction: "asc" }}
              noun={["reservation", "reservations"]}
              empty={noMatches}
            />
          </TabsContent>
        </Tabs>
      )}

      <ReservationFormDialog
        key={form.key}
        open={form.open}
        onOpenChange={(open) => setForm((current) => ({ ...current, open }))}
        equipment={equipment}
        reservations={reservations}
        checking={isValidating}
        viewerName={viewerName}
        initialPeriod={form.period}
        onCreated={(reservation) => void created(reservation)}
        onRefresh={() => void mutate()}
      />

      <ReservationDetails
        open={detail.open}
        reservation={detailReservation}
        onOpenChange={(open) => setDetail((current) => ({ ...current, open }))}
        canManage={canManage}
        linkPeople={isAdmin}
        fulfilling={fulfillingId === detailReservation?.id}
        onFulfil={(reservation) => void fulfil(reservation)}
        onCancel={setCancelTarget}
      />

      <ConfirmDialog
        open={cancelTarget !== null}
        onOpenChange={(open) => (open ? undefined : setCancelTarget(null))}
        title="Cancel this reservation?"
        description={
          cancelTarget
            ? `${cancelTarget.equipment_name ?? "This item"} for ${cancelTarget.reserved_by_name}, ${periodText(cancelTarget)}. The period becomes free for others. A cancelled reservation cannot be restored — it would have to be booked again.`
            : undefined
        }
        confirmLabel="Cancel reservation"
        cancelLabel="Keep it"
        destructive
        onConfirm={cancel}
      />
    </Page>
  )
}
