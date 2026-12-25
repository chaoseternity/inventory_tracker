"use client"

import * as React from "react"
import {
  BarcodeIcon,
  CameraIcon,
  CameraOffIcon,
  CheckIcon,
  EllipsisIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  ScanLineIcon,
  TriangleAlertIcon,
} from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { InputGroupAddon, InputGroupButton } from "@/components/ui/input-group"
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item"
import { Progress, ProgressLabel, ProgressValue } from "@/components/ui/progress"
import { Spinner } from "@/components/ui/spinner"
import { AUDIT_CAMERA_ELEMENT_ID, AuditCamera } from "@/components/workspace/audit/audit-camera"
import { AuditFinishDialog } from "@/components/workspace/audit/audit-finish-dialog"
import { AuditRecords } from "@/components/workspace/audit/audit-records"
import { CodeCombobox, type CodeSuggestion } from "@/components/workspace/code-combobox"
import { Page, PageHeader, PageSection } from "@/components/workspace/page"
import { StatusBadge, type Tone } from "@/components/workspace/status"
import type { ScanMethod } from "@/lib/client/audit/scan-queue"
import { auditContributors, auditCounts, recentScans, scanMethodLabel } from "@/lib/client/audit/tally"
import type { ScanOutcome } from "@/lib/client/audit/use-audit-session"
import { useCameraScanner } from "@/lib/client/audit/use-camera-scanner"
import { createCodeSearch } from "@/lib/client/codes/search"
import { pluralize } from "@/lib/client/format"
import { equipmentLabelCode } from "@/lib/equipment-code"
import { formatDateTime, formatTime } from "@/lib/timezone"
import type { AuditRecord, AuditSession } from "@/lib/types"

const OUTCOME: Record<ScanOutcome["kind"], { tone: Tone; label: string }> = {
  counted: { tone: "green", label: "Counted" },
  already: { tone: "amber", label: "Already counted" },
  error: { tone: "red", label: "Not counted" },
}

