"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import useSWR from "swr"
import { BarcodeIcon, CalendarDaysIcon, ChevronRightIcon, HistoryIcon, PackageIcon } from "lucide-react"

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { DataTable, type DataTableColumn } from "@/components/workspace/data-table"
import { Page, PageHeader, PageSection } from "@/components/workspace/page"
import { EventPeekSheet } from "@/components/workspace/profile/event-peek-sheet"
import { LinkBarcodeDialog } from "@/components/workspace/profile/link-barcode-dialog"
import { LoanList } from "@/components/workspace/profile/loan-list"
import { ConditionBadge, RoleBadge, StatusBadge } from "@/components/workspace/status"
import { fetcher } from "@/lib/client/api"
import { initialsOf, pluralize } from "@/lib/client/format"
import { sortLoansByUrgency } from "@/lib/client/home/attention"
import { providerLabel } from "@/lib/client/people/members"
import { canLinkOwnBarcode } from "@/lib/client/profile/barcode-link"
import { canOpenEventDetails } from "@/lib/client/profile/event-peek"
import { useBarcodeImage } from "@/lib/client/profile/barcode-image"
import {
  applyReturn,
  canHandOver,
  canReturnLoans,
  eventCounts,
  eventStatusTone,
  filterEvents,
  parseEventFilter,
  profileKey,
  rsvpState,
  type EventFilter,
} from "@/lib/client/profile/profile"
import { formatDate, formatDateTime } from "@/lib/timezone"
import type { NFCCard, Role, UserProfileCheckout, UserProfileData, UserProfileEvent } from "@/lib/types"
import { isAdminRole } from "@/lib/utils"
import { useNow } from "@/lib/use-now"

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right break-words">{children}</dd>
    </>
  )
}

function MemberBarcode({ card }: { card: NFCCard }) {
  const image = useBarcodeImage(card.nfc_value)
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="font-mono">{card.nfc_value}</CardTitle>
        <CardDescription>
          <StatusBadge tone="green">Linked and active for checkouts</StatusBadge>
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element -- a generated data: URL
          <img src={image} alt={`Barcode ${card.nfc_value}`} className="h-20 w-full max-w-72 rounded-md border object-contain" />
        ) : null}
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <Fact label="Registered to">{card.member_name}</Fact>
          <Fact label="Added">{formatDate(card.created_at)}</Fact>
          {card.notes ? <Fact label="Notes">{card.notes}</Fact> : null}
        </dl>
      </CardContent>
    </Card>
  )
}

