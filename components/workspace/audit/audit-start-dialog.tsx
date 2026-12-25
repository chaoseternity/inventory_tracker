"use client"

import * as React from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { TriangleAlertIcon } from "lucide-react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { ConfirmDialog } from "@/components/workspace/confirm-dialog"
import { ApiError, errorMessage } from "@/lib/client/api"
import { startAuditSchema, type StartAuditValues } from "@/lib/client/audit/api"
import { auditCounts, type ActiveAudit } from "@/lib/client/audit/tally"
import { pluralize } from "@/lib/client/format"

/**
 * Start an audit. When one is already running — known up front (`running`) or discovered when
 * the server refuses with 409 — continuing it is the main way forward; cancelling it to start
 * over is a second, separately confirmed step.
 */
export function AuditStartDialog({
  open,
  onOpenChange,
  running: runningAudit,
  startOver,
  onStart,
  onContinue,
  finalFocus,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The audit in progress, if there is one. */
  running: ActiveAudit | null
  /** Opened from the running audit to cancel it and start again. */
  startOver: boolean
  onStart: (values: StartAuditValues, replaceExisting: boolean) => Promise<ActiveAudit | null>
  /** Join the audit that is already running. */
  onContinue: () => void | Promise<void>
  /** Where the keyboard focus goes when the dialog closes (the scan field, once an audit runs). */
  finalFocus?: () => HTMLElement | boolean
}) {
  const running = startOver ? runningAudit : null
  const form = useForm<StartAuditValues>({
    resolver: zodResolver(startAuditSchema),
    defaultValues: { name: "", notes: "" },
  })
  /** The server's own words when it refused because an audit is running. */
  const [conflict, setConflict] = React.useState<string | null>(null)
  const [failure, setFailure] = React.useState<string | null>(null)
  const [confirmReplace, setConfirmReplace] = React.useState(false)
  const submitting = form.formState.isSubmitting

  const close = (next: boolean) => {
    if (submitting) return
    if (!next) {
      form.reset()
      setConflict(null)
      setFailure(null)
    }
    onOpenChange(next)
  }

  const started = (audit: ActiveAudit | null) => {
    const total = audit?.records.length ?? 0
    toast.success("Audit started", { description: `${pluralize(total, "item")} to count.` })
    form.reset()
    setConflict(null)
    setFailure(null)
    onOpenChange(false)
  }

  const submit = form.handleSubmit(async (values) => {
    setFailure(null)
    try {
      started(await onStart(values, false))
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setConflict(errorMessage(e))
        return
      }
      setFailure(errorMessage(e))
      toast.error(errorMessage(e))
    }
  })

  const replace = async () => {
    try {
      started(await onStart(form.getValues(), true))
    } catch (e) {
      setFailure(errorMessage(e))
      toast.error(errorMessage(e))
      throw e
    }
  }

  const blocked = running !== null || conflict !== null
  const runningCounts = running ? auditCounts(running.records) : null
  const blockedMessage =
    conflict ??
    (running
      ? `“${running.session.name}”${running.session.started_by_name ? `, started by ${running.session.started_by_name},` : ""} is in progress: ${runningCounts?.counted} of ${runningCounts?.total} items counted.`
      : "")

  return (
    <>
      <Dialog open={open} onOpenChange={close}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-[calc(100%-2rem)] overflow-y-auto sm:max-w-md" finalFocus={finalFocus}>
          <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
            <DialogHeader>
              <DialogTitle>{running ? "Start over with a new audit" : "Start a stock audit"}</DialogTitle>
              <DialogDescription>
                Takes a snapshot of every item in the catalogue (retired items are left out). Each one is “not yet
                counted” until it is scanned. Any admin can join and count straight away.
              </DialogDescription>
            </DialogHeader>

            <FieldGroup>
              <Field data-invalid={!!form.formState.errors.name}>
                <FieldLabel htmlFor="audit-name">Name</FieldLabel>
                <Input
                  id="audit-name"
                  placeholder="Inventory Audit (today's date)"
                  aria-invalid={!!form.formState.errors.name}
                  autoComplete="off"
                  {...form.register("name")}
                />
                <FieldDescription>Optional. Left empty, the audit is named after today&apos;s date.</FieldDescription>
                <FieldError errors={[form.formState.errors.name]} />
              </Field>
              <Field data-invalid={!!form.formState.errors.notes}>
                <FieldLabel htmlFor="audit-notes">Notes</FieldLabel>
                <Textarea
                  id="audit-notes"
                  rows={2}
                  placeholder="e.g. End of semester roll call, studio locker 3 check"
                  aria-invalid={!!form.formState.errors.notes}
                  {...form.register("notes")}
                />
                <FieldDescription>Optional.</FieldDescription>
                <FieldError errors={[form.formState.errors.notes]} />
              </Field>
            </FieldGroup>

            {blocked ? (
              <Alert>
                <TriangleAlertIcon />
                <AlertTitle>An audit is already in progress</AlertTitle>
                <AlertDescription>
                  <p>{blockedMessage}</p>
                  <p>
                    Continue it to keep its counts. Starting a new one cancels it and throws its counts away.
                  </p>
                </AlertDescription>
              </Alert>
            ) : null}
            {failure ? (
              <Alert variant="destructive">
                <TriangleAlertIcon />
                <AlertTitle>The audit was not started</AlertTitle>
                <AlertDescription>{failure}</AlertDescription>
              </Alert>
            ) : null}

            <DialogFooter>
              {blocked ? (
                <>
                  <Button
                    type="button"
                    variant="destructive"
                    disabled={submitting}
                    onClick={() => void form.trigger().then((valid) => valid && setConfirmReplace(true))}
                  >
                    Cancel it and start a new one
                  </Button>
                  <Button
                    type="button"
                    disabled={submitting}
                    onClick={async () => {
                      await onContinue()
                      close(false)
                    }}
                  >
                    {running ? "Keep counting" : "Continue that audit"}
                  </Button>
                </>
              ) : (
                <>
                  <Button type="button" variant="outline" disabled={submitting} onClick={() => close(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={submitting}>
                    {submitting ? <Spinner data-icon="inline-start" /> : null}
                    Start audit
                  </Button>
                </>
              )}
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmReplace}
        onOpenChange={setConfirmReplace}
        title="Cancel the audit in progress?"
        description={
          runningCounts
            ? `Its ${pluralize(runningCounts.counted, "count")} will be thrown away and every item starts as not yet counted in the new audit. Other admins who are counting are moved to the new audit. This cannot be undone.`
            : "Everything counted in it so far will be thrown away and every item starts as not yet counted in the new audit. Other admins who are counting are moved to the new audit. This cannot be undone."
        }
        confirmLabel="Cancel it and start new"
        cancelLabel="Go back"
        destructive
        onConfirm={replace}
      />
    </>
  )
}
