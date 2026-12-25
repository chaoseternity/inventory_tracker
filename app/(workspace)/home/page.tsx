import { HomeClient, type HomeAdminData } from "@/components/workspace/home/home-client"
import { requireViewer } from "@/lib/client/access"
import { greetingFor } from "@/lib/client/home/attention"
import { requestTime } from "@/lib/client/home/request-time"
import { getActiveAuditSession, getAllEquipment, getAllUsers, getUserProfileData } from "@/lib/db"

export const metadata = { title: "Home — Inventory Tracker" }

export default async function HomePage() {
  const viewer = await requireViewer("/home")
  const now = requestTime()

  const [profile, admin] = await Promise.all([
    getUserProfileData(viewer.id),
    viewer.isAdmin
      ? Promise.all([getAllEquipment(), getAllUsers(), getActiveAuditSession()]).then(
          ([equipment, users, audit]): HomeAdminData => ({ equipment, users, audit })
        )
      : Promise.resolve(null),
  ])

  return (
    <HomeClient
      viewer={{ id: viewer.id, name: viewer.name, role: viewer.role, isAdmin: viewer.isAdmin }}
      greeting={greetingFor(now)}
      initialProfile={profile ?? null}
      initialAdmin={admin}
      initialNow={now}
    />
  )
}