export function ProfileClient({
  initialData,
  viewer,
  isSelf,
  initialNow,
}: {
  initialData: UserProfileData
  viewer: { id: number; name: string; role: Role }
  isSelf: boolean
  initialNow: number
}) {
  const router = useRouter()
  const now = useNow() ?? initialNow
  const key = profileKey(initialData.user.id, isSelf)
  const { data: fresh, mutate } = useSWR<UserProfileData>(key, fetcher, { fallbackData: initialData })
  // The page resolved the effective role (configured developers); keep it over the API's copy.
  const data = React.useMemo<UserProfileData>(
    () => ({ ...(fresh ?? initialData), user: { ...(fresh ?? initialData).user, role: initialData.user.role } }),
    [fresh, initialData]
  )

  const user = data.user
  const viewerIsAdmin = isAdminRole(viewer.role)
  const eventDetails = canOpenEventDetails(viewer.role)
  const loans = React.useMemo(() => sortLoansByUrgency(data.activeEquipment), [data.activeEquipment])

  const [eventFilter, setEventFilter] = React.useState<EventFilter>("all")
  const counts = eventCounts(data.events)
  const events = filterEvents(data.events, eventFilter)
  const [peek, setPeek] = React.useState<UserProfileEvent | null>(null)
  const [peekOpen, setPeekOpen] = React.useState(false)
  const [linkOpen, setLinkOpen] = React.useState(false)

  const onReturned = (loan: UserProfileCheckout) => {
    void mutate((current) => applyReturn(current ?? data, loan.id, new Date().toISOString()), { revalidate: true })
    router.refresh()
  }

  const historyColumns: DataTableColumn<UserProfileCheckout>[] = [
    {
      id: "item",
      header: "Item",
      sortValue: (loan) => loan.equipment_name,
      cell: (loan) => (
        <div className="flex min-w-0 flex-col">
          <Button
            variant="link"
            className="h-auto w-fit max-w-full justify-start p-0 text-foreground"
            nativeButton={false} render={<Link href={`/inventory/${loan.equipment_id}`} />}
          >
            <span className="truncate">{loan.equipment_name}</span>
          </Button>
          {loan.equipment_serial_number ? (
            <span className="font-mono text-xs text-muted-foreground">{loan.equipment_serial_number}</span>
          ) : null}
          {loan.notes ? <span className="text-xs text-muted-foreground lg:hidden">Note: {loan.notes}</span> : null}
        </div>
      ),
    },
    {
      id: "out",
      header: "Checked out",
      sortValue: (loan) => loan.checked_out_at,
      cell: (loan) => formatDateTime(loan.checked_out_at),
      className: "hidden md:table-cell",
    },
    {
      id: "returned",
      header: "Returned",
      sortValue: (loan) => loan.returned_at,
      cell: (loan) => formatDateTime(loan.returned_at),
    },
    {
      id: "condition",
      header: "Condition",
      cell: (loan) => <ConditionBadge condition={loan.equipment_condition} />,
      className: "hidden sm:table-cell",
    },
    {
      id: "notes",
      header: "Note",
      cell: (loan) => loan.notes || "—",
      className: "hidden max-w-64 truncate lg:table-cell",
    },
  ]

  const who = isSelf ? "you" : user.name

  return (
    <Page width="wide">
      <PageHeader
        backHref={!isSelf && viewerIsAdmin ? "/people" : undefined}
        backLabel="People"
        title={
          <span className="flex items-center gap-3">
            <Avatar size="lg">
              {user.image ? <AvatarImage src={user.image} alt="" /> : null}
              <AvatarFallback>{initialsOf(user.name || user.email)}</AvatarFallback>
            </Avatar>
            <span className="truncate">{user.name}</span>
            <RoleBadge role={user.role} />
          </span>
        }
        description={
          <>
            {user.email} · Member since {formatDate(user.created_at)}
            {!isSelf && viewerIsAdmin ? " · You are viewing this profile as an admin." : ""}
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "On loan now", value: data.stats.activePossessionsCount },
          { label: "Total checkouts", value: data.stats.totalCheckoutsCount },
          { label: "Active & upcoming events", value: data.stats.upcomingEventsCount },
          { label: "Completed events", value: data.stats.completedEventsCount },
        ].map((stat) => (
          <Card key={stat.label} size="sm">
            <CardHeader>
              <CardDescription>{stat.label}</CardDescription>
              <CardTitle className="text-2xl tabular-nums">{stat.value}</CardTitle>
            </CardHeader>
          </Card>
        ))}
      </div>

      <PageSection
        title="On loan now"
        description={
          loans.length > 0 ? `${pluralize(loans.length, "item")} currently with ${who}.` : undefined
        }
      >
        {loans.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <PackageIcon />
              </EmptyMedia>
              <EmptyTitle>Nothing on loan</EmptyTitle>
              <EmptyDescription>
                {isSelf ? "You have" : `${user.name} has`} no equipment checked out right now.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <LoanList
            loans={loans}
            now={now}
            canReturn={canReturnLoans(viewer.role, isSelf)}
            canHandOver={(loan) => canHandOver(isSelf, user, loan)}
            onReturned={onReturned}
            onHandedOver={() => {
              void mutate()
              router.refresh()
            }}
          />
        )}
      </PageSection>

      <div className="grid gap-6 md:grid-cols-2">
        <PageSection
          title="Member barcode"
          description="The barcode scanned at the kiosk to check equipment out and back in."
          actions={
            viewerIsAdmin ? (
              <Button variant="outline" size="sm" nativeButton={false} render={<Link href="/people?tab=barcodes" />}>
                Manage barcodes
              </Button>
            ) : null
          }
        >
          {data.nfcCard ? (
            <MemberBarcode card={data.nfcCard} />
          ) : (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <BarcodeIcon />
                </EmptyMedia>
                <EmptyTitle>No member barcode linked</EmptyTitle>
                <EmptyDescription>
                  {isSelf
                    ? canLinkOwnBarcode(viewer.role)
                      ? "Link the barcode on your member card so kiosk loans are recorded under your account."
                      : "Member barcodes are for verified members. Ask an admin to verify your account first."
                    : `${user.name} has no barcode linked to this account. Link one from People, under Member barcodes.`}
                </EmptyDescription>
              </EmptyHeader>
              {isSelf && canLinkOwnBarcode(viewer.role) ? (
                <EmptyContent>
                  <Button onClick={() => setLinkOpen(true)}>
                    <BarcodeIcon data-icon="inline-start" />
                    Link a barcode
                  </Button>
                </EmptyContent>
              ) : null}
            </Empty>
          )}
        </PageSection>

        <PageSection title="Account" description={`How ${isSelf ? "you sign" : `${user.name} signs`} in, and with which role.`}>
          <Card size="sm">
            <CardContent>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <Fact label="User ID">
                  <span className="font-mono">{user.id}</span>
                </Fact>
                <Fact label="Full name">{user.name}</Fact>
                <Fact label="Email">{user.email}</Fact>
                <Fact label="Role">
                  <RoleBadge role={user.role} />
                </Fact>
                <Fact label="Signs in with">{providerLabel(user.provider)}</Fact>
                <Fact label="Member since">{formatDate(user.created_at)}</Fact>
              </dl>
            </CardContent>
          </Card>
        </PageSection>
      </div>

      <PageSection
        title="Events and roles"
        description={`Events ${isSelf ? "you are" : `${user.name} is`} in charge of or deployed to.`}
        actions={
          data.events.length > 0 ? (
            <ToggleGroup
              variant="outline"
              size="sm"
              spacing={0}
              value={[eventFilter]}
              onValueChange={(value) => {
                if (value.length > 0) setEventFilter(parseEventFilter(String(value[value.length - 1])))
              }}
              aria-label="Filter events"
            >
              <ToggleGroupItem value="all">All ({counts.all})</ToggleGroupItem>
              <ToggleGroupItem value="upcoming">Active &amp; upcoming ({counts.upcoming})</ToggleGroupItem>
              <ToggleGroupItem value="past">Completed ({counts.past})</ToggleGroupItem>
            </ToggleGroup>
          ) : null
        }
      >
        {events.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <CalendarDaysIcon />
              </EmptyMedia>
              <EmptyTitle>{data.events.length === 0 ? "No events yet" : "No events match this filter"}</EmptyTitle>
              <EmptyDescription>
                {data.events.length === 0
                  ? `Events appear here once ${who === "you" ? "you are" : `${user.name} is`} put in charge of one or added to its crew.`
                  : "Try another filter."}
              </EmptyDescription>
            </EmptyHeader>
            {data.events.length > 0 ? (
              <EmptyContent>
                <Button variant="outline" onClick={() => setEventFilter("all")}>
                  Show all events
                </Button>
              </EmptyContent>
            ) : null}
          </Empty>
        ) : (
          <ItemGroup className="gap-2">
            {events.map((event) => (
              <Item key={event.event_id} variant="outline" role="listitem">
                <ItemContent className="min-w-0">
                  <ItemTitle className="w-full flex-wrap">
                    <span className="truncate">{event.event_name}</span>
                    <StatusBadge tone={eventStatusTone(event.status)}>{event.status}</StatusBadge>
                  </ItemTitle>
                  <ItemDescription>
                    {formatDateTime(event.start_time)} – {formatDateTime(event.end_time)} · {event.location}
                  </ItemDescription>
                  {event.description ? <ItemDescription className="line-clamp-1">{event.description}</ItemDescription> : null}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {event.roles.map((role, index) => {
                      const rsvp = rsvpState(role)
                      return (
                        <React.Fragment key={index}>
                          <Badge variant={role.type === "deployment" ? "outline" : "secondary"}>{role.label}</Badge>
                          {rsvp ? <StatusBadge tone={rsvp.tone}>{rsvp.label}</StatusBadge> : null}
                        </React.Fragment>
                      )
                    })}
                  </div>
                </ItemContent>
                {eventDetails ? (
                  <ItemActions>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Details of ${event.event_name}`}
                      onClick={() => {
                        setPeek(event)
                        setPeekOpen(true)
                      }}
                    >
                      Details
                      <ChevronRightIcon data-icon="inline-end" />
                    </Button>
                  </ItemActions>
                ) : null}
              </Item>
            ))}
          </ItemGroup>
        )}
      </PageSection>

      <PageSection title="History" description={`Equipment ${isSelf ? "you have" : `${user.name} has`} borrowed and returned.`}>
        <DataTable
          columns={historyColumns}
          rows={data.pastEquipment}
          getRowId={(loan) => String(loan.id)}
          onRowClick={(loan) => router.push(`/inventory/${loan.equipment_id}`)}
          noun={["loan", "loans"]}
          pageSize={10}
          empty={
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <HistoryIcon />
                </EmptyMedia>
                <EmptyTitle>No past loans</EmptyTitle>
                <EmptyDescription>Returned equipment is listed here.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          }
        />
      </PageSection>

      <EventPeekSheet
        open={peekOpen}
        eventId={peek?.event_id ?? null}
        fallbackTitle={peek?.event_name}
        linkPeople={viewerIsAdmin}
        onClose={() => setPeekOpen(false)}
      />

      {isSelf ? (
        <LinkBarcodeDialog
          open={linkOpen}
          onOpenChange={setLinkOpen}
          self={{ id: viewer.id, name: viewer.name || user.name }}
          onLinked={() => {
            void mutate()
            router.refresh()
          }}
        />
      ) : null}
    </Page>
  )
}

/** Shown while the profile route loads. */
export function ProfileSkeleton() {
  return (
    <Page width="wide">
      <div className="flex items-center gap-3">
        <Skeleton className="size-10 rounded-full" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-64" />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} className="h-20" />
        ))}
      </div>
      <Skeleton className="h-32" />
      <Skeleton className="h-48" />
    </Page>
  )
}
