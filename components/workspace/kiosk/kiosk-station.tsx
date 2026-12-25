"use client"

import * as React from "react"
import {
  DownloadIcon,
  EllipsisVerticalIcon,
  IdCardIcon,
  MaximizeIcon,
  MinimizeIcon,
  MonitorCheckIcon,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ConfirmDialog } from "@/components/workspace/confirm-dialog"
import { ConnectionStatus } from "@/components/workspace/kiosk/connection-status"
import {
  BarcodeListDialog,
  CameraDialog,
  InstallHelpDialog,
  RegisterDialog,
  RejectedDialog,
  SyncLockDialog,
  type KioskViewer,
} from "@/components/workspace/kiosk/dialogs"
import { MemberBar, NoticeAlert, StepTrail } from "@/components/workspace/kiosk/parts"
import { DoneStep, IdentifyStep, MemberStep, ReviewStep, ScanStep } from "@/components/workspace/kiosk/steps"
import { Page, PageHeader } from "@/components/workspace/page"
import { scanTarget } from "@/lib/client/kiosk/station"
import { useKioskApp } from "@/lib/client/kiosk/use-kiosk-app"
import { useStation } from "@/lib/client/kiosk/use-station"
import { useWedgeScanner } from "@/lib/client/scan/use-wedge-scanner"
import type { Equipment, NFCCard } from "@/lib/types"

/**
 * The check-out station: one step per screen. Identify the member, choose check out or
 * return, scan the items, confirm, done. All behaviour lives in lib/client/kiosk; this file
 * only lays the screens out.
 */
export function KioskStation({
  initialEquipment,
  initialCards,
  viewer,
  offlineUserId,
}: {
  initialEquipment: Equipment[]
  initialCards: NFCCard[]
  viewer: KioskViewer
  offlineUserId: string
}) {
  const station = useStation({ initialEquipment, initialCards, offlineUserId })
  const app = useKioskApp()
  const { state, sync } = station

  const [listOpen, setListOpen] = React.useState(false)
  const [installHelpOpen, setInstallHelpOpen] = React.useState(false)
  const [cameraFor, setCameraFor] = React.useState<"member" | "item" | null>(null)

  useWedgeScanner(station.handleScan, station.scansPaused)

  // The camera closes itself once the screen it was opened for has moved on.
  const target = scanTarget(state)
  const cameraTarget = cameraFor !== null && cameraFor === target ? cameraFor : null
  React.useEffect(() => {
    if (cameraFor !== null && cameraFor !== target) setCameraFor(null)
  }, [cameraFor, target])

  const rejectedOpen = sync.rejected.length > 0 && !sync.syncing
  // The main field of the screen takes the cursor whenever nothing is in front of it.
  const focus =
    !sync.syncing &&
    !rejectedOpen &&
    !listOpen &&
    !installHelpOpen &&
    cameraTarget === null &&
    state.unregistered === null &&
    state.collision === null

  const install = async () => {
    if ((await app.install()) === "help") setInstallHelpOpen(true)
  }

  const cameraNotice = cameraTarget === "item" ? state.scanNotice : cameraTarget === "member" ? state.notice : null

  return (
    <Page width="wide">
      <PageHeader
        title="Check out & return"
        description="Scan the member barcode, then the items."
        actions={
          <>
            {app.standalone ? (
              <Badge variant="outline">
                <MonitorCheckIcon />
                Kiosk app
              </Badge>
            ) : null}
            <ConnectionStatus sync={sync} busy={station.busy} />
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" size="icon-lg" className="size-10" aria-label="Station options" />}>
                <EllipsisVerticalIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-56">
                <DropdownMenuGroup>
                  <DropdownMenuItem onClick={() => setListOpen(true)}>
                    <IdCardIcon />
                    Member barcodes ({station.cards.length})
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={app.toggleFullscreen}>
                    {app.fullscreen ? <MinimizeIcon /> : <MaximizeIcon />}
                    {app.fullscreen ? "Leave full screen" : "Full screen"}
                  </DropdownMenuItem>
                  {app.standalone ? null : (
                    <DropdownMenuItem onClick={() => void install()}>
                      <DownloadIcon />
                      Install as an app
                    </DropdownMenuItem>
                  )}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      >
        <StepTrail step={state.step} />
      </PageHeader>

      {state.notice ? <NoticeAlert notice={state.notice} onDismiss={station.dismissNotice} /> : null}

      {state.member && state.step !== "identify" && state.step !== "done" ? (
        <MemberBar card={state.member.card} onNextPerson={station.nextPerson} disabled={station.busy} />
      ) : null}

      {state.step === "identify" ? (
        <IdentifyStep
          station={station}
          focus={focus}
          onCamera={() => setCameraFor("member")}
          onChooseFromList={() => setListOpen(true)}
        />
      ) : null}
      {state.step === "member" ? <MemberStep station={station} /> : null}
      {state.step === "scan" ? <ScanStep station={station} focus={focus} onCamera={() => setCameraFor("item")} /> : null}
      {state.step === "review" ? <ReviewStep station={station} /> : null}
      {state.step === "done" ? <DoneStep station={station} /> : null}

      <CameraDialog
        target={cameraTarget}
        listCount={state.staged.length}
        notice={cameraNotice}
        onCode={station.handleScan}
        onClose={() => setCameraFor(null)}
      />

      <BarcodeListDialog
        open={listOpen}
        onOpenChange={(open) => (sync.isSyncing() ? undefined : setListOpen(open))}
        cards={station.cards}
        onSelect={(card) => {
          setListOpen(false)
          void station.scanMember(card.nfc_value)
        }}
        onRegister={() => {
          setListOpen(false)
          station.startRegistration()
        }}
      />

      <RegisterDialog
        code={state.unregistered}
        viewer={viewer}
        busy={station.busy}
        onSubmit={station.registerCard}
        onCancel={station.cancelRegistration}
      />

      <ConfirmDialog
        open={state.collision !== null}
        onOpenChange={(open) => {
          if (!open) station.dismissCollision()
        }}
        title={`${state.member?.card.member_name ?? "This member"} already has this`}
        description={
          state.collision
            ? `"${state.collision.equipment.name}" is already checked out to ${state.member?.card.member_name ?? "this member"}. Return it now instead?`
            : undefined
        }
        confirmLabel="Yes, return it"
        cancelLabel="No, leave it"
        onConfirm={station.returnCollision}
      />

      <InstallHelpDialog
        open={installHelpOpen}
        onOpenChange={(open) => (sync.isSyncing() ? undefined : setInstallHelpOpen(open))}
      />

      <RejectedDialog open={rejectedOpen} rejected={sync.rejected} onAcknowledge={sync.acknowledge} />
      <SyncLockDialog open={sync.syncing} progress={sync.progress} waiting={sync.queue.length} />
    </Page>
  )
}
