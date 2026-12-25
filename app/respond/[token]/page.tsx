import { RespondToInvitation } from "@/components/workspace/events/respond"

export const metadata = {
  title: "Crew invitation — Inventory Tracker",
  // A personal link: keep it out of search engines.
  robots: { index: false, follow: false },
}

/**
 * Public page (no sign-in, outside the workspace shell). The token in the address is the only
 * credential; everything is loaded and saved through the public /api/rsvp endpoint.
 */
export default async function RespondPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>
  searchParams: Promise<{ action?: string | string[] }>
}) {
  const [{ token }, { action }] = await Promise.all([params, searchParams])
  return <RespondToInvitation token={token} action={typeof action === "string" ? action : null} />
}
