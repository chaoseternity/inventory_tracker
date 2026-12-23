import { auth } from "@/lib/auth";
import { getStorageMapData } from "@/lib/db";
import { redirect } from "next/navigation";
import { isAdminRole } from "@/lib/utils";
import { StorageMapEditClient } from "./StorageMapEditClient";

export const metadata = {
  title: "Edit Storage Map — Inventory Tracker",
  description: "Drag and drop equipment to assign studio shelf locations",
};

export default async function StorageMapEditPage() {
  const session = await auth();
  if (!session) redirect("/login");
  if (!isAdminRole(session.user.role)) redirect("/dashboard");

  const data = await getStorageMapData();

  return <StorageMapEditClient initialData={data} />;
}