/** The audit in progress: scan, watch the count go up, finish. */
export function AuditRunning({
  session,
  records,
  viewerName,
  notice,
  syncError,
  isSyncing,
  onSync,
  queued,
  lastScan,
  onScan,
  onFinish,
  onStartOver,
  inputRef,
  scanFieldFocus,
}: {
  session: AuditSession
  /** The audit's records with the live catalogue status laid over them. */
  records: AuditRecord[]
  viewerName: string
  notice?: React.ReactNode
  syncError: string | null
  isSyncing: boolean
  onSync: () => void
  queued: number
  lastScan: ScanOutcome | null
  onScan: (code: string, method: ScanMethod) => void
  onFinish: (markMissingInCatalog: boolean) => Promise<void>
  onStartOver: () => void
  /** The scan field, owned by the page so its dialogs can hand the focus back to it. */
  inputRef: React.RefObject<HTMLInputElement | null>
  scanFieldFocus: () => HTMLElement | boolean
}) {
  const [finishOpen, setFinishOpen] = React.useState(false)
  const camera = useCameraScanner({
    elementId: AUDIT_CAMERA_ELEMENT_ID,
    onDecode: (code) => onScan(code, "qr"),
  })

  // With the camera closed the field is ready for a barcode scanner or typing. On touch
  // screens it is left alone so the on-screen keyboard does not cover the page.
  const cameraOpen = camera.isOpen
  React.useEffect(() => {
    if (cameraOpen) return
    if (window.matchMedia?.("(pointer: coarse)").matches) return
    inputRef.current?.focus()
  }, [cameraOpen, inputRef])

  const counts = auditCounts(records)
  const recent = recentScans(records, 5)
  const contributors = auditContributors(records, viewerName)
  const me = viewerName.toLowerCase()

  // Suggestions while typing: items of this audit by label code or name, the ones still to
  // count first. Picking one counts it, exactly as typing its code would.
  const [typed, setTyped] = React.useState("")
  const search = React.useMemo(
    () =>
      createCodeSearch(
        records.map((record) => ({
          item: record,
          code: equipmentLabelCode({ id: record.equipment_id, serial_number: record.equipment_serial_number }),
          name: record.equipment_name ?? `Item #${record.equipment_id}`,
          aliases: [`EQ-${record.equipment_id}`, String(record.equipment_id)],
          later: record.scanned_at !== null,
        }))
      ),
    [records]
  )
  const query = React.useDeferredValue(typed)
  const suggestions = React.useMemo<CodeSuggestion<AuditRecord>[]>(
    () =>
      search(query).map((match) => ({
        id: String(match.item.id),
        value: match.code,
        name: match.name,
        code: match.code,
        detail: match.item.equipment_location || undefined,
        nameRanges: match.nameRanges,
        codeRanges: match.codeRanges,
        badge:
          match.item.scanned_at !== null ? (
            <StatusBadge tone="green">Counted</StatusBadge>
          ) : (
            <StatusBadge tone="gray">Not counted</StatusBadge>
          ),
        item: match.item,
      })),
    [query, search]
  )

  const submitTyped = (event: React.FormEvent) => {
    event.preventDefault()
    // Clear at once, so the next scan from a barcode scanner starts in an empty field.
    const value = typed
    setTyped("")
    if (value.trim()) onScan(value, "manual")
  }

  const finish = async (markMissingInCatalog: boolean) => {
    if (camera.isOpen) await camera.stop()
    await onFinish(markMissingInCatalog)
  }

  return (
    <Page width="wide">
      <PageHeader
        title={session.name}
        description={`Started by ${session.started_by_name || "an admin"} on ${formatDateTime(session.started_at)}. Every admin can count at the same time — by camera, barcode scanner or typing — and this page keeps itself up to date.`}
        actions={
          <>
            <Button variant="outline" onClick={onSync} disabled={isSyncing}>
              {isSyncing ? <Spinner data-icon="inline-start" /> : <RefreshCwIcon data-icon="inline-start" />}
              Refresh
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" size="icon" aria-label="More actions" />}>
                <EllipsisIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-56">
                <DropdownMenuItem variant="destructive" onClick={onStartOver}>
                  <RotateCcwIcon />
                  Cancel this audit and start over…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              onClick={() => {
                onSync() // review the freshest counts and catalogue statuses
                setFinishOpen(true)
              }}
            >
              <CheckIcon data-icon="inline-start" />
              Finish audit
            </Button>
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <StatusBadge tone="blue">In progress</StatusBadge>
          {session.notes ? <span>{session.notes}</span> : null}
        </div>
      </PageHeader>

      {notice}
      {syncError ? (
        <Alert variant="destructive">
          <TriangleAlertIcon />
          <AlertTitle>This page is not updating</AlertTitle>
          <AlertDescription>{syncError} The counts below are the last ones received.</AlertDescription>
        </Alert>
      ) : null}

      <Card>
        <CardContent className="flex flex-col gap-3">
          <Progress value={counts.percent} aria-label="Items counted">
            <ProgressLabel>
              {counts.counted} of {pluralize(counts.total, "item")} counted
            </ProgressLabel>
            <ProgressValue />
          </Progress>
          {contributors.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-foreground">Counted by</span>
              {contributors.map((person) => (
                <Badge key={person.name} variant="secondary">
                  {person.name}
                  {person.isCurrent ? " (you)" : ""} · {person.count}
                </Badge>
              ))}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <div className="grid items-start gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Scan or type an item</CardTitle>
            <CardDescription>
              Label code, printed EQ- label, name or item number. A barcode scanner sends it by itself; when typing,
              pick a match or press Enter.
            </CardDescription>
            <CardAction>
              {camera.isOpen ? (
                <Button variant="outline" onClick={() => void camera.stop()}>
                  <CameraOffIcon data-icon="inline-start" />
                  Close camera
                </Button>
              ) : (
                <Button variant="outline" onClick={() => void camera.start("environment")}>
                  <CameraIcon data-icon="inline-start" />
                  Use camera
                </Button>
              )}
            </CardAction>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <form onSubmit={submitTyped}>
              <CodeCombobox
                size="lg"
                mono
                inputRef={inputRef}
                placeholder="Scan or type a code or name, e.g. LP-KAM-001"
                aria-label="Item code or name"
                autoCapitalize="off"
                enterKeyHint="done"
                value={typed}
                onValueChange={setTyped}
                suggestions={suggestions}
                enterHint="counts"
                emptyText={(text) => `No item of this audit matches “${text}”. Press Enter to try it anyway.`}
                onPick={(suggestion) => {
                  setTyped("")
                  onScan(suggestion.value, "manual")
                  inputRef.current?.focus()
                }}
              >
                <InputGroupAddon>
                  <BarcodeIcon />
                </InputGroupAddon>
                <InputGroupAddon align="inline-end">
                  <InputGroupButton type="submit" variant="secondary" size="sm">
                    Count item
                  </InputGroupButton>
                </InputGroupAddon>
              </CodeCombobox>
            </form>

            <div role="status" aria-live="polite" className="flex min-h-5 flex-wrap items-center gap-2 text-sm">
              {lastScan ? (
                <>
                  <StatusBadge tone={OUTCOME[lastScan.kind].tone}>{OUTCOME[lastScan.kind].label}</StatusBadge>
                  <span className="min-w-0 break-words">{lastScan.text}</span>
                </>
              ) : (
                <span className="text-muted-foreground">The result of each scan shows here.</span>
              )}
              {queued > 0 ? (
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <Spinner />
                  Sending scans… {queued} more waiting
                </span>
              ) : null}
            </div>

            {camera.isOpen ? <AuditCamera camera={camera} /> : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Just counted</CardTitle>
            <CardDescription>The latest scans from everyone.</CardDescription>
          </CardHeader>
          <CardContent>
            {recent.length === 0 ? (
              <Empty className="p-2">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <ScanLineIcon />
                  </EmptyMedia>
                  <EmptyTitle>Nothing counted yet</EmptyTitle>
                  <EmptyDescription>Scan the first item to start the count.</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <ItemGroup className="gap-1">
                {recent.map((record) => (
                  <Item key={record.id} size="xs" className="px-0">
                    <ItemContent>
                      <ItemTitle>{record.equipment_name ?? `Item #${record.equipment_id}`}</ItemTitle>
                      <ItemDescription>
                        {record.scanned_by_name || "Admin"}
                        {record.scanned_by_name?.toLowerCase() === me ? " (you)" : ""} · {formatTime(record.scanned_at)}{" "}
                        · {scanMethodLabel(record.method)}
                      </ItemDescription>
                    </ItemContent>
                  </Item>
                ))}
              </ItemGroup>
            )}
          </CardContent>
        </Card>
      </div>

      <PageSection title="Items in this audit">
        <AuditRecords records={records} currentUserName={viewerName} running />
      </PageSection>

      <AuditFinishDialog
        open={finishOpen}
        onOpenChange={setFinishOpen}
        records={records}
        queued={queued}
        onFinish={finish}
        finalFocus={scanFieldFocus}
      />
    </Page>
  )
}
