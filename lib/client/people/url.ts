/**
 * The People page keeps its tab and role filter in the address (`/people?role=viewer`,
 * `/people?tab=barcodes`) so links from Home and from profiles land on the right list.
 */
import { parseRoleFilter, type RoleFilter } from "@/lib/client/people/members";

export type PeopleTab = "members" | "barcodes";

type Param = string | string[] | null | undefined;

export function parsePeopleTab(value: Param): PeopleTab {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw === "barcodes" ? "barcodes" : "members";
}

export interface PeopleLocation {
  tab: PeopleTab;
  role: RoleFilter;
}

export function parsePeopleLocation(params: { tab?: Param; role?: Param }): PeopleLocation {
  return { tab: parsePeopleTab(params.tab), role: parseRoleFilter(params.role) };
}

/** The address for a state of the page; defaults are left out so `/people` stays clean. */
export function peopleHref({ tab, role }: PeopleLocation): string {
  const query = new URLSearchParams();
  if (tab !== "members") query.set("tab", tab);
  if (role !== "all") query.set("role", role);
  const text = query.toString();
  return text ? `/people?${text}` : "/people";
}
