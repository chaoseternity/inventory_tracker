/**
 * Members list logic for the People page: search, the role filter read from `?role=`, and the
 * rules for changing someone's role. The server (app/api/users/[id]) has the final say — it
 * also refuses demoting the last admin and touching configured developers — and its message
 * is shown as it is; the checks here only decide what the menu offers and when to ask first.
 */
import { api } from "@/lib/client/api";
import type { Role, User } from "@/lib/types";
import { ALL_ROLES, ASSIGNABLE_ROLES, formatRole } from "@/lib/utils";

export type RoleFilter = Role | "all";

type Param = string | string[] | null | undefined;

/** `?role=viewer` → "viewer"; anything unknown or missing → "all". */
export function parseRoleFilter(value: Param): RoleFilter {
  const raw = (Array.isArray(value) ? value[0] : value)?.trim().toLowerCase() ?? "";
  return (ALL_ROLES as string[]).includes(raw) ? (raw as Role) : "all";
}

export interface MemberFilter {
  query: string;
  role: RoleFilter;
}

/** Case-insensitive match on name and email; every word of the query must match somewhere. */
export function matchesMember(user: Pick<User, "name" | "email">, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = `${user.name ?? ""} ${user.email ?? ""}`.toLowerCase();
  return words.every((word) => haystack.includes(word));
}

export function filterMembers<T extends Pick<User, "name" | "email" | "role">>(users: readonly T[], filter: MemberFilter): T[] {
  return users.filter((user) => (filter.role === "all" || user.role === filter.role) && matchesMember(user, filter.query));
}

/** How many members hold each role, plus the total under "all". */
export function roleCounts(users: readonly Pick<User, "role">[]): Record<RoleFilter, number> {
  const counts: Record<RoleFilter, number> = { all: users.length, developer: 0, admin: 0, verified: 0, viewer: 0 };
  for (const user of users) counts[user.role] = (counts[user.role] ?? 0) + 1;
  return counts;
}

const RANK: Record<Role, number> = { viewer: 0, verified: 1, admin: 2, developer: 3 };

export function isDemotion(from: Role, to: Role): boolean {
  return RANK[to] < RANK[from];
}

export type MemberLock = "self" | "developer";

/** Accounts whose role and membership cannot be changed from this page (same as before). */
export function memberLock(user: Pick<User, "id" | "role">, viewerId: number): MemberLock | null {
  if (user.id === viewerId) return "self";
  if (user.role === "developer") return "developer";
  return null;
}

export const LOCK_REASONS: Record<MemberLock, string> = {
  self: "You cannot change your own account here.",
  developer: "Developer accounts are set in the site configuration.",
};

/** The roles an admin may hand out. Developer is never assignable from the website. */
export const ROLE_CHOICES: Role[] = ASSIGNABLE_ROLES;

const LOSES: Record<Role, string> = {
  developer: "",
  admin: "",
  verified: "They will no longer manage inventory, tags, audits or people, but can still check out and return equipment.",
  viewer: "They will only be able to browse: no checking out or returning equipment, and no admin pages.",
};

export type RoleChangePlan =
  | { kind: "blocked"; reason: string }
  | { kind: "unchanged" }
  | { kind: "apply" }
  | { kind: "confirm"; title: string; description: string; confirmLabel: string };

/** What picking a role in the menu should do: nothing, apply at once, or ask first (demotions). */
export function planRoleChange(user: Pick<User, "id" | "name" | "role">, to: Role, viewerId: number): RoleChangePlan {
  const lock = memberLock(user, viewerId);
  if (lock) return { kind: "blocked", reason: LOCK_REASONS[lock] };
  if (!ROLE_CHOICES.includes(to)) return { kind: "blocked", reason: "That role cannot be assigned here." };
  if (user.role === to) return { kind: "unchanged" };
  if (!isDemotion(user.role, to)) return { kind: "apply" };
  return {
    kind: "confirm",
    title: `Change ${user.name} from ${formatRole(user.role)} to ${formatRole(to)}?`,
    description: `${LOSES[to]} The change takes effect on their next page load.`,
    confirmLabel: `Make ${formatRole(to)}`,
  };
}

/** "microsoft-entra-id" → "Microsoft", "google" → "Google", nothing → "—". */
export function providerLabel(provider: string | null | undefined): string {
  if (!provider) return "—";
  if (provider === "microsoft-entra-id") return "Microsoft";
  return provider.charAt(0).toUpperCase() + provider.slice(1);
}

export function changeMemberRole(userId: number, role: Role): Promise<{ success: true }> {
  return api(`/api/users/${userId}`, { method: "PUT", json: { role } });
}

export function removeMember(userId: number): Promise<{ success: true }> {
  return api(`/api/users/${userId}`, { method: "DELETE" });
}
