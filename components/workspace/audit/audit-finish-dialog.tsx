"use client"

import * as React from "react"
import { TriangleAlertIcon } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Spinner } from "@/components/ui/spinner"
import { EquipmentStatusBadge } from "@/components/workspace/status"
import { errorMessage } from "@/lib/client/api"
import { finishReview } from "@/lib/client/audit/tally"
import { pluralize } from "@/lib/client/format"
import type { AuditRecord } from "@/lib/types"

function RecordList({ records }: { records: AuditRecord[] }) {
  return (
    <ScrollArea className="max-h-40 rounded-lg border">
      <ItemGroup className="gap-0 p-1">
        {records.map((record) => (
          <Item key={record.id} size="xs">
            <ItemContent>
              <ItemTitle>{record.equipment_name ?? `Item #${record.equipment_id}`}</ItemTitle>
              <ItemDescription>
                {record.equipment_serial_number || `Item #${record.equipment_id}`}
                {record.equipment_location ? ` · ${record.equipment_location}` : ""}
              </ItemDescription>
            </ItemContent>
            {record.equipment_status ? (
              <ItemActions>
                <EquipmentStatusBadge status={record.equipment_status} />
              </ItemActions>
            ) : null}
          </Item>
        ))}
      </ItemGroup>
    </ScrollArea>
  )
}

/**
 * The review step before an audit is locked: what will be reported as not counted, and the
 * "mark missing" option with exactly what it changes.
 */
export function AuditFinishDialog({
  open,
  onOpenChange,
  records,
  queued,
  onFinish,
  finalFocus,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  records: AuditRecord[]
  /** Scans still waiting to be sent; finishing drops them. */
  queued: number
  onFinish: (markMissingInCatalog: boolean) => Promise<void>
  /** Where the keyboard focus goes after "Keep counting" (back to the scan field). */
  finalFocus?: () => HTMLElement | boolean
}) {
  const [markMissing, setMarkMissing] = React.useState(false)
  const [pending, setPending] = React.useState(false)
  const [failure, setFailure] = React.useState<string | null>(null)
  const review = finishReview(records)
  const { counts, unexplained, accountedFor, alreadyWrittenOff } = review
  const skipped = accountedFor.length + alreadyWrittenOff.length

  const close = (next: boolean) => {
    if (pending) return
    if (!next) {
      setFailure(null)
      setMarkMissing(false)
    }
    onOpenChange(next)
  }

  const finish = async () => {
    setPending(true)
    setFailure(null)
    try {
      await onFinish(markMissing)
      setMarkMissing(false)
      onOpenChange(false)
    } catch (e) {
      setFailure(errorMessage(e))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-[calc(100%-2rem)] overflow-y-auto sm:max-w-lg" finalFocus={finalFocus}>
        <DialogHeader>
          <DialogTitle>Finish this audit?</DialogTitle>
          <DialogDescription>
            {counts.counted} of {pluralize(counts.total, "item")} counted. Finishing locks the result for every admin:
            no more scans are accepted and it cannot be reopened.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          {counts.notCounted === 0 ? (
            <p className="text-sm">Every item was counted. Nothing will be reported as not counted.</p>
          ) : (
            <>
              <div className="flex flex-col gap-2">
                <p className="text-sm font-medium">
                  {unexplained.length > 0
                    ? `${pluralize(unexplained.length, "item")} should be on the shelf but ${unexplained.length === 1 ? "was" : "were"} not counted`
                    : "No shelf item is unaccounted for"}
                </p>
                {unexplained.length > 0 ? <RecordList records={unexplained} /> : null}
              </div>
              {skipped > 0 ? (
                <div className="flex flex-col gap-2">
                  <p className="text-sm font-medium">
                    {pluralize(skipped, "item")} not counted, but accounted for elsewhere
                  </p>
                  <p className="text-sm text-muted-foreground">
                    On loan, in an event, in repairs, or already recorded as missing or retired.
                  </p>
                  <RecordList records={[...accountedFor, ...alreadyWrittenOff]} />
                </div>
              ) : null}
              <p className="text-sm text-muted-foreground">
                All {pluralize(counts.notCounted, "item")} above will be listed as “not counted” in this audit&apos;s
                report.
              </p>

              <Field orientation="horizontal">
                <Checkbox
                  id="audit-mark-missing"
                  checked={markMissing}
                  disabled={pending}
                  onCheckedChange={(value) => setMarkMissing(!!value)}
                />
                <FieldContent>
                  <FieldLabel htmlFor="audit-mark-missing">
                    {unexplained.length > 0
                      ? `Also mark ${unexplained.length === 1 ? "that 1 item" : `those ${unexplained.length} items`} as Missing in the catalogue`
                      : "Also mark uncounted shelf items as Missing in the catalogue"}
                  </FieldLabel>
                  <FieldDescription>
                    {unexplained.length === 0 ? "As the catalogue stands, this would change nothing. " : ""}Their condition becomes Missing and they can no longer be borrowed, until someone edits them
                    back. Items that are on loan, in a running event or in repairs are skipped
                    {accountedFor.length > 0 ? ` (${accountedFor.length} here)` : ""}, and items already Missing or
                    Retired stay as they are. The server checks this again at the moment you finish.
                  </FieldDescription>
                </FieldContent>
              </Field>
            </>
          )}

          {queued > 0 ? (
            <Alert>
              <TriangleAlertIcon />
              <AlertTitle>{pluralize(queued, "scan")} still being sent</AlertTitle>
              <AlertDescription>Finishing now drops them. Wait a moment if you want them counted.</AlertDescription>
            </Alert>
          ) : null}
          {failure ? (
            <Alert variant="destructive">
              <TriangleAlertIcon />
              <AlertTitle>The audit was not finished</AlertTitle>
              <AlertDescription>{failure}</AlertDescription>
            </Alert>
          ) : null}
        </div>

        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={() => close(false)}>
            Keep counting
          </Button>
          <Button
            variant={markMissing && unexplained.length > 0 ? "destructive" : "default"}
            disabled={pending}
            onClick={finish}
          >
            {pending ? <Spinner data-icon="inline-start" /> : null}
            {markMissing && unexplained.length > 0
              ? `Finish and mark ${unexplained.length} missing`
              : "Finish audit"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
