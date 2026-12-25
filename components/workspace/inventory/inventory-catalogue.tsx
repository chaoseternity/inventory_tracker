"use client"

import * as React from "react"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import {
  BarcodeIcon,
  BellRingIcon,
  CircleAlertIcon,
  DownloadIcon,
  FileSpreadsheetIcon,
  PackageIcon,
  PlusIcon,
  SearchXIcon,
  UploadIcon,
} from "lucide-react"
import { toast } from "sonner"
import useSWR from "swr"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Spinner } from "@/components/ui/spinner"
import { Item, ItemContent, ItemDescription, ItemFooter, ItemHeader, ItemTitle } from "@/components/ui/item"
import { DataTable, type DataTableColumn } from "@/components/workspace/data-table"
import { InventoryFilters } from "@/components/workspace/inventory/inventory-filters"
import { ItemFormDialog } from "@/components/workspace/inventory/item-form-dialog"
import { PersonLink } from "@/components/workspace/inventory/person-link"
import { TagBadges } from "@/components/workspace/inventory/tag-picker"
import { Page, PageHeader } from "@/components/workspace/page"
import { ConditionBadge, DueBadge, EquipmentStatusBadge } from "@/components/workspace/status"
import { errorMessage, fetcher } from "@/lib/client/api"
import { dueState, pluralize } from "@/lib/client/format"
import { EQUIPMENT_KEY, sendReturnReminders, type ReminderRunResult } from "@/lib/client/inventory/api"
import {
  activeFilterCount,
  clearFilters,
  countOverdue,
  currentWhereabouts,
  filterEquipment,
  hasAnyFilter,
  inventoryHref,
  locationOptions,
  parseInventoryQuery,
  serializeInventoryQuery,
  sortEquipment,
  tagOptions,
  type InventoryQuery,
} from "@/lib/client/inventory/filters"
import { downloadBarcodeZip, downloadSpreadsheet } from "@/lib/client/inventory/labels"
import { equipmentLabelCode } from "@/lib/equipment-code"
import type { Equipment } from "@/lib/types"
import { useNow } from "@/lib/use-now"

export interface CatalogueViewer {
  id: number
  isAdmin: boolean
}

const CARDS_PER_PAGE = 60

