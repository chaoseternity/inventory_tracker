"use client"

import * as React from "react"
import useSWR from "swr"
import { toast } from "sonner"
import { ArrowLeftRightIcon, BarcodeIcon, SearchXIcon } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { InputGroupAddon, InputGroupButton } from "@/components/ui/input-group"
import { CodeCombobox, type CodeSuggestion } from "@/components/workspace/code-combobox"
import { Page, PageHeader } from "@/components/workspace/page"
import { CameraView } from "@/components/workspace/scan/camera-view"
import { FoundItemDrawer } from "@/components/workspace/scan/found-item-drawer"
import { HandoverDialog, type HandoverResult } from "@/components/workspace/scan/handover-dialog"
import { EquipmentStatusBadge } from "@/components/workspace/status"
import { errorMessage, fetcher } from "@/lib/client/api"
import { equipmentEntries } from "@/lib/client/codes/equipment"
import { createCodeSearch } from "@/lib/client/codes/search"
import { claimHandover } from "@/lib/client/scan/actions"
import { useAutoFocus } from "@/lib/client/kiosk/use-auto-focus"
import { classifyScan, handoverTyping, SAME_CODE_DEDUPE_MS } from "@/lib/client/scan/codes"
import { playSound } from "@/lib/client/scan/sounds"
import { useWedgeScanner } from "@/lib/client/scan/use-wedge-scanner"
import { createDedupe } from "@/lib/client/scan/wedge"
import { equipmentLabelCode } from "@/lib/equipment-code"
import type { Equipment, Role } from "@/lib/types"

export interface ScanViewer {
  id: number
  name: string
  role: Role
  isAdmin: boolean
}

/**
 * Scan first: the camera is on as soon as the page opens, a USB or Bluetooth scanner works
 * anywhere on the page, and a code can be typed. An item opens with its actions; a handover
 * code is claimed straight away.
 */
