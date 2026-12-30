"use client"

import * as React from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useForm } from "react-hook-form"
import useSWR from "swr"
import { CircleAlertIcon, UserPlusIcon } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item"
import { Progress, ProgressLabel, ProgressValue } from "@/components/ui/progress"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { NoticeAlert } from "@/components/workspace/kiosk/parts"
import { StatusBadge } from "@/components/workspace/status"
import { CameraView } from "@/components/workspace/scan/camera-view"
import { errorMessage, fetcher } from "@/lib/client/api"
import { pluralize } from "@/lib/client/format"
import {
  buildRegisterInput,
  linkOptions,
  NO_LINK,
  RegisterFormSchema,
  type RegisterFormValues,
} from "@/lib/client/kiosk/register-form"
import { queueTypeLabel, type Notice } from "@/lib/client/kiosk/station"
import type { SyncProgress } from "@/lib/client/kiosk/use-offline-sync"
import type { RegisterInput } from "@/lib/client/kiosk/use-station"
import { SAME_CODE_DEDUPE_MS } from "@/lib/client/scan/codes"
import { createDedupe } from "@/lib/client/scan/wedge"
import type { RejectedAction } from "@/lib/offlineSync"
import { formatDateTime } from "@/lib/timezone"
import type { NFCCard } from "@/lib/types"

export interface KioskViewer {
  id: number
  name: string
  isAdmin: boolean
}

// ---------------------------------------------------------------------------
// Register a barcode
// ---------------------------------------------------------------------------

