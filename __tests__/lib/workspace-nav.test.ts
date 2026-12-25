/**
 * The workspace navigation is the single source for the sidebar, the command palette and the
 * per-page access check. These tests keep it consistent with the middleware (which must list
 * its protected paths as literals) and pin who may open what.
 */
import fs from "node:fs";
import path from "node:path";
import {
  NAV_GROUPS,
  NAV_ITEMS,
  WORKSPACE_PATHS,
  HOME_PATH,
  canOpenPath,
  findNavItem,
  isActivePath,
  navGroupsFor,
} from "@/lib/client/nav";
import type { Role } from "@/lib/types";

const root = path.resolve(__dirname, "../..");

describe("workspace navigation", () => {
  test("every workspace path is protected by the middleware matcher", () => {
    const middleware = fs.readFileSync(path.join(root, "middleware.ts"), "utf8");
    const matcher = /matcher:\s*\[([\s\S]*?)\]/.exec(middleware)?.[1] ?? "";
    const protectedPaths = [...matcher.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    for (const href of WORKSPACE_PATHS) {
      expect(protectedPaths).toContain(`${href}/:path*`);
    }
    // The old UI and the API stay protected too.
    expect(protectedPaths).toEqual(expect.arrayContaining(["/dashboard/:path*", "/api/:path*"]));
  });

  test("every nav entry has a page", () => {
    for (const href of WORKSPACE_PATHS) {
      const page = path.join(root, "app", "(workspace)", href.slice(1), "page.tsx");
      expect({ href, exists: fs.existsSync(page) }).toEqual({ href, exists: true });
    }
  });

  test("paths are unique, top-level and do not collide with existing routes", () => {
    expect(new Set(WORKSPACE_PATHS).size).toBe(WORKSPACE_PATHS.length);
    for (const href of WORKSPACE_PATHS) {
      expect(href).toMatch(/^\/[a-z]+$/);
      expect(["/dashboard", "/api", "/login", "/rsvp", "/respond", "/signin"]).not.toContain(href);
    }
    expect(WORKSPACE_PATHS).toContain(HOME_PATH);
  });

  test("who sees what is the same as in the previous sidebar", () => {
    const visible = (role: Role) =>
      navGroupsFor(role)
        .flatMap((group) => group.items)
        .map((item) => item.href);
    expect(visible("viewer")).toEqual(["/home", "/inventory", "/scan", "/sops", "/resources"]);
    expect(visible("verified")).toEqual(["/home", "/inventory", "/kiosk", "/scan", "/sops", "/resources"]);
    expect(visible("admin")).toEqual([
      "/home", "/inventory", "/kiosk", "/scan", "/sops", "/resources", "/audit", "/tags", "/people",
    ]);
    expect(visible("developer")).toEqual([
      "/home", "/inventory", "/kiosk", "/scan", "/reservations", "/events", "/map",
      "/sops", "/resources", "/audit", "/tags", "/people",
    ]);
    // Profile is reachable by everyone but lives in the user menu.
    expect(navGroupsFor("viewer", { includeHidden: true }).flatMap((g) => g.items).map((i) => i.href)).toContain("/profile");
    expect(navGroupsFor(null)).toEqual([]);
  });

  test("developer-only previews are marked as previews", () => {
    for (const item of NAV_ITEMS) {
      expect({ href: item.href, preview: !!item.preview }).toEqual({
        href: item.href,
        preview: item.roles.length === 1 && item.roles[0] === "developer",
      });
    }
    expect(NAV_GROUPS.every((group) => group.items.length > 0)).toBe(true);
  });

  test("sub-pages belong to their section, and access follows the section", () => {
    expect(findNavItem("/inventory/12")?.href).toBe("/inventory");
    expect(findNavItem("/inventory/import?step=2")?.href).toBe("/inventory");
    expect(findNavItem("/inventoryx")).toBeUndefined();
    expect(isActivePath("/audit/5", "/audit")).toBe(true);
    expect(isActivePath("/audit/5", "/home")).toBe(false);

    expect(canOpenPath("/audit/5", "admin")).toBe(true);
    expect(canOpenPath("/audit/5", "verified")).toBe(false);
    expect(canOpenPath("/events/3", "admin")).toBe(false);
    expect(canOpenPath("/events/3", "developer")).toBe(true);
    expect(canOpenPath("/kiosk", "viewer")).toBe(false);
    expect(canOpenPath("/profile", "viewer")).toBe(true);
    expect(canOpenPath("/home", null)).toBe(false);
    // The storage map editor keeps its previous audience (admins), unlike the map itself.
    expect(canOpenPath("/map", "admin")).toBe(false);
    expect(canOpenPath("/map/edit", "admin")).toBe(true);
    expect(canOpenPath("/map/edit?cabinet=2", "developer")).toBe(true);
    expect(canOpenPath("/map/edit", "verified")).toBe(false);
    expect(canOpenPath("/map/editor", "admin")).toBe(false);
    // Paths the navigation does not know are left to the page itself.
    expect(canOpenPath("/somewhere-else", "viewer")).toBe(true);
  });
});
