"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Search, X, MapPin } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ShelfDiagram,
  findWallBoxByLocation,
} from "@/components/ShelfDiagram";
import type { Equipment, StorageCabinet } from "@/lib/types";
import { cn } from "@/lib/utils";

function renderHighlightedText(text: string, query: string) {
  const q = query.trim();
  if (!q) return text;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <span className="bg-primary/20 text-foreground font-semibold rounded-[2px] px-0.5">
        {text.slice(idx, idx + q.length)}
      </span>
      {text.slice(idx + q.length)}
    </>
  );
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
  onSelectEquipment,
}: StudioWallTableProps) {
  const [query, setQuery] = useState("");
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [selectedItem, setSelectedItem] = useState<Equipment | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const allItems = useMemo(() => {
    const out: Equipment[] = [];
    const seen = new Set<number>();
    for (const cab of cabinets) {
      for (const shelf of cab.shelves) {
        for (const item of shelf.items) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          out.push(item);
        }
      }
    }
    return out;
  }, [cabinets]);

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const scored: { item: Equipment; score: number }[] = [];
    for (const item of allItems) {
      const idStr = String(item.id);
      const serialLower = (item.serial_number ?? "").toLowerCase();
      const nameLower = item.name.toLowerCase();
      const tagsLower = item.tags.map((t) => t.toLowerCase());
      let score = 0;
      if (serialLower === q || idStr === q || nameLower === q) score = 100;
      else if (serialLower.startsWith(q) || idStr.startsWith(q) || nameLower.startsWith(q)) score = 70;
      else if (tagsLower.some((t) => t === q)) score = 60;
      else if (tagsLower.some((t) => t.startsWith(q))) score = 45;
      else if (serialLower.includes(q) || idStr.includes(q) || nameLower.includes(q)) score = 30;
      else if (tagsLower.some((t) => t.includes(q))) score = 20;
      if (score > 0) scored.push({ item, score });
    }
    return scored
      .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.item.name.localeCompare(b.item.name)))
      .slice(0, 10)
      .map((s) => s.item);
  }, [allItems, query]);

  useEffect(() => {
    setActiveIndex(-1);
  }, [query]);

  useEffect(() => {
    if (!showSuggestions) return;
    function onOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    }
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [showSuggestions]);

  function pickItem(item: Equipment) {
    setSelectedItem(item);
    setQuery(item.name);
    setShowSuggestions(false);
    setActiveIndex(-1);
  }

  const matchedBox = selectedItem ? findWallBoxByLocation(selectedItem.location) : undefined;

  return (
    <div className="space-y-4">
      {/* Google-style Equipment Locator Search Bar */}
      <div className="space-y-2" ref={containerRef}>
        <div className="relative max-w-xl">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground z-10" />
          <Input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setShowSuggestions(true);
              if (!e.target.value.trim()) setSelectedItem(null);
            }}
            onFocus={() => {
              if (query.trim()) setShowSuggestions(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" && showSuggestions && suggestions.length > 0) {
                e.preventDefault();
                setActiveIndex((prev) => (prev < suggestions.length - 1 ? prev + 1 : 0));
              } else if (e.key === "ArrowUp" && showSuggestions && suggestions.length > 0) {
                e.preventDefault();
                setActiveIndex((prev) => (prev > 0 ? prev - 1 : suggestions.length - 1));
              } else if (e.key === "Enter" && showSuggestions && activeIndex >= 0 && suggestions[activeIndex]) {
                e.preventDefault();
                pickItem(suggestions[activeIndex]);
              } else if (e.key === "Escape" && showSuggestions) {
                e.preventDefault();
                setShowSuggestions(false);
              }
            }}
            placeholder="Find equipment by name, ID, serial, or tag to highlight its shelf..."
            autoComplete="off"
            className="pl-10 pr-10 h-11 bg-background text-sm shadow-xs"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setSelectedItem(null);
                setShowSuggestions(false);
              }}
              aria-label="Clear search"
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          )}

          {showSuggestions && query.trim().length > 0 && (
            <div className="absolute left-0 right-0 top-full mt-1.5 z-50 rounded-xl border bg-popover shadow-lg overflow-hidden">
              {suggestions.length === 0 ? (
                <div className="px-4 py-4 text-center text-xs text-muted-foreground">
                  No equipment found matching &ldquo;{query.trim()}&rdquo;
                </div>
              ) : (
                <ul className="max-h-64 overflow-y-auto divide-y py-1">
                  {suggestions.map((item, idx) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => pickItem(item)}
                        className={cn(
                          "w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs transition-colors",
                          idx === activeIndex ? "bg-muted" : "hover:bg-muted/60"
                        )}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-medium text-foreground">
                              {renderHighlightedText(item.name, query)}
                            </span>
                            <span className="font-mono text-[11px] text-muted-foreground">
                              #{renderHighlightedText(String(item.id), query)}
                            </span>
                            {item.serial_number && (
                              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                                {renderHighlightedText(item.serial_number, query)}
                              </span>
                            )}
                          </div>
                          {item.tags.length > 0 && (
                            <div className="flex items-center gap-1 mt-0.5 flex-wrap">
                              {item.tags.slice(0, 4).map((tag) => (
                                <span key={tag} className="text-[10px] text-muted-foreground">
                                  #{renderHighlightedText(tag, query)}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                        <Badge variant="outline" className="text-[10px] shrink-0">
                          {item.location || "Unset"}
                        </Badge>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        {/* Highlight Banner */}
        {selectedItem && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-xs max-w-xl">
            <div className="flex items-center gap-2 min-w-0">
              <MapPin className="h-4 w-4 text-primary shrink-0" />
              <span className="truncate">
                <strong>{selectedItem.name}</strong>:{" "}
                {matchedBox ? (
                  <span className="font-mono font-medium text-primary">
                    {matchedBox.cabinet} - {matchedBox.shelf}
                  </span>
                ) : (
                  <span className="text-muted-foreground">
                    {selectedItem.location || "No location set"} (not mapped to a wall box)
                  </span>
                )}
              </span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-xs shrink-0"
              onClick={() => {
                setSelectedItem(null);
                setQuery("");
              }}
            >
              Clear
            </Button>
          </div>
        )}
      </div>

      {/* Studio Wall Diagram in View Mode (highlights selected item's shelf) */}
      <ShelfDiagram
        mode="view"
        cabinets={cabinets}
        highlightedLocation={selectedItem?.location}
        highlightedEquipmentId={selectedItem?.id}
        showUnassignedTray
        onSelectEquipment={onSelectEquipment}
      />
    </div>
  );
}
