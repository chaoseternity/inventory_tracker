import Link from "next/link"

import { cn } from "@/lib/utils"

export interface PersonViewer {
  id: number
  isAdmin: boolean
}

/** Whether this viewer may open that person's profile: admins anyone's, everyone their own. */
export function canOpenProfile(viewer: PersonViewer, userId: number | null | undefined): userId is number {
  return !!userId && (viewer.isAdmin || userId === viewer.id)
}

export function profileHref(userId: number): string {
  return `/profile?id=${userId}`
}

/**
 * A person's name, linked to their profile when the viewer is allowed to open it. A bare name
 * (a guest, or a barcode-station loan with no account) is plain text: it does not identify an account.
 */
export function PersonLink({
  name,
  userId,
  viewer,
  className,
}: {
  name?: string | null
  userId?: number | null
  viewer: PersonViewer
  className?: string
}) {
  const label = (name ?? "").trim() || "Unknown"
  if (!canOpenProfile(viewer, userId)) return <span className={className}>{label}</span>
  return (
    <Link
      href={profileHref(userId)}
      title={`Open ${label}'s profile`}
      className={cn("font-medium underline-offset-4 hover:underline", className)}
    >
      {label}
    </Link>
  )
}
