"use client"

import * as React from "react"
import useSWR from "swr"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Page, PageHeader } from "@/components/workspace/page"
import { BarcodesTable } from "@/components/workspace/people/barcodes-table"
import { MembersTable } from "@/components/workspace/people/members-table"
import { errorMessage, fetcher } from "@/lib/client/api"
import type { RoleFilter } from "@/lib/client/people/members"
import { parsePeopleTab, peopleHref, type PeopleLocation, type PeopleTab } from "@/lib/client/people/url"
import type { NFCCard, User } from "@/lib/types"

export function PeopleClient({
  initialUsers,
  initialCards,
  viewerId,
  initialLocation,
}: {
  initialUsers: User[]
  initialCards: NFCCard[]
  viewerId: number
  initialLocation: PeopleLocation
}) {
  const users = useSWR<User[]>("/api/users", fetcher, { fallbackData: initialUsers })
  const cards = useSWR<NFCCard[]>("/api/nfc/cards", fetcher, { fallbackData: initialCards })
  const [location, setLocation] = React.useState<PeopleLocation>(initialLocation)

  // Keep the address in step (so the view can be linked and survives a reload) without a server round trip.
  const go = (next: PeopleLocation) => {
    setLocation(next)
    window.history.replaceState(null, "", peopleHref(next))
  }

  const loadError = users.error ?? cards.error

  return (
    <Page>
      <PageHeader title="People" description="Who can use the system, what they may do, and their member barcodes." />

      {loadError ? (
        <Alert variant="destructive">
          <AlertTitle>Could not refresh this page</AlertTitle>
          <AlertDescription>{errorMessage(loadError)}</AlertDescription>
        </Alert>
      ) : null}

      <Tabs value={location.tab} onValueChange={(value) => go({ ...location, tab: parsePeopleTab(String(value)) as PeopleTab })}>
        <TabsList>
          <TabsTrigger value="members">
            Members
            <Badge variant="secondary">{users.data?.length ?? 0}</Badge>
          </TabsTrigger>
          <TabsTrigger value="barcodes">
            Member barcodes
            <Badge variant="secondary">{cards.data?.length ?? 0}</Badge>
          </TabsTrigger>
        </TabsList>
        <TabsContent value="members" className="pt-2">
          <MembersTable
            users={users.data ?? []}
            viewerId={viewerId}
            role={location.role}
            onRoleFilterChange={(role: RoleFilter) => go({ ...location, role })}
            onChanged={() => users.mutate()}
          />
        </TabsContent>
        <TabsContent value="barcodes" className="pt-2">
          <BarcodesTable
            cards={cards.data ?? []}
            users={users.data ?? []}
            loading={cards.isLoading}
            onChanged={() => cards.mutate()}
          />
        </TabsContent>
      </Tabs>
    </Page>
  )
}
