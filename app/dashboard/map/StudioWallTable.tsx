"use client";

import { useMemo, useState } from "react";
import { Plus, Search, Boxes, MapPin, Check } from "lucide-react";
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

/** Upper glass-door wood cabinets across the top of the studio wall (left → right). */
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

/** Main wall compartments organised left → right matching the studio photos. */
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

const ALL_WALL_BOXES: WallBoxDef[] = [
  ...TOP_GLASS_CABINETS,
  WALL_COLUMNS.locker.box,
  WALL_COLUMNS.dryCabBay.openShelf,
  ...WALL_COLUMNS.dryCabBay.dryCabinets,
  ...WALL_COLUMNS.workbench.rows,
  ...WALL_COLUMNS.narrowTower.rows,
  ...WALL_COLUMNS.wideTower.rows,
];

function boxKey(cabinet: string, shelf: string): string {
  return `${cabinet.trim().toLowerCase()} - ${shelf.trim().toLowerCase()}`;
}

function statusDotClass(status: string): string {
  if (status === "Available") return "bg-emerald-500";
  if (status === "Checked Out") return "bg-blue-500";
  if (status.startsWith("In Event")) return "bg-purple-500";
  return "bg-amber-500";
}

interface StudioWallTableProps {
  cabinets: StorageCabinet[];
  isAdmin: boolean;
  isSavingMove: boolean;
  search: string;
  onAssignEquipment: (
    item: { id: number; name: string; fromCabinetName: string; fromShelfName: string },
    targetCabinet: string,
    targetShelf: string
  ) => Promise<void>;
  onSelectEquipment: (id: number) => void;
}

