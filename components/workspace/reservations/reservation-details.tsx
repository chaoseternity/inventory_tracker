"use client"

import Link from "next/link"
import { ArrowRightLeftIcon, BanIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { StatusBadge, type Tone } from "@/components/workspace/status"
import { reservationDuration } from "@/lib/client/reservations/schedule"
import { formatDateTime } from "@/lib/timezone"
import type { Reservation, ReservationStatus } from "@/lib/types"

const STATUS: Record<ReservationStatus, { tone: Tone; label: string }> = {
  confirmed: { tone: "blue", label: "Confirmed" },
  fulfilled: { tone: "green", label: "Checked out" },
  cancelled: { tone: "gray", label: "Cancelled" },
}

export function ReservationStatusBadge({ status }: { status: ReservationStatus }) {
  const entry = STATUS[status] ?? { tone: "gray" as Tone, label: status }
  return <StatusBadge tone={entry.tone}>{entry.label}</StatusBadge>
}

/** The person who reserved: a link to their profile for admins, plain text otherwise. */
export function ReservedBy({ reservation, linked }: { reservation: Reservation; linked: boolean }) {
  if (!linked) return <>{reservation.reserved_by_name}</>
  return (
    <Link href={`/profile?id=${reservation.reserved_by}`} className="underline-offset-4 hover:underline">
      {reservation.reserved_by_name}
    </Link>
  )
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm break-words">{children}</dd>
    </div>
  )
}

/** Quick look at one reservation, with its two actions. */
export function ReservationDetails({
  open,
  reservation,
  onOpenChange,
  canManage,
  linkPeople,
  fulfilling,
  onFulfil,
  onCancel,
}: {
  open: boolean
  /** Stays set while the sheet closes, so its content does not vanish mid-animation. */
  reservation: Reservation | null
  onOpenChange: (open: boolean) => void
  canManage: boolean
  linkPeople: boolean
  fulfilling: boolean
  onFulfil: (reservation: Reservation) => void
  onCancel: (reservation: Reservation) => void
}) {
  return (
    <Sheet open={open && reservation !== null} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        {reservation ? (
          <>
            <SheetHeader>
              <SheetTitle>{reservation.equipment_name ?? `Item #${reservation.equipment_id}`}</SheetTitle>
              <SheetDescription>Reservation #{reservation.id}</SheetDescription>
              <div>
                <ReservationStatusBadge status={reservation.status} />
              </div>
            </SheetHeader>
            <div className="flex flex-col gap-4 px-4">
              <dl className="grid grid-cols-2 gap-4">
                <Fact label="From">{formatDateTime(reservation.start_time)}</Fact>
                <Fact label="Until">{formatDateTime(reservation.end_time)}</Fact>
                <Fact label="Length">{reservationDuration(reservation) ?? "—"}</Fact>
                <Fact label="Reserved by">
                  <ReservedBy reservation={reservation} linked={linkPeople} />
                </Fact>
                <Fact label="Item">
                  <Link href={`/inventory/${reservation.equipment_id}`} className="underline-offset-4 hover:underline">
                    {reservation.equipment_name ?? `Item #${reservation.equipment_id}`}
                  </Link>
                </Fact>
                <Fact label="Serial number">{reservation.equipment_serial_number || `#${reservation.equipment_id}`}</Fact>
                <Fact label="Kept at">{reservation.equipment_location || "—"}</Fact>
                <Fact label="Booked on">{formatDateTime(reservation.created_at)}</Fact>
                {reservation.borrower_email ? (
                  <div className="col-span-2">
                    <Fact label="Email">{reservation.borrower_email}</Fact>
                  </div>
                ) : null}
                <div className="col-span-2">
                  <Fact label="Project or purpose">{reservation.notes || "—"}</Fact>
                </div>
              </dl>
              <Separator />
              <p className="text-sm text-muted-foreground">
                {reservation.status === "confirmed"
                  ? `While this is confirmed, nobody but ${reservation.reserved_by_name} can check the item out for a time that overlaps it. Checking it out here turns the reservation into a loan in their name, due at the end of the period.`
                  : reservation.status === "fulfilled"
                    ? `This reservation became a loan to ${reservation.reserved_by_name}. The loan and its return are on the item's page.`
                    : "This reservation was cancelled. The period is free for others."}
              </p>
            </div>
            {reservation.status === "confirmed" && canManage ? (
              <SheetFooter>
                <Button disabled={fulfilling} onClick={() => onFulfil(reservation)}>
                  {fulfilling ? <Spinner data-icon="inline-start" /> : <ArrowRightLeftIcon data-icon="inline-start" />}
                  Check out to {reservation.reserved_by_name}
                </Button>
                <Button variant="destructive" disabled={fulfilling} onClick={() => onCancel(reservation)}>
                  <BanIcon data-icon="inline-start" />
                  Cancel reservation
                </Button>
              </SheetFooter>
            ) : null}
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}
