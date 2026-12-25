"use client"

import Link from "next/link"
import { ArrowRightLeftIcon, EllipsisIcon, ExternalLinkIcon, PackageOpenIcon, PlusIcon, Undo2Icon } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { WALL_SECTIONS } from "@/components/workspace/map/wall-layout"
import { EquipmentStatusBadge } from "@/components/workspace/status"
import { pluralize } from "@/lib/client/format"
import { awayNote, boxLocation, OFF_WALL_ROOMS, sectionOf, type WallBox } from "@/lib/client/map/model"
import { equipmentLabelCode } from "@/lib/equipment-code"
import type { Equipment } from "@/lib/types"
import { cn } from "@/lib/utils"

/** The side panel for one box: what is in it, with links to each item and, for admins, moves. */
export function BoxSheet({
  box,
  items,
  focusItemId,
  canEdit,
  onClose,
  onMoveRequest,
  onMove,
  onAssign,
}: {
  box: WallBox | null
  items: Equipment[]
  focusItemId: number | null
  canEdit: boolean
  onClose: () => void
  /** Open the "Move to…" picker for this item. */
  onMoveRequest: (item: Equipment) => void
  onMove: (item: Equipment, location: string) => void
  /** Open the "Add items to this box" picker. */
  onAssign: (box: WallBox) => void
}) {
  const section = box ? sectionOf(box, WALL_SECTIONS) : undefined
  return (
    <Sheet
      open={box !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-md">
        {box ? (
          <>
            <SheetHeader>
              <SheetTitle>{box.label}</SheetTitle>
              <SheetDescription>
                {[section?.title, box.subtitle].filter(Boolean).join(" · ")}
                {section || box.subtitle ? ". " : ""}
                {items.length === 0 ? "Nothing is kept here yet." : `${pluralize(items.length, "item")} kept here.`} Saved on
                each item as &ldquo;{boxLocation(box)}&rdquo;.
              </SheetDescription>
            </SheetHeader>
            {/* Above the list, not in a footer: toasts appear bottom right and would cover it. */}
            {canEdit ? (
              <div className="px-6 pb-4">
                <Button variant="outline" className="w-full" onClick={() => onAssign(box)}>
                  <PlusIcon data-icon="inline-start" />
                  Add items to this box
                </Button>
              </div>
            ) : null}
            <ScrollArea className="min-h-0 flex-1">
              <div className="px-6 pb-6">
                {items.length === 0 ? (
                  <Empty className="border">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <PackageOpenIcon />
                      </EmptyMedia>
                      <EmptyTitle>This box is empty</EmptyTitle>
                      <EmptyDescription>
                        {canEdit
                          ? "Add the items that are kept here so people can find them."
                          : "No equipment has been placed in this box."}
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                ) : (
                  <ItemGroup className="gap-2">
                    {items.map((item) => {
                      const away = awayNote(item)
                      return (
                        <Item
                          key={item.id}
                          variant="outline"
                          size="sm"
                          role="listitem"
                          className={cn(item.id === focusItemId && "border-primary bg-muted")}
                        >
                          <ItemContent>
                            <ItemTitle>
                              <Link href={`/inventory/${item.id}`} className="underline-offset-4 hover:underline">
                                {item.name}
                              </Link>
                            </ItemTitle>
                            <ItemDescription>
                              {equipmentLabelCode(item)}
                              {away ? ` · ${away}` : ""}
                            </ItemDescription>
                          </ItemContent>
                          <ItemActions>
                            <EquipmentStatusBadge status={item.status} />
                            <DropdownMenu>
                              <DropdownMenuTrigger
                                render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for ${item.name}`} />}
                              >
                                <EllipsisIcon />
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="w-auto min-w-52">
                                {canEdit ? (
                                  <>
                                    <DropdownMenuGroup>
                                      <DropdownMenuItem onClick={() => onMoveRequest(item)}>
                                        <ArrowRightLeftIcon />
                                        Move to…
                                      </DropdownMenuItem>
                                      <DropdownMenuItem onClick={() => onMove(item, OFF_WALL_ROOMS[0])}>
                                        <Undo2Icon />
                                        Take off the wall
                                      </DropdownMenuItem>
                                    </DropdownMenuGroup>
                                    <DropdownMenuSeparator />
                                  </>
                                ) : null}
                                <DropdownMenuGroup>
                                  <DropdownMenuItem render={<Link href={`/inventory/${item.id}`} />}>
                                    <ExternalLinkIcon />
                                    Open item page
                                  </DropdownMenuItem>
                                </DropdownMenuGroup>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </ItemActions>
                        </Item>
                      )
                    })}
                  </ItemGroup>
                )}
              </div>
            </ScrollArea>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}