export function StudioWallTable({
  cabinets,
  isAdmin,
  isSavingMove,
  search,
  onAssignEquipment,
  onSelectEquipment,
}: StudioWallTableProps) {
  const [assignTarget, setAssignTarget] = useState<WallBoxDef | null>(null);
  const [assignQuery, setAssignQuery] = useState("");

  // Flatten all equipment with their current cabinet/shelf source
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

  // Index items by exact wall box location
  const itemsByBox = useMemo(() => {
    const map = new Map<string, { item: Equipment; fromCabinet: string; fromShelf: string }[]>();
    for (const box of ALL_WALL_BOXES) {
      map.set(boxKey(box.cabinet, box.shelf), []);
    }
    const unassigned: { item: Equipment; fromCabinet: string; fromShelf: string }[] = [];
    const q = search.trim().toLowerCase();

    for (const entry of allItems) {
      const { item } = entry;
      if (
        q &&
        !item.name.toLowerCase().includes(q) &&
        !(item.serial_number ?? "").toLowerCase().includes(q) &&
        !String(item.id).includes(q) &&
        !item.tags.some((t) => t.toLowerCase().includes(q))
      ) {
        continue;
      }

      const locKey = (item.location ?? "").trim().toLowerCase();
      const bucket = map.get(locKey);
      if (bucket) {
        bucket.push(entry);
      } else {
        unassigned.push(entry);
      }
    }

    return { map, unassigned };
  }, [allItems, search]);

  const filteredAssignCandidates = useMemo(() => {
    const q = assignQuery.trim().toLowerCase();
    const list = allItems.filter(({ item }) => {
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        String(item.id).includes(q) ||
        (item.serial_number ?? "").toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
    return list.sort((a, b) => a.item.name.localeCompare(b.item.name));
  }, [allItems, assignQuery]);

  function renderBox(box: WallBoxDef, className?: string) {
    const entries = itemsByBox.map.get(boxKey(box.cabinet, box.shelf)) ?? [];
    return (
      <div
        key={box.id}
        className={cn(
          "flex flex-col rounded-lg border bg-card p-2.5 min-h-[104px] transition-colors hover:border-primary/40",
          className
        )}
      >
        <div className="flex items-start justify-between gap-1.5 mb-1.5">
          <div className="min-w-0">
            <div className="text-[11px] font-bold leading-tight text-foreground truncate">
              {box.label}
            </div>
            {box.subtitle && (
              <div className="text-[10px] text-muted-foreground leading-tight truncate">
                {box.subtitle}
              </div>
            )}
          </div>
          <Badge variant="secondary" className="text-[10px] px-1.5 py-0 h-4 shrink-0">
            {entries.length}
          </Badge>
        </div>

        <div className="flex-1 space-y-1">
          {entries.map(({ item }) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectEquipment(item.id)}
              className="w-full text-left flex items-center gap-1.5 px-1.5 py-1 rounded bg-muted/60 hover:bg-muted text-[11px] transition-colors"
              title={`${item.name} (${item.status})`}
            >
              <span className={cn("h-1.5 w-1.5 rounded-full shrink-0", statusDotClass(item.status))} />
              <span className="truncate font-medium">{item.name}</span>
            </button>
          ))}
        </div>

        {isAdmin && (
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
    <div className="space-y-5">
      {/* Studio Wall Table */}
      <div className="rounded-xl border bg-muted/20 p-3 sm:p-4 overflow-x-auto">
        <div className="min-w-[1040px] space-y-3">
          {/* Top Row: Upper Glass Cabinets */}
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1.5 px-0.5">
              Upper Glass-Door Cabinets (Left → Right)
            </div>
            <div className="grid grid-cols-8 gap-2">
              {TOP_GLASS_CABINETS.map((box) =>
                renderBox(box, "bg-amber-50/40 dark:bg-amber-950/15 border-amber-200/70 dark:border-amber-900/50")
              )}
            </div>
          </div>

          {/* Main Wall Sections */}
          <div className="grid grid-cols-12 gap-2 items-stretch">
            {/* Col A: Grey Metal Locker (2 cols) */}
            <div className="col-span-2 flex flex-col gap-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground px-0.5">
                {WALL_COLUMNS.locker.title}
              </div>
              {renderBox(
                WALL_COLUMNS.locker.box,
                "flex-1 bg-slate-50/70 dark:bg-slate-900/40 border-slate-300/70 dark:border-slate-700"
              )}
            </div>

            {/* Col B: Dry Cabinets & Open Gear Shelf (4 cols) */}
            <div className="col-span-4 flex flex-col gap-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground px-0.5">
                {WALL_COLUMNS.dryCabBay.title}
              </div>
              {renderBox(WALL_COLUMNS.dryCabBay.openShelf)}
              <div className="grid grid-cols-4 gap-1.5 flex-1">
                {WALL_COLUMNS.dryCabBay.dryCabinets.map((box) =>
                  renderBox(
                    box,
                    "min-h-[96px] bg-zinc-50/80 dark:bg-zinc-900/50 border-zinc-300/70 dark:border-zinc-700"
                  )
                )}
              </div>
            </div>

            {/* Col C: iMac Workbench (2 cols) */}
            <div className="col-span-2 flex flex-col gap-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground px-0.5">
                {WALL_COLUMNS.workbench.title}
              </div>
              <div className="flex flex-col gap-2 flex-1">
                {WALL_COLUMNS.workbench.rows.map((box) =>
                  renderBox(box, "flex-1")
                )}
              </div>
            </div>

            {/* Col D: Narrow Tower (2 cols) */}
            <div className="col-span-2 flex flex-col gap-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground px-0.5">
                {WALL_COLUMNS.narrowTower.title}
              </div>
              <div className="flex flex-col gap-1.5 flex-1">
                {WALL_COLUMNS.narrowTower.rows.map((box) =>
                  renderBox(box, "min-h-[78px]")
                )}
              </div>
            </div>

            {/* Col E: Wide Tower (2 cols) */}
            <div className="col-span-2 flex flex-col gap-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground px-0.5">
                {WALL_COLUMNS.wideTower.title}
              </div>
              <div className="flex flex-col gap-1.5 flex-1">
                {WALL_COLUMNS.wideTower.rows.map((box) =>
                  renderBox(box, "flex-1 min-h-[88px]")
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Unassigned / Other Locations List */}
      <div className="rounded-xl border bg-card p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Boxes className="h-4 w-4 text-muted-foreground" />
            <h3 className="text-sm font-semibold">
              Not Yet Assigned to a Wall Box ({itemsByBox.unassigned.length})
            </h3>
          </div>
          <span className="text-xs text-muted-foreground hidden sm:inline">
            Click &ldquo;+ Assign item&rdquo; inside any box above to place equipment
          </span>
        </div>

        {itemsByBox.unassigned.length === 0 ? (
          <p className="text-xs text-muted-foreground py-2">
            Every matching piece of equipment is assigned to a box on the wall table.
          </p>
        ) : (
          <div className="flex flex-wrap gap-1.5 max-h-48 overflow-y-auto">
            {itemsByBox.unassigned.map(({ item }) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectEquipment(item.id)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border bg-muted/40 hover:bg-muted text-xs transition-colors"
                title={`Current location: ${item.location || "Unset"}`}
              >
                <span className={cn("h-1.5 w-1.5 rounded-full shrink-0", statusDotClass(item.status))} />
                <span className="font-medium">{item.name}</span>
                <span className="text-[10px] font-mono text-muted-foreground">#{item.id}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Assign Equipment Dialog */}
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
                  (item.location ?? "").trim().toLowerCase() ===
                    boxKey(assignTarget.cabinet, assignTarget.shelf);
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={isSavingMove || isAlreadyHere}
                    onClick={async () => {
                      if (!assignTarget) return;
                      await onAssignEquipment(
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
