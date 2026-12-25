"use client"

import { CheckIcon, CopyIcon, ShieldCheckIcon } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { StatusBadge } from "@/components/workspace/status"
import { useHandover } from "@/lib/client/profile/handover"

/**
 * Hands a loan over to another member: shows a temporary code (QR and text) and waits until
 * the other person has claimed it. All behaviour is in lib/client/profile/handover.ts.
 */
export function HandoverDialog({
  equipmentId,
  equipmentName,
  open,
  onClose,
  onHandoverComplete,
}: {
  equipmentId: number
  equipmentName: string
  open: boolean
  onClose: () => void
  onHandoverComplete?: () => void
}) {
  const handover = useHandover({ equipmentId, open, onClose, onHandoverComplete })

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : handover.close())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Hand over {equipmentName}</DialogTitle>
          <DialogDescription>
            The other person opens Scan and scans this code, or types it in there. The loan then moves to them.
          </DialogDescription>
        </DialogHeader>

        {handover.phase === "loading" ? (
          <div className="flex flex-col items-center gap-3 py-8">
            <Spinner className="size-6" />
            <p className="text-sm text-muted-foreground">Generating a temporary handover code…</p>
          </div>
        ) : handover.phase === "error" ? (
          <Alert variant="destructive">
            <AlertTitle>Could not start the handover</AlertTitle>
            <AlertDescription>{handover.error}</AlertDescription>
          </Alert>
        ) : handover.phase === "claimed" ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ShieldCheckIcon />
              </EmptyMedia>
              <EmptyTitle>Handed over</EmptyTitle>
              <EmptyDescription>
                Responsibility for {equipmentName} has moved to the person who claimed the code.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="flex flex-col items-center gap-4">
            {handover.qrDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- a generated data: URL
              <img
                src={handover.qrDataUrl}
                alt={`Handover QR code for ${equipmentName}`}
                className="size-48 rounded-lg border"
              />
            ) : (
              <Skeleton className="size-48" />
            )}
            <div className="flex w-full flex-col gap-2">
              <p className="text-center text-sm text-muted-foreground">Or type this code on the other person&apos;s phone</p>
              <InputGroup className="mx-auto max-w-56">
                <InputGroupInput
                  readOnly
                  value={handover.code ?? ""}
                  aria-label="Handover code"
                  className="text-center font-mono font-semibold tracking-widest"
                  onFocus={(event) => event.currentTarget.select()}
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupButton size="icon-xs" aria-label="Copy code" onClick={handover.copy}>
                    {handover.copied ? <CheckIcon /> : <CopyIcon />}
                  </InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
            </div>
            <StatusBadge tone={handover.expired ? "red" : handover.urgent ? "amber" : "gray"}>
              {handover.expired ? "Code expired. Close and start again." : `Code expires in ${handover.countdown}`}
            </StatusBadge>
          </div>
        )}

        <DialogFooter showCloseButton />
      </DialogContent>
    </Dialog>
  )
}
