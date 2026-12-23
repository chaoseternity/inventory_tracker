"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, Search, Boxes, MapPin, Check, GripVertical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { Equipment, StorageCabinet } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface WallBoxDef {
  id: string;
  label: string;
  subtitle?: string;
  cabinet: string;
  shelf: string;
}

/**
 * Single source of truth for the studio wall cabinet & shelf arrangement.
 * Update these definitions once the final dimension diagram is ready.
 */
export const TOP_GLASS_CABINETS: WallBoxDef[] = [
  { id: "top-a1", label: "Top A", subtitle: "Above Locker (2 doors)", cabinet: "Upper Glass Cabinets", shelf: "A - Above Locker" },
  { id: "top-b1", label: "Top B1", subtitle: "Above Dry Cabs L", cabinet: "Upper Glass Cabinets", shelf: "B1 - Left" },
  { id: "top-b2", label: "Top B2", subtitle: "Above Dry Cabs M", cabinet: "Upper Glass Cabinets", shelf: "B2 - Middle" },
  { id: "top-b3", label: "Top B3", subtitle: "Above Dry Cabs R", cabinet: "Upper Glass Cabinets", shelf: "B3 - Right" },
  { id: "top-c1", label: "Top C1", subtitle: "Above iMac L (2 doors)", cabinet: "Upper Glass Cabinets", shelf: "C1 - Above iMac Left" },
  { id: "top-c2", label: "Top C2", subtitle: "Above iMac R (2 doors)", cabinet: "Upper Glass Cabinets", shelf: "C2 - Above iMac Right" },
  { id: "top-d1", label: "Top D", subtitle: "Above Narrow Tower", cabinet: "Upper Glass Cabinets", shelf: "D - Above Narrow Tower" },
  { id: "top-e1", label: "Top E", subtitle: "Above Wide Tower", cabinet: "Upper Glass Cabinets", shelf: "E - Above Wide Tower" },
];

