"use client"

import * as React from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { CircleCheckIcon, TriangleAlertIcon } from "lucide-react"
import { Controller, useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox"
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
import { EquipmentStatusBadge } from "@/components/workspace/status"
import { errorMessage } from "@/lib/client/api"
import { createReservation } from "@/lib/client/reservations/api"
import {
  checkAvailability,
  localInputToIso,
  reservationFormSchema,
  type Availability,
  type ReservationFormValues,
} from "@/lib/client/reservations/availability"
import { formatDuration } from "@/lib/client/reservations/schedule"
import { equipmentLabelCode } from "@/lib/equipment-code"
import { formatDateTime } from "@/lib/timezone"
import type { Equipment, Reservation } from "@/lib/types"
import { useNow } from "@/lib/use-now"

function matchesEquipment(item: Equipment, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return (
    item.name.toLowerCase().includes(needle) ||
    equipmentLabelCode(item).toLowerCase().includes(needle) ||
    item.tags.some((tag) => tag.toLowerCase().includes(needle))
  )
}

function period(reservation: Pick<Reservation, "start_time" | "end_time">): string {
  return `${formatDateTime(reservation.start_time)} → ${formatDateTime(reservation.end_time)}`
}

/** Says whether the chosen item is free for the chosen period, before anything is saved. */
function AvailabilityPanel({
  availability,
  checking,
  durationMs,
  onUseAlternative,
}: {
  availability: Availability
  checking: boolean
  durationMs: number | null
  onUseAlternative: (item: Equipment) => void
}) {
  if (availability.state === "incomplete") {
    return (
      <p className="text-sm text-muted-foreground">Choose an item and a period to see whether it is free.</p>
    )
  }
  if (checking) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <Spinner />
        Checking the latest reservations…
      </p>
    )
  }
  if (availability.state === "invalid" || availability.state === "unreservable") {
    return (
      <Alert variant="destructive">
        <TriangleAlertIcon />
        <AlertTitle>
          {availability.state === "invalid" ? "This period cannot be reserved" : "This item cannot be reserved"}
        </AlertTitle>
        <AlertDescription>{availability.message}</AlertDescription>
      </Alert>
    )
  }
  if (availability.state === "clash") {
    return (
      <Alert variant="destructive">
        <TriangleAlertIcon />
        <AlertTitle>Already reserved for this period</AlertTitle>
        <AlertDescription>
          <ul className="flex flex-col gap-1">
            {availability.clashes.map((clash) => (
              <li key={clash.id}>
                {clash.reserved_by_name}: {period(clash)}
              </li>
            ))}
          </ul>
          <p>Pick another period, or another item.</p>
          {availability.alternatives.length > 0 ? (
            <div className="flex flex-col gap-2">
              <span className="text-foreground">Not reserved for the same period:</span>
              <div className="flex flex-wrap gap-2">
                {availability.alternatives.map((item) => (
                  <Button
                    key={item.id}
                    type="button"
                    variant="outline"
                    size="sm"
                    className="text-foreground"
                    onClick={() => onUseAlternative(item)}
                  >
                    Use {item.name}
                  </Button>
                ))}
              </div>
            </div>
          ) : null}
        </AlertDescription>
      </Alert>
    )
  }
  return (
    <Alert>
      <CircleCheckIcon />
      <AlertTitle>Free for this period{durationMs ? ` (${formatDuration(durationMs)})` : ""}</AlertTitle>
      <AlertDescription>
        {availability.loan ? (
          <p>
            It is on loan to {availability.loan.borrower} right now
            {availability.loan.dueAt ? `, due back ${formatDateTime(availability.loan.dueAt)}` : ", with no due date"}.
            {availability.loan.mayNotBeBack ? " It may not be back when this reservation starts." : ""}
          </p>
        ) : null}
        {availability.otherBookings.length > 0 ? (
          <div className="flex flex-col gap-1">
            <span>Its other reservations:</span>
            <ul className="flex flex-col gap-1">
              {availability.otherBookings.map((booking) => (
                <li key={booking.id}>
                  {booking.reserved_by_name}: {period(booking)}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <p>Once confirmed, nobody else can check this item out for a time that overlaps this period.</p>
      </AlertDescription>
    </Alert>
  )
}

/**
 * New reservation. Mount it fresh each time it opens (give it a new `key`), so it starts from
 * `initialPeriod` and an empty form.
 */
export function ReservationFormDialog({
  open,
  onOpenChange,
  equipment,
  reservations,
  checking,
  viewerName,
  initialPeriod,
  onCreated,
  onRefresh,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  equipment: Equipment[]
  /** Every reservation, as fresh as the screen has them. */
  reservations: Reservation[]
  /** The reservations are being re-read from the server. */
  checking: boolean
  viewerName: string
  initialPeriod: { start: string; end: string }
  onCreated: (reservation: Reservation) => void
  /** Re-read the reservations (after the server refused, to show what changed). */
  onRefresh: () => void
}) {
  const form = useForm<ReservationFormValues>({
    resolver: zodResolver(reservationFormSchema),
    mode: "onChange",
    defaultValues: { equipmentId: null, start: initialPeriod.start, end: initialPeriod.end, purpose: "" },
  })
  const [failure, setFailure] = React.useState<string | null>(null)
  const now = useNow(30_000)
  const values = useWatch({ control: form.control })
  const equipmentId = values.equipmentId ?? null
  const startIso = localInputToIso(values.start)
  const endIso = localInputToIso(values.end)
  const selected = equipment.find((item) => item.id === equipmentId) ?? null

  const availability: Availability =
    now === null
      ? { state: "incomplete" }
      : checkAvailability({ equipmentId, startIso, endIso, equipment, reservations, now })
  const durationMs = startIso && endIso ? Date.parse(endIso) - Date.parse(startIso) : null
  const submitting = form.formState.isSubmitting
  const errors = form.formState.errors

  const submit = form.handleSubmit(async (data) => {
    const start = localInputToIso(data.start)
    const end = localInputToIso(data.end)
    if (data.equipmentId === null || !start || !end) return
    setFailure(null)
    try {
      const created = await createReservation({
        equipmentId: data.equipmentId,
        startIso: start,
        endIso: end,
        purpose: data.purpose,
      })
      toast.success("Reservation confirmed", {
        description: `${created.equipment_name ?? "Item"}, ${period(created)}`,
      })
      onCreated(created)
    } catch (e) {
      // Someone else may have booked it in the meantime: show the server's reason and re-check.
      setFailure(errorMessage(e))
      toast.error(errorMessage(e))
      onRefresh()
    }
  })

  return (
    <Dialog open={open} onOpenChange={(next) => (submitting ? undefined : onOpenChange(next))}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-[calc(100%-2rem)] overflow-y-auto sm:max-w-lg">
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>New reservation</DialogTitle>
            <DialogDescription>
              Keep an item for a period. You see whether it is free before you confirm. It is booked in your name
              {viewerName ? ` (${viewerName})` : ""}.
            </DialogDescription>
          </DialogHeader>

          <FieldGroup>
            <Field data-invalid={!!errors.equipmentId}>
              <FieldLabel htmlFor="reservation-item">Item</FieldLabel>
              <Controller
                control={form.control}
                name="equipmentId"
                render={({ field }) => (
                  <Combobox
                    items={equipment}
                    value={selected}
                    onValueChange={(item: Equipment | null) => {
                      field.onChange(item?.id ?? null)
                      setFailure(null)
                    }}
                    itemToStringLabel={(item: Equipment) => item.name}
                    itemToStringValue={(item: Equipment) => String(item.id)}
                    isItemEqualToValue={(a: Equipment, b: Equipment) => a.id === b.id}
                    filter={(item: Equipment, query: string) => matchesEquipment(item, query)}
                  >
                    <ComboboxInput
                      id="reservation-item"
                      placeholder="Search by name, serial number or tag"
                      aria-invalid={!!errors.equipmentId}
                      onBlur={field.onBlur}
                      showClear
                    />
                    <ComboboxContent>
                      <ComboboxEmpty>No item matches.</ComboboxEmpty>
                      <ComboboxList>
                        {(item: Equipment) => (
                          <ComboboxItem key={item.id} value={item}>
                            <div className="flex min-w-0 flex-1 flex-col">
                              <span className="truncate">{item.name}</span>
                              <span className="truncate text-xs text-muted-foreground">
                                {equipmentLabelCode(item)}
                              </span>
                            </div>
                            <EquipmentStatusBadge status={item.status} />
                          </ComboboxItem>
                        )}
                      </ComboboxList>
                    </ComboboxContent>
                  </Combobox>
                )}
              />
              <FieldError errors={[errors.equipmentId]} />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field data-invalid={!!errors.start}>
                <FieldLabel htmlFor="reservation-start">From</FieldLabel>
                <Input
                  id="reservation-start"
                  type="datetime-local"
                  aria-invalid={!!errors.start}
                  {...form.register("start", { onChange: () => setFailure(null) })}
                />
                <FieldError errors={[errors.start]} />
              </Field>
              <Field data-invalid={!!errors.end}>
                <FieldLabel htmlFor="reservation-end">Until</FieldLabel>
                <Input
                  id="reservation-end"
                  type="datetime-local"
                  aria-invalid={!!errors.end}
                  {...form.register("end", { onChange: () => setFailure(null) })}
                />
                <FieldError errors={[errors.end]} />
              </Field>
            </div>

            <Field data-invalid={!!errors.purpose}>
              <FieldLabel htmlFor="reservation-purpose">Project or purpose</FieldLabel>
              <Textarea
                id="reservation-purpose"
                rows={2}
                placeholder="e.g. short film shoot, graduation ceremony livestream"
                aria-invalid={!!errors.purpose}
                {...form.register("purpose")}
              />
              <FieldDescription>Optional.</FieldDescription>
              <FieldError errors={[errors.purpose]} />
            </Field>
          </FieldGroup>

          <div aria-live="polite">
            <AvailabilityPanel
              availability={availability}
              checking={checking && !submitting}
              durationMs={durationMs}
              onUseAlternative={(item) => {
                form.setValue("equipmentId", item.id, { shouldValidate: true, shouldDirty: true })
                setFailure(null)
              }}
            />
          </div>

          {failure ? (
            <Alert variant="destructive">
              <TriangleAlertIcon />
              <AlertTitle>The reservation was not made</AlertTitle>
              <AlertDescription>{failure}</AlertDescription>
            </Alert>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" disabled={submitting} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || checking || availability.state !== "free"}>
              {submitting ? <Spinner data-icon="inline-start" /> : null}
              Confirm reservation
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
