"use client"

import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Progress, ProgressLabel, ProgressValue } from "@/components/ui/progress"
import { AuditStatusBadge } from "@/components/workspace/audit/audit-home"
import { AuditRecords } from "@/components/workspace/audit/audit-records"
import { Page, PageHeader, PageSection } from "@/components/workspace/page"
import { auditContributors, auditDuration, filterCounts, finishReview } from "@/lib/client/audit/tally"
import { pluralize } from "@/lib/client/format"
import { formatDateTime } from "@/lib/timezone"
import type { AuditRecord, AuditSession } from "@/lib/types"

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  )
}

function Tile({ label, value, hint }: { label: string; value: number; hint: string }) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-2xl tabular-nums">{value}</CardTitle>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">{hint}</CardContent>
    </Card>
  )
}

/** The report of a finished or cancelled audit: key facts, the tally, and every item. */
export function AuditReport({
  session,
  records,
  viewerName,
}: {
  session: AuditSession
  /** With the catalogue's current status laid over them. */
  records: AuditRecord[]
  viewerName: string
}) {
  const review = finishReview(records)
  const { counts } = review
  const problems = filterCounts(records).problems
  const contributors = auditContributors(records, viewerName)
  const duration = auditDuration(session)
  const cancelled = session.status === "cancelled"
  const elsewhere = review.accountedFor.length + review.alreadyWrittenOff.length

  return (
    <Page width="wide">
      <PageHeader
        title={session.name}
        description={
          cancelled
            ? "This audit was cancelled before it was finished. What had been counted until then is kept below."
            : "What was and was not counted when this audit was finished."
        }
        backHref="/audit"
        backLabel="Stock audit"
      >
        <div className="flex flex-wrap items-center gap-2">
          <AuditStatusBadge status={session.status} />
        </div>
      </PageHeader>

      <Card>
        <CardContent>
          <dl className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Fact label="Started">{formatDateTime(session.started_at)}</Fact>
            <Fact label="Started by">{session.started_by_name || "—"}</Fact>
            <Fact label="Finished">
              {session.completed_at ? formatDateTime(session.completed_at) : cancelled ? "Not finished" : "—"}
            </Fact>
            <Fact label="Took">{duration ?? "—"}</Fact>
            {session.notes ? (
              <div className="col-span-2 md:col-span-4">
                <Fact label="Notes">{session.notes}</Fact>
              </div>
            ) : null}
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-col gap-3">
          <Progress value={counts.percent} aria-label="Items counted">
            <ProgressLabel>
              {counts.counted} of {pluralize(counts.total, "item")} counted
            </ProgressLabel>
            <ProgressValue />
          </Progress>
          {contributors.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-foreground">Counted by</span>
              {contributors.map((person) => (
                <Badge key={person.name} variant="secondary">
                  {person.name}
                  {person.isCurrent ? " (you)" : ""} · {person.count}
                </Badge>
              ))}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <div className="grid gap-4 sm:grid-cols-3">
        <Tile label="Counted" value={counts.counted} hint="Found in the room and scanned." />
        <Tile
          label="Not counted"
          value={counts.notCounted}
          hint={
            counts.notCounted === 0
              ? "Nothing was left out."
              : `${review.unexplained.length} expected on the shelf, ${elsewhere} on loan, in an event, in repairs, missing or retired — as the catalogue stands now.`
          }
        />
        <Tile
          label="Needs a look"
          value={problems}
          hint="Counted in the room although the catalogue has them on loan, in an event, missing or retired."
        />
      </div>

      <PageSection title="Items" description="The catalogue status shown is today's, not the one at the time of the audit.">
        <AuditRecords
          records={records}
          currentUserName={viewerName}
          running={false}
          defaultFilter={counts.notCounted > 0 ? "not_counted" : "all"}
        />
      </PageSection>
    </Page>
  )
}
