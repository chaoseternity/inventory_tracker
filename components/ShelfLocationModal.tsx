"use client";

import { MapPin } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { ShelfDiagram, findWallBoxByLocation } from "@/components/ShelfDiagram";

interface ShelfLocationModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "view" | "pick";
  /** Current location string (e.g. "Dry Cabinets - Unit 1 Top") */
  location?: string | null;
  equipmentName?: string;
  onSelectShelf?: (fullLocation: string, cabinet: string, shelf: string) => void;
}

export function ShelfLocationModal({
  open,
  onOpenChange,
  mode,
  location,
  equipmentName,
  onSelectShelf,
}: ShelfLocationModalProps) {
  const matchedBox = findWallBoxByLocation(location);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-5xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MapPin className="h-4 w-4 text-primary" />
            {mode === "pick"
              ? "Select Exact Shelf Location"
              : `Shelf Location${equipmentName ? ` — ${equipmentName}` : ""}`}
          </DialogTitle>
          <DialogDescription>
            {mode === "pick" ? (
              "Click any box on the studio wall diagram below to assign where this equipment is stored."
            ) : matchedBox ? (
              <span className="inline-flex items-center gap-2 flex-wrap">
                Stored in{" "}
                <Badge variant="default" className="font-mono text-xs">
                  {matchedBox.cabinet} - {matchedBox.shelf}
                </Badge>
              </span>
            ) : (
              <span>
                Current location:{" "}
                <strong className="text-foreground">{location || "Not assigned"}</strong>{" "}
                (not yet mapped to a specific box on the studio wall diagram).
              </span>
            )}
          </DialogDescription>
        </DialogHeader>

        <ShelfDiagram
          mode={mode}
          highlightedLocation={mode === "view" ? location : undefined}
          selectedLocation={mode === "pick" ? location : undefined}
          onSelectShelf={
            mode === "pick" && onSelectShelf
              ? (cabinet, shelf, fullLocation) => {
                  onSelectShelf(fullLocation, cabinet, shelf);
                  onOpenChange(false);
                }
              : undefined
          }
        />
      </DialogContent>
    </Dialog>
  );
}
