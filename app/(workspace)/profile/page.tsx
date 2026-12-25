import Link from "next/link"
import { ShieldAlertIcon, UserXIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Page } from "@/components/workspace/page"
import { ProfileClient } from "@/components/workspace/profile/profile-client"
import { requireViewer } from "@/lib/client/access"
import { requestTime } from "@/lib/client/home/request-time"
import { canViewProfile, resolveProfileTarget } from "@/lib/client/profile/profile"
import { getUserProfileData, isConfiguredDeveloperEmail } from "@/lib/db"

export const metadata = { title: "Profile — Inventory Tracker" }

export default async function ProfilePage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string | string[] }>
}) {
  const viewer = await requireViewer("/profile")
  const targetUserId = resolveProfileTarget((await searchParams).id, viewer.id)
  const isSelf = targetUserId === viewer.id

  // Everyone sees their own profile; only admins see anyone else's.
  if (!canViewProfile(viewer.role, viewer.id, targetUserId)) {
    return (
      <Page width="narrow">
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ShieldAlertIcon />
            </EmptyMedia>
            <EmptyTitle>You can only view your own profile</EmptyTitle>
            <EmptyDescription>Only admins can view other members&apos; profiles.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button nativeButton={false} render={<Link href="/profile" />}>Go to my profile</Button>
          </EmptyContent>
        </Empty>
      </Page>
    )
  }

  const profileData = await getUserProfileData(targetUserId)
  if (!profileData) {
    return (
      <Page width="narrow">
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <UserXIcon />
            </EmptyMedia>
            <EmptyTitle>Profile not found</EmptyTitle>
            <EmptyDescription>This account does not exist. It may have been removed.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" nativeButton={false} render={<Link href="/profile" />}>
              Back to my profile
            </Button>
          </EmptyContent>
        </Empty>
      </Page>
    )
  }

  if (isConfiguredDeveloperEmail(profileData.user.email)) {
    profileData.user.role = "developer"
  }

  return (
    <ProfileClient
      key={targetUserId}
      initialData={profileData}
      viewer={{ id: viewer.id, name: viewer.name, role: viewer.role }}
      isSelf={isSelf}
      initialNow={requestTime()}
    />
  )
}