export function InventoryCatalogue({ initialItems, viewer }: { initialItems: Equipment[]; viewer: CatalogueViewer }) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const now = useNow()
  const {
    data: items = initialItems,
    mutate,
    error: loadError,
  } = useSWR<Equipment[]>(EQUIPMENT_KEY, fetcher, { fallbackData: initialItems })

  // The address bar is the state: filters survive reload, Back and sharing a link.
  const query = React.useMemo(() => parseInventoryQuery(searchParams), [searchParams])
  const [search, setSearch] = React.useState(query.q)
  const lastWrittenSearch = React.useRef(query.q.trim())

  const writeQuery = React.useCallback(
    (next: InventoryQuery) => {
      const qs = serializeInventoryQuery(next)
      // Same page, new query: no navigation and no round trip to the server.
      window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname)
    },
    [pathname]
  )
  const change = (patch: Partial<InventoryQuery>) => writeQuery({ ...query, q: search, ...patch })
  const changeSearch = (value: string) => {
    setSearch(value)
    lastWrittenSearch.current = value.trim()
    writeQuery({ ...query, q: value })
  }
  // Back / Forward or a link changed the search from outside the box.
  React.useEffect(() => {
    if (query.q.trim() !== lastWrittenSearch.current) {
      lastWrittenSearch.current = query.q.trim()
      setSearch(query.q)
    }
  }, [query.q])

  const effective = React.useMemo(() => ({ ...query, q: search }), [query, search])
  const shown = React.useMemo(
    () => sortEquipment(filterEquipment(items, effective, now), effective.sort),
    [items, effective, now]
  )
  const tags = React.useMemo(() => tagOptions(items), [items])
  const locations = React.useMemo(() => locationOptions(items), [items])
  const overdue = countOverdue(items, now)
  const onLoan = items.filter((item) => item.status === "Checked Out").length
  const filtered = hasAnyFilter(effective)
  const moreCount = Number(!!query.condition) + Number(!!query.location) + Number(query.idParts.length > 0)

  const [addOpen, setAddOpen] = React.useState(false)
  const [busy, setBusy] = React.useState<"spreadsheet" | "barcodes" | "reminders" | null>(null)
  const [reminders, setReminders] = React.useState<ReminderRunResult | null>(null)
  const [cardLimit, setCardLimit] = React.useState(CARDS_PER_PAGE)

  const refresh = async () => {
    await mutate()
    router.refresh()
  }

  const exportSpreadsheet = async () => {
    setBusy("spreadsheet")
    try {
      await downloadSpreadsheet(items)
      toast.success(`Exported ${pluralize(items.length, "item")}`)
    } catch {
      toast.error("The spreadsheet could not be made. Try again.")
    } finally {
      setBusy(null)
    }
  }
  const exportBarcodes = async () => {
    setBusy("barcodes")
    const progress = toast.loading(`Making ${pluralize(items.length, "barcode")}…`)
    try {
      await downloadBarcodeZip(items)
      toast.success("Barcodes downloaded", { id: progress })
    } catch {
      toast.error("The barcodes could not be made. Try again.", { id: progress })
    } finally {
      setBusy(null)
    }
  }
  const runReminders = async () => {
    setBusy("reminders")
    const progress = toast.loading("Checking loans and sending reminders…")
    try {
      setReminders(await sendReturnReminders())
      toast.dismiss(progress)
    } catch (error) {
      toast.error(errorMessage(error), { id: progress })
    } finally {
      setBusy(null)
    }
  }

  const columns = React.useMemo<DataTableColumn<Equipment>[]>(
    () => [
      {
        id: "name",
        header: "Name",
        cell: (item) => (
          <div className="flex min-w-0 flex-col">
            <Link href={`/inventory/${item.id}`} className="truncate font-medium underline-offset-4 hover:underline">
              {item.name}
            </Link>
            <span className="truncate font-mono text-xs text-muted-foreground md:hidden">{equipmentLabelCode(item)}</span>
          </div>
        ),
        className: "max-w-48 sm:max-w-72",
      },
      {
        id: "code",
        header: "Label code",
        cell: (item) => <span className="font-mono text-xs">{item.serial_number || "—"}</span>,
        className: "hidden md:table-cell",
      },
      {
        id: "status",
        header: "Status",
        cell: (item) => <EquipmentStatusBadge status={item.status} />,
      },
      {
        id: "with",
        header: "With",
        cell: (item) => {
          if (item.status === "Checked Out" && item.checked_out_by_name) {
            const due = now !== null && item.expected_return_at ? dueState(item.expected_return_at, now) : null
            return (
              <span className="flex flex-wrap items-center gap-2">
                <PersonLink name={item.checked_out_by_name} userId={item.checked_out_by} viewer={viewer} />
                {due ? <DueBadge due={due} /> : null}
              </span>
            )
          }
          if (item.active_event_name) return <span className="text-muted-foreground">{item.active_event_name}</span>
          return <span className="text-muted-foreground">—</span>
        },
        className: "hidden lg:table-cell",
      },
      {
        id: "location",
        header: "Where it is",
        cell: (item) => <span className="block max-w-56 truncate">{currentWhereabouts(item)}</span>,
        className: "hidden md:table-cell",
      },
      {
        id: "condition",
        header: "Condition",
        cell: (item) => <ConditionBadge condition={item.condition} />,
        className: "hidden xl:table-cell",
      },
      {
        id: "tags",
        header: "Tags",
        cell: (item) => <TagBadges tags={item.tags} empty="—" />,
        className: "hidden xl:table-cell",
      },
    ],
    [now, viewer]
  )

  const noMatches = (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SearchXIcon />
        </EmptyMedia>
        <EmptyTitle>Nothing matches</EmptyTitle>
        <EmptyDescription>No equipment fits this search and these filters.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button
          variant="outline"
          onClick={() => {
            setSearch("")
            lastWrittenSearch.current = ""
            writeQuery(clearFilters(query))
          }}
        >
          Clear search and filters
        </Button>
      </EmptyContent>
    </Empty>
  )

  return (
    <Page>
      <PageHeader
        title="Inventory"
        description={
          <>
            {pluralize(items.length, "item")} · {onLoan} checked out
            {overdue > 0 ? (
              <>
                {" · "}
                <Link href={inventoryHref({ status: "overdue" })} className="underline underline-offset-4">
                  {overdue} overdue
                </Link>
              </>
            ) : null}
          </>
        }
        actions={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" disabled={busy === "spreadsheet" || busy === "barcodes"} />}>
                {busy === "spreadsheet" || busy === "barcodes" ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <DownloadIcon data-icon="inline-start" />
                )}
                Export
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-60">
                <DropdownMenuGroup>
                  <DropdownMenuItem disabled={items.length === 0} onClick={exportSpreadsheet}>
                    <FileSpreadsheetIcon />
                    Spreadsheet (.xlsx)
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={items.length === 0} onClick={exportBarcodes}>
                    <BarcodeIcon />
                    All barcodes (.zip)
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            {viewer.isAdmin ? (
              <Button variant="outline" disabled={busy === "reminders"} onClick={runReminders}>
                {busy === "reminders" ? <Spinner data-icon="inline-start" /> : <BellRingIcon data-icon="inline-start" />}
                Send reminders
                {overdue > 0 ? <Badge variant="destructive">{overdue}</Badge> : null}
              </Button>
            ) : null}
            {viewer.isAdmin ? (
              <>
                <Button variant="outline" nativeButton={false} render={<Link href="/inventory/import" />}>
                  <UploadIcon data-icon="inline-start" />
                  Import
                </Button>
                <Button onClick={() => setAddOpen(true)}>
                  <PlusIcon data-icon="inline-start" />
                  Add item
                </Button>
              </>
            ) : null}
          </>
        }
      />

      {loadError ? (
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>This list may be out of date</AlertTitle>
          <AlertDescription>{errorMessage(loadError)}</AlertDescription>
        </Alert>
      ) : null}

      {items.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <PackageIcon />
            </EmptyMedia>
            <EmptyTitle>No equipment yet</EmptyTitle>
            <EmptyDescription>
              {viewer.isAdmin
                ? "Add the first item, or import a spreadsheet to add many at once."
                : "An admin has not added any equipment yet."}
            </EmptyDescription>
          </EmptyHeader>
          {viewer.isAdmin ? (
            <EmptyContent>
              <Button onClick={() => setAddOpen(true)}>
                <PlusIcon data-icon="inline-start" />
                Add item
              </Button>
              <Button variant="link" nativeButton={false} render={<Link href="/inventory/import" />}>
                Import a spreadsheet
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <div className="flex flex-col gap-3">
          <InventoryFilters
            query={query}
            search={search}
            onSearchChange={changeSearch}
            onChange={(patch) => {
              setCardLimit(CARDS_PER_PAGE)
              change(patch)
            }}
            tags={tags}
            locations={locations}
            codeSource={items}
            moreCount={moreCount}
          />
          <div className="flex min-h-7 flex-wrap items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
            <span>
              {filtered ? `${shown.length} of ${pluralize(items.length, "item")}` : pluralize(items.length, "item")}
            </span>
            {filtered ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSearch("")
                  lastWrittenSearch.current = ""
                  writeQuery(clearFilters(query))
                }}
              >
                Clear{activeFilterCount(effective) > 0 ? " filters" : " search"}
              </Button>
            ) : null}
          </div>

          {query.view === "table" ? (
            <DataTable
              // A different filter or sort starts again from the first page.
              key={serializeInventoryQuery({ ...effective, view: "table" })}
              columns={columns}
              rows={shown}
              getRowId={(item) => String(item.id)}
              onRowClick={(item) => router.push(`/inventory/${item.id}`)}
              empty={noMatches}
              noun={["item", "items"]}
            />
          ) : shown.length === 0 ? (
            <div className="rounded-lg border">{noMatches}</div>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                {shown.slice(0, cardLimit).map((item) => (
                  <EquipmentCard key={item.id} item={item} now={now} />
                ))}
              </div>
              {shown.length > cardLimit ? (
                <Button variant="outline" className="self-center" onClick={() => setCardLimit((n) => n + CARDS_PER_PAGE)}>
                  Show {Math.min(CARDS_PER_PAGE, shown.length - cardLimit)} more
                </Button>
              ) : null}
            </>
          )}
        </div>
      )}

      {viewer.isAdmin ? (
        <ItemFormDialog
          open={addOpen}
          onOpenChange={setAddOpen}
          onSaved={(saved) => {
            void refresh()
            toast.success(`Added ${saved.name}`, {
              action: { label: "Open", onClick: () => router.push(`/inventory/${saved.id}`) },
            })
          }}
        />
      ) : null}

      <Dialog open={reminders !== null} onOpenChange={(open) => (open ? undefined : setReminders(null))}>
        <DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {reminders && reminders.sent > 0
                ? `${pluralize(reminders.sent, "reminder")} sent`
                : "No reminders were sent"}
            </DialogTitle>
            <DialogDescription>
              Borrowers whose loans are due soon or overdue get an email, at most once a day for each loan.
            </DialogDescription>
          </DialogHeader>
          {reminders ? (
            <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted-foreground">Loans checked</dt>
              <dd className="text-right tabular-nums">{reminders.totalChecked}</dd>
              <dt className="text-muted-foreground">Reminders sent</dt>
              <dd className="text-right tabular-nums">{reminders.sent}</dd>
              <dt className="text-muted-foreground">Skipped (already reminded or not due)</dt>
              <dd className="text-right tabular-nums">{reminders.skipped}</dd>
              {reminders.errors > 0 ? (
                <>
                  <dt className="text-destructive">Could not be sent</dt>
                  <dd className="text-right text-destructive tabular-nums">{reminders.errors}</dd>
                </>
              ) : null}
            </dl>
          ) : null}
          <DialogFooter showCloseButton />
        </DialogContent>
      </Dialog>
    </Page>
  )
}

