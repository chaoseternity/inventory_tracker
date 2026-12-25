"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  ArchiveIcon,
  ArrowUpRightIcon,
  CalendarDaysIcon,
  CircleAlertIcon,
  EllipsisIcon,
  HandshakeIcon,
  LogInIcon,
  LogOutIcon,
  MapPinIcon,
  PackageSearchIcon,
  PencilIcon,
  QrCodeIcon,
  Trash2Icon,
  type LucideIcon,
} from "lucide-react"
import { toast } from "sonner"
import useSWR, { useSWRConfig } from "swr"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import { ConfirmDialog } from "@/components/workspace/confirm-dialog"
import { CheckoutDialog } from "@/components/workspace/inventory/checkout-dialog"
import { HandoverDialog } from "@/components/workspace/inventory/handover-dialog"
import { DescriptionDialog, ItemFormDialog } from "@/components/workspace/inventory/item-form-dialog"
import { LabelDialog } from "@/components/workspace/inventory/label-dialog"
import { ShelfLocationDialog, shelfLabel } from "@/components/workspace/inventory/location-field"
import { PersonLink } from "@/components/workspace/inventory/person-link"
import { TagBadges } from "@/components/workspace/inventory/tag-picker"
import { Page, PageHeader, PageSection } from "@/components/workspace/page"
import { ConditionBadge, DueBadge, EquipmentStatusBadge, StatusBadge } from "@/components/workspace/status"
import { errorMessage, fetcher } from "@/lib/client/api"
import { dueState, pluralize, relativeTime } from "@/lib/client/format"
import { deleteEquipment, EQUIPMENT_KEY, equipmentKey, returnEquipment } from "@/lib/client/inventory/api"
import { inventoryHref } from "@/lib/client/inventory/filters"
import {
  buildHistory,
  HISTORY_PREVIEW_COUNT,
  isStationLoan,
  itemActionsFor,
  type HistoryEntry,
  type ItemActionId,
} from "@/lib/client/inventory/item"
import { canOpenPath } from "@/lib/client/nav"
import { equipmentLabelCode } from "@/lib/equipment-code"
import { formatDate, formatDateTime, isDateOnly } from "@/lib/timezone"
import type { EquipmentDetail, Role } from "@/lib/types"
import { useNow } from "@/lib/use-now"

export interface ItemPageViewer {
  id: number
  name: string
  email: string
  role: Role
  isAdmin: boolean
  isMember: boolean
}

const ACTIONS: Record<ItemActionId, { label: string; icon: LucideIcon }> = {
  checkout: { label: "Check out", icon: LogOutIcon },
  return: { label: "Return", icon: LogInIcon },
  handover: { label: "Hand over", icon: HandshakeIcon },
  edit: { label: "Edit item", icon: PencilIcon },
  "edit-description": { label: "Edit description", icon: PencilIcon },
  label: { label: "Print label", icon: QrCodeIcon },
  shelf: { label: "Show on shelf", icon: MapPinIcon },
  delete: { label: "Delete", icon: Trash2Icon },
}

const dueText = (value: string) => (isDateOnly(value) ? formatDate(value) : formatDateTime(value))

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-3 gap-2 py-2 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="col-span-2 min-w-0 break-words">{children}</dd>
    </div>
  )
}

/** Shown when the address points at an item that does not exist (or no longer exists). */
export function ItemNotFound() {
  return (
    <Page width="wide">
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <PackageSearchIcon />
          </EmptyMedia>
          <EmptyTitle>Item not found</EmptyTitle>
          <EmptyDescription>It may have been deleted, or the link is wrong.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button nativeButton={false} render={<Link href="/inventory" />}>
            Back to inventory
          </Button>
        </EmptyContent>
      </Empty>
    </Page>
  )
}

