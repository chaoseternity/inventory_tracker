"use client"

import * as React from "react"
import Link from "next/link"
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core"
import { CircleAlertIcon, MapPinIcon, PackageIcon, PencilRulerIcon, XIcon } from "lucide-react"
import { toast } from "sonner"

import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { BoxSheet } from "@/components/workspace/map/box-sheet"
import { OffWallTray, TRAY_DROP_ID } from "@/components/workspace/map/off-wall-tray"
import { AssignDialog, ItemFinder, MoveDialog } from "@/components/workspace/map/pickers"
import { Wall } from "@/components/workspace/map/wall"
import { WALL_BOXES, WALL_SECTIONS } from "@/components/workspace/map/wall-layout"
import { Page, PageHeader } from "@/components/workspace/page"
import { StatusBadge, equipmentStatusTone, type Tone } from "@/components/workspace/status"
import {
  awayNote,
  boxLocation,
  isFiltering,
  mapStats,
  matchesFilter,
  moveMessage,
  NO_FILTER,
  OFF_WALL_ROOMS,
  placeItems,
  STATUS_GROUPS,
  statsLine,
  tagsOf,
  whereabouts,
  type MapFilter,
  type StatusGroup,
  type WallBox,
} from "@/lib/client/map/model"
import { useStorageMap } from "@/lib/client/map/use-storage-map"
import type { Equipment, Role } from "@/lib/types"
import { isAdminRole } from "@/lib/utils"

const ALL = "__all__"
const LEGEND: Record<StatusGroup, Tone> = { available: "green", out: "amber", event: "blue", unavailable: "red" }

