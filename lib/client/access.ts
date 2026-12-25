/**
 * Server-side access check shared by every workspace page: signed in, and allowed to open the
 * page according to lib/client/nav.ts. The role comes from `auth()`, which re-reads it from
 * the database, so a role change applies on the next page load.
 */
import { redirect } from "next/navigation";
import type { Session } from "next-auth";
import { auth } from "@/lib/auth";
import { canOpenPath, HOME_PATH } from "@/lib/client/nav";
import type { Role } from "@/lib/types";

export interface WorkspaceViewer {
  id: number;
  name: string;
  email: string;
  image: string | null;
  role: Role;
  isAdmin: boolean;
  isMember: boolean;
  isDeveloper: boolean;
  session: Session;
}

/** Call at the top of a workspace page with that page's own path, e.g. `/audit`. */
export async function requireViewer(pathname: string): Promise<WorkspaceViewer> {
  const session = await auth();
  if (!session) redirect(`/signin?callbackUrl=${encodeURIComponent(pathname)}`);
  const role = session.user.role;
  if (!canOpenPath(pathname, role)) redirect(HOME_PATH);
  return {
    id: Number(session.user.id),
    name: session.user.name ?? "",
    email: session.user.email ?? "",
    image: session.user.image ?? null,
    role,
    isAdmin: role === "admin" || role === "developer",
    isMember: role !== "viewer",
    isDeveloper: role === "developer",
    session,
  };
}
