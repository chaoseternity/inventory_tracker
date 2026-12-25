"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { useDraggable, useDroppable } from "@dnd-kit/core"
import { ChevronsUpDownIcon, CircleCheckIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { itemDragId } from "@/components/workspace/map/wall"
import { EquipmentStatusBadge } from "@/components/workspace/status"
import { groupOffWall, searchText } from "@/lib/client/map/model"
import { equipmentLabelCode } from "@/lib/equipment-code"
import type { Equipment } from "@/lib/types"
import { cn } from "@/lib/utils"

export const TRAY_DROP_ID = "off-wall"

function TrayItem({
  item,
  place,
  draggable,
  onSelect,
}: {
  item: Equipment
  place: string
  draggable: boolean
  onSelect: (item: Equipment) => void
}) {
  // Mouse and touch dragging only; with the keyboard, choosing the row opens "Move to…".
  const { listeners, setNodeRef, isDragging } = useDraggable({ id: itemDragId(item.id), data: { item }, disabled: !draggable })
  const text = searchText(item, place)
  return (
    <CommandItem
      ref={setNodeRef}
      {...(draggable ? listeners : {})}
      value={text.value}
      keywords={text.keywords}
      onSelect={() => onSelect(item)}
      className={cn(draggable && "cursor-grab touch-manipulation", isDragging && "opacity-40")}
    >
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{item.name}</span>
        <span className="truncate text-xs text-muted-foreground">
          {equipmentLabelCode(item)} · {place}
        </span>
      </div>
      <EquipmentStatusBadge status={item.status} />
    </CommandItem>
  )
}

/**
 * Everything that has no box on the wall, ordered by the place recorded for it. Searchable,
 * and folded away when it is long so it does not bury the wall.
 */
export function OffWallTray({
  items,
  total,
  filtering,
  canEdit,
  editable,
  defaultOpen,
  onMoveRequest,
}: {
  /** Off-wall items after the page's filters. */
  items: Equipment[]
  /** Off-wall items before filters. */
  total: number
  filtering: boolean
  canEdit: boolean
  /** Editor: rows can be dragged onto a box, and dropping a wall item here takes it off the wall. */
  editable: boolean
  defaultOpen: boolean
  onMoveRequest: (item: Equipment) => void
}) {
  const [highlighted, setHighlighted] = React.useState("\u2014")
  const router = useRouter()
  const [open, setOpen] = React.useState(defaultOpen)
  const { setNodeRef, isOver } = useDroppable({ id: TRAY_DROP_ID, disabled: !editable })
  const groups = React.useMemo(() => groupOffWall(items), [items])
  const select = (item: Equipment) => {
    if (canEdit) onMoveRequest(item)
    else router.push(`/inventory/${item.id}`)
  }

  return (
    <Card ref={setNodeRef} className={cn("transition-shadow", isOver && "bg-muted ring-2 ring-primary")}>
      <Collapsible open={open} onOpenChange={setOpen} className="flex flex-col gap-4">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            Not placed on the wall
            <Badge variant="secondary" className="tabular-nums">
              {filtering ? `${items.length} of ${total}` : total}
            </Badge>
          </CardTitle>
          <CardDescription>
            {total === 0
              ? "Every item has a box on the wall."
              : editable
                ? "Drag an item onto a box, or choose it to pick a box. Drop a wall item here to take it off the wall."
                : canEdit
                  ? "These have a recorded location but no box on the wall. Choose one to place it."
                  : "These have a recorded location but no box on the wall."}
          </CardDescription>
          {total > 0 ? (
            <CardAction>
              <CollapsibleTrigger render={<Button variant="ghost" size="sm" />}>
                <ChevronsUpDownIcon data-icon="inline-start" />
                {open ? "Hide" : "Show"}
              </CollapsibleTrigger>
            </CardAction>
          ) : null}
        </CardHeader>
        {total === 0 ? (
          <CardContent>
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <CircleCheckIcon />
                </EmptyMedia>
                <EmptyTitle>Everything is placed</EmptyTitle>
                <EmptyDescription>
                  {editable ? "Drop an item here to take it off the wall." : "Nothing is waiting for a box."}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          </CardContent>
        ) : (
          <CollapsibleContent>
            <CardContent>
              {/* A value that matches no row: otherwise cmdk highlights the first row when the
                  page loads and scrolls the whole page down to it. */}
              <Command className="h-auto rounded-xl border" value={highlighted} onValueChange={setHighlighted}>
                <CommandInput placeholder="Filter these items by name, label code or tag" />
                <CommandList className="max-h-80 p-1 **:[[cmdk-list-sizer]]:grid **:[[cmdk-list-sizer]]:gap-x-2 @3xl/main:**:[[cmdk-list-sizer]]:grid-cols-2 @6xl/main:**:[[cmdk-list-sizer]]:grid-cols-3">
                  <CommandEmpty>No item matches that.</CommandEmpty>
                  {groups.flatMap((group) =>
                    group.items.map((item) => (
                      <TrayItem key={item.id} item={item} place={group.location} draggable={editable} onSelect={select} />
                    ))
                  )}
                </CommandList>
              </Command>
            </CardContent>
          </CollapsibleContent>
        )}
      </Collapsible>
    </Card>
  )
}
