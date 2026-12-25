"use client"

import * as React from "react"
import { CheckIcon, CircleAlertIcon, ClockIcon, CopyIcon, HandshakeIcon, RefreshCwIcon } from "lucide-react"
import { toast } from "sonner"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { AspectRatio } from "@/components/ui/aspect-ratio"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Kbd } from "@/components/ui/kbd"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { StatusBadge } from "@/components/workspace/status"
import { formatCountdown, useHandover } from "@/lib/client/inventory/handover"

/**
 * Hand a loan over to another member without going back to the shelf: shows a QR code and a
 * short code that work for 15 minutes; the other person scans it (Scan) or types it in.
 */
export function HandoverDialog({
  open,
  onOpenChange,
  equipment,
  onClaimed,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  equipment: { id: number; name: string }
  /** Called once when the other member has claimed the code (the loan is theirs now). */
  onClaimed?: () => void
}) {
  const handover = useHandover({ equipmentId: equipment.id, open, onClaimed })
  const [copied, setCopied] = React.useState(false)
  const copyTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  React.useEffect(() => () => void (copyTimer.current && clearTimeout(copyTimer.current)), [])

  const copy = async () => {
    const code = handover.handover?.code
    if (!code) return
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      if (copyTimer.current) clearTimeout(copyTimer.current)
      copyTimer.current = setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error("Could not copy. Select the code and copy it by hand.")
    }
  }

  const code = handover.handover?.code ?? ""
  const showCode = handover.phase === "active" || handover.phase === "expired" || handover.phase === "ended"

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-[calc(100%-2rem)] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Hand over {equipment.name}</DialogTitle>
          <DialogDescription>
            The other member scans this code on the Scan page, or types it in there. The loan moves to their account.
          </DialogDescription>
        </DialogHeader>

        {handover.phase === "loading" ? (
          <div className="flex flex-col items-center gap-4" role="status" aria-label="Making a handover code">
            <Skeleton className="size-48" />
            <Skeleton className="h-8 w-40" />
          </div>
        ) : null}

        {handover.phase === "error" ? (
          <Alert variant="destructive">
            <CircleAlertIcon />
            <AlertTitle>This loan cannot be handed over</AlertTitle>
            <AlertDescription>{handover.error}</AlertDescription>
          </Alert>
        ) : null}

        {handover.phase === "claimed" ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <HandshakeIcon />
              </EmptyMedia>
              <EmptyTitle>Handed over</EmptyTitle>
              <EmptyDescription>
                {handover.claimedByName
                  ? `${handover.claimedByName} now has ${equipment.name}. It is on their account.`
                  : `${equipment.name} is now on the other member's account.`}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : null}

        {showCode ? (
          <div className="flex flex-col items-center gap-4">
            <div className="w-48">
              <AspectRatio ratio={1}>
                {handover.qrUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- a generated data URL
                  <img
                    src={handover.qrUrl}
                    alt={`Handover QR code for ${equipment.name}`}
                    className="size-full rounded-lg border"
                  />
                ) : (
                  <Skeleton className="size-full" />
                )}
              </AspectRatio>
            </div>
            <div className="flex items-center gap-2">
              <Kbd className="h-9 px-3 text-xl tracking-widest select-all">{code}</Kbd>
              <Button variant="outline" size="icon" onClick={copy} aria-label="Copy the code">
                {copied ? <CheckIcon /> : <CopyIcon />}
              </Button>
            </div>
            {handover.phase === "active" ? (
              <StatusBadge tone={handover.secondsLeft < 120 ? "red" : "green"}>
                <ClockIcon className="size-3" />
                Expires in {formatCountdown(handover.secondsLeft)}
              </StatusBadge>
            ) : (
              <StatusBadge tone="gray">
                {handover.phase === "expired" ? "This code has expired" : "This code no longer works"}
              </StatusBadge>
            )}
            {handover.phase === "active" ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                <Spinner />
                Waiting for the other member…
              </p>
            ) : null}
          </div>
        ) : null}

        <DialogFooter>
          {showCode ? (
            <Button variant="outline" onClick={handover.regenerate}>
              <RefreshCwIcon data-icon="inline-start" />
              New code
            </Button>
          ) : null}
          {handover.phase === "error" ? (
            <Button variant="outline" onClick={handover.regenerate}>
              Try again
            </Button>
          ) : null}
          <Button variant={handover.phase === "claimed" ? "default" : "outline"} onClick={() => onOpenChange(false)}>
            {handover.phase === "claimed" ? "Done" : "Close"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
