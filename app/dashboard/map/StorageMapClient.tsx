"use client";

import { useState } from "react";
import Link from "next/link";
import { Boxes, Settings2 } from "lucide-react";
import { EquipmentModal } from "@/components/EquipmentModal";
import { StudioWallTable } from "./StudioWallTable";
import type { StorageCabinet, Role } from "@/lib/types";
import { isAdminRole } from "@/lib/utils";

interface StorageMapClientProps {
  initialData: StorageCabinet[];
  role: Role;
  userName: string;
}

export function StorageMapClient({
  initialData,
  role,
  userName,
}: StorageMapClientProps) {
  const isAdmin = isAdminRole(role);
  const [cabinets, setCabinets] = useState<StorageCabinet[]>(initialData);
  const [selectedEquipmentId, setSelectedEquipmentId] = useState<number | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  async function reloadCabinets() {
    try {
      const res = await fetch("/api/storage-map");
      if (!res.ok) return;
      const data = (await res.json()) as { cabinets?: unknown };
      if (Array.isArray(data.cabinets)) {
        setCabinets(data.cabinets as StorageCabinet[]);
      }
    } catch {
      // ignore transient reload errors
    }
  }

  return (
    <div className="p-4 md:p-6 lg:p-8 max-w-7xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2.5">
            <Boxes className="h-6 w-6 text-primary" />
            Visual Storage &amp; Shelf Map
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground mt-1">
            Search any equipment below to highlight its exact shelf location on the wall diagram.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isAdmin && (
            <Link
              href="/dashboard/map/edit"
              className="inline-flex items-center gap-2 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 h-8 px-3 font-medium text-xs shadow-xs transition-colors"
            >
              <Settings2 className="h-4 w-4" />
              Edit Shelf Arrangement
            </Link>
          )}

          <div className="hidden sm:flex items-center gap-3 text-xs text-muted-foreground border-l pl-3 ml-1">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-emerald-500 inline-block" /> Available
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-blue-500 inline-block" /> Checked Out
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-amber-500 inline-block" /> Unavailable
            </span>
          </div>
        </div>
      </div>

      {/* Google-style Equipment Locator + Wall Diagram */}
      <StudioWallTable
        cabinets={cabinets}
        onSelectEquipment={(id) => {
          setSelectedEquipmentId(id);
          setModalOpen(true);
        }}
      />

      {/* Equipment Detail Modal */}
      <EquipmentModal
        equipmentId={selectedEquipmentId}
        open={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setSelectedEquipmentId(null);
        }}
        role={role}
        userName={userName}
        onUpdated={() => {
          void reloadCabinets();
        }}
      />
    </div>
  );
}
