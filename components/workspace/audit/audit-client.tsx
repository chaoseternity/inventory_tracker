"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { InfoIcon } from "lucide-react"
import useSWR from "swr"
import { toast } from "sonner"

import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { AuditHome } from "@/components/workspace/audit/audit-home"
import { AuditRunning } from "@/components/workspace/audit/audit-running"
import { AuditStartDialog } from "@/components/workspace/audit/audit-start-dialog"
import { fetcher } from "@/lib/client/api"
import type { StartAuditValues } from "@/lib/client/audit/api"
import type { CatalogueEntry } from "@/lib/client/audit/scan-code"
import { withCatalogueStatus, type ActiveAudit, type CatalogueStatus } from "@/lib/client/audit/tally"
import { useAuditSession, type ScanOutcome } from "@/lib/client/audit/use-audit-session"
import type { AuditSession } from "@/lib/types"

export type AuditCatalogueEntry = CatalogueEntry & CatalogueStatus

const SCAN_TOAST_ID = "audit-scan"

function announceScan(outcome: ScanOutcome) {
  // One toast that is replaced by the next scan, so a fast scanner does not stack them up.
  if (outcome.kind === "counted") toast.success(`Counted: ${outcome.text}`, { id: SCAN_TOAST_ID })
  else if (outcome.kind === "already") toast.warning(`Already counted: ${outcome.text}`, { id: SCAN_TOAST_ID })
  else toast.error(outcome.text, { id: SCAN_TOAST_ID })
}

/**
 * /audit. While an audit is running the page is the audit; otherwise it is the start screen
 * with the past audits. It switches by itself when another admin starts or finishes one.
 */
export function AuditClient({
  initialAudit,
  history,
  catalogue,
  viewerName,
}: {
  initialAudit: ActiveAudit | null
  history: AuditSession[]
  catalogue: AuditCatalogueEntry[]
  viewerName: string
}) {
  const router = useRouter()
  // The equipment list knows what audit records do not: which items are in a running event.
  const { data: equipment, mutate: refreshEquipment } = useSWR<AuditCatalogueEntry[]>("/api/equipment", fetcher, {
    fallbackData: catalogue,
    revalidateOnFocus: false,
  })
  const liveCatalogue = equipment ?? catalogue

  const audit = useAuditSession({ initial: initialAudit, catalogue: liveCatalogue, onScanOutcome: announceScan })
  const [startDialog, setStartDialog] = React.useState<{ open: boolean; startOver: boolean }>({
    open: false,
    startOver: false,
  })

  // Closing a dialog hands the keyboard back to the scan field, so a barcode scanner keeps
  // working without a click. Not on touch screens, where it would open the on-screen keyboard.
  const scanInputRef = React.useRef<HTMLInputElement | null>(null)
  const scanFieldFocus = React.useCallback((): HTMLElement | boolean => {
    if (window.matchMedia?.("(pointer: coarse)").matches) return true
    return scanInputRef.current ?? true
  }, [])

  const records = React.useMemo(
    () => (audit.audit ? withCatalogueStatus(audit.audit.records, liveCatalogue) : []),
    [audit.audit, liveCatalogue]
  )

  // Another admin finished or replaced the audit: the list of past audits has a new entry.
  const endedId = audit.endedElsewhere?.id
  React.useEffect(() => {
    if (endedId !== undefined) router.refresh()
  }, [endedId, router])

  const start = async (values: StartAuditValues, replaceExisting: boolean) => {
    const created = await audit.start(values, replaceExisting)
    void refreshEquipment()
    router.refresh()
    return created
  }

  const finish = async (markMissingInCatalog: boolean) => {
    const finished = await audit.finish(markMissingInCatalog)
    if (!finished) return
    toast.success("Audit finished", {
      description: `${finished.found_count} of ${finished.total_items} counted, ${finished.missing_count} not counted.`,
    })
    router.push(`/audit/${finished.id}`)
    router.refresh()
  }

  const ended = audit.endedElsewhere
  const notice = ended ? (
    <Alert>
      <InfoIcon />
      <AlertTitle>“{ended.name}” is no longer running</AlertTitle>
      <AlertDescription>
        Another admin finished it or replaced it with a new audit.{" "}
        <Link href={`/audit/${ended.id}`}>Open its report</Link>
      </AlertDescription>
      <AlertAction>
        <Button variant="ghost" size="sm" onClick={audit.dismissEndedElsewhere}>
          Dismiss
        </Button>
      </AlertAction>
    </Alert>
  ) : null

  return (
    <>
      {audit.audit ? (
        <AuditRunning
          key={audit.audit.session.id}
          session={audit.audit.session}
          records={records}
          viewerName={viewerName}
          notice={notice}
          syncError={audit.syncError}
          isSyncing={audit.isSyncing}
          onSync={() => {
            void audit.sync()
            void refreshEquipment()
          }}
          queued={audit.queued}
          lastScan={audit.lastScan}
          onScan={audit.submitScan}
          onFinish={finish}
          onStartOver={() => setStartDialog({ open: true, startOver: true })}
          inputRef={scanInputRef}
          scanFieldFocus={scanFieldFocus}
        />
      ) : (
        <AuditHome history={history} notice={notice} onStart={() => setStartDialog({ open: true, startOver: false })} />
      )}
      <AuditStartDialog
        open={startDialog.open}
        onOpenChange={(open) => setStartDialog((current) => ({ ...current, open }))}
        running={audit.audit}
        startOver={startDialog.startOver}
        onStart={start}
        onContinue={audit.sync}
        finalFocus={scanFieldFocus}
      />
    </>
  )
}