export function RegisterDialog({
  code,
  viewer,
  busy,
  onSubmit,
  onCancel,
}: {
  /** The barcode to register; null keeps the dialog closed. */
  code: string | null
  viewer: KioskViewer
  busy: boolean
  onSubmit: (input: RegisterInput) => Promise<boolean>
  onCancel: () => void
}) {
  return (
    <Dialog
      open={code !== null}
      onOpenChange={(open) => {
        if (!open) onCancel()
      }}
    >
      <DialogContent>
        {code !== null ? (
          <RegisterForm key={code} code={code} viewer={viewer} busy={busy} onSubmit={onSubmit} onCancel={onCancel} />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function RegisterForm({
  code,
  viewer,
  busy,
  onSubmit,
  onCancel,
}: {
  code: string
  viewer: KioskViewer
  busy: boolean
  onSubmit: (input: RegisterInput) => Promise<boolean>
  onCancel: () => void
}) {
  const [link, setLink] = React.useState<string>(NO_LINK)
  const [problem, setProblem] = React.useState<string | null>(null)
  // Only an admin may link a barcode to someone else, so only an admin needs the member list.
  const { data: directory, error: directoryError } = useSWR<{ id: number; name: string; email?: string }[]>(
    viewer.isAdmin ? "/api/users" : null,
    fetcher,
    { revalidateOnFocus: false }
  )
  const options = linkOptions(directory ?? [])

  const {
    register,
    handleSubmit,
    getValues,
    setValue,
    formState: { errors },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(RegisterFormSchema),
    defaultValues: { nfc_value: code, member_name: "", notes: "" },
  })

  /** Linking to an account: offer that account's name if no name has been typed yet. */
  const changeLink = (next: string) => {
    setLink(next)
    if (next === NO_LINK || getValues("member_name").trim()) return
    const name = next === String(viewer.id) ? viewer.name : directory?.find((u) => String(u.id) === next)?.name
    if (name) setValue("member_name", name, { shouldValidate: true })
  }

  const submit = handleSubmit(async (values) => {
    setProblem(null)
    try {
      await onSubmit(buildRegisterInput(values, link))
    } catch (error) {
      setProblem(errorMessage(error))
    }
  })

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Register a new member</DialogTitle>
        <DialogDescription>
          Enter the member&apos;s name and they can check equipment out straight away. The barcode is filled in for
          you; change it only if their card shows a different one.
        </DialogDescription>
      </DialogHeader>

      <FieldGroup>
        <Field data-invalid={!!errors.member_name}>
          <FieldLabel htmlFor="register-name">Member name</FieldLabel>
          <Input
            id="register-name"
            placeholder="e.g. Jo Lim, or Crew member 4"
            autoComplete="off"
            autoFocus
            aria-invalid={!!errors.member_name}
            {...register("member_name")}
          />
          <FieldError errors={[errors.member_name]} />
        </Field>
        <Field data-invalid={!!errors.nfc_value}>
          <FieldLabel htmlFor="register-barcode">Barcode</FieldLabel>
          <Input
            id="register-barcode"
            className="font-mono"
            autoComplete="off"
            aria-invalid={!!errors.nfc_value}
            {...register("nfc_value")}
          />
          <FieldError errors={[errors.nfc_value]} />
        </Field>
        <Field data-invalid={!!errors.notes}>
          <FieldLabel htmlFor="register-notes">Notes (optional)</FieldLabel>
          <Input
            id="register-notes"
            placeholder="e.g. Video team, student ID 12345"
            autoComplete="off"
            aria-invalid={!!errors.notes}
            {...register("notes")}
          />
          <FieldError errors={[errors.notes]} />
        </Field>

        {viewer.isAdmin ? (
          <Field>
            <FieldLabel htmlFor="register-link">Link to an account (optional)</FieldLabel>
            <Select value={link} onValueChange={(next) => changeLink((next as string | null) ?? NO_LINK)} items={options}>
              <SelectTrigger id="register-link" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  {options.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <FieldDescription>
              Loans made with a linked barcode appear on that member&apos;s profile and get return reminders.
            </FieldDescription>
            {directoryError ? (
              <FieldError>Could not load the member list: {errorMessage(directoryError)}</FieldError>
            ) : null}
          </Field>
        ) : (
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="register-link-me">This is my own barcode</FieldLabel>
              <FieldDescription>
                Links it to your account ({viewer.name}), so these loans appear on your profile and you get return
                reminders.
              </FieldDescription>
            </FieldContent>
            <Switch
              id="register-link-me"
              checked={link !== NO_LINK}
              onCheckedChange={(checked) => changeLink(checked ? String(viewer.id) : NO_LINK)}
            />
          </Field>
        )}
      </FieldGroup>

      {problem ? (
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>Not registered</AlertTitle>
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      ) : null}

      <DialogFooter>
        <Button type="button" variant="outline" className="h-10" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" className="h-10" disabled={busy}>
          {busy ? <Spinner data-icon="inline-start" /> : <UserPlusIcon data-icon="inline-start" />}
          Save and continue
        </Button>
      </DialogFooter>
    </form>
  )
}

// ---------------------------------------------------------------------------
// Pick a member from the list
// ---------------------------------------------------------------------------

export function BarcodeListDialog({
  open,
  onOpenChange,
  cards,
  onSelect,
  onRegister,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  cards: NFCCard[]
  onSelect: (card: NFCCard) => void
  onRegister: () => void
}) {
  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Members"
      description="Choose who is checking out or returning"
    >
      <Command>
        <CommandInput placeholder={`Search ${pluralize(cards.length, "member")}…`} />
        <CommandList>
          <CommandEmpty>{cards.length === 0 ? "No members registered yet." : "No member matches that."}</CommandEmpty>
          {cards.length > 0 ? (
            <CommandGroup heading="Members">
              {cards.map((card) => (
                <CommandItem
                  key={card.id}
                  value={`${card.member_name} ${card.nfc_value} ${card.notes ?? ""}`}
                  onSelect={() => onSelect(card)}
                >
                  <span className="truncate">{card.member_name}</span>
                  {card.notes ? <span className="truncate text-xs text-muted-foreground">{card.notes}</span> : null}
                  <CommandShortcut className="font-mono tracking-normal">{card.nfc_value}</CommandShortcut>
                </CommandItem>
              ))}
            </CommandGroup>
          ) : null}
          <CommandGroup heading="Someone new">
            <CommandItem value="register new member" onSelect={onRegister}>
              <UserPlusIcon />
              Register a new member
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  )
}

// ---------------------------------------------------------------------------
// Camera
// ---------------------------------------------------------------------------

export function CameraDialog({
  target,
  listCount,
  notice,
  onCode,
  onClose,
}: {
  /** What the camera is reading for; null keeps the dialog closed. */
  target: "member" | "item" | null
  listCount: number
  /** Result of the latest scan, shown under the picture. */
  notice: Notice | null
  onCode: (code: string) => void
  onClose: () => void
}) {
  // The camera reads the same code many times a second: a label counts once for as long as
  // it stays in view, and again only after it has been away for a moment.
  const dedupe = React.useMemo(() => createDedupe(SAME_CODE_DEDUPE_MS), [])
  const handle = (code: string) => {
    const value = code.trim()
    const now = Date.now()
    if (!value) return
    if (dedupe.isRepeat(value, now)) {
      dedupe.extend(now)
      return
    }
    dedupe.remember(value, now)
    onCode(value)
  }
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{target === "item" ? "Scan items with the camera" : "Scan the member barcode"}</DialogTitle>
          <DialogDescription>
            {target === "item"
              ? `Hold each label in front of the camera. ${pluralize(listCount, "item")} in the list so far.`
              : "Hold the barcode on the member's card in front of the camera."}
          </DialogDescription>
        </DialogHeader>
        {target !== null ? <CameraView onCode={handle} /> : null}
        {notice ? <NoticeAlert notice={notice} /> : null}
        <DialogFooter>
          <Button className="h-10" onClick={onClose}>
            {target === "item" ? "Done scanning" : "Close"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// Install as an app
// ---------------------------------------------------------------------------

export function InstallHelpDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Install the station as an app</DialogTitle>
          <DialogDescription>
            Run check out and return in its own window on this laptop, with no address bar or tabs. Once installed it
            gets a shortcut on the desktop and taskbar and opens straight into the station.
          </DialogDescription>
        </DialogHeader>
        <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm">
          <li>In Chrome or Edge, look at the right-hand end of the address bar.</li>
          <li>Choose the install icon (a screen with an arrow, or a plus sign).</li>
          <li>Or open the browser menu, then Apps (Edge) or Cast, save and share (Chrome), then Install.</li>
          <li>Confirm with Install.</li>
        </ol>
        <DialogFooter showCloseButton />
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// Station locked while saved actions are sent
// ---------------------------------------------------------------------------

export function SyncLockDialog({
  open,
  progress,
  waiting,
}: {
  open: boolean
  progress: SyncProgress | null
  waiting: number
}) {
  const total = progress?.total || waiting
  const percent = progress && progress.total > 0 ? Math.min(100, Math.round((progress.processed / progress.total) * 100)) : 0
  return (
    <Dialog open={open} onOpenChange={() => {}} disablePointerDismissal>
      <DialogContent showCloseButton={false} aria-busy>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Spinner />
            Sending {pluralize(total, "saved action")}
          </DialogTitle>
          <DialogDescription>
            The station is locked until this finishes. Scans and buttons are off for a moment, and nothing you scan now
            is kept.
          </DialogDescription>
        </DialogHeader>
        {progress && progress.total > 0 ? (
          <div className="flex flex-col gap-1.5">
            <Progress value={percent}>
              <ProgressLabel>
                {progress.processed} of {progress.total} sent
              </ProgressLabel>
              <ProgressValue />
            </Progress>
            {progress.current ? <p className="text-xs text-muted-foreground">{progress.current}</p> : null}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// Saved actions the server refused
// ---------------------------------------------------------------------------

export function RejectedDialog({
  open,
  rejected,
  onAcknowledge,
}: {
  open: boolean
  rejected: RejectedAction[]
  onAcknowledge: (ids?: string[]) => void
}) {
  const one = rejected.length === 1
  return (
    // Only the acknowledge buttons close this: a refusal must not be missed.
    <Dialog open={open} onOpenChange={() => {}} disablePointerDismissal>
      <DialogContent showCloseButton={false} className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {one ? "A saved action was refused" : `${rejected.length} saved actions were refused`}
          </DialogTitle>
          <DialogDescription>
            The server refused {one ? "this action" : "these actions"} recorded while the station was offline, so{" "}
            {one ? "it was" : "they were"} not applied. Check the equipment and do it again if needed. Other saved
            actions keep syncing.
          </DialogDescription>
        </DialogHeader>
        <ItemGroup className="gap-2">
          {rejected.map((action) => (
            <Item key={action.id} variant="outline">
              <ItemContent className="min-w-0">
                <ItemTitle className="line-clamp-none flex-wrap">
                  <StatusBadge tone="red">{queueTypeLabel(action.type)}</StatusBadge>
                  {action.description}
                </ItemTitle>
                <ItemDescription className="line-clamp-none">
                  Member: {action.memberName ?? "unknown"}
                  {action.nfcValue ? ` (${action.nfcValue})` : ""}
                  {action.equipmentNames?.length ? ` · Equipment: ${action.equipmentNames.join(", ")}` : ""}
                  {" · "}Done {formatDateTime(action.queuedAt, "at an unknown time")}, refused{" "}
                  {formatDateTime(action.rejectedAt, "at an unknown time")}
                </ItemDescription>
                <p className="text-sm text-destructive">
                  Server said ({action.httpStatus}): {action.reason}
                </p>
              </ItemContent>
              <ItemActions>
                <Button variant="outline" className="h-10" onClick={() => onAcknowledge([action.id])}>
                  Acknowledge
                </Button>
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
        {rejected.length > 1 ? (
          <DialogFooter>
            <Button className="h-10" onClick={() => onAcknowledge(rejected.map((action) => action.id))}>
              Acknowledge all {rejected.length}
            </Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
