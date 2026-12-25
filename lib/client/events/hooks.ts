"use client";

/**
 * Data the Events screens keep fresh with SWR. Lists that are only needed inside a picker
 * (members, equipment) are fetched the first time the picker is opened.
 */
import useSWR from "swr";

import { fetcher } from "@/lib/client/api";
import type { AppEvent, Equipment } from "@/lib/types";
import { fetchUserDirectory, type DirectoryUser } from "@/lib/user-directory";

export const EVENTS_KEY = "/api/events";
export const eventKey = (eventId: number) => `/api/events/${eventId}`;

export function useEvents(fallbackData: AppEvent[]) {
  return useSWR<AppEvent[]>(EVENTS_KEY, fetcher, { fallbackData });
}

export function useEvent(eventId: number, fallbackData: AppEvent | undefined) {
  return useSWR<AppEvent>(eventKey(eventId), fetcher, { fallbackData });
}

async function loadDirectory(): Promise<DirectoryUser[]> {
  const result = await fetchUserDirectory();
  if (!result.ok) throw new Error(result.error);
  return [...result.users].sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
}

/** The member directory (admins also get emails; see lib/user-directory.ts). */
export function useMemberDirectory(enabled: boolean) {
  return useSWR<DirectoryUser[]>(enabled ? "member-directory" : null, loadDirectory, {
    revalidateOnFocus: false,
  });
}

export function useEquipmentCatalogue(enabled: boolean) {
  return useSWR<Equipment[]>(enabled ? "/api/equipment" : null, fetcher, { revalidateOnFocus: false });
}
