import { Badge } from "@/components/ui/badge"
import type { DueState } from "@/lib/client/format"
import type { Condition, EquipmentStatus, Role } from "@/lib/types"
import { cn, formatRole } from "@/lib/utils"

export type Tone = "green" | "amber" | "blue" | "red" | "gray" | "violet"

const DOT: Record<Tone, string> = {
  green: "bg-emerald-500",
  amber: "bg-amber-500",
  blue: "bg-sky-500",
  red: "bg-red-500",
  gray: "bg-muted-foreground/50",
  violet: "bg-violet-500",
}

/** The one status marker used everywhere: outline badge with a coloured dot (colour is never the only signal). */
export function StatusBadge({
  tone,
  children,
  className,
}: {
  tone: Tone
  children: React.ReactNode
  className?: string
}) {
  return (
    <Badge variant="outline" className={cn("gap-1.5 font-normal whitespace-nowrap", className)}>
      <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", DOT[tone])} />
      {children}
    </Badge>
  )
}

export function equipmentStatusTone(status: EquipmentStatus | string): Tone {
  if (status === "Available") return "green"
  if (status === "Checked Out") return "amber"
  if (status.startsWith("In Event")) return "blue"
  if (status === "Unavailable (Retired)") return "gray"
  return "red"
}

/** "Unavailable (In Repairs)" reads as "In repairs". */
export function equipmentStatusLabel(status: EquipmentStatus | string): string {
  const inner = /^Unavailable \((.+)\)$/.exec(status)
  if (inner) return inner[1].charAt(0) + inner[1].slice(1).toLowerCase()
  if (status === "In Event (Rehearsal)") return "In rehearsal"
  if (status === "In Event") return "In event"
  if (status === "Checked Out") return "Checked out"
  return status
}

export function EquipmentStatusBadge({ status, className }: { status: EquipmentStatus | string; className?: string }) {
  return (
    <StatusBadge tone={equipmentStatusTone(status)} className={className}>
      {equipmentStatusLabel(status)}
    </StatusBadge>
  )
}

const CONDITION_TONE: Record<Condition, Tone> = {
  Working: "green",
  Impaired: "amber",
  Broken: "red",
  Missing: "red",
  Retired: "gray",
}

export function ConditionBadge({ condition, className }: { condition: Condition | string; className?: string }) {
  return (
    <StatusBadge tone={CONDITION_TONE[condition as Condition] ?? "gray"} className={className}>
      {condition}
    </StatusBadge>
  )
}

const ROLE_TONE: Record<Role, Tone> = { developer: "violet", admin: "blue", verified: "green", viewer: "gray" }

export function RoleBadge({ role, className }: { role: Role; className?: string }) {
  return (
    <StatusBadge tone={ROLE_TONE[role] ?? "gray"} className={className}>
      {formatRole(role)}
    </StatusBadge>
  )
}

const DUE_TONE: Record<DueState["tone"], Tone> = { none: "gray", ok: "green", soon: "amber", overdue: "red" }

export function DueBadge({ due, className }: { due: DueState; className?: string }) {
  return (
    <StatusBadge tone={DUE_TONE[due.tone]} className={className}>
      {due.label}
    </StatusBadge>
  )
}