export const WALL_COLUMNS = {
  locker: {
    title: "A. Grey Metal Locker",
    box: { id: "locker-main", label: "Grey Metal Locker", subtitle: "Full-height locker", cabinet: "Grey Metal Locker", shelf: "Main Locker" } as WallBoxDef,
  },
  dryCabBay: {
    title: "B. Dry Cabinets & Open Shelf",
    openShelf: { id: "b-open", label: "Wide Open Shelf", subtitle: "Lights, bags, backpacks", cabinet: "Left Open Shelf", shelf: "Wide Shelf" } as WallBoxDef,
    dryCabinets: [
      { id: "dc-1-top", label: "Dry Cab 1 (Top)", cabinet: "Dry Cabinets", shelf: "Unit 1 Top" },
      { id: "dc-2-top", label: "Dry Cab 2 (Top)", cabinet: "Dry Cabinets", shelf: "Unit 2 Top" },
      { id: "dc-3-top", label: "Dry Cab 3 (Top)", cabinet: "Dry Cabinets", shelf: "Unit 3 Top" },
      { id: "dc-4-top", label: "Dry Cab 4 (Top)", cabinet: "Dry Cabinets", shelf: "Unit 4 Top" },
      { id: "dc-1-bot", label: "Dry Cab 1 (Bottom)", cabinet: "Dry Cabinets", shelf: "Unit 1 Bottom" },
      { id: "dc-2-bot", label: "Dry Cab 2 (Bottom)", cabinet: "Dry Cabinets", shelf: "Unit 2 Bottom" },
      { id: "dc-3-bot", label: "Dry Cab 3 (Bottom)", cabinet: "Dry Cabinets", shelf: "Unit 3 Bottom" },
      { id: "dc-4-bot", label: "Dry Cab 4 (Bottom)", cabinet: "Dry Cabinets", shelf: "Unit 4 Bottom" },
    ] as WallBoxDef[],
  },
  workbench: {
    title: "C. iMac Workbench",
    rows: [
      { id: "wb-desk", label: "Desk Surface", subtitle: "iMac & countertop", cabinet: "iMac Workbench", shelf: "Desk Surface" },
      { id: "wb-drawers", label: "Drawers & Bins Shelf", subtitle: "Clear drawers & blue mini drawers", cabinet: "iMac Workbench", shelf: "Drawers & Bins" },
      { id: "wb-floor", label: "Floor / Cable Reels", subtitle: "Bottom cable bay", cabinet: "iMac Workbench", shelf: "Cable Reels" },
    ] as WallBoxDef[],
  },
  narrowTower: {
    title: "D. Narrow Tower",
    rows: [
      { id: "nt-1", label: "Shelf 1 (Top)", subtitle: "Storage bins", cabinet: "Narrow Tower", shelf: "Shelf 1" },
      { id: "nt-2", label: "Shelf 2", subtitle: "Chargers & power", cabinet: "Narrow Tower", shelf: "Shelf 2" },
      { id: "nt-3", label: "Shelf 3", subtitle: "Power & accessories", cabinet: "Narrow Tower", shelf: "Shelf 3" },
      { id: "nt-4", label: "Shelf 4", subtitle: "Lower open shelf", cabinet: "Narrow Tower", shelf: "Shelf 4" },
      { id: "nt-5", label: "Shelf 5 (Bottom)", subtitle: "Floor shelf", cabinet: "Narrow Tower", shelf: "Shelf 5" },
    ] as WallBoxDef[],
  },
  wideTower: {
    title: "E. Wide Tower",
    rows: [
      { id: "wt-1", label: "Shelf 1 (Top)", subtitle: "Softbox / reflector", cabinet: "Wide Tower", shelf: "Shelf 1" },
      { id: "wt-2", label: "Shelf 2", subtitle: "Black carry bag", cabinet: "Wide Tower", shelf: "Shelf 2" },
      { id: "wt-3", label: "Shelf 3", subtitle: "Cases & boxes", cabinet: "Wide Tower", shelf: "Shelf 3" },
      { id: "wt-4", label: "Shelf 4 (Bottom)", subtitle: "Suitcases / hard cases", cabinet: "Wide Tower", shelf: "Shelf 4" },
    ] as WallBoxDef[],
  },
};

export const ALL_WALL_BOXES: WallBoxDef[] = [
  ...TOP_GLASS_CABINETS,
  WALL_COLUMNS.locker.box,
  WALL_COLUMNS.dryCabBay.openShelf,
  ...WALL_COLUMNS.dryCabBay.dryCabinets,
  ...WALL_COLUMNS.workbench.rows,
  ...WALL_COLUMNS.narrowTower.rows,
  ...WALL_COLUMNS.wideTower.rows,
];

export function formatShelfLocation(cabinet: string, shelf: string): string {
  return `${cabinet} - ${shelf}`;
}

export function normalizeLocationKey(loc: string | null | undefined): string {
  return (loc ?? "").trim().toLowerCase();
}

export function findWallBoxByLocation(location: string | null | undefined): WallBoxDef | undefined {
  const key = normalizeLocationKey(location);
  if (!key) return undefined;
  return ALL_WALL_BOXES.find(
    (b) => normalizeLocationKey(formatShelfLocation(b.cabinet, b.shelf)) === key
  );
}

function statusDotClass(status: string): string {
  if (status === "Available") return "bg-emerald-500";
  if (status === "Checked Out") return "bg-blue-500";
  if (status.startsWith("In Event")) return "bg-purple-500";
  return "bg-amber-500";
}

interface DragEntry {
  id: number;
  name: string;
  fromCabinetName: string;
  fromShelfName: string;
}

