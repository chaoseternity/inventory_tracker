"use client"

import * as React from "react"
import Link from "next/link"
import { toast } from "sonner"
import {
  EllipsisIcon,
  MailIcon,
  PackageIcon,
  SlidersHorizontalIcon,
  UserMinusIcon,
  UsersRoundIcon,
  XIcon,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Spinner } from "@/components/ui/spinner"
import { ConfirmDialog } from "@/components/workspace/confirm-dialog"
import { DataTable, type DataTableColumn } from "@/components/workspace/data-table"
import { Fact } from "@/components/workspace/events/fact"
import { PeopleChips, PersonAvatar, PersonName } from "@/components/workspace/events/person"
import { CrewPicker, EquipmentPicker } from "@/components/workspace/events/pickers"
import { RehearsalDialog } from "@/components/workspace/events/rehearsal-dialog"
import { PageSection } from "@/components/workspace/page"
import { EquipmentStatusBadge, StatusBadge } from "@/components/workspace/status"
import { errorMessage } from "@/lib/client/api"
import {
  addCrewMember,
  addSectionEquipment,
  crewAddedNotice,
  invitationResentNotice,
  removeCrewMember,
  removeSectionEquipment,
  resendInvitation,
  type Notice,
} from "@/lib/client/events/actions"
import {
  RESPONSE_LABELS,
  RESPONSE_TONE,
  SECTION_LABELS,
  crewCounts,
  responseStatusOf,
} from "@/lib/client/events/schedule"
import { pluralize } from "@/lib/client/format"
import { equipmentLabelCode } from "@/lib/equipment-code"
import { formatDateTime } from "@/lib/timezone"
import type { AppEvent, Equipment, EventSection, SectionDeploymentItem, SectionEquipmentItem } from "@/lib/types"
import type { DirectoryUser } from "@/lib/user-directory"

function notify(notice: Notice) {
  toast[notice.tone](notice.title, { description: notice.description })
}

/**
 * One section of an event (Photo, Video or AV): who leads it, whether it goes to the rehearsal,
 * its crew with everyone's answer, and its equipment. `canManage` is true for admins, the
 * event's OICs and this section's ICs; everyone else sees the same information read-only.
 */
