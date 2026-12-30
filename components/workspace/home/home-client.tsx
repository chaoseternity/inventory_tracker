"use client"

import * as React from "react"
import Link from "next/link"
import useSWR from "swr"
import { CalendarDaysIcon, ChevronRightIcon, CircleCheckIcon, InfoIcon, PackageIcon } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item"
import { Page, PageHeader, PageSection } from "@/components/workspace/page"
import { LoanList } from "@/components/workspace/profile/loan-list"
import { StatusBadge } from "@/components/workspace/status"
import { fetcher } from "@/lib/client/api"
import { AUDIT_SESSION_KEY, fetchActiveAudit } from "@/lib/client/audit/api"
import type { ActiveAudit } from "@/lib/client/audit/tally"
import { pluralize } from "@/lib/client/format"
import {
  firstNameOf,
  needsAttention,
  pendingRsvpCount,
  shortcutsFor,
  sortLoansByUrgency,
  summarizeLoans,
  upcomingEvents,
} from "@/lib/client/home/attention"
import { applyReturn, canReturnLoans } from "@/lib/client/profile/profile"
import type { AuditSession, Equipment, Role, User, UserProfileCheckout, UserProfileData } from "@/lib/types"
import { useNow } from "@/lib/use-now"

export interface HomeAdminData {
  equipment: Equipment[]
  users: User[]
  audit: AuditSession | null
}

export function HomeClient({
  viewer,
  greeting,
  initialProfile,
  initialAdmin,
  initialNow,
}: {
  viewer: { id: number; name: string; role: Role; isAdmin: boolean }
  /** "Good morning", worked out on the server by the club's clock. */
  greeting: string
  initialProfile: UserProfileData | null
  /** Club-wide data for the "Needs attention" block; null for everyone but admins. */
  initialAdmin: HomeAdminData | null
  initialNow: number
}) {
  const now = useNow() ?? initialNow
  const { data: profile, mutate: mutateProfile } = useSWR<UserProfileData | null>("/api/profile", fetcher, {
    fallbackData: initialProfile,
  })
  const admin = viewer.isAdmin && initialAdmin !== null
  const { data: equipment, mutate: mutateEquipment } = useSWR<Equipment[]>(admin ? "/api/equipment" : null, fetcher, {
    fallbackData: initialAdmin?.equipment,
  })
  const { data: users } = useSWR<User[]>(admin ? "/api/users" : null, fetcher, { fallbackData: initialAdmin?.users })
  // Same key, loader and shape as the Stock audit screen. SWR shares one cache per key across
  // pages, so a different shape here made that screen crash when opened from Home.
  const { data: audit } = useSWR<ActiveAudit | null>(admin ? AUDIT_SESSION_KEY : null, fetchActiveAudit, {
    fallbackData: initialAdmin?.audit ? { session: initialAdmin.audit, records: [] } : null,
  })

  const loans = React.useMemo(() => sortLoansByUrgency(profile?.activeEquipment ?? []), [profile])
  const summary = summarizeLoans(loans, now)
  const shortcuts = shortcutsFor(viewer.role)
  const canCheckOut = shortcuts.some((shortcut) => shortcut.href === "/kiosk")
  const coming = upcomingEvents(profile?.events ?? [])
  const pendingRsvps = pendingRsvpCount(profile?.events ?? [])
  const attention = admin
    ? needsAttention({ equipment: equipment ?? [], users: users ?? [], audit: audit?.session ?? null, now })
    : []

  const onReturned = (loan: UserProfileCheckout) => {
    void mutateProfile((current) => (current ? applyReturn(current, loan.id, new Date().toISOString()) : current), {
      revalidate: true,
    })
    void mutateEquipment()
  }

  const name = firstNameOf(viewer.name)

  return (
    <Page width="wide">
      <PageHeader title={name ? `${greeting}, ${name}` : greeting} description={summary.text} />

      {viewer.role === "viewer" ? (
        <Alert>
          <InfoIcon />
          <AlertTitle>You have view-only access</AlertTitle>
          <AlertDescription>
            You can browse the inventory, scan an item to look it up, read the SOPs, ask the assistant and download
            resources. To borrow equipment, ask a club admin to verify your account. Once you are verified,
            &ldquo;Check out &amp; return&rdquo; appears here and in the sidebar.
          </AlertDescription>
        </Alert>
      ) : null}

      <PageSection
        title="On loan to you"
        actions={
          <Button variant="ghost" size="sm" nativeButton={false} render={<Link href="/profile" />}>
            Loan history
            <ChevronRightIcon data-icon="inline-end" />
          </Button>
        }
      >
        {loans.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <PackageIcon />
              </EmptyMedia>
              <EmptyTitle>Nothing on loan</EmptyTitle>
              <EmptyDescription>
                {canCheckOut
                  ? "Equipment you check out appears here with its due date."
                  : "Equipment checked out to you would appear here with its due date."}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              {canCheckOut ? (
                <Button nativeButton={false} render={<Link href="/kiosk" />}>Check out equipment</Button>
              ) : (
                <Button variant="outline" nativeButton={false} render={<Link href="/inventory" />}>
                  Browse inventory
                </Button>
              )}
            </EmptyContent>
          </Empty>
        ) : (
          <LoanList loans={loans} now={now} canReturn={canReturnLoans(viewer.role, true)} onReturned={onReturned} />
        )}
        {coming.length > 0 ? (
          <Item variant="outline" render={<Link href="/profile" />}>
            <ItemMedia variant="icon">
              <CalendarDaysIcon />
            </ItemMedia>
            <ItemContent>
              <ItemTitle>
                You are part of {pluralize(coming.length, "upcoming event")}
                {pendingRsvps > 0 ? <StatusBadge tone="amber">{pluralize(pendingRsvps, "RSVP")} pending</StatusBadge> : null}
              </ItemTitle>
              <ItemDescription>Next: {coming[0].event_name}. See your roles on your profile.</ItemDescription>
            </ItemContent>
            <ItemActions>
              <ChevronRightIcon className="size-4 text-muted-foreground" />
            </ItemActions>
          </Item>
        ) : null}
      </PageSection>

      <PageSection title="Shortcuts">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {shortcuts.map((shortcut) => (
            <Item key={shortcut.href} variant="outline" className="h-full p-4" render={<Link href={shortcut.href} />}>
              <ItemMedia variant="icon">
                <shortcut.icon />
              </ItemMedia>
              <ItemContent>
                <ItemTitle>{shortcut.title}</ItemTitle>
                <ItemDescription>{shortcut.description}</ItemDescription>
              </ItemContent>
            </Item>
          ))}
        </div>
      </PageSection>

      {admin ? (
        <PageSection title="Needs attention" description="Across the whole club.">
          {attention.length === 0 ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <CircleCheckIcon />
                </EmptyMedia>
                <EmptyTitle>Nothing needs attention</EmptyTitle>
                <EmptyDescription>
                  No overdue loans, nobody waiting to be verified, no audit running and nothing marked broken or missing.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <ItemGroup className="gap-2">
              {attention.map((entry) => (
                <Item key={entry.kind} variant="outline" role="listitem" render={<Link href={entry.href} />}>
                  <ItemContent>
                    <ItemTitle>
                      {entry.title}
                      <StatusBadge tone={entry.tone}>{entry.count ?? "In progress"}</StatusBadge>
                    </ItemTitle>
                    <ItemDescription>{entry.detail}</ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <ChevronRightIcon className="size-4 text-muted-foreground" />
                  </ItemActions>
                </Item>
              ))}
            </ItemGroup>
          )}
        </PageSection>
      ) : null}
    </Page>
  )
}
