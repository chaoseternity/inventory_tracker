import { auth } from "@/lib/auth";
import { getAllUsers, getUserByEmail, isConfiguredDeveloperEmail } from "@/lib/db";
import { redirect } from "next/navigation";
import { isAdminRole } from "@/lib/utils";
import { UsersManager } from "@/components/UsersManager";

export default async function UsersPage() {
  const session = await auth();
  if (!session?.user?.email) redirect("/login");

  const currentUser = await getUserByEmail(session.user.email);
  if (!currentUser || !isAdminRole(currentUser.role)) redirect("/dashboard");

  const users = await getAllUsers();
  const resolvedUsers = users.map((u) =>
    isConfiguredDeveloperEmail(u.email) ? { ...u, role: "developer" as const } : u
  );

  return (
    <div className="px-4 py-4 md:px-6 md:py-8 w-full">
      <div className="mb-6">
        <h2 className="text-xl md:text-2xl font-bold">Users</h2>
        <p className="text-muted-foreground text-sm">
          Manage user roles. Changes take effect immediately.
        </p>
      </div>
      <UsersManager users={resolvedUsers} currentUserId={String(currentUser.id)} />
    </div>
  );
}
