"use client"

import * as React from "react"
import { CircleCheckIcon, CloudUploadIcon, WifiIcon, WifiOffIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { StatusBadge, type Tone } from "@/components/workspace/status"
import { pluralize } from "@/lib/client/format"
import { queueTypeLabel } from "@/lib/client/kiosk/station"
import type { OfflineSync } from "@/lib/client/kiosk/use-offline-sync"
import type { QueuedAction } from "@/lib/offlineSync"
import { formatDateTime } from "@/lib/timezone"

const QUEUE_STATE: Record<QueuedAction["status"], { tone: Tone; label: string }> = {
  pending: { tone: "gray", label: "Waiting" },
  syncing: { tone: "blue", label: "Sending" },
  failed: { tone: "amber", label: "Failed, will retry" },
}

/**
 * Online or offline, and how many actions are waiting on this device. Opens the list of
 * saved actions: what each one is, when it was done, why the last attempt failed, and a way
 * to send them now.
 */
export function ConnectionStatus({ sync, busy }: { sync: OfflineSync; busy: boolean }) {
  const [open, setOpen] = React.useState(false)
  const waiting = sync.queue.length
  const canSync = sync.online && waiting > 0

  return (
    <>
      <Button
        variant="outline"
        className="h-10"
        aria-label={`${sync.online ? "Online" : "Offline"}, ${pluralize(waiting, "saved action")} waiting. Open details`}
        onClick={() => {
          sync.refreshQueue()
          setOpen(true)
        }}
      >
        {!sync.online ? (
          <WifiOffIcon data-icon="inline-start" />
        ) : sync.syncing ? (
          <Spinner data-icon="inline-start" />
        ) : (
          <WifiIcon data-icon="inline-start" />
        )}
        {!sync.online ? "Offline" : sync.syncing ? "Syncing…" : "Online"}
        {waiting > 0 ? <Badge variant="secondary">{waiting} waiting</Badge> : null}
      </Button>
      {canSync ? (
        <Button
          variant="outline"
          className="h-10"
          disabled={sync.syncing || busy}
          onClick={() => void sync.runSync("manual")}
        >
          <CloudUploadIcon data-icon="inline-start" />
          Sync now
        </Button>
      ) : null}

      <Sheet open={open} onOpenChange={(next) => (sync.isSyncing() ? undefined : setOpen(next))}>
        <SheetContent className="w-full sm:max-w-md">
          <SheetHeader>
            <SheetTitle>{sync.online ? "Connection and saved actions" : "Working offline"}</SheetTitle>
            <SheetDescription>
              {sync.online
                ? "This device is connected. Anything done while it was offline is listed here until it has been sent."
                : "This device is not connected. Check-outs and returns are saved here and sent, in order, as soon as the connection is back."}
            </SheetDescription>
          </SheetHeader>

          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4">
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="font-medium">Waiting to be sent, oldest first</span>
              <Badge variant="outline">{pluralize(waiting, "action")}</Badge>
            </div>
            {waiting === 0 ? (
              <Empty className="border">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <CircleCheckIcon />
                  </EmptyMedia>
                  <EmptyTitle>Nothing waiting</EmptyTitle>
                  <EmptyDescription>Everything done at this station is saved on the server.</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <ItemGroup className="gap-2">
                {sync.queue.map((action, index) => (
                  <Item key={action.id} variant="outline" size="sm">
                    <ItemMedia>
                      <Badge variant="secondary" className="tabular-nums">
                        {index + 1}
                      </Badge>
                    </ItemMedia>
                    <ItemContent className="min-w-0">
                      <ItemTitle className="line-clamp-none flex-wrap">{action.description}</ItemTitle>
                      <ItemDescription className="line-clamp-none">
                        {queueTypeLabel(action.type)}
                        {action.memberName || action.nfcValue
                          ? ` · ${action.memberName ?? "Unknown member"}${action.nfcValue ? ` (${action.nfcValue})` : ""}`
                          : ""}
                        {action.equipmentNames?.length ? ` · ${action.equipmentNames.join(", ")}` : ""}
                        {` · done ${formatDateTime(action.timestamp, "at an unknown time")}`}
                      </ItemDescription>
                      {action.status === "failed" && action.error ? (
                        <p className="text-sm text-destructive">Last attempt: {action.error}</p>
                      ) : null}
                    </ItemContent>
                    <ItemActions>
                      <StatusBadge tone={QUEUE_STATE[action.status].tone}>{QUEUE_STATE[action.status].label}</StatusBadge>
                    </ItemActions>
                  </Item>
                ))}
              </ItemGroup>
            )}
          </div>

          <SheetFooter>
            {canSync ? (
              <Button
                className="h-12 text-base"
                disabled={sync.syncing || busy}
                onClick={() => {
                  setOpen(false)
                  void sync.runSync("manual")
                }}
              >
                <CloudUploadIcon data-icon="inline-start" />
                Sync now
              </Button>
            ) : null}
            <Button variant="outline" className="h-12 text-base" onClick={() => setOpen(false)}>
              Close
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </>
  )
}