export function SectionPanel({
  event,
  section,
  canManage,
  linkPeople,
  onEvent,
}: {
  event: AppEvent
  section: EventSection
  canManage: boolean
  /** Names link to profiles (admins only). */
  linkPeople: boolean
  /** Called with the updated event after every change. */
  onEvent: (event: AppEvent) => void
}) {
  const label = SECTION_LABELS[section]
  const ics = event.section_ics[section] ?? []
  const crew = event.section_deployments[section] ?? []
  const equipment = event.section_equipment[section] ?? []
  const goingToRehearsal = event.section_rehearsals[section]?.participating ?? false
  const answers = crewCounts(crew)

  const [busyRow, setBusyRow] = React.useState<string | null>(null)
  const [rehearsalOpen, setRehearsalOpen] = React.useState(false)
  // The member stays set while the confirmation closes, so its wording does not change.
  const [removing, setRemoving] = React.useState<SectionDeploymentItem | null>(null)
  const [removeOpen, setRemoveOpen] = React.useState(false)

  // "Deploy members", as on the classic screen: the ticked list is saved in one go.
  const saveCrew = async (toAdd: DirectoryUser[], toRemove: number[]) => {
    for (const member of toAdd) {
      const result = await addCrewMember(event.id, section, member.id)
      onEvent(result.event)
      notify(crewAddedNotice(member.name, section, false, result))
    }
    for (const memberId of toRemove) {
      const result = await removeCrewMember(event.id, section, memberId)
      onEvent(result.event)
    }
    if (toRemove.length > 0) toast.success(`${pluralize(toRemove.length, "member")} removed from the ${label} crew`)
  }

  // "Manage equipment": the same, for what the section is taking.
  const saveEquipment = async (toAdd: Equipment[], toRemove: number[]) => {
    for (const item of toAdd) {
      const result = await addSectionEquipment(event.id, section, item.id, false)
      onEvent(result.event)
    }
    for (const itemId of toRemove) {
      const result = await removeSectionEquipment(event.id, section, itemId)
      onEvent(result.event)
    }
    const parts = [
      toAdd.length > 0 ? `${pluralize(toAdd.length, "item")} added` : null,
      toRemove.length > 0 ? `${pluralize(toRemove.length, "item")} removed` : null,
    ].filter(Boolean)
    if (parts.length > 0) toast.success(`${label} equipment: ${parts.join(", ")}`)
  }

  const resend = async (member: SectionDeploymentItem) => {
    setBusyRow(`crew-${member.id}`)
    try {
      const result = await resendInvitation(event.id, section, member.id)
      onEvent(result.event)
      notify(invitationResentNotice(member.name, result))
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusyRow(null)
    }
  }

  const addEquipment = async (item: Pick<Equipment, "id" | "name">, usedForRehearsal = false) => {
    try {
      const result = await addSectionEquipment(event.id, section, item.id, usedForRehearsal)
      onEvent(result.event)
      toast.success(`${item.name} added to the ${label} section`)
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const removeEquipment = async (item: SectionEquipmentItem) => {
    setBusyRow(`equipment-${item.id}`)
    try {
      const result = await removeSectionEquipment(event.id, section, item.id)
      onEvent(result.event)
      toast.success(`${item.name} removed from the ${label} section`, {
        action: { label: "Undo", onClick: () => void addEquipment(item, item.used_for_rehearsal) },
      })
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusyRow(null)
    }
  }

  const crewColumns: DataTableColumn<SectionDeploymentItem>[] = [
    {
      id: "member",
      header: "Member",
      sortValue: (member) => member.name,
      cell: (member) => (
        <div className="flex min-w-0 items-center gap-2">
          <PersonAvatar person={member} />
          <PersonName person={member} linked={linkPeople} />
          {event.has_rehearsal && member.attending_rehearsal ? <Badge variant="outline">Rehearsal</Badge> : null}
        </div>
      ),
      className: "max-w-44 sm:max-w-none",
    },
    {
      id: "answer",
      header: "Answer",
      sortValue: (member) => RESPONSE_LABELS[responseStatusOf(member)],
      cell: (member) => {
        const status = responseStatusOf(member)
        return <StatusBadge tone={RESPONSE_TONE[status]}>{RESPONSE_LABELS[status]}</StatusBadge>
      },
    },
    {
      id: "answered",
      header: "Answered",
      sortValue: (member) => member.responded_at ?? null,
      cell: (member) =>
        member.responded_at ? (
          formatDateTime(member.responded_at)
        ) : (
          <span className="text-muted-foreground">Not yet</span>
        ),
      className: "hidden md:table-cell",
    },
  ]
  if (canManage) {
    crewColumns.push({
      id: "actions",
      header: <span className="sr-only">Actions</span>,
      align: "right",
      className: "w-10",
      cell: (member) => (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Actions for ${member.name}`}
                disabled={busyRow === `crew-${member.id}`}
              />
            }
          >
            {busyRow === `crew-${member.id}` ? <Spinner /> : <EllipsisIcon />}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-48">
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => void resend(member)}>
                <MailIcon />
                Resend invitation
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onClick={() => {
                setRemoving(member)
                setRemoveOpen(true)
              }}
            >
              <UserMinusIcon />
              Remove from crew
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    })
  }

  const equipmentColumns: DataTableColumn<SectionEquipmentItem>[] = [
    {
      id: "item",
      header: "Item",
      sortValue: (item) => item.name,
      cell: (item) => (
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="flex min-w-0 items-center gap-2">
            <Link href={`/inventory/${item.id}`} className="truncate font-medium underline-offset-4 hover:underline">
              {item.name}
            </Link>
            {event.has_rehearsal && item.used_for_rehearsal ? <Badge variant="outline">Rehearsal</Badge> : null}
          </div>
          <span className="truncate text-xs text-muted-foreground">{equipmentLabelCode(item)}</span>
        </div>
      ),
      className: "max-w-44 sm:max-w-none",
    },
    {
      id: "status",
      header: "Status",
      sortValue: (item) => item.status,
      cell: (item) => <EquipmentStatusBadge status={item.status} />,
    },
    {
      id: "location",
      header: "Kept in",
      sortValue: (item) => item.location,
      cell: (item) => item.location,
      className: "hidden md:table-cell",
    },
  ]
  if (canManage) {
    equipmentColumns.push({
      id: "actions",
      header: <span className="sr-only">Actions</span>,
      align: "right",
      className: "w-10",
      cell: (item) => (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Remove ${item.name} from the ${label} section`}
          disabled={busyRow === `equipment-${item.id}`}
          onClick={() => void removeEquipment(item)}
        >
          {busyRow === `equipment-${item.id}` ? <Spinner /> : <XIcon />}
        </Button>
      ),
    })
  }

  return (
    <div className="flex flex-col gap-6 pt-2">
      <dl className="grid gap-4 sm:grid-cols-2">
        <Fact label={`${label} ICs`}>
          <PeopleChips people={ics} linked={linkPeople} empty="No ICs assigned" />
        </Fact>
        {event.has_rehearsal ? (
          <Fact label="Rehearsal">
            <StatusBadge tone={goingToRehearsal ? "green" : "gray"}>
              {goingToRehearsal ? "Section attending" : "Section not attending"}
            </StatusBadge>
            {canManage ? (
              <Button variant="outline" size="sm" onClick={() => setRehearsalOpen(true)}>
                <SlidersHorizontalIcon data-icon="inline-start" />
                Rehearsal options
              </Button>
            ) : null}
          </Fact>
        ) : null}
      </dl>

      <PageSection
        title={`Crew (${crew.length})`}
        description={
          crew.length > 0
            ? [
                `${answers.confirmed} confirmed`,
                `${answers.pending} pending`,
                `${answers.declined} declined`,
              ].join(" · ")
            : undefined
        }
        actions={
          canManage && crew.length > 0 ? (
            <CrewPicker crew={crew} sectionLabel={label} onSave={saveCrew} />
          ) : null
        }
      >
        {crew.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <UsersRoundIcon />
              </EmptyMedia>
              <EmptyTitle>No one on the {label} crew yet</EmptyTitle>
              <EmptyDescription>
                {canManage
                  ? "Deploy members and each of them is emailed an invitation to confirm they are free."
                  : "The section's ICs have not added anyone yet."}
              </EmptyDescription>
            </EmptyHeader>
            {canManage ? (
              <EmptyContent>
                <CrewPicker crew={crew} sectionLabel={label} onSave={saveCrew} size="default" />
              </EmptyContent>
            ) : null}
          </Empty>
        ) : (
          <DataTable
            columns={crewColumns}
            rows={crew}
            getRowId={(member) => String(member.id)}
            noun={["member", "members"]}
          />
        )}
      </PageSection>

      <PageSection
        title={`Equipment (${equipment.length})`}
        description={equipment.length > 0 ? `${pluralize(equipment.length, "item")} going with this section` : undefined}
        actions={
          canManage && equipment.length > 0 ? (
            <EquipmentPicker attached={equipment} sectionLabel={label} onSave={saveEquipment} />
          ) : null
        }
      >
        {equipment.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <PackageIcon />
              </EmptyMedia>
              <EmptyTitle>No equipment for the {label} section yet</EmptyTitle>
              <EmptyDescription>
                {canManage
                  ? "Add what this section is taking. You can see what is available before you add it."
                  : "The section's ICs have not added any equipment yet."}
              </EmptyDescription>
            </EmptyHeader>
            {canManage ? (
              <EmptyContent>
                <EquipmentPicker attached={equipment} sectionLabel={label} onSave={saveEquipment} size="default" />
              </EmptyContent>
            ) : null}
          </Empty>
        ) : (
          <DataTable
            columns={equipmentColumns}
            rows={equipment}
            getRowId={(item) => String(item.id)}
            noun={["item", "items"]}
          />
        )}
      </PageSection>

      {event.has_rehearsal && canManage ? (
        <RehearsalDialog
          open={rehearsalOpen}
          onOpenChange={setRehearsalOpen}
          event={event}
          section={section}
          onSaved={(updated) => {
            setRehearsalOpen(false)
            onEvent(updated)
          }}
        />
      ) : null}

      <ConfirmDialog
        open={removeOpen && removing !== null}
        onOpenChange={setRemoveOpen}
        title={removing ? `Remove ${removing.name} from the ${label} crew?` : "Remove from the crew?"}
        description="Their answer is deleted and the link in their invitation email stops working. Adding them again sends a new invitation."
        confirmLabel="Remove from crew"
        destructive
        onConfirm={async () => {
          if (!removing) return
          try {
            const result = await removeCrewMember(event.id, section, removing.id)
            onEvent(result.event)
            toast.success(`${removing.name} removed from the ${label} crew`)
          } catch (error) {
            toast.error(errorMessage(error))
            throw error
          }
        }}
      />
    </div>
  )
}
