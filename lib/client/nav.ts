/**
 * Navigation for the new workspace UI: one list that drives the sidebar, the page title in the
 * header, the command palette and the access check of every page.
 *
 * Pages are grouped by what people come to do ("get gear", "plan", "look something up",
 * "run the club"), not by database table. Who may see what is unchanged from the previous
 * sidebar: Reservations, Events and the Storage Map are still developer-only previews.
 */
import {
  BarcodeIcon,
  BookOpenTextIcon,
  BoxesIcon,
  CalendarClockIcon,
  CalendarDaysIcon,
  ClipboardCheckIcon,
  FolderArchiveIcon,
  HouseIcon,
  PackageIcon,
  QrCodeIcon,
  TagsIcon,
  UserRoundIcon,
  UsersRoundIcon,
  type LucideIcon,
} from "lucide-react";
import type { Role } from "@/lib/types";

export interface NavItem {
  title: string;
  /** One line shown in the command palette and as the page description. */
  summary: string;
  href: string;
  icon: LucideIcon;
  roles: Role[];
  /** Extra words the command palette matches on. */
  keywords?: string[];
  /** Still being built: shown with a "Preview" marker. */
  preview?: boolean;
  /** Reachable and searchable, but not listed in the sidebar (it lives in the user menu). */
  hidden?: boolean;
}

export interface NavGroup {
  id: string;
  label: string | null;
  items: NavItem[];
}

const EVERYONE: Role[] = ["developer", "admin", "verified", "viewer"];
const MEMBERS: Role[] = ["developer", "admin", "verified"];
const ADMINS: Role[] = ["developer", "admin"];
const DEVELOPERS: Role[] = ["developer"];

export const HOME_PATH = "/home";

export const NAV_GROUPS: NavGroup[] = [
  {
    id: "gear",
    label: null,
    items: [
      {
        title: "Home",
        summary: "What you have out, what is due, and shortcuts",
        href: "/home",
        icon: HouseIcon,
        roles: EVERYONE,
        keywords: ["dashboard", "my loans", "overview"],
      },
      {
        title: "Inventory",
        summary: "Browse, search and manage all equipment",
        href: "/inventory",
        icon: PackageIcon,
        roles: EVERYONE,
        keywords: ["equipment", "items", "gear", "catalogue", "import", "export", "labels"],
      },
      {
        title: "Check out & return",
        summary: "Scan a member barcode, then the items",
        href: "/kiosk",
        icon: BarcodeIcon,
        roles: MEMBERS,
        keywords: ["kiosk", "station", "borrow", "check in", "barcode", "nfc", "loan"],
      },
      {
        title: "Scan",
        summary: "Point the camera at an item's QR code",
        href: "/scan",
        icon: QrCodeIcon,
        roles: EVERYONE,
        keywords: ["qr", "camera", "handover", "look up"],
      },
    ],
  },
  {
    id: "planning",
    label: "Planning",
    items: [
      {
        title: "Reservations",
        summary: "Book equipment ahead of time",
        href: "/reservations",
        icon: CalendarClockIcon,
        roles: DEVELOPERS,
        keywords: ["booking", "reserve", "calendar"],
        preview: true,
      },
      {
        title: "Events",
        summary: "Crew, equipment and rehearsals for each event",
        href: "/events",
        icon: CalendarDaysIcon,
        roles: DEVELOPERS,
        keywords: ["deployment", "rsvp", "oic", "ic", "rehearsal"],
        preview: true,
      },
      {
        title: "Storage map",
        summary: "Where things live in the room",
        href: "/map",
        icon: BoxesIcon,
        roles: DEVELOPERS,
        keywords: ["shelf", "cabinet", "location"],
        preview: true,
      },
    ],
  },
  {
    id: "knowledge",
    label: "Knowledge",
    items: [
      {
        title: "SOPs & assistant",
        summary: "Procedures, and an assistant that answers from them",
        href: "/sops",
        icon: BookOpenTextIcon,
        roles: EVERYONE,
        keywords: ["sop", "ai", "chat", "ask", "procedure", "guide", "documents"],
      },
      {
        title: "Resources",
        summary: "Shared files for each section",
        href: "/resources",
        icon: FolderArchiveIcon,
        roles: EVERYONE,
        keywords: ["files", "resource bank", "downloads", "photo", "video", "av"],
      },
    ],
  },
  {
    id: "admin",
    label: "Admin",
    items: [
      {
        title: "Stock audit",
        summary: "Count what is on the shelves",
        href: "/audit",
        icon: ClipboardCheckIcon,
        roles: ADMINS,
        keywords: ["stocktake", "count", "missing"],
      },
      {
        title: "Tags",
        summary: "Categories used to group equipment",
        href: "/tags",
        icon: TagsIcon,
        roles: ADMINS,
        keywords: ["categories", "labels"],
      },
      {
        title: "People",
        summary: "Members, roles and member barcodes",
        href: "/people",
        icon: UsersRoundIcon,
        roles: ADMINS,
        keywords: ["users", "roles", "members", "barcodes", "cards", "verify"],
      },
    ],
  },
  {
    id: "account",
    label: null,
    items: [
      {
        title: "Profile",
        summary: "Your loans, events and member barcode",
        href: "/profile",
        icon: UserRoundIcon,
        roles: EVERYONE,
        keywords: ["account", "me", "my barcode"],
        hidden: true,
      },
    ],
  },
];

export const NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((group) => group.items);

export function canSee(item: Pick<NavItem, "roles">, role: Role | null | undefined): boolean {
  return !!role && item.roles.includes(role);
}

/** Groups (without empty ones) containing only what this role may open. */
export function navGroupsFor(role: Role | null | undefined, options: { includeHidden?: boolean } = {}): NavGroup[] {
  return NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => canSee(item, role) && (options.includeHidden || !item.hidden)),
  })).filter((group) => group.items.length > 0);
}

/** The nav entry a path belongs to: `/inventory/12` belongs to Inventory. */
export function findNavItem(pathname: string): NavItem | undefined {
  const path = pathname.split("?")[0].replace(/\/+$/, "") || "/";
  return NAV_ITEMS.filter((item) => path === item.href || path.startsWith(`${item.href}/`)).sort(
    (a, b) => b.href.length - a.href.length
  )[0];
}

export function isActivePath(pathname: string, href: string): boolean {
  return findNavItem(pathname)?.href === href;
}

/**
 * Sub-pages whose audience differs from their section. The storage map editor was open to
 * admins before (the map itself is a developer preview), and stays that way.
 */
const SUB_PAGE_ROLES: Record<string, Role[]> = {
  "/map/edit": ADMINS,
};

/** May this role open this path? Unknown paths are left to the page itself. */
export function canOpenPath(pathname: string, role: Role | null | undefined): boolean {
  const path = pathname.split("?")[0].replace(/\/+$/, "") || "/";
  const override = Object.keys(SUB_PAGE_ROLES)
    .filter((prefix) => path === prefix || path.startsWith(`${prefix}/`))
    .sort((a, b) => b.length - a.length)[0];
  if (override) return !!role && SUB_PAGE_ROLES[override].includes(role);
  const item = findNavItem(pathname);
  return item ? canSee(item, role) : true;
}

/** Every top-level path of the workspace UI (used by the middleware matcher test). */
export const WORKSPACE_PATHS: string[] = NAV_ITEMS.map((item) => item.href);