function FilterSelect({
  label,
  allLabel,
  value,
  options,
  onChange,
}: {
  label: string
  allLabel: string
  value: string | null
  options: { value: string; label: string }[]
  onChange: (value: string | null) => void
}) {
  const items = [{ value: ALL, label: allLabel }, ...options]
  return (
    <Select
      value={value ?? ALL}
      onValueChange={(next) => onChange(next === ALL || next === null ? null : String(next))}
      items={items}
    >
      <SelectTrigger aria-label={label} className="w-full @2xl/main:w-44">
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} align="start">
        <SelectGroup>
          {items.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

/**
 * The storage map (`mode="view"`) and its editor (`mode="edit"`). Both show the same wall;
 * the editor adds dragging and puts the not-yet-placed items first.
 */
export function StorageMap({
  mode,
  role,
  initialItems,
  initialItemId = null,
}: {
  mode: "view" | "edit"
  role: Role
  initialItems: Equipment[]
  /** From `?item=` in the address: the item to point at when the page opens. */
  initialItemId?: number | null
}) {
  const canEdit = isAdminRole(role)
  const editable = mode === "edit" && canEdit
  const map = useStorageMap(initialItems)
  const [filter, setFilter] = React.useState<MapFilter>(NO_FILTER)
  const [foundId, setFoundId] = React.useState<number | null>(initialItemId)
  const [openBoxId, setOpenBoxId] = React.useState<string | null>(null)
  const [movingId, setMovingId] = React.useState<number | null>(null)
  const [assignBoxId, setAssignBoxId] = React.useState<string | null>(null)
  const [dragged, setDragged] = React.useState<Equipment | null>(null)

  const placement = React.useMemo(() => placeItems(map.items, WALL_BOXES), [map.items])
  const stats = mapStats(placement)
  const tags = React.useMemo(() => tagsOf(map.items), [map.items])
  const filtering = isFiltering(filter)
  const offWall = filtering ? placement.offWall.filter((item) => matchesFilter(item, filter)) : placement.offWall

  const byId = (id: number | null) => (id === null ? null : (map.items.find((item) => item.id === id) ?? null))
  const found = byId(foundId)
  const foundPlace = found ? whereabouts(found, WALL_BOXES, WALL_SECTIONS) : null
  const foundBox = foundPlace?.boxId ? (WALL_BOXES.find((box) => box.id === foundPlace.boxId) ?? null) : null
  const openBox = openBoxId ? (WALL_BOXES.find((box) => box.id === openBoxId) ?? null) : null
  const assignBox = assignBoxId ? (WALL_BOXES.find((box) => box.id === assignBoxId) ?? null) : null

  // Bring the box that the search points at into view.
  const foundBoxId = foundBox?.id ?? null
  React.useEffect(() => {
    if (!foundBoxId) return
    document.querySelector(`[data-box="${foundBoxId}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" })
  }, [foundBoxId, foundId])

  const saveMove = map.move
  const move = React.useCallback(
    async (item: Equipment, location: string) => {
      const result = await saveMove(item, location)
      if (!result.ok) {
        toast.error(`${item.name} was not moved`, { description: result.message })
        return
      }
      if (!result.changed) return
      toast.success(moveMessage(item.name, result.location, WALL_BOXES), {
        action: {
          label: "Undo",
          onClick: () => {
            void saveMove({ id: item.id, location: result.location }, result.previous).then((undone) => {
              if (undone.ok) toast.success(`Put ${item.name} back`)
              else toast.error(`${item.name} could not be put back`, { description: undone.message })
            })
          },
        },
      })
    },
    [saveMove]
  )

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor)
  )
  const onDragStart = (event: DragStartEvent) => {
    setDragged((event.active.data.current?.item as Equipment | undefined) ?? null)
  }
  const onDragEnd = (event: DragEndEvent) => {
    setDragged(null)
    const item = event.active.data.current?.item as Equipment | undefined
    if (!item || !event.over) return
    if (event.over.id === TRAY_DROP_ID) {
      // Only something that is on the wall can be taken off it.
      if (whereabouts(item, WALL_BOXES, WALL_SECTIONS).onWall) void move(item, OFF_WALL_ROOMS[0])
      return
    }
    const box = event.over.data.current?.box as WallBox | undefined
    if (box) void move(item, boxLocation(box))
  }

  const header = (
    <PageHeader
      title={mode === "edit" ? "Arrange the storage map" : "Storage map"}
      description={
        mode === "edit"
          ? "Drag an item onto the box it is kept in, or open a box to add items. Every change is saved straight away."
          : `Where everything is kept on the studio wall. ${statsLine(stats)}`
      }
      backHref={mode === "edit" ? "/map" : undefined}
      backLabel="Storage map"
      actions={
        <>
          {map.saving ? (
            <Badge variant="secondary">
              <Spinner data-icon="inline-start" />
              Saving…
            </Badge>
          ) : null}
          {mode === "view" && canEdit ? (
            <Button nativeButton={false} render={<Link href="/map/edit" />}>
              <PencilRulerIcon data-icon="inline-start" />
              Arrange
            </Button>
          ) : null}
          {mode === "edit" ? (
            <Button variant="outline" nativeButton={false} render={<Link href="/map" />}>
              Done
            </Button>
          ) : null}
        </>
      }
    />
  )

  if (map.items.length === 0) {
    return (
      <Page>
        {header}
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <PackageIcon />
            </EmptyMedia>
            <EmptyTitle>No equipment to place yet</EmptyTitle>
            <EmptyDescription>Add items to the inventory first; then give each one a box on the wall.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button nativeButton={false} render={<Link href="/inventory" />}>
              Open inventory
            </Button>
          </EmptyContent>
        </Empty>
      </Page>
    )
  }

  const tray = (
    <OffWallTray
      items={offWall}
      total={placement.offWall.length}
      filtering={filtering}
      canEdit={canEdit}
      editable={editable}
      defaultOpen={mode === "edit" || placement.offWall.length <= 9}
      onMoveRequest={(item) => setMovingId(item.id)}
    />
  )

  return (
    <Page>
      {header}

      {map.refreshError ? (
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>The map could not be refreshed</AlertTitle>
          <AlertDescription>{map.refreshError} You are looking at the last version that loaded.</AlertDescription>
          <AlertAction>
            <Button variant="outline" size="sm" onClick={map.refresh}>
              Retry
            </Button>
          </AlertAction>
        </Alert>
      ) : null}

      <div className="flex flex-col gap-2 @2xl/main:flex-row @2xl/main:flex-wrap @2xl/main:items-center">
        <ItemFinder items={map.items} onPick={(item) => setFoundId(item.id)} />
        <FilterSelect
          label="Filter by status"
          allLabel="All statuses"
          value={filter.status}
          options={STATUS_GROUPS}
          onChange={(status) => setFilter((current) => ({ ...current, status: status as StatusGroup | null }))}
        />
        <FilterSelect
          label="Filter by tag"
          allLabel="All tags"
          value={filter.tag}
          options={tags.map((tag) => ({ value: tag, label: tag }))}
          onChange={(tag) => setFilter((current) => ({ ...current, tag }))}
        />
        {filtering ? (
          <Button variant="ghost" onClick={() => setFilter(NO_FILTER)}>
            Clear filters
          </Button>
        ) : null}
      </div>

      {found && foundPlace ? (
        <Alert>
          <MapPinIcon />
          <AlertTitle>
            {foundBox ? `${found.name} is kept in ${foundBox.label}` : `${found.name} is not on the wall map`}
          </AlertTitle>
          <AlertDescription>
            <p>
              {foundBox ? `${foundPlace.text}.` : foundPlace.text}
              {awayNote(found) ? ` Right now: ${awayNote(found)!.toLowerCase()}.` : ""}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {foundBox ? (
                <Button variant="outline" size="sm" onClick={() => setOpenBoxId(foundBox.id)}>
                  Open this box
                </Button>
              ) : null}
              {canEdit ? (
                <Button variant="outline" size="sm" onClick={() => setMovingId(found.id)}>
                  {foundBox ? "Move to…" : "Place on the wall…"}
                </Button>
              ) : null}
              <Button variant="outline" size="sm" nativeButton={false} render={<Link href={`/inventory/${found.id}`} />}>
                Open item page
              </Button>
            </div>
          </AlertDescription>
          <AlertAction>
            <Button variant="ghost" size="icon-sm" aria-label="Stop pointing at this item" onClick={() => setFoundId(null)}>
              <XIcon />
            </Button>
          </AlertAction>
        </Alert>
      ) : null}

      <DndContext id="storage-map" sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDragged(null)}>
        {mode === "edit" ? tray : null}
        <Card>
          <CardHeader>
            <CardTitle>Studio wall</CardTitle>
            <CardDescription>
              {editable
                ? "Each box is a shelf or cabinet. Drop an item on a box, or open the box to add several."
                : "Each box is a shelf or cabinet. Open one to see everything in it."}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-1.5" aria-label="What the dot colours mean">
              {STATUS_GROUPS.map((group) => (
                <StatusBadge key={group.value} tone={LEGEND[group.value]}>
                  {group.label}
                </StatusBadge>
              ))}
            </div>
            <Wall
              placement={placement}
              filter={filter}
              focusBoxId={foundBox?.id ?? null}
              focusItemId={found?.id ?? null}
              editable={editable}
              onOpenBox={(box) => setOpenBoxId(box.id)}
            />
          </CardContent>
        </Card>
        {mode === "view" ? tray : null}
        <DragOverlay dropAnimation={null}>
          {dragged ? (
            <StatusBadge tone={equipmentStatusTone(dragged.status)} className="bg-background shadow-lg">
              {dragged.name}
            </StatusBadge>
          ) : null}
        </DragOverlay>
      </DndContext>

      <BoxSheet
        box={openBox}
        items={openBox ? (placement.byBox.get(openBox.id) ?? []) : []}
        focusItemId={found?.id ?? null}
        canEdit={canEdit}
        onClose={() => setOpenBoxId(null)}
        onMoveRequest={(item) => setMovingId(item.id)}
        onMove={(item, location) => void move(item, location)}
        onAssign={(box) => setAssignBoxId(box.id)}
      />
      <MoveDialog
        item={byId(movingId)}
        placement={placement}
        onClose={() => setMovingId(null)}
        onMove={(item, location) => void move(item, location)}
      />
      <AssignDialog
        box={assignBox}
        items={map.items}
        onClose={() => setAssignBoxId(null)}
        onMove={(item, location) => void move(item, location)}
      />
    </Page>
  )
}

/** Shown while the map loads. */
export function StorageMapSkeleton() {
  return (
    <Page>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-4 w-full max-w-md" />
      </div>
      <Skeleton className="h-8 w-full max-w-xl" />
      <Skeleton className="h-96 w-full rounded-xl" />
      <Skeleton className="h-32 w-full rounded-xl" />
    </Page>
  )
}
