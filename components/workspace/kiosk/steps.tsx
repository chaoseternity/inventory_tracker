"use client"

import * as React from "react"
import {
  ArrowDownLeftIcon,
  ArrowUpRightIcon,
  BarcodeIcon,
  CameraIcon,
  ChevronDownIcon,
  CircleCheckIcon,
  CloudOffIcon,
  PackageIcon,
  ScanLineIcon,
  Undo2Icon,
  UserPlusIcon,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item"
import { Spinner } from "@/components/ui/spinner"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ItemSearch } from "@/components/workspace/kiosk/item-search"
import { NoticeAlert, StagedList } from "@/components/workspace/kiosk/parts"
import { DueBadge, StatusBadge } from "@/components/workspace/status"
import { dueState, pluralize } from "@/lib/client/format"
import {
  batchDoneText,
  memberLoans,
  createEquipmentSuggester,
  suggestionMark,
  type MemberLoan,
} from "@/lib/client/kiosk/station"
import type { Station } from "@/lib/client/kiosk/use-station"
import { equipmentLabelCode } from "@/lib/equipment-code"
import { formatDate, formatDateTime } from "@/lib/timezone"
import type { Equipment } from "@/lib/types"
import { useNow } from "@/lib/use-now"

const BIG = "h-14 px-6 text-base"

// ---------------------------------------------------------------------------
// 1. Who is it for?
// ---------------------------------------------------------------------------

export function IdentifyStep({ station, onCamera }: { station: Station; onCamera: () => void }) {
  const [typing, setTyping] = React.useState(false)
  const [typed, setTyped] = React.useState("")

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Choose the member ({station.cards.length})</CardTitle>
          <CardDescription>Who is checking out or returning?</CardDescription>
          <CardAction className="flex flex-wrap justify-end gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
                <BarcodeIcon data-icon="inline-start" />
                Scan a card
                <ChevronDownIcon data-icon="inline-end" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-52">
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    onClick={() => {
                      setTyped("")
                      setTyping(true)
                    }}
                  >
                    <BarcodeIcon />
                    Type the barcode
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={onCamera}>
                    <CameraIcon />
                    Use the camera
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button variant="outline" size="sm" onClick={station.startRegistration}>
              <UserPlusIcon data-icon="inline-start" />
              Register new member
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {station.cards.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No members registered yet. Register the first one to begin.
            </p>
          ) : (
            <ItemGroup className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {station.cards.map((card) => (
                <Item
                  key={card.id}
                  variant="outline"
                  render={<button type="button" disabled={station.busy} onClick={() => void station.scanMember(card.nfc_value)} />}
                  className="w-full text-left"
                >
                  <ItemContent>
                    <ItemTitle>{card.member_name}</ItemTitle>
                    {card.notes ? <ItemDescription>{card.notes}</ItemDescription> : null}
                  </ItemContent>
                  <ItemActions>
                    <Badge variant="secondary" className="font-mono">
                      {card.nfc_value}
                    </Badge>
                  </ItemActions>
                </Item>
              ))}
            </ItemGroup>
          )}
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ScanLineIcon className="size-3.5" />
            A USB or Bluetooth scanner also works here: scan the member&apos;s card.
          </p>
        </CardContent>
      </Card>

      {/* Typing a member barcode by hand: out of the way until it is asked for. */}
      <Dialog open={typing} onOpenChange={setTyping}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Member barcode</DialogTitle>
            <DialogDescription>Type the number printed on the member&apos;s card.</DialogDescription>
          </DialogHeader>
          <form
            id="member-barcode-form"
            onSubmit={(event) => {
              event.preventDefault()
              const value = typed.trim()
              if (!value) return
              setTyping(false)
              setTyped("")
              void station.scanMember(value)
            }}
          >
            <Input
              aria-label="Member barcode"
              className="font-mono"
              autoFocus
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
          </form>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTyping(false)}>
              Cancel
            </Button>
            <Button type="submit" form="member-barcode-form" disabled={station.busy || !typed.trim()}>
              Continue
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

// ---------------------------------------------------------------------------
// 2a. Check out or return?
// ---------------------------------------------------------------------------

