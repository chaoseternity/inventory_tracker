"use client"

import Link from "next/link"
import { CircleAlertIcon, HandshakeIcon, ScanLineIcon } from "lucide-react"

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
import { Spinner } from "@/components/ui/spinner"
import { equipmentLabelCode } from "@/lib/equipment-code"
import type { Equipment } from "@/lib/types"

export type HandoverResult =
  | { status: "claiming"; code: string }
  | { status: "claimed"; code: string; item: Equipment | null }
  | { status: "failed"; code: string; message: string }

/** What happened when a handover code was scanned: taking over, taken over, or why not. */
export function HandoverDialog({ result, onClose }: { result: HandoverResult | null; onClose: () => void }) {
  const claiming = result?.status === "claiming"
  return (
    <Dialog
      open={result !== null}
      onOpenChange={(open) => {
        if (!open && !claiming) onClose()
      }}
    >
      <DialogContent showCloseButton={!claiming}>
        <DialogHeader>
          <DialogTitle>
            {result?.status === "claimed"
              ? "Handover complete"
              : result?.status === "failed"
                ? "Handover not completed"
                : "Taking over the equipment…"}
          </DialogTitle>
          <DialogDescription>Handover code {result?.code}</DialogDescription>
        </DialogHeader>

        {result?.status === "claiming" ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner />
            Checking the code…
          </div>
        ) : null}

        {result?.status === "claimed" ? (
          <Alert>
            <HandshakeIcon />
            <AlertTitle>
              {result.item ? `You now have ${result.item.name}` : "You now have the handed-over equipment"}
            </AlertTitle>
            <AlertDescription>
              {result.item
                ? `${equipmentLabelCode(result.item)} is checked out to you from now on.`
                : "It is checked out to you from now on."}
            </AlertDescription>
          </Alert>
        ) : null}

        {result?.status === "failed" ? (
          <Alert variant="destructive">
            <CircleAlertIcon />
            <AlertTitle>The code was not accepted</AlertTitle>
            <AlertDescription>{result.message}</AlertDescription>
          </Alert>
        ) : null}

        {claiming ? null : (
          <DialogFooter>
            {result?.status === "claimed" && result.item ? (
              <Button variant="outline" nativeButton={false} render={<Link href={`/inventory/${result.item.id}`} />}>
                Open item page
              </Button>
            ) : null}
            <Button autoFocus onClick={onClose}>
              <ScanLineIcon data-icon="inline-start" />
              Scan another
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}
