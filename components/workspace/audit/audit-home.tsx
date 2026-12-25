"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ClipboardCheckIcon, PlayIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { DataTable, type DataTableColumn } from "@/components/workspace/data-table"
import { Page, PageHeader, PageSection } from "@/components/workspace/page"
import { StatusBadge } from "@/components/workspace/status"
import { formatDateTime } from "@/lib/timezone"
import type { AuditSession } from "@/lib/types"

const sessionId = (session: AuditSession) => String(session.id)

export function AuditStatusBadge({ status }: { status: AuditSession["status"] }) {
  if (status === "completed") return <StatusBadge tone="green">Finished</StatusBadge>
  if (status === "cancelled") return <StatusBadge tone="gray">Cancelled</StatusBadge>
  return <StatusBadge tone="blue">In progress</StatusBadge>
}

const COLUMNS: DataTableColumn<AuditSession>[] = [
  {
    id: "name",
    header: "Audit",
    sortValue: (session) => session.name,
    cell: (session) => (
      <div className="flex min-w-0 flex-col gap-0.5 whitespace-normal">
        <Link href={`/audit/${session.id}`} className="font-medium underline-offset-4 hover:underline">
          {session.name}
        </Link>
        {session.notes ? <span className="line-clamp-1 text-xs text-muted-foreground">{session.notes}</span> : null}
      </div>
    ),
  },
  {
    id: "status",
    header: "Status",
    sortValue: (session) => session.status,
    cell: (session) => <AuditStatusBadge status={session.status} />,
  },
  {
    id: "started",
    header: "Started",
    className: "hidden sm:table-cell",
    sortValue: (session) => session.started_at,
    cell: (session) => formatDateTime(session.started_at),
  },
  {
    id: "started_by",
    header: "Started by",
    className: "hidden md:table-cell",
    sortValue: (session) => session.started_by_name ?? "",
    cell: (session) => session.started_by_name || "—",
  },
  {
    id: "counted",
    header: "Counted",
    align: "right",
    className: "hidden md:table-cell",
    sortValue: (session) => session.found_count,
    cell: (session) => (
      <span className="tabular-nums">
        {session.found_count} of {session.total_items}
      </span>
    ),
  },
  {
    id: "not_counted",
    header: "Not counted",
    align: "right",
    sortValue: (session) => session.missing_count,
    cell: (session) => <span className="tabular-nums">{session.missing_count}</span>,
  },
]

/** No audit is running: start one, or open the report of a past one. */
export function AuditHome({
  history,
  notice,
  onStart,
}: {
  history: AuditSession[]
  notice?: React.ReactNode
  onStart: () => void
}) {
  const router = useRouter()
  return (
    <Page width="wide">
      <PageHeader
        title="Stock audit"
        description="Count what is physically in the room and see what is missing. Any admin can join a running audit from a phone or a laptop."
        actions={
          history.length > 0 ? (
            <Button onClick={onStart}>
              <PlayIcon data-icon="inline-start" />
              Start audit
            </Button>
          ) : null
        }
      />
      {notice}
      {history.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ClipboardCheckIcon />
            </EmptyMedia>
            <EmptyTitle>No audit has been run yet</EmptyTitle>
            <EmptyDescription>
              Starting an audit takes a snapshot of the catalogue. Scan each item you find, by camera or barcode
              scanner, then finish to get the list of what was not counted.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={onStart}>
              <PlayIcon data-icon="inline-start" />
              Start audit
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <PageSection title="Past audits" description="Open one to see what was and was not counted.">
          <DataTable
            columns={COLUMNS}
            rows={history}
            getRowId={sessionId}
            onRowClick={(session) => router.push(`/audit/${session.id}`)}
            noun={["audit", "audits"]}
            pageSize={10}
          />
        </PageSection>
      )}
    </Page>
  )
}