function LoanRow({ loan, now }: { loan: MemberLoan; now: number | null }) {
  return (
    <Item variant="outline">
      <ItemContent className="min-w-0">
        <ItemTitle>{loan.name}</ItemTitle>
        <ItemDescription>
          <span className="font-mono">{loan.code}</span> · {loan.location || "Media Room"}
          {loan.since ? ` · since ${formatDateTime(loan.since)}` : ""}
          {loan.notes ? ` · ${loan.notes}` : ""}
        </ItemDescription>
      </ItemContent>
      {loan.dueAt && now !== null ? (
        <ItemActions>
          <DueBadge due={dueState(loan.dueAt, now)} />
        </ItemActions>
      ) : null}
    </Item>
  )
}

export function MemberStep({ station }: { station: Station }) {
  const now = useNow()
  const member = station.state.member
  const loans = React.useMemo(() => (member ? memberLoans(member, station.equipment) : []), [member, station.equipment])
  if (!member) return null

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-3 sm:grid-cols-2">
        <Button className="h-28 flex-col gap-1 text-xl" autoFocus onClick={() => station.chooseMode("checkout")}>
          <ArrowUpRightIcon className="size-7" />
          Check out
          <span className="text-sm font-normal">Take equipment with you</span>
        </Button>
        <Button variant="secondary" className="h-28 flex-col gap-1 text-xl" onClick={() => station.chooseMode("return")}>
          <ArrowDownLeftIcon className="size-7" />
          Return
          <span className="text-sm font-normal">
            {loans.length === 0 ? "Nothing out right now" : `${pluralize(loans.length, "item")} out now`}
          </span>
        </Button>
      </div>

      <Tabs defaultValue="out">
        <TabsList>
          <TabsTrigger value="out">
            Out now
            <Badge variant="secondary">{loans.length}</Badge>
          </TabsTrigger>
          <TabsTrigger value="history">
            History
            <Badge variant="outline">{member.history.length}</Badge>
          </TabsTrigger>
        </TabsList>
        <TabsContent value="out">
          {loans.length === 0 ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <PackageIcon />
                </EmptyMedia>
                <EmptyTitle>Nothing checked out</EmptyTitle>
                <EmptyDescription>{member.card.member_name} has no equipment out at the moment.</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button variant="outline" onClick={() => station.chooseMode("checkout")}>
                  <ArrowUpRightIcon data-icon="inline-start" />
                  Check out equipment
                </Button>
              </EmptyContent>
            </Empty>
          ) : (
            <ItemGroup className="gap-2">
              {loans.map((loan) => (
                <LoanRow key={loan.equipmentId} loan={loan} now={now} />
              ))}
            </ItemGroup>
          )}
        </TabsContent>
        <TabsContent value="history">
          {member.history.length === 0 ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyTitle>No past loans</EmptyTitle>
                <EmptyDescription>Nothing has been checked out with this barcode before.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="overflow-hidden rounded-lg border">
              <Table>
                <TableHeader className="bg-muted">
                  <TableRow>
                    <TableHead>Equipment</TableHead>
                    <TableHead className="hidden md:table-cell">Code</TableHead>
                    <TableHead>Checked out</TableHead>
                    <TableHead className="hidden sm:table-cell">Returned</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {member.history.map((record) => (
                    <TableRow key={record.id}>
                      <TableCell className="font-medium whitespace-normal">{record.equipment_name}</TableCell>
                      <TableCell className="hidden font-mono md:table-cell">
                        {equipmentLabelCode({ id: record.equipment_id, serial_number: record.equipment_serial_number })}
                      </TableCell>
                      <TableCell>{formatDate(record.checked_out_at)}</TableCell>
                      <TableCell className="hidden sm:table-cell">
                        {record.returned_at ? formatDate(record.returned_at) : "—"}
                      </TableCell>
                      <TableCell>
                        {record.returned_at ? (
                          <StatusBadge tone="gray">Returned</StatusBadge>
                        ) : (
                          <StatusBadge tone="amber">Out</StatusBadge>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 2b. Build the list
// ---------------------------------------------------------------------------

export function ScanStep({ station, focus, onCamera }: { station: Station; focus: boolean; onCamera: () => void }) {
  const { member, mode, staged, scanNotice } = station.state
  const equipment = station.equipment

  const held = React.useMemo(() => {
    if (!member) return new Set<number>()
    return new Set(memberLoans(member, equipment).map((loan) => loan.equipmentId))
  }, [member, equipment])
  const stagedIds = React.useMemo(() => new Set(staged.map((item) => item.id)), [staged])

  const search = React.useMemo(
    () => createEquipmentSuggester({ equipment, mode: mode ?? "checkout", held, staged: stagedIds }),
    [equipment, mode, held, stagedIds]
  )
  const markFor = React.useCallback(
    (item: Equipment) => suggestionMark(item, { mode: mode ?? "checkout", held, staged: stagedIds }),
    [mode, held, stagedIds]
  )

  if (!member || !mode) return null

  // Shortcuts for a tap instead of a scan: what the member has when returning, otherwise
  // the first items of the catalogue (as the old station offered).
  const quick = mode === "return" ? equipment.filter((item) => held.has(item.id)) : equipment.slice(0, 10)

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h3 className="text-lg font-semibold">{mode === "checkout" ? "Scan the items to check out" : "Scan the items to return"}</h3>
        <p className="text-sm text-muted-foreground">
          Scan each item once. They appear below in the order you scan them.
        </p>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        <ItemSearch
          search={search}
          markFor={markFor}
          onCode={(code) => station.scanItem(code)}
          onPick={(item) => station.scanItem(item.serial_number || String(item.id), item)}
          disabled={station.sync.syncing}
          focus={focus}
        />
        <Button variant="outline" className="h-14 px-5 text-base" onClick={onCamera}>
          <CameraIcon data-icon="inline-start" />
          Camera
        </Button>
      </div>

      {scanNotice ? <NoticeAlert notice={scanNotice} onDismiss={station.dismissScanNotice} /> : null}

      {staged.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BarcodeIcon />
            </EmptyMedia>
            <EmptyTitle>Nothing scanned yet</EmptyTitle>
            <EmptyDescription>
              {mode === "checkout"
                ? "Scan the barcode or QR label on each item you are taking."
                : "Scan the barcode or QR label on each item you are bringing back."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">{pluralize(staged.length, "item")} in the list</p>
          <StagedList items={staged} onRemove={station.removeItem} disabled={station.busy} />
        </div>
      )}

      {quick.length > 0 ? (
        <Collapsible>
          <CollapsibleTrigger render={<Button variant="ghost" size="sm" className="text-muted-foreground" />}>
            <ChevronDownIcon data-icon="inline-start" />
            {mode === "return" ? "Tap to add what this member has" : "Tap to add without scanning"}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="flex flex-wrap gap-2 pt-2">
              {quick.map((item) => (
                <Button
                  key={item.id}
                  variant="outline"
                  className="h-10"
                  disabled={stagedIds.has(item.id)}
                  onClick={() => station.scanItem(item.serial_number || item.name, item)}
                >
                  {item.name}
                </Button>
              ))}
            </div>
          </CollapsibleContent>
        </Collapsible>
      ) : null}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
        <Button variant="outline" className={BIG} disabled={station.busy} onClick={station.back}>
          Back
        </Button>
        <Button className={`${BIG} sm:min-w-64`} disabled={staged.length === 0 || station.busy} onClick={station.review}>
          Review {pluralize(staged.length, "item")}
        </Button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 3. Confirm
// ---------------------------------------------------------------------------

export function ReviewStep({ station }: { station: Station }) {
  const { member, mode, staged, scanNotice } = station.state
  if (!member || !mode) return null
  const count = pluralize(staged.length, "item")
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h3 className="text-lg font-semibold">
          {mode === "checkout"
            ? `Check out ${count} to ${member.card.member_name}?`
            : `Return ${count} from ${member.card.member_name}?`}
        </h3>
        <p className="text-sm text-muted-foreground">
          {mode === "checkout"
            ? "All of them are checked out together, or none if one is no longer available."
            : "All of them are returned together, or none if one cannot be returned."}
        </p>
      </div>

      {scanNotice ? <NoticeAlert notice={scanNotice} onDismiss={station.dismissScanNotice} /> : null}

      <StagedList items={staged} onRemove={station.removeItem} disabled={station.busy} />

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
        <Button variant="outline" className={BIG} disabled={station.busy} onClick={station.back}>
          Back to scanning
        </Button>
        <Button
          className="h-16 px-8 text-lg sm:min-w-72"
          autoFocus
          disabled={station.busy || staged.length === 0}
          onClick={() => void station.confirm()}
        >
          {station.busy ? (
            <Spinner data-icon="inline-start" />
          ) : mode === "checkout" ? (
            <ArrowUpRightIcon data-icon="inline-start" />
          ) : (
            <ArrowDownLeftIcon data-icon="inline-start" />
          )}
          {mode === "checkout" ? `Check out ${count}` : `Return ${count}`}
        </Button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 4. Done
// ---------------------------------------------------------------------------

export function DoneStep({ station }: { station: Station }) {
  const now = useNow()
  const { receipt, member, scanNotice } = station.state
  // "Next person" takes the focus as soon as the buttons are usable again, so Enter moves on.
  const nextRef = React.useRef<HTMLButtonElement | null>(null)
  const busy = station.busy
  React.useEffect(() => {
    if (!busy) nextRef.current?.focus()
  }, [busy])
  if (!receipt) return null
  const headline = batchDoneText(receipt.mode, receipt.items.length, receipt.memberName)
  const firstName = receipt.memberName.split(" ")[0] || receipt.memberName

  return (
    <div className="flex flex-col gap-4">
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">{receipt.queued ? <CloudOffIcon /> : <CircleCheckIcon />}</EmptyMedia>
          <EmptyTitle className="text-xl">{receipt.reversal ? `Undone. ${headline}` : headline}</EmptyTitle>
          <EmptyDescription>
            {receipt.queued
              ? "No connection: this is saved on this device and is sent as soon as the connection is back."
              : receipt.mode === "return"
                ? "Thanks. These items are available again."
                : receipt.dueAt
                  ? `Bring ${receipt.items.length === 1 ? "it" : "them"} back by ${formatDateTime(receipt.dueAt)}.`
                  : "No due date was set for this loan."}
            {receipt.queued && receipt.mode === "checkout" ? " The due date is set when it is sent." : ""}
          </EmptyDescription>
        </EmptyHeader>
        {receipt.mode === "checkout" && receipt.dueAt && now !== null ? (
          <DueBadge due={dueState(receipt.dueAt, now)} />
        ) : null}
        <EmptyContent className="max-w-md">
          <ItemGroup className="gap-2">
            {receipt.items.map((item) => (
              <Item key={item.id} variant="outline" size="sm">
                <ItemContent className="min-w-0 text-left">
                  <ItemTitle>{item.name}</ItemTitle>
                  <ItemDescription className="font-mono">{item.code}</ItemDescription>
                </ItemContent>
              </Item>
            ))}
          </ItemGroup>
        </EmptyContent>
      </Empty>

      {scanNotice ? <NoticeAlert notice={scanNotice} onDismiss={station.dismissScanNotice} /> : null}

      <div className="grid gap-2 sm:grid-cols-2">
        <Button ref={nextRef} className="h-16 text-lg sm:col-span-2" disabled={station.busy} onClick={station.nextPerson}>
          Next person
        </Button>
        <Button variant="outline" className={BIG} disabled={station.busy || !member} onClick={station.continueWithMember}>
          More for {firstName}
        </Button>
        {receipt.reversal ? null : (
          <Button variant="outline" className={BIG} disabled={station.busy} onClick={() => void station.undo()}>
            {station.busy ? <Spinner data-icon="inline-start" /> : <Undo2Icon data-icon="inline-start" />}
            {receipt.mode === "checkout" ? "Undo: return these" : "Undo: check out again"}
          </Button>
        )}
      </div>
    </div>
  )
}
