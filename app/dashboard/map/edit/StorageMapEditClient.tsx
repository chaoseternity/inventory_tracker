"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ShelfDiagram } from "@/components/ShelfDiagram";
import type { StorageCabinet } from "@/lib/types";
import { readErrorMessage, networkErrorMessage } from "@/lib/fetch-error";

interface StorageMapEditClientProps {
  initialData: StorageCabinet[];
}

export function StorageMapEditClient({ initialData }: StorageMapEditClientProps) {
  const [cabinets, setCabinets] = useState<StorageCabinet[]>(initialData);
  const [pendingMoves, setPendingMoves] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const seqRef = useRef(0);

  async function handleMoveEquipment(
    item: { id: number; name: string; fromCabinetName: string; fromShelfName: string },
    targetCabinet: string,
    targetShelf: string
  ) {
    const seq = ++seqRef.current;
    setPendingMoves((n) => n + 1);
    try {
      const res = await fetch("/api/storage-map", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "move_item",
          equipment_id: item.id,
          cabinet: targetCabinet,
          shelf: targetShelf,
        }),
      });
      if (!res.ok) {
        throw new Error(await readErrorMessage(res, "Failed to move equipment"));
      }
      const data = (await res.json()) as { cabinets?: unknown };
      if (seq === seqRef.current && Array.isArray(data.cabinets)) {
        setCabinets(data.cabinets as StorageCabinet[]);
      }
      setNotice(`Moved "${item.name}" → ${targetCabinet} - ${targetShelf}`);
    } catch (err) {
      alert(`Error moving equipment: ${networkErrorMessage(err)}`);
    } finally {
      setPendingMoves((n) => Math.max(0, n - 1));
    }
  }

  return (
    <div className="p-4 md:p-6 lg:p-8 max-w-7xl mx-auto space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Link
              href="/dashboard/map"
              className="inline-flex items-center gap-1.5 -ml-2 px-2 py-1 rounded-md text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to Storage Map
            </Link>
          </div>
          <h1 className="text-2xl font-bold tracking-tight">Edit Shelf Arrangement</h1>
          <p className="text-xs sm:text-sm text-muted-foreground">
            Drag and drop equipment into any shelf box, or click &ldquo;+ Assign item&rdquo; inside a box.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {pendingMoves > 0 && (
            <Badge variant="secondary" className="animate-pulse">
              Saving...
            </Badge>
          )}
          <Badge variant="outline" className="gap-1.5 text-xs">
            <ShieldCheck className="h-3.5 w-3.5 text-primary" />
            Admin Edit Mode
          </Badge>
        </div>
      </div>

      {notice && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="opacity-70 hover:opacity-100 ml-2"
          >
            ✕
          </button>
        </div>
      )}

      <ShelfDiagram
        mode="edit"
        cabinets={cabinets}
        isSavingMove={pendingMoves > 0}
        showUnassignedTray
        onMoveEquipment={handleMoveEquipment}
      />
    </div>
  );
}
