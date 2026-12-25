"use client"

import * as React from "react"
import { SearchIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { WALL_BOXES, WALL_SECTIONS } from "@/components/workspace/map/wall-layout"
import { EquipmentStatusBadge } from "@/components/workspace/status"
import {
  boxLocation,
  isSamePlace,
  OFF_WALL_ROOMS,
  searchText,
  whereabouts,
  type Placement,
  type WallBox,
} from "@/lib/client/map/model"
import { equipmentLabelCode } from "@/lib/equipment-code"
import type { Equipment } from "@/lib/types"

/** One equipment row in a command list: name, label code, where it is, status. */
function EquipmentRow({ item, place }: { item: Equipment; place: string }) {
  return (
    <>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{item.name}</span>
        <span className="truncate text-xs text-muted-foreground">
          {equipmentLabelCode(item)} · {place}
        </span>
      </div>
      <EquipmentStatusBadge status={item.status} />
    </>
  )
}

/*
 * The lists below are flat on purpose. The command list (cmdk) puts the best match first
 * within a group but does not reorder the groups themselves, so with groups the first row,
 * the one Enter chooses, was not always the best match.
 */

/** "Find an item": type a name, code or tag, pick it, and the map points at its box. */
export function ItemFinder({ items, onPick }: { items: Equipment[]; onPick: (item: Equipment) => void }) {
  const [open, setOpen] = React.useState(false)
  const rows = React.useMemo(
    () =>
      items.map((item) => {
        const place = whereabouts(item, WALL_BOXES, WALL_SECTIONS)
        return { item, place, text: searchText(item, place.short) }
      }),
    [items]
  )
  const row = ({ item, place, text }: (typeof rows)[number]) => (
    <CommandItem
      key={item.id}
      value={text.value}
      keywords={text.keywords}
      onSelect={() => {
        setOpen(false)
        onPick(item)
      }}
    >
      <EquipmentRow item={item} place={place.short} />
    </CommandItem>
  )
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<Button variant="outline" className="w-full justify-start font-normal text-muted-foreground @2xl/main:w-80" />}
      >
        <SearchIcon data-icon="inline-start" />
        Find an item on the map…
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(30rem,calc(100vw-2rem))] p-0">
        <Command className="rounded-2xl">
          <CommandInput placeholder="Name, label code or tag" />
          <CommandList>
            <CommandEmpty>No item matches that.</CommandEmpty>
            {rows.map(row)}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

/** "Move to…": every box on the wall, by section, then the rooms that are off the wall. */
export function MoveDialog({
  item,
  placement,
  onClose,
  onMove,
}: {
  item: Equipment | null
  placement: Placement
  onClose: () => void
  onMove: (item: Equipment, location: string) => void
}) {
  const choose = (location: string) => {
    if (!item) return
    onClose()
    onMove(item, location)
  }
  return (
    <CommandDialog
      open={item !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={item ? `Move ${item.name}` : "Move item"}
      description="Choose the box or room this item is kept in"
    >
      <Command>
        <CommandInput placeholder={item ? `Move ${item.name} to…` : "Move to…"} />
        <CommandList>
          <CommandEmpty>No box or room matches that.</CommandEmpty>
          {WALL_SECTIONS.flatMap((section) =>
            section.boxes.map((box) => {
              const location = boxLocation(box)
              const current = item !== null && isSamePlace(item, location)
              const count = placement.byBox.get(box.id)?.length ?? 0
              return (
                <CommandItem
                  key={box.id}
                  value={`${box.label} ${location}`}
                  keywords={[section.title, box.subtitle ?? ""]}
                  disabled={current}
                  data-checked={current}
                  onSelect={() => choose(location)}
                >
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-medium">{box.label}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {current ? "It is here now · " : ""}
                      {[section.title, box.subtitle].filter(Boolean).join(" · ")}
                    </span>
                  </div>
                  <Badge variant="secondary" className="tabular-nums">
                    {count}
                  </Badge>
                </CommandItem>
              )
            })
          )}
          {OFF_WALL_ROOMS.map((room) => {
            const current = item !== null && isSamePlace(item, room)
            return (
              <CommandItem
                key={room}
                value={room}
                keywords={["room", "off the wall", "remove"]}
                disabled={current}
                data-checked={current}
                onSelect={() => choose(room)}
              >
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium">{room}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {current ? "It is here now · " : ""}Off the wall: kept in this room, not in a box
                  </span>
                </div>
              </CommandItem>
            )
          })}
        </CommandList>
      </Command>
    </CommandDialog>
  )
}

/** "Add items to this box": every item that is not in it yet. Stays open to add several. */
export function AssignDialog({
  box,
  items,
  onClose,
  onMove,
}: {
  box: WallBox | null
  items: Equipment[]
  onClose: () => void
  onMove: (item: Equipment, location: string) => void
}) {
  const location = box ? boxLocation(box) : ""
  const rows = React.useMemo(
    () =>
      items
        .filter((item) => !isSamePlace(item, location))
        .map((item) => {
          const place = whereabouts(item, WALL_BOXES, WALL_SECTIONS)
          return { item, place, text: searchText(item, place.short) }
        }),
    [items, location]
  )
  // Items still waiting for a box come first when nothing has been typed.
  const ordered = [...rows.filter((row) => !row.place.onWall), ...rows.filter((row) => row.place.onWall)]
  const row = ({ item, place, text }: (typeof rows)[number]) => (
    <CommandItem key={item.id} value={text.value} keywords={text.keywords} onSelect={() => onMove(item, location)}>
      <EquipmentRow item={item} place={place.short} />
    </CommandItem>
  )
  return (
    <CommandDialog
      open={box !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={box ? `Add items to ${box.label}` : "Add items"}
      description="Choose the items kept in this box. Each one moves as soon as you choose it."
    >
      <Command>
        <CommandInput placeholder={box ? `Add to ${box.label}: name, label code or tag` : "Add items"} />
        <CommandList>
          <CommandEmpty>{rows.length === 0 ? "Everything is already in this box." : "No item matches that."}</CommandEmpty>
          {ordered.map(row)}
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
