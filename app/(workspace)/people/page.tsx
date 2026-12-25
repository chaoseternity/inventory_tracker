import { PeopleClient } from "@/components/workspace/people/people-client"
import { requireViewer } from "@/lib/client/access"
import { parsePeopleLocation } from "@/lib/client/people/url"
import { getAllNfcCards, getAllUsers, isConfiguredDeveloperEmail } from "@/lib/db"

export const metadata = { title: "People — Inventory Tracker" }

export default async function PeoplePage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[]; role?: string | string[] }>
}) {
  const viewer = await requireViewer("/people")
  const [users, cards, params] = await Promise.all([getAllUsers(), getAllNfcCards(), searchParams])
  const resolvedUsers = users.map((user) =>
    isConfiguredDeveloperEmail(user.email) ? { ...user, role: "developer" as const } : user
  )

  return (
    <PeopleClient
      initialUsers={resolvedUsers}
      initialCards={cards}
      viewerId={viewer.id}
      initialLocation={parsePeopleLocation(params)}
    />
  )
}