export function ItemPage({ initialItem, viewer }: { initialItem: EquipmentDetail; viewer: ItemPageViewer }) {
  const router = useRouter()
  const { mutate: mutateGlobal } = useSWRConfig()
  const {
    data: item = initialItem,
    mutate,
    error: loadError,
  } = useSWR<EquipmentDetail>(equipmentKey(initialItem.id), fetcher, { fallbackData: initialItem })
  const now = useNow()

  const [dialog, setDialog] = React.useState<ItemActionId | null>(null)
  const [notice, setNotice] = React.useState<string | null>(null)
  const [showAllHistory, setShowAllHistory] = React.useState(false)

  const refresh = React.useCallback(async () => {
    await Promise.all([mutate(), mutateGlobal(EQUIPMENT_KEY)])
    router.refresh()
  }, [mutate, mutateGlobal, router])

  const actions = itemActionsFor(item, viewer)
  const loan = item.active_checkout
  const due = loan && now !== null ? dueState(loan.expected_return_at, now) : null
  const history = React.useMemo(() => buildHistory(item, now ?? 0), [item, now])
  const visibleHistory = showAllHistory ? history : history.slice(0, HISTORY_PREVIEW_COUNT)
  const canOpenEvents = canOpenPath("/events", viewer.role)
  const inEvent = item.status === "In Event" || item.status === "In Event (Rehearsal)"
  const shelf = shelfLabel(item.location)

  const doReturn = async () => {
    try {
      await returnEquipment(item.id)
      toast.success(`${item.name} returned`)
      await refresh()
    } catch (error) {
      toast.error(errorMessage(error))
      throw error
    }
  }

  const doDelete = async () => {
    try {
      const result = await deleteEquipment(item.id)
      if (result.retired) {
        // It had history, so the server retired it instead. Stay here and say why it still exists.
        setNotice(result.message ?? "This equipment has usage history, so it was retired instead of deleted.")
        toast.info("Retired instead of deleted")
        await refresh()
        return
      }
      toast.success(`${item.name} deleted`)
      await mutateGlobal(EQUIPMENT_KEY)
      router.push("/inventory")
      router.refresh()
    } catch (error) {
      toast.error(errorMessage(error))
      throw error
    }
  }

  const run = (action: ItemActionId) => setDialog(action)

  const primary = actions.primary ? ACTIONS[actions.primary] : null

  return (
    <Page width="wide">
      <PageHeader
        backHref="/inventory"
        backLabel="Inventory"
        title={item.name}
        actions={
          <>
            {actions.primary && primary ? (
              <Button
                variant={actions.primary === "edit" ? "outline" : "default"}
                onClick={() => run(actions.primary!)}
              >
                <primary.icon data-icon="inline-start" />
                {primary.label}
              </Button>
            ) : null}
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" size="icon" aria-label="More actions" />}>
                <EllipsisIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-48">
                <DropdownMenuGroup>
                  {actions.secondary
                    .filter((action) => action !== "delete")
                    .map((action) => {
                      const { label, icon: Icon } = ACTIONS[action]
                      return (
                        <DropdownMenuItem key={action} onClick={() => run(action)}>
                          <Icon />
                          {label}
                        </DropdownMenuItem>
                      )
                    })}
                </DropdownMenuGroup>
                {actions.secondary.includes("delete") ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuGroup>
                      <DropdownMenuItem variant="destructive" onClick={() => run("delete")}>
                        <Trash2Icon />
                        Delete
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="font-mono">
            {equipmentLabelCode(item)}
          </Badge>
          <EquipmentStatusBadge status={item.status} />
          <ConditionBadge condition={item.condition} />
          {due && due.tone !== "none" ? <DueBadge due={due} /> : null}
        </div>
      </PageHeader>

      {loadError ? (
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>This may be out of date</AlertTitle>
          <AlertDescription>{errorMessage(loadError)}</AlertDescription>
        </Alert>
      ) : null}
      {notice ? (
        <Alert>
          <ArchiveIcon />
          <AlertTitle>Retired, not deleted</AlertTitle>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>
                {loan ? (
                  <>
                    With <PersonLink name={loan.checked_out_by_name} userId={loan.checked_out_by} viewer={viewer} />
                  </>
                ) : inEvent ? (
                  `In use at ${item.active_event_name ?? "an event"}`
                ) : item.status === "Available" ? (
                  "On the shelf"
                ) : (
                  "Not available"
                )}
              </CardTitle>
              <CardDescription>
                {loan
                  ? `Checked out ${formatDateTime(loan.checked_out_at)}${now !== null ? ` (${relativeTime(loan.checked_out_at, now)})` : ""}`
                  : inEvent
                    ? item.status === "In Event (Rehearsal)"
                      ? "Allocated to the event's rehearsal."
                      : "Allocated to an event that is on now."
                    : item.status === "Available"
                      ? viewer.isMember
                        ? "Ready to be checked out."
                        : "Ready to be checked out by a verified member."
                      : "It cannot be checked out until an admin makes it available again."}
              </CardDescription>
            </CardHeader>
            {loan || (inEvent && (item.active_event_location || item.active_event_end_time)) ? (
              <CardContent>
                <dl className="divide-y">
                  {loan ? (
                    <>
                      <Fact label="Due back">
                        {loan.expected_return_at ? (
                          <span className="flex flex-wrap items-center gap-2">
                            {dueText(loan.expected_return_at)}
                            {due ? <DueBadge due={due} /> : null}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">No due date</span>
                        )}
                      </Fact>
                      <Fact label="Purpose">
                        {loan.notes || <span className="text-muted-foreground">Not given</span>}
                      </Fact>
                      {loan.checkout_location ? <Fact label="Taken to">{loan.checkout_location}</Fact> : null}
                      {isStationLoan(loan) ? <Fact label="Checked out at">Barcode station</Fact> : null}
                    </>
                  ) : null}
                  {inEvent ? (
                    <>
                      {item.active_event_location ? <Fact label="Where">{item.active_event_location}</Fact> : null}
                      {item.active_event_end_time ? (
                        <Fact label="Until">{formatDateTime(item.active_event_end_time)}</Fact>
                      ) : null}
                    </>
                  ) : null}
                </dl>
              </CardContent>
            ) : null}
          </Card>

          <PageSection
            title="History"
            description={
              history.length === 0
                ? undefined
                : `${pluralize(history.length, "record")}, most recent return first`
            }
          >
            {history.length === 0 ? (
              <Empty className="border">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <PackageSearchIcon />
                  </EmptyMedia>
                  <EmptyTitle>No history yet</EmptyTitle>
                  <EmptyDescription>Loans and events this item is used for will be listed here.</EmptyDescription>
                </EmptyHeader>
                {actions.primary === "checkout" ? (
                  <EmptyContent>
                    <Button onClick={() => run("checkout")}>
                      <LogOutIcon data-icon="inline-start" />
                      Check out
                    </Button>
                  </EmptyContent>
                ) : null}
              </Empty>
            ) : (
              <ItemGroup className="gap-2">
                {visibleHistory.map((entry) => (
                  <HistoryRow
                    key={entry.id}
                    entry={entry}
                    viewer={viewer}
                    eventHref={canOpenEvents && entry.kind === "event" ? `/events/${entry.event.event_id}` : null}
                  />
                ))}
                {history.length > HISTORY_PREVIEW_COUNT ? (
                  <Button variant="ghost" size="sm" className="self-start" onClick={() => setShowAllHistory((v) => !v)}>
                    {showAllHistory
                      ? `Show the latest ${HISTORY_PREVIEW_COUNT}`
                      : `Show all ${history.length} records`}
                  </Button>
                ) : null}
              </ItemGroup>
            )}
          </PageSection>
        </div>

        <Card className="h-fit">
          <CardHeader>
            <CardTitle>Details</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="divide-y">
              <Fact label="Label code">
                <span className="font-mono">{item.serial_number || "—"}</span>
                {!item.serial_number ? (
                  <span className="block text-muted-foreground">Its label carries {equipmentLabelCode(item)}.</span>
                ) : null}
              </Fact>
              <Fact label="Tags">
                {item.tags.length > 0 ? (
                  <span className="flex flex-wrap gap-1">
                    {item.tags.map((tag) => (
                      <Badge key={tag} variant="secondary" render={<Link href={inventoryHref({ tag })} />}>
                        {tag}
                      </Badge>
                    ))}
                  </span>
                ) : (
                  <TagBadges tags={[]} />
                )}
              </Fact>
              <Fact label="Description">
                {item.description || <span className="text-muted-foreground">None</span>}
              </Fact>
              <Fact label="Home location">
                <span className="flex flex-wrap items-center gap-2">
                  {shelf ?? item.location}
                  <Button variant="outline" size="xs" onClick={() => run("shelf")}>
                    <MapPinIcon data-icon="inline-start" />
                    Show on shelf
                  </Button>
                </span>
              </Fact>
              <Fact label="Condition">
                <ConditionBadge condition={item.condition} />
              </Fact>
              <Fact label="Added">{formatDate(item.created_at)}</Fact>
              <Fact label="Last updated">{formatDateTime(item.updated_at)}</Fact>
            </dl>
          </CardContent>
        </Card>
      </div>

      {/* Dialogs */}
      {viewer.isMember ? (
        <CheckoutDialog
          open={dialog === "checkout"}
          onOpenChange={(open) => setDialog(open ? "checkout" : null)}
          equipment={item}
          viewer={viewer}
          onDone={refresh}
        />
      ) : null}
      <ConfirmDialog
        open={dialog === "return"}
        onOpenChange={(open) => setDialog(open ? "return" : null)}
        title={`Return ${item.name}?`}
        description={
          loan
            ? `This ends the loan to ${loan.checked_out_by_name} and puts the item back in stock.`
            : "This ends the loan and puts the item back in stock."
        }
        confirmLabel="Return"
        onConfirm={doReturn}
      />
      {actions.secondary.includes("handover") || actions.primary === "handover" || dialog === "handover" ? (
        <HandoverDialog
          open={dialog === "handover"}
          onOpenChange={(open) => setDialog(open ? "handover" : null)}
          equipment={item}
          onClaimed={refresh}
        />
      ) : null}
      {viewer.isAdmin ? (
        <ItemFormDialog
          open={dialog === "edit"}
          onOpenChange={(open) => setDialog(open ? "edit" : null)}
          item={item}
          onSaved={() => {
            setNotice(null)
            void refresh()
          }}
        />
      ) : viewer.isMember ? (
        <DescriptionDialog
          open={dialog === "edit-description"}
          onOpenChange={(open) => setDialog(open ? "edit-description" : null)}
          item={item}
          onSaved={() => void refresh()}
        />
      ) : null}
      <LabelDialog
        open={dialog === "label"}
        onOpenChange={(open) => setDialog(open ? "label" : null)}
        equipment={item}
      />
      <ShelfLocationDialog
        open={dialog === "shelf"}
        onOpenChange={(open) => setDialog(open ? "shelf" : null)}
        location={item.location}
        equipmentName={item.name}
      />
      {viewer.isAdmin ? (
        <ConfirmDialog
          open={dialog === "delete"}
          onOpenChange={(open) => setDialog(open ? "delete" : null)}
          title={`Delete ${item.name}?`}
          description="An item that has never been used is removed for good. One with loans, reservations, audits or events in its history is retired instead, so that history is kept."
          confirmLabel="Delete"
          destructive
          onConfirm={doDelete}
        />
      ) : null}
    </Page>
  )
}

function HistoryRow({
  entry,
  viewer,
  eventHref,
}: {
  entry: HistoryEntry
  viewer: ItemPageViewer
  /** Link to the event's page, for people who may open events (the server keeps event details to them). */
  eventHref: string | null
}) {
  if (entry.kind === "checkout") {
    const loan = entry.checkout
    return (
      <Item variant="outline" role="listitem">
        <ItemMedia variant="icon">
          <ArrowUpRightIcon />
        </ItemMedia>
        <ItemContent>
          <ItemTitle>
            <PersonLink name={loan.checked_out_by_name} userId={loan.checked_out_by} viewer={viewer} />
          </ItemTitle>
          <ItemDescription className="line-clamp-none">
            Checked out {formatDateTime(loan.checked_out_at)}
            {loan.returned_at
              ? ` · Returned ${formatDateTime(loan.returned_at)}`
              : loan.expected_return_at
                ? ` · Due ${dueText(loan.expected_return_at)}`
                : " · No due date"}
            {loan.checkout_location ? ` · ${loan.checkout_location}` : ""}
          </ItemDescription>
          {loan.notes ? <ItemDescription className="line-clamp-none">“{loan.notes}”</ItemDescription> : null}
        </ItemContent>
        <ItemActions>
          <StatusBadge tone={entry.finished ? "gray" : "amber"}>{entry.finished ? "Returned" : "On loan"}</StatusBadge>
        </ItemActions>
      </Item>
    )
  }

  const event = entry.event
  return (
    <Item variant="outline" role="listitem">
      <ItemMedia variant="icon">
        <CalendarDaysIcon />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>{event.event_name}</ItemTitle>
        <ItemDescription className="line-clamp-none">
          {formatDateTime(event.start_time)} to {formatDateTime(event.end_time)} · {event.event_location}
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <StatusBadge tone={entry.finished ? "gray" : "blue"}>{event.is_rehearsal ? "Event (rehearsal)" : "Event"}</StatusBadge>
        {eventHref ? (
          <Button variant="outline" size="sm" nativeButton={false} render={<Link href={eventHref} />}>
            View event
          </Button>
        ) : null}
      </ItemActions>
    </Item>
  )
}