export function ScanClient({ initialEquipment, viewer }: { initialEquipment: Equipment[]; viewer: ScanViewer }) {
  const { data: equipment = initialEquipment, mutate } = useSWR<Equipment[]>("/api/equipment", fetcher, {
    fallbackData: initialEquipment,
  })
  const equipmentRef = React.useRef(equipment)
  React.useEffect(() => {
    equipmentRef.current = equipment
  })

  const [typed, setTyped] = React.useState("")
  const [foundId, setFoundId] = React.useState<number | null>(null)
  const [unknown, setUnknown] = React.useState<string | null>(null)
  const [handover, setHandover] = React.useState<HandoverResult | null>(null)

  // A result is on screen: the camera stops reading and scanner keys are left alone.
  const showingResult = foundId !== null || handover !== null
  const showingResultRef = React.useRef(showingResult)
  React.useEffect(() => {
    showingResultRef.current = showingResult
  })
  // Set the moment a code starts being handled (the camera reads many times a second).
  const inFlightRef = React.useRef(false)
  const dedupe = React.useMemo(() => createDedupe(SAME_CODE_DEDUPE_MS), [])

  const handleCode = React.useCallback(
    async (rawCode: string, explicit = false) => {
      const code = rawCode.trim()
      if (!code || inFlightRef.current || showingResultRef.current) return
      // Typing a code or pulling a scanner's trigger is deliberate: the same code may be looked up again at once.
      if (explicit) dedupe.forget()
      if (dedupe.isRepeat(code, Date.now())) return
      inFlightRef.current = true
      dedupe.remember(code, Date.now())

      try {
        const meaning = classifyScan(equipmentRef.current, code)
        if (meaning.kind === "handover") {
          playSound("beep")
          setUnknown(null)
          setHandover({ status: "claiming", code: meaning.code })
          showingResultRef.current = true
          try {
            const claim = await claimHandover(meaning.code)
            const item = equipmentRef.current.find((e) => e.id === claim.checkout?.equipment_id) ?? null
            setHandover({ status: "claimed", code: meaning.code, item })
            toast.success(item ? `You now have ${item.name}.` : "Handover complete.")
            void mutate()
          } catch (error) {
            setHandover({ status: "failed", code: meaning.code, message: errorMessage(error) })
            toast.error(errorMessage(error))
          }
          // The result is on screen now; count the repeat window from here.
          dedupe.remember(code, Date.now())
        } else if (meaning.kind === "equipment") {
          playSound("beep")
          setUnknown(null)
          setFoundId(meaning.item.id)
          showingResultRef.current = true
        } else if (meaning.kind === "unknown") {
          setUnknown(meaning.code)
        }
      } finally {
        inFlightRef.current = false
      }
    },
    [dedupe, mutate]
  )

  useWedgeScanner(
    (code) => void handleCode(code, true),
    () => showingResultRef.current
  )

  // On a laptop the code field takes the cursor, so a code can be typed straight away.
  const inputRef = React.useRef<HTMLInputElement | null>(null)
  useAutoFocus(inputRef, !showingResult)

  const scanAnother = () => {
    setFoundId(null)
    setHandover(null)
    // The item just handled is probably still in front of the camera.
    dedupe.extend(Date.now())
  }

  const found = foundId === null ? null : (equipment.find((e) => e.id === foundId) ?? null)

  // Suggestions while typing: a handover code is recognised first, then items by code or name.
  const search = React.useMemo(() => createCodeSearch(equipmentEntries(equipment)), [equipment])
  const query = React.useDeferredValue(typed)
  const suggestions = React.useMemo<CodeSuggestion<Equipment | null>[]>(() => {
    const rows: CodeSuggestion<Equipment | null>[] = []
    const handover = handoverTyping(query)
    const meaning = classifyScan(equipment, query)
    if (meaning.kind === "handover") {
      rows.push({
        id: "handover",
        value: meaning.code,
        name: `Handover code ${meaning.code}`,
        detail: "Take over the item someone is handing to you",
        badge: <ArrowLeftRightIcon />,
        item: null,
      })
    } else if (handover?.state === "partial") {
      rows.push({
        id: "handover-partial",
        value: query.trim(),
        name: "Handover code",
        detail: "Type HD- and all 6 digits, then press Enter",
        badge: <ArrowLeftRightIcon />,
        item: null,
      })
    }
    for (const match of search(query)) {
      rows.push({
        id: `item-${match.item.id}`,
        value: equipmentLabelCode(match.item),
        name: match.name,
        code: match.code,
        nameRanges: match.nameRanges,
        codeRanges: match.codeRanges,
        badge: <EquipmentStatusBadge status={match.item.status} />,
        item: match.item,
      })
    }
    return rows
  }, [equipment, query, search])

  return (
    <Page width="narrow">
      <PageHeader
        title="Scan"
        description="Point the camera at an item's QR code or barcode. Handover codes (HD-123456) work too."
      />

      <CameraView onCode={(code) => void handleCode(code)} paused={showingResult} />

      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          const value = typed.trim()
          if (!value) return
          setTyped("")
          void handleCode(value, true)
        }}
      >
        <CodeCombobox
          size="lg"
          inputRef={inputRef}
          aria-label="Code or item name"
          placeholder="Type a code or a name, e.g. LP-KAM-001"
          autoCapitalize="characters"
          enterKeyHint="search"
          value={typed}
          onValueChange={setTyped}
          suggestions={suggestions}
          enterHint="looks up"
          emptyText={(text) => `No item matches “${text}”. Press Enter to look it up anyway.`}
          onPick={(suggestion) => {
            // A half-typed handover code is only a hint: keep typing.
            if (suggestion.id === "handover-partial") return
            setTyped("")
            void handleCode(suggestion.value, true)
          }}
        >
          <InputGroupAddon>
            <BarcodeIcon />
          </InputGroupAddon>
          <InputGroupAddon align="inline-end">
            <InputGroupButton type="submit" variant="default" size="sm" className="h-9 px-3" disabled={!typed.trim()}>
              Look up
            </InputGroupButton>
          </InputGroupAddon>
        </CodeCombobox>
        <p className="text-xs text-muted-foreground">
          A USB or Bluetooth scanner works anywhere on this page: just scan.
        </p>
      </form>

      {unknown ? (
        <Alert>
          <SearchXIcon />
          <AlertTitle>No item matches “{unknown}”</AlertTitle>
          <AlertDescription>
            Check the label and try again. A code must match an item&apos;s equipment ID, its name, or its EQ-number
            label.
          </AlertDescription>
        </Alert>
      ) : null}

      <FoundItemDrawer
        item={found}
        viewer={viewer}
        onClose={scanAnother}
        onChanged={() => void mutate()}
      />
      <HandoverDialog result={handover} onClose={scanAnother} />
    </Page>
  )
}
