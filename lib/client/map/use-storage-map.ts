"use client";

import * as React from "react";
import useSWR from "swr";

import { api, errorMessage, fetcher } from "@/lib/client/api";
import { applyMove, isSamePlace, sortItems } from "@/lib/client/map/model";
import type { Equipment } from "@/lib/types";

export type MoveResult =
  | { ok: true; changed: boolean; previous: string; location: string }
  | { ok: false; message: string };

/**
 * The map's data and the one thing that changes it. Items come from the same list the
 * inventory uses, so a move made here shows there and the other way round. A move is shown
 * at once and put back if the server refuses it.
 */
export function useStorageMap(initialItems: Equipment[]) {
  const { data, error, isValidating, mutate } = useSWR<Equipment[]>("/api/equipment", fetcher, {
    fallbackData: initialItems,
  });
  const [saving, setSaving] = React.useState(0);
  const items = React.useMemo(() => sortItems(data ?? []), [data]);

  const move = React.useCallback(
    async (item: Pick<Equipment, "id" | "location">, location: string): Promise<MoveResult> => {
      const previous = item.location;
      if (isSamePlace(item, location)) return { ok: true, changed: false, previous, location };
      setSaving((count) => count + 1);
      try {
        await mutate(
          async (current) => {
            const saved = await api<Equipment>(`/api/equipment/${item.id}`, { method: "PUT", json: { location } });
            return applyMove(current ?? [], item.id, saved.location ?? location);
          },
          {
            optimisticData: (current) => applyMove(current ?? [], item.id, location),
            rollbackOnError: true,
            revalidate: false,
          }
        );
        return { ok: true, changed: true, previous, location };
      } catch (cause) {
        return { ok: false, message: errorMessage(cause, "Could not move that item. Try again.") };
      } finally {
        setSaving((count) => Math.max(0, count - 1));
      }
    },
    [mutate]
  );

  return {
    items,
    move,
    saving: saving > 0,
    refreshing: isValidating,
    /** Set when the latest refresh failed; the items shown are the last ones loaded. */
    refreshError: error ? errorMessage(error, "Could not refresh the map.") : null,
    refresh: () => void mutate(),
  };
}