export interface ShelfDiagramProps {
  mode: "view" | "pick" | "edit";
  cabinets?: StorageCabinet[];
  highlightedLocation?: string | null;
  highlightedEquipmentId?: number | null;
  selectedLocation?: string | null;
  isSavingMove?: boolean;
  showUnassignedTray?: boolean;
  onSelectShelf?: (cabinet: string, shelf: string, fullLocation: string) => void;
  onSelectEquipment?: (id: number) => void;
  onMoveEquipment?: (
    item: { id: number; name: string; fromCabinetName: string; fromShelfName: string },
    targetCabinet: string,
    targetShelf: string
  ) => Promise<void>;
}

export function ShelfDiagram({
  mode,
  cabinets = [],
  highlightedLocation,
  highlightedEquipmentId,
  selectedLocation,
  isSavingMove = false,
  showUnassignedTray = false,
  onSelectShelf,
  onSelectEquipment,
  onMoveEquipment,
}: ShelfDiagramProps) {
  const [assignTarget, setAssignTarget] = useState<WallBoxDef | null>(null);
  const [assignQuery, setAssignQuery] = useState("");
  const [dragged, setDragged] = useState<DragEntry | null>(null);
  const [dragOverBoxId, setDragOverBoxId] = useState<string | null>(null);
  const boxRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const highlightKey = normalizeLocationKey(highlightedLocation);
  const selectedKey = normalizeLocationKey(selectedLocation);
  const hasHighlight = Boolean(highlightKey);

  // Scroll highlighted shelf into view when it changes
  useEffect(() => {
    if (!highlightKey) return;
    const match = ALL_WALL_BOXES.find(
      (b) => normalizeLocationKey(formatShelfLocation(b.cabinet, b.shelf)) === highlightKey
    );
    if (match) {
      boxRefs.current[match.id]?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
    }
  }, [highlightKey]);

  const allItems = useMemo(() => {
    const out: { item: Equipment; fromCabinet: string; fromShelf: string }[] = [];
    const seen = new Set<number>();
    for (const cab of cabinets) {
      for (const shelf of cab.shelves) {
        for (const item of shelf.items) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          out.push({ item, fromCabinet: cab.name, fromShelf: shelf.name });
        }
      }
    }
    return out;
  }, [cabinets]);

  const itemsByBox = useMemo(() => {
    const map = new Map<string, { item: Equipment; fromCabinet: string; fromShelf: string }[]>();
    for (const box of ALL_WALL_BOXES) {
      map.set(normalizeLocationKey(formatShelfLocation(box.cabinet, box.shelf)), []);
    }
    const unassigned: { item: Equipment; fromCabinet: string; fromShelf: string }[] = [];

    for (const entry of allItems) {
      const bucket = map.get(normalizeLocationKey(entry.item.location));
      if (bucket) bucket.push(entry);
      else unassigned.push(entry);
    }

    return { map, unassigned };
  }, [allItems]);

  const filteredAssignCandidates = useMemo(() => {
    const q = assignQuery.trim().toLowerCase();
    return allItems
      .filter(({ item }) => {
        if (!q) return true;
        return (
          item.name.toLowerCase().includes(q) ||
          String(item.id).includes(q) ||
          (item.serial_number ?? "").toLowerCase().includes(q) ||
          item.tags.some((t) => t.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => a.item.name.localeCompare(b.item.name));
  }, [allItems, assignQuery]);

  function renderBox(box: WallBoxDef, className?: string) {
    const loc = formatShelfLocation(box.cabinet, box.shelf);
    const key = normalizeLocationKey(loc);
    const entries = itemsByBox.map.get(key) ?? [];
    const isHighlighted = hasHighlight && key === highlightKey;
    const isSelected = Boolean(selectedKey) && key === selectedKey;
    const isDragOver = mode === "edit" && dragOverBoxId === box.id;

    return (
      <div
        key={box.id}
        ref={(el) => {
          boxRefs.current[box.id] = el;
        }}
        role={mode === "pick" ? "button" : undefined}
        tabIndex={mode === "pick" ? 0 : undefined}
        onClick={
          mode === "pick" && onSelectShelf
            ? () => onSelectShelf(box.cabinet, box.shelf, loc)
            : undefined
        }
        onKeyDown={
          mode === "pick" && onSelectShelf
            ? (e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectShelf(box.cabinet, box.shelf, loc);
                }
              }
            : undefined
        }
        onDragOver={
          mode === "edit"
            ? (e) => {
                e.preventDefault();
                setDragOverBoxId(box.id);
              }
            : undefined
        }
        onDragLeave={
          mode === "edit"
            ? () => {
                setDragOverBoxId((cur) => (cur === box.id ? null : cur));
              }
            : undefined
        }
        onDrop={
          mode === "edit" && onMoveEquipment
            ? async (e) => {
                e.preventDefault();
                setDragOverBoxId(null);
                if (!dragged) return;
                await onMoveEquipment(dragged, box.cabinet, box.shelf);
                setDragged(null);
              }
            : undefined
        }
        className={cn(
          "flex flex-col rounded-lg border bg-card p-2.5 min-h-[84px] transition-all",
          mode === "pick" && "cursor-pointer hover:border-primary hover:bg-primary/5 hover:shadow-sm",
          mode === "edit" && "hover:border-primary/50",
          isHighlighted && "ring-2 ring-primary border-primary bg-primary/10 shadow-md scale-[1.01] z-10",
          hasHighlight && !isHighlighted && "opacity-45",
          isSelected && "ring-2 ring-emerald-500 border-emerald-500 bg-emerald-500/10",
          isDragOver && "ring-2 ring-primary border-primary bg-primary/15 border-dashed",
          className
        )}
      >
        <div className="flex items-start justify-between gap-1.5 mb-1">
          <div className="min-w-0">
            <div className="text-[11px] font-bold leading-tight text-foreground truncate flex items-center gap-1">
              {isHighlighted && <MapPin className="h-3 w-3 text-primary shrink-0" />}
              {box.label}
            </div>
            {box.subtitle && (
              <div className="text-[10px] text-muted-foreground leading-tight truncate">
                {box.subtitle}
              </div>
            )}
          </div>
          {cabinets.length > 0 && (
            <Badge
              variant={isHighlighted ? "default" : "secondary"}
              className="text-[10px] px-1.5 py-0 h-4 shrink-0"
            >
              {entries.length}
            </Badge>
          )}
        </div>

        {mode === "pick" && isSelected && (
          <div className="mt-auto pt-1 flex items-center gap-1 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
            <Check className="h-3 w-3" /> Selected
          </div>
        )}

        {cabinets.length > 0 && mode !== "pick" && (
          <div className="flex-1 space-y-1 mt-0.5">
            {entries.map(({ item, fromCabinet, fromShelf }) => {
              const isItemHighlighted =
                highlightedEquipmentId != null && item.id === highlightedEquipmentId;
              return (
                <button
                  key={item.id}
                  type="button"
                  draggable={mode === "edit"}
                  onDragStart={
                    mode === "edit"
                      ? () =>
                          setDragged({
                            id: item.id,
                            name: item.name,
                            fromCabinetName: fromCabinet,
                            fromShelfName: fromShelf,
                          })
                      : undefined
                  }
                  onDragEnd={mode === "edit" ? () => { setDragged(null); setDragOverBoxId(null); } : undefined}
                  onClick={() => onSelectEquipment?.(item.id)}
                  className={cn(
                    "w-full text-left flex items-center gap-1.5 px-1.5 py-1 rounded text-[11px] transition-colors",
                    isItemHighlighted
                      ? "bg-primary text-primary-foreground font-semibold"
                      : "bg-muted/60 hover:bg-muted",
                    mode === "edit" && "cursor-grab active:cursor-grabbing"
                  )}
                  title={`${item.name} (#${item.id} · ${item.status})`}
                >
                  {mode === "edit" && (
                    <GripVertical className="h-3 w-3 text-muted-foreground shrink-0" />
                  )}
                  <span
                    className={cn(
                      "h-1.5 w-1.5 rounded-full shrink-0",
                      isItemHighlighted ? "bg-primary-foreground" : statusDotClass(item.status)
                    )}
                  />
                  <span className="truncate font-medium">{item.name}</span>
                </button>
              );
            })}
          </div>
        )}

        {mode === "edit" && onMoveEquipment && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={isSavingMove}
            onClick={() => {
              setAssignQuery("");
              setAssignTarget(box);
            }}
            className="mt-1.5 h-6 px-1.5 text-[10px] text-muted-foreground hover:text-primary justify-start gap-1 w-full"
          >
            <Plus className="h-3 w-3" />
            Assign item
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border bg-muted/20 p-3 sm:p-4 overflow-x-auto">
        <div className="min-w-[920px] space-y-3">
          {/* Top Row: Upper Glass Cabinets */}
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1.5 px-0.5">
              Upper Glass-Door Cabinets (Left → Right)
            </div>
            <div className="grid grid-cols-8 gap-2">
              {TOP_GLASS_CABINETS.map((box) =>
                renderBox(
                  box,
                  "bg-amber-50/40 dark:bg-amber-950/15 border-amber-200/70 dark:border-amber-900/50"
                )
              )}
            </div>
          </div>

          {/* Main Wall Sections */}
          <div className="grid grid-cols-12 gap-2 items-stretch">
            <div className="col-span-2 flex flex-col gap-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground px-0.5">
                {WALL_COLUMNS.locker.title}
              </div>
              {renderBox(
                WALL_COLUMNS.locker.box,
                "flex-1 bg-slate-50/70 dark:bg-slate-900/40 border-slate-300/70 dark:border-slate-700"
              )}
            </div>

            <div className="col-span-4 flex flex-col gap-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground px-0.5">
                {WALL_COLUMNS.dryCabBay.title}
              </div>
              {renderBox(WALL_COLUMNS.dryCabBay.openShelf)}
              <div className="grid grid-cols-4 gap-1.5 flex-1">
                {WALL_COLUMNS.dryCabBay.dryCabinets.map((box) =>
                  renderBox(
                    box,
                    "min-h-[84px] bg-zinc-50/80 dark:bg-zinc-900/50 border-zinc-300/70 dark:border-zinc-700"
                  )
                )}
              </div>
            </div>

            <div className="col-span-2 flex flex-col gap-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground px-0.5">
                {WALL_COLUMNS.workbench.title}
              </div>
              <div className="flex flex-col gap-2 flex-1">
                {WALL_COLUMNS.workbench.rows.map((box) => renderBox(box, "flex-1"))}
              </div>
            </div>

            <div className="col-span-2 flex flex-col gap-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground px-0.5">
                {WALL_COLUMNS.narrowTower.title}
              </div>
              <div className="flex flex-col gap-1.5 flex-1">
                {WALL_COLUMNS.narrowTower.rows.map((box) => renderBox(box, "min-h-[70px]"))}
              </div>
            </div>

            <div className="col-span-2 flex flex-col gap-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground px-0.5">
                {WALL_COLUMNS.wideTower.title}
              </div>
              <div className="flex flex-col gap-1.5 flex-1">
                {WALL_COLUMNS.wideTower.rows.map((box) => renderBox(box, "flex-1 min-h-[80px]"))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {showUnassignedTray && (
        <div className="rounded-xl border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Boxes className="h-4 w-4 text-muted-foreground" />
              <h3 className="text-sm font-semibold">
                Not Yet Assigned to a Wall Box ({itemsByBox.unassigned.length})
              </h3>
            </div>
            {mode === "edit" && (
              <span className="text-xs text-muted-foreground hidden sm:inline">
                Drag any item into a shelf box above, or click &ldquo;+ Assign item&rdquo; inside a box
              </span>
            )}
          </div>

          {itemsByBox.unassigned.length === 0 ? (
            <p className="text-xs text-muted-foreground py-2">
              Every piece of equipment is assigned to a box on the wall diagram.
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5 max-h-48 overflow-y-auto">
              {itemsByBox.unassigned.map(({ item, fromCabinet, fromShelf }) => (
                <button
                  key={item.id}
                  type="button"
                  draggable={mode === "edit"}
                  onDragStart={
                    mode === "edit"
                      ? () =>
                          setDragged({
                            id: item.id,
                            name: item.name,
                            fromCabinetName: fromCabinet,
                            fromShelfName: fromShelf,
                          })
                      : undefined
                  }
                  onDragEnd={mode === "edit" ? () => { setDragged(null); setDragOverBoxId(null); } : undefined}
                  onClick={() => onSelectEquipment?.(item.id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border bg-muted/40 hover:bg-muted text-xs transition-colors",
                    mode === "edit" && "cursor-grab active:cursor-grabbing"
                  )}
                  title={`Current location: ${item.location || "Unset"}`}
                >
                  {mode === "edit" && <GripVertical className="h-3 w-3 text-muted-foreground" />}
                  <span className={cn("h-1.5 w-1.5 rounded-full shrink-0", statusDotClass(item.status))} />
                  <span className="font-medium">{item.name}</span>
                  <span className="text-[10px] font-mono text-muted-foreground">#{item.id}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Assign Equipment Dialog (edit mode) */}
      <Dialog
        open={assignTarget !== null}
        onOpenChange={(open) => {
          if (!open) setAssignTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <MapPin className="h-4 w-4 text-primary" />
              Assign Equipment to {assignTarget?.label}
            </DialogTitle>
            <DialogDescription>
              Location will be saved as{" "}
              <span className="font-mono font-medium text-foreground">
                {assignTarget?.cabinet} - {assignTarget?.shelf}
              </span>
            </DialogDescription>
          </DialogHeader>

          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              autoFocus
              placeholder="Search equipment by name, ID, serial, or tag..."
              value={assignQuery}
              onChange={(e) => setAssignQuery(e.target.value)}
              className="pl-9 text-sm"
            />
          </div>

          <div className="max-h-72 overflow-y-auto divide-y border rounded-lg">
            {filteredAssignCandidates.length === 0 ? (
              <div className="py-8 text-center text-xs text-muted-foreground">
                No matching equipment found.
              </div>
            ) : (
              filteredAssignCandidates.map(({ item, fromCabinet, fromShelf }) => {
                const isAlreadyHere =
                  assignTarget !== null &&
                  normalizeLocationKey(item.location) ===
                    normalizeLocationKey(
                      formatShelfLocation(assignTarget.cabinet, assignTarget.shelf)
                    );
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={isSavingMove || isAlreadyHere}
                    onClick={async () => {
                      if (!assignTarget || !onMoveEquipment) return;
                      await onMoveEquipment(
                        {
                          id: item.id,
                          name: item.name,
                          fromCabinetName: fromCabinet,
                          fromShelfName: fromShelf,
                        },
                        assignTarget.cabinet,
                        assignTarget.shelf
                      );
                    }}
                    className={cn(
                      "w-full text-left px-3 py-2.5 flex items-center justify-between gap-2 text-xs transition-colors",
                      isAlreadyHere
                        ? "bg-muted/40 text-muted-foreground cursor-default"
                        : "hover:bg-muted/70"
                    )}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className={cn("h-1.5 w-1.5 rounded-full shrink-0", statusDotClass(item.status))} />
                        <span className="font-medium text-foreground truncate">{item.name}</span>
                        <span className="font-mono text-[10px] text-muted-foreground">#{item.id}</span>
                      </div>
                      <div className="text-[10px] text-muted-foreground truncate mt-0.5">
                        Current: {item.location || "Unset"}
                      </div>
                    </div>
                    {isAlreadyHere ? (
                      <Badge variant="secondary" className="text-[10px] gap-1 shrink-0">
                        <Check className="h-3 w-3" /> Assigned
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="text-[10px] shrink-0">
                        Assign
                      </Badge>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
