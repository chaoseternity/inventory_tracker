"use client"

import * as React from "react"
import Link from "next/link"
import { HandshakeIcon, Undo2Icon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item"
import { ConfirmDialog } from "@/components/workspace/confirm-dialog"
import { HandoverDialog } from "@/components/workspace/profile/handover-dialog"
import { ConditionBadge, DueBadge } from "@/components/workspace/status"
import { errorMessage } from "@/lib/client/api"
import { dueState } from "@/lib/client/format"
import { formatDue, loanLocation, returnEquipment } from "@/lib/client/profile/profile"
import { formatDateTime } from "@/lib/timezone"
import type { UserProfileCheckout } from "@/lib/types"

/**
 * Open loans as a list: each row links to the item, shows when it is due, and offers
 * "Return" (and "Hand over" where allowed) in place. Used on Home and on the person page.
 */
export function LoanList({
  loans,
  now,
  canReturn,
  canHandOver,
  onReturned,
  onHandedOver,
}: {
  loans: UserProfileCheckout[]
  now: number
  canReturn: boolean
  canHandOver?: (loan: UserProfileCheckout) => boolean
  /** Called after the server confirmed the return. */
  onReturned: (loan: UserProfileCheckout) => void
  onHandedOver?: () => void
}) {
  // The loan stays set while the dialog closes, so its title does not change mid-animation.
  const [returning, setReturning] = React.useState<UserProfileCheckout | null>(null)
  const [returnOpen, setReturnOpen] = React.useState(false)
  const [handingOver, setHandingOver] = React.useState<UserProfileCheckout | null>(null)

  const confirmReturn = async () => {
    if (!returning) return
    try {
      await returnEquipment(returning.equipment_id)
      toast.success(`${returning.equipment_name} returned`)
      onReturned(returning)
    } catch (error) {
      toast.error(errorMessage(error, "Failed to mark equipment as returned."))
      throw error
    }
  }

  return (
    <>
      <ItemGroup className="gap-2">
        {loans.map((loan) => (
          <Item key={loan.id} variant="outline" role="listitem">
            <ItemContent className="min-w-0 basis-full sm:basis-0">
              <ItemTitle className="w-full flex-wrap">
                <Button
                  variant="link"
                  className="h-auto min-w-0 shrink justify-start p-0 text-foreground"
                  nativeButton={false} render={<Link href={`/inventory/${loan.equipment_id}`} />}
                >
                  <span className="truncate">{loan.equipment_name}</span>
                </Button>
                <DueBadge due={dueState(loan.expected_return_at, now)} />
              </ItemTitle>
              <ItemDescription>
                {loan.equipment_serial_number || "No serial number"} · {loanLocation(loan)}
              </ItemDescription>
              <ItemDescription>
                Checked out {formatDateTime(loan.checked_out_at)}
                {loan.expected_return_at ? ` · due ${formatDue(loan.expected_return_at)}` : ""}
              </ItemDescription>
              {loan.notes ? <ItemDescription>Note: {loan.notes}</ItemDescription> : null}
            </ItemContent>
            <ItemActions className="flex-wrap">
              <ConditionBadge condition={loan.equipment_condition} />
              {canHandOver?.(loan) ? (
                <Button variant="outline" size="sm" onClick={() => setHandingOver(loan)}>
                  <HandshakeIcon data-icon="inline-start" />
                  Hand over
                </Button>
              ) : null}
              {canReturn ? (
                <Button variant="outline" size="sm" onClick={() => {
                    setReturning(loan)
                    setReturnOpen(true)
                  }}>
                  <Undo2Icon data-icon="inline-start" />
                  Return
                </Button>
              ) : null}
            </ItemActions>
          </Item>
        ))}
      </ItemGroup>

      <ConfirmDialog
        open={returnOpen}
        onOpenChange={setReturnOpen}
        title={`Return ${returning?.equipment_name ?? "this item"}?`}
        description="This marks it as returned now. Do this once the item is back in its place."
        confirmLabel="Return"
        onConfirm={confirmReturn}
      />

      {handingOver ? (
        <HandoverDialog
          open
          equipmentId={handingOver.equipment_id}
          equipmentName={handingOver.equipment_name}
          onClose={() => setHandingOver(null)}
          onHandoverComplete={() => {
            setHandingOver(null)
            onHandedOver?.()
          }}
        />
      ) : null}
    </>
  )
}
