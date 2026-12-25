"use client"

import * as React from "react"
import { CircleAlertIcon, CircleCheckIcon, InfoIcon, Trash2Icon, TriangleAlertIcon, XIcon } from "lucide-react"

import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item"
import { initialsOf } from "@/lib/client/format"
import type { Notice, StationStep } from "@/lib/client/kiosk/station"
import { equipmentLabelCode } from "@/lib/equipment-code"
import { formatDate } from "@/lib/timezone"
import type { Equipment, NFCCard } from "@/lib/types"

const NOTICE_ICON = {
  info: InfoIcon,
  success: CircleCheckIcon,
  warning: TriangleAlertIcon,
  error: CircleAlertIcon,
} as const

/** One message on screen, with a way to put it away. Errors use the destructive style. */
export function NoticeAlert({ notice, onDismiss }: { notice: Notice; onDismiss?: () => void }) {
  const Icon = NOTICE_ICON[notice.tone]
  return (
    <Alert variant={notice.tone === "error" ? "destructive" : "default"} aria-live="polite">
      <Icon />
      <AlertDescription className={notice.tone === "error" ? undefined : "text-foreground"}>{notice.text}</AlertDescription>
      {onDismiss ? (
        <AlertAction>
          <Button variant="ghost" size="icon-sm" aria-label="Dismiss message" onClick={onDismiss}>
            <XIcon />
          </Button>
        </AlertAction>
      ) : null}
    </Alert>
  )
}

const TRAIL: { label: string; steps: StationStep[] }[] = [
  { label: "Member", steps: ["identify"] },
  { label: "Items", steps: ["member", "scan"] },
  { label: "Confirm", steps: ["review"] },
  { label: "Done", steps: ["done"] },
]

/** Where you are in the four steps. */
export function StepTrail({ step }: { step: StationStep }) {
  const current = TRAIL.findIndex((entry) => entry.steps.includes(step))
  return (
    <ol className="flex flex-wrap items-center gap-1.5" aria-label="Steps">
      {TRAIL.map((entry, index) => (
        <li key={entry.label} aria-current={index === current ? "step" : undefined}>
          <Badge variant={index === current ? "default" : index < current ? "secondary" : "outline"}>
            {index + 1}. {entry.label}
          </Badge>
        </li>
      ))}
    </ol>
  )
}

/** Who the station is serving right now, with the way out. */
export function MemberBar({
  card,
  onNextPerson,
  disabled,
}: {
  card: NFCCard
  onNextPerson: () => void
  disabled?: boolean
}) {
  return (
    <Item variant="muted">
      <ItemMedia>
        <Avatar size="lg">
          <AvatarFallback>{initialsOf(card.member_name)}</AvatarFallback>
        </Avatar>
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle className="text-base">
          <span className="truncate">{card.member_name}</span>
          <Badge variant="outline" className="font-mono">
            {card.nfc_value}
          </Badge>
        </ItemTitle>
        <ItemDescription>
          {card.notes ? `${card.notes} · ` : ""}Barcode registered {formatDate(card.created_at)}
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <Button variant="outline" className="h-10" disabled={disabled} onClick={onNextPerson}>
          Next person
        </Button>
      </ItemActions>
    </Item>
  )
}

/** The list being built: numbered in scan order, each row removable. */
export function StagedList({
  items,
  onRemove,
  disabled,
}: {
  items: Equipment[]
  onRemove?: (id: number) => void
  disabled?: boolean
}) {
  return (
    <ItemGroup className="gap-2">
      {items.map((item, index) => (
        <Item key={item.id} variant="outline">
          <ItemMedia>
            <Badge variant="secondary" className="tabular-nums">
              {index + 1}
            </Badge>
          </ItemMedia>
          <ItemContent className="min-w-0">
            <ItemTitle className="text-base">{item.name}</ItemTitle>
            <ItemDescription>
              <span className="font-mono">{equipmentLabelCode(item)}</span> · {item.location}
            </ItemDescription>
          </ItemContent>
          {onRemove ? (
            <ItemActions>
              <Button
                variant="ghost"
                size="icon-lg"
                aria-label={`Remove ${item.name} from the list`}
                disabled={disabled}
                onClick={() => onRemove(item.id)}
              >
                <Trash2Icon />
              </Button>
            </ItemActions>
          ) : null}
        </Item>
      ))}
    </ItemGroup>
  )
}
