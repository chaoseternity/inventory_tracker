"use client"

import * as React from "react"
import Link from "next/link"
import { SearchIcon, SearchXIcon } from "lucide-react"

import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DataTable, type DataTableColumn } from "@/components/workspace/data-table"
import { EquipmentStatusBadge, StatusBadge } from "@/components/workspace/status"
import {
  auditProblem,
  filterAuditRecords,
  filterCounts,
  scanMethodLabel,
  type AuditListFilter,
} from "@/lib/client/audit/tally"
import { formatDateTime, formatTime } from "@/lib/timezone"
import type { AuditRecord } from "@/lib/types"

const FILTERS: { value: AuditListFilter; running: string; finished: string }[] = [
  { value: "not_counted", running: "Not yet counted", finished: "Not counted" },
  { value: "counted", running: "Counted", finished: "Counted" },
  { value: "problems", running: "Needs a look", finished: "Needs a look" },
  { value: "all", running: "All", finished: "All" },
]

const EMPTY_TEXT: Record<AuditListFilter, { title: string; description: string }> = {
  not_counted: { title: "Everything is counted", description: "No item is left to count." },
  counted: { title: "Nothing counted yet", description: "Scan or type the first item to start the count." },
  problems: {
    title: "Nothing needs a look",
    description: "No counted item is recorded as on loan, in an event, missing or retired.",
  },
  all: { title: "No items in this audit", description: "The catalogue was empty when this audit started." },
}

const recordId = (record: AuditRecord) => String(record.id)

/**
 * The item list of an audit, running or finished: tabs for what is left, what is counted and
 * what looks wrong, a search over name and serial number, and the sortable table.
 */
export function AuditRecords({
  records,
  currentUserName,
  running,
  defaultFilter = "not_counted",
}: {
  records: AuditRecord[]
  currentUserName: string
  /** A running audit says "Not yet counted" and shows times only; a report shows full dates. */
  running: boolean
  defaultFilter?: AuditListFilter
}) {
  const [filter, setFilter] = React.useState<AuditListFilter>(defaultFilter)
  const [search, setSearch] = React.useState("")
  const counts = filterCounts(records)
  const rows = filterAuditRecords(records, filter, search)
  const me = currentUserName.toLowerCase()

  const columns: DataTableColumn<AuditRecord>[] = [
    {
      id: "item",
      header: "Item",
      sortValue: (record) => record.equipment_name ?? "",
      cell: (record) => {
        const problem = auditProblem(record)
        return (
          <div className="flex min-w-0 flex-col gap-0.5 whitespace-normal">
            <Link href={`/inventory/${record.equipment_id}`} className="font-medium underline-offset-4 hover:underline">
              {record.equipment_name ?? `Item #${record.equipment_id}`}
            </Link>
            <span className="text-xs text-muted-foreground">
              {record.equipment_serial_number || `Item #${record.equipment_id}`}
              {record.equipment_location ? ` · ${record.equipment_location}` : ""}
            </span>
            {problem ? <span className="text-xs text-muted-foreground">{problem}</span> : null}
          </div>
        )
      },
    },
    {
      id: "result",
      header: "Count",
      sortValue: (record) => record.status,
      cell: (record) =>
        record.status === "exists" ? (
          <StatusBadge tone="green">Counted</StatusBadge>
        ) : (
          <StatusBadge tone={running ? "amber" : "red"}>{running ? "Not yet counted" : "Not counted"}</StatusBadge>
        ),
    },
    {
      id: "catalogue",
      header: running ? "Catalogue says" : "Catalogue says now",
      className: "hidden md:table-cell",
      sortValue: (record) => record.equipment_status ?? "",
      cell: (record) => (record.equipment_status ? <EquipmentStatusBadge status={record.equipment_status} /> : "—"),
    },
    {
      id: "counted_by",
      header: "Counted by",
      className: "hidden sm:table-cell",
      sortValue: (record) => record.scanned_at ?? "",
      cell: (record) =>
        record.status === "exists" ? (
          <div className="flex flex-col gap-0.5">
            <span>
              {record.scanned_by_name || "Admin"}
              {record.scanned_by_name?.toLowerCase() === me ? " (you)" : ""}
            </span>
            <span className="text-xs text-muted-foreground">
              {record.scanned_at ? (running ? formatTime(record.scanned_at) : formatDateTime(record.scanned_at)) : "—"}
              {" · "}
              {scanMethodLabel(record.method)}
            </span>
          </div>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
  ]

  const emptyText = search.trim()
    ? { title: "No item matches", description: `Nothing in this list matches “${search.trim()}”.` }
    : EMPTY_TEXT[filter]

  return (
    <Tabs value={filter} onValueChange={(value) => setFilter(value as AuditListFilter)} className="gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="max-w-full overflow-x-auto">
          <TabsList>
            {FILTERS.map((entry) => (
              <TabsTrigger key={entry.value} value={entry.value} className="px-2.5">
                {running ? entry.running : entry.finished}
                <span className="text-muted-foreground tabular-nums">{counts[entry.value]}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <InputGroup className="w-full sm:w-64">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search name or serial number"
            aria-label="Search items in this audit"
          />
        </InputGroup>
      </div>
      <TabsContent value={filter}>
        <DataTable
          columns={columns}
          rows={rows}
          getRowId={recordId}
          noun={["item", "items"]}
          pageSize={25}
          empty={
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <SearchXIcon />
                </EmptyMedia>
                <EmptyTitle>{emptyText.title}</EmptyTitle>
                <EmptyDescription>{emptyText.description}</EmptyDescription>
              </EmptyHeader>
            </Empty>
          }
        />
      </TabsContent>
    </Tabs>
  )
}
