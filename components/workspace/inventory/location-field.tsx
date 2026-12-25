"use client"

import * as React from "react"
import dynamic from "next/dynamic"
import { MapPinIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ALL_WALL_BOXES, findWallBoxByLocation, formatShelfLocation } from "@/components/ShelfDiagram"
import { ROOM_LOCATIONS } from "@/lib/client/inventory/equipment-form"

// The studio-wall diagram is the existing one, reused as it is (see the final report).
const ShelfLocationModal = dynamic(
  () => import("@/components/ShelfLocationModal").then((mod) => mod.ShelfLocationModal),
  { ssr: false }
)

interface LocationGroup {
  label: string
  options: { value: string; label: string }[]
}

/** Rooms first, then every shelf of the studio wall grouped by cabinet. */
function locationGroups(current: string): LocationGroup[] {
  const groups: LocationGroup[] = [
    { label: "Rooms", options: ROOM_LOCATIONS.map((room) => ({ value: room, label: room })) },
  ]
  for (const box of ALL_WALL_BOXES) {
    const value = formatShelfLocation(box.cabinet, box.shelf)
    const group = groups.find((g) => g.label === box.cabinet)
    if (group) group.options.push({ value, label: box.shelf })
    else groups.push({ label: box.cabinet, options: [{ value, label: box.shelf }] })
  }
  const known = groups.some((group) => group.options.some((option) => option.value === current))
  // A location typed in the past or set by an import stays selectable.
  if (current && !known) groups.unshift({ label: "Current", options: [{ value: current, label: current }] })
  return groups
}

/** "Dry Cabinets · Unit 1 Top" when the location is a shelf on the studio wall, else null. */
export function shelfLabel(location: string | null | undefined): string | null {
  const box = findWallBoxByLocation(location)
  return box ? `${box.cabinet} · ${box.shelf}` : null
}

/** Home location: pick from the list, or point at the shelf on the studio-wall diagram. */
export function LocationField({
  id,
  value,
  onChange,
  invalid,
}: {
  id?: string
  value: string
  onChange: (location: string) => void
  invalid?: boolean
}) {
  const [diagramOpen, setDiagramOpen] = React.useState(false)
  const groups = React.useMemo(() => locationGroups(value), [value])
  const items = React.useMemo(
    () => groups.flatMap((group) => group.options.map((option) => ({ value: option.value, label: option.value }))),
    [groups]
  )
  return (
    <div className="flex items-center gap-2">
      <Select value={value || null} onValueChange={(next) => onChange((next as string | null) ?? "")} items={items}>
        <SelectTrigger id={id} aria-invalid={invalid || undefined} className="w-full min-w-0 flex-1">
          <SelectValue placeholder="Choose a location" />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          {groups.map((group) => (
            <SelectGroup key={group.label}>
              <SelectLabel>{group.label}</SelectLabel>
              {group.options.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
      <Button type="button" variant="outline" onClick={() => setDiagramOpen(true)}>
        <MapPinIcon data-icon="inline-start" />
        Diagram
      </Button>
      {diagramOpen ? (
        <ShelfLocationModal
          open
          onOpenChange={setDiagramOpen}
          mode="pick"
          location={value}
          onSelectShelf={(fullLocation) => onChange(fullLocation)}
        />
      ) : null}
    </div>
  )
}

/** "Show on shelf": the studio-wall diagram with this item's shelf highlighted. */
export function ShelfLocationDialog({
  open,
  onOpenChange,
  location,
  equipmentName,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  location: string | null | undefined
  equipmentName?: string
}) {
  if (!open) return null
  return (
    <ShelfLocationModal open onOpenChange={onOpenChange} mode="view" location={location} equipmentName={equipmentName} />
  )
}