/** One item as a card. The whole card is one link, so it works with keyboard and touch alike. */
function EquipmentCard({ item, now }: { item: Equipment; now: number | null }) {
  const onLoan = item.status === "Checked Out"
  const due = onLoan && now !== null && item.expected_return_at ? dueState(item.expected_return_at, now) : null
  return (
    <Item variant="outline" className="items-start" render={<Link href={`/inventory/${item.id}`} />}>
      <ItemHeader className="items-start">
        <ItemTitle className="line-clamp-2">{item.name}</ItemTitle>
        <EquipmentStatusBadge status={item.status} />
      </ItemHeader>
      <ItemContent>
        <ItemDescription>
          <span className="font-mono text-xs">{item.serial_number || "No label code"}</span> · {item.condition}
        </ItemDescription>
        <ItemDescription>
          {onLoan && item.checked_out_by_name && !item.checkout_location
            ? `With ${item.checked_out_by_name}`
            : onLoan && item.checked_out_by_name
              ? `${item.checkout_location} · with ${item.checked_out_by_name}`
              : currentWhereabouts(item)}
        </ItemDescription>
        {item.active_event_name && !onLoan ? (
          <ItemDescription>
            In use at {item.active_event_name}
          </ItemDescription>
        ) : null}
      </ItemContent>
      {item.tags.length > 0 || due ? (
        <ItemFooter className="flex-wrap justify-start">
          {due ? <DueBadge due={due} /> : null}
          {item.tags.map((tag) => (
            <Badge key={tag} variant="secondary">
              {tag}
            </Badge>
          ))}
        </ItemFooter>
      ) : null}
    </Item>
  )
}
