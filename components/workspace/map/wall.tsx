"use client"

import * as React from "react"
import { useDraggable, useDroppable } from "@dnd-kit/core"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { WALL } from "@/components/workspace/map/wall-layout"
import { StatusBadge, equipmentStatusLabel, equipmentStatusTone } from "@/components/workspace/status"
import { pluralize } from "@/lib/client/format"
import { boxHeading, isFiltering, matchesFilter, type MapFilter, type Placement, type WallBox } from "@/lib/client/map/model"
import type { Equipment } from "@/lib/types"
import { cn } from "@/lib/utils"

/** How many items a box lists before it says "+N more". */
const SHOWN_PER_BOX = 4

export const boxDropId = (boxId: string) => `box:${boxId}`
export const itemDragId = (itemId: number) => `item:${itemId}`

/** An item as it appears inside a box. In the editor it can be dragged to another box. */
export function ItemChip({
  item,
  draggable = false,
  highlighted = false,
}: {
  item: Equipment
  draggable?: boolean
  highlighted?: boolean
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: itemDragId(item.id),
    data: { item },
    disabled: !draggable,
  })
  return (
    <div
      ref={setNodeRef}
      {...(draggable ? listeners : {})}
      {...(draggable ? attributes : {})}
      aria-label={draggable ? `${item.name}, ${equipmentStatusLabel(item.status)}. Drag to another box` : undefined}
      title={`${item.name} · ${equipmentStatusLabel(item.status)}`}
      className={cn("max-w-full rounded-full", draggable && "cursor-grab touch-manipulation", isDragging && "opacity-40")}
    >
      <StatusBadge
        tone={equipmentStatusTone(item.status)}
        className={cn("max-w-full shrink justify-start bg-background", highlighted && "border-primary ring-2 ring-primary/40")}
      >
        <span className="truncate">{item.name}</span>
      </StatusBadge>
    </div>
  )
}

function BoxCard({
  box,
  items,
  filter,
  focused,
  dimmed,
  focusItemId,
  editable,
  onOpen,
  className,
}: {
  box: WallBox
  items: Equipment[]
  filter: MapFilter
  focused: boolean
  dimmed: boolean
  focusItemId: number | null
  editable: boolean
  onOpen: (box: WallBox) => void
  className?: string
}) {
  const { setNodeRef, isOver } = useDroppable({ id: boxDropId(box.id), data: { box }, disabled: !editable })
  const filtering = isFiltering(filter)
  const visible = filtering ? items.filter((item) => matchesFilter(item, filter)) : items
  // The item being pointed at is always listed, even when it would fall under "+N more".
  const focusItem = focusItemId === null ? undefined : visible.find((item) => item.id === focusItemId)
  const firstItems = visible.slice(0, SHOWN_PER_BOX)
  const shown = focusItem && !firstItems.includes(focusItem) ? [...firstItems.slice(0, SHOWN_PER_BOX - 1), focusItem] : firstItems
  const hidden = visible.length - shown.length
  const heading = boxHeading(box)
  const quiet = visible.length === 0
  const countLabel = filtering
    ? `${visible.length} of ${pluralize(items.length, "item")} match`
    : items.length === 0
      ? "empty"
      : pluralize(items.length, "item")

  return (
    <Card
      ref={setNodeRef}
      size="sm"
      data-box={box.id}
      onClick={() => onOpen(box)}
      className={cn(
        "min-h-20 shrink-0 cursor-pointer scroll-m-24 transition-[box-shadow,opacity,background-color] hover:ring-primary/40",
        quiet && "bg-muted/40 shadow-none",
        (dimmed || (filtering && quiet)) && "opacity-50",
        focused && "ring-2 ring-primary",
        isOver && "bg-muted ring-2 ring-primary",
        className
      )}
    >
      <CardHeader>
        <CardTitle className={cn("text-xs leading-tight text-balance wrap-break-word", quiet && "text-muted-foreground")}>
          {heading.title}
        </CardTitle>
        {heading.detail ? <CardDescription className="text-xs leading-tight">{heading.detail}</CardDescription> : null}
        <CardAction>
          <Button
            variant={quiet ? "ghost" : "secondary"}
            size="xs"
            aria-label={`Open ${box.label}: ${countLabel}`}
            className={cn("tabular-nums", quiet && "text-muted-foreground")}
          >
            {visible.length}
          </Button>
        </CardAction>
      </CardHeader>
      {shown.length > 0 ? (
        <CardContent className="flex flex-col items-start gap-1">
          {shown.map((item) => (
            <ItemChip key={item.id} item={item} draggable={editable} highlighted={item.id === focusItemId} />
          ))}
          {hidden > 0 ? <Badge variant="ghost">+{hidden} more</Badge> : null}
        </CardContent>
      ) : null}
    </Card>
  )
}

function Section({ title, className, children }: { title: string; className?: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className={cn("flex min-w-0 flex-col gap-2", className)}>
      <h4 className="text-xs font-medium text-muted-foreground">{title}</h4>
      {children}
    </section>
  )
}

/**
 * The studio wall. On a wide screen the boxes sit where they are on the real wall; on a
 * narrow one each part of the wall becomes its own block, so nothing has to be squeezed.
 */
export function Wall({
  placement,
  filter,
  focusBoxId,
  focusItemId,
  editable,
  onOpenBox,
}: {
  placement: Placement
  filter: MapFilter
  /** The box being pointed at (from the search); every other box steps back. */
  focusBoxId: string | null
  focusItemId: number | null
  editable: boolean
  onOpenBox: (box: WallBox) => void
}) {
  const box = (def: WallBox, className?: string) => (
    <BoxCard
      key={def.id}
      box={def}
      items={placement.byBox.get(def.id) ?? []}
      filter={filter}
      focused={focusBoxId === def.id}
      dimmed={focusBoxId !== null && focusBoxId !== def.id}
      focusItemId={focusItemId}
      editable={editable}
      onOpen={onOpenBox}
      className={className}
    />
  )
  const column = "grid flex-1 grid-cols-2 gap-2 @6xl/main:flex @6xl/main:flex-col"

  return (
    <div className="flex flex-col gap-4">
      <Section title={WALL.top.title}>
        <div className="grid grid-cols-2 gap-2 @2xl/main:grid-cols-4 @6xl/main:grid-cols-8">
          {WALL.top.boxes.map((def) => box(def))}
        </div>
      </Section>
      <div className="grid gap-4 @6xl/main:grid-cols-14 @6xl/main:gap-2">
        <Section title={WALL.locker.title} className="@6xl/main:col-span-2">
          {box(WALL.locker.boxes[0], "grow")}
        </Section>
        <Section title={WALL.dry.title} className="@6xl/main:col-span-6">
          {box(WALL.dry.openShelf)}
          <div className="grid flex-1 grid-cols-2 gap-2 @2xl/main:grid-cols-4">
            {WALL.dry.cabinets.map((def) => box(def))}
          </div>
        </Section>
        <Section title={WALL.workbench.title} className="@6xl/main:col-span-2">
          <div className={column}>{WALL.workbench.boxes.map((def) => box(def, "@6xl/main:grow"))}</div>
        </Section>
        <Section title={WALL.narrowTower.title} className="@6xl/main:col-span-2">
          <div className={column}>{WALL.narrowTower.boxes.map((def) => box(def, "@6xl/main:grow"))}</div>
        </Section>
        <Section title={WALL.wideTower.title} className="@6xl/main:col-span-2">
          <div className={column}>{WALL.wideTower.boxes.map((def) => box(def, "@6xl/main:grow"))}</div>
        </Section>
      </div>
    </div>
  )
}
