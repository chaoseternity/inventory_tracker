"use client"

import * as React from "react"
import { CircleAlertIcon, PackagePlusIcon, UserPlusIcon } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Spinner } from "@/components/ui/spinner"
import { PersonAvatar } from "@/components/workspace/events/person"
import { EquipmentStatusBadge } from "@/components/workspace/status"
import { errorMessage } from "@/lib/client/api"
import { equipmentPickerDetail, isInSection, isOnCrew, matchesEquipmentSearch } from "@/lib/client/events/actions"
import { useEquipmentCatalogue, useMemberDirectory } from "@/lib/client/events/hooks"
import type { Equipment, SectionDeploymentItem, SectionEquipmentItem } from "@/lib/types"
import { matchesUserSearch, type DirectoryUser } from "@/lib/user-directory"

function PickerState({ loading, error, title }: { loading: boolean; error: unknown; title: string }) {
  if (loading) {
    return (
      <div className="flex justify-center p-6">
        <Spinner />
      </div>
    )
  }
  if (error) {
    return (
      <div className="p-1">
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>{title}</AlertTitle>
          <AlertDescription>{errorMessage(error)}</AlertDescription>
        </Alert>
      </div>
    )
  }
  return null
}

/**
 * "Add member": search the member directory and pick people one after another. Each pick is
 * saved straight away (and sends that person their invitation); people already on this
 * section's crew are shown as such and cannot be invited a second time from here.
 */
export function CrewPicker({
  crew,
  busyId,
  onPick,
  size = "sm",
}: {
  crew: SectionDeploymentItem[]
  /** The member whose invitation is being sent right now. */
  busyId: number | null
  onPick: (member: DirectoryUser) => void
  size?: "sm" | "default"
}) {
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const directory = useMemberDirectory(open)
  const matches = (directory.data ?? []).filter((member) => matchesUserSearch(member, query))

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="outline" size={size} />}>
        <UserPlusIcon data-icon="inline-start" />
        Add member
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)] p-0">
        <Command shouldFilter={false}>
          <CommandInput placeholder="Search members…" value={query} onValueChange={setQuery} />
          <CommandList>
            <PickerState
              loading={directory.isLoading}
              error={directory.error}
              title="The member list is unavailable"
            />
            {directory.data ? (
              <>
                <CommandEmpty>No members match that.</CommandEmpty>
                <CommandGroup heading="Each person you pick is emailed an invitation">
                  {matches.map((member) => {
                    const onCrew = isOnCrew(crew, member.id)
                    const busy = busyId === member.id
                    return (
                      <CommandItem
                        key={member.id}
                        value={String(member.id)}
                        disabled={onCrew || busyId !== null}
                        data-checked={onCrew}
                        onSelect={() => onPick(member)}
                      >
                        <PersonAvatar person={member} />
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate">{member.name}</span>
                          {member.email ? (
                            <span className="truncate text-xs text-muted-foreground">{member.email}</span>
                          ) : null}
                        </div>
                        {busy ? <Spinner /> : null}
                        {onCrew ? (
                          <span className="text-xs whitespace-nowrap text-muted-foreground">On the crew</span>
                        ) : null}
                      </CommandItem>
                    )
                  })}
                </CommandGroup>
              </>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

/**
 * "Add equipment": search the whole catalogue (name, location, tag, serial or label code). Each
 * row shows whether the item is available right now, so a clash is visible before it is added.
 */
export function EquipmentPicker({
  attached,
  busyId,
  onPick,
  size = "sm",
}: {
  attached: SectionEquipmentItem[]
  busyId: number | null
  onPick: (item: Equipment) => void
  size?: "sm" | "default"
}) {
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const catalogue = useEquipmentCatalogue(open)
  const matches = (catalogue.data ?? []).filter((item) => matchesEquipmentSearch(item, query))

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="outline" size={size} />}>
        <PackagePlusIcon data-icon="inline-start" />
        Add equipment
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 max-w-[calc(100vw-2rem)] p-0">
        <Command shouldFilter={false}>
          <CommandInput placeholder="Search by name, location, tag or code…" value={query} onValueChange={setQuery} />
          <CommandList>
            <PickerState
              loading={catalogue.isLoading}
              error={catalogue.error}
              title="The equipment list is unavailable"
            />
            {catalogue.data ? (
              <>
                <CommandEmpty>No equipment matches that.</CommandEmpty>
                <CommandGroup>
                  {matches.map((item) => {
                    const added = isInSection(attached, item.id)
                    const busy = busyId === item.id
                    return (
                      <CommandItem
                        key={item.id}
                        value={String(item.id)}
                        disabled={added || busyId !== null}
                        data-checked={added}
                        onSelect={() => onPick(item)}
                      >
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate">{item.name}</span>
                          <span className="truncate text-xs text-muted-foreground">
                            {equipmentPickerDetail(item)}
                          </span>
                        </div>
                        {busy ? <Spinner /> : null}
                        {added ? (
                          <span className="text-xs whitespace-nowrap text-muted-foreground">Added</span>
                        ) : (
                          <EquipmentStatusBadge status={item.status} />
                        )}
                      </CommandItem>
                    )
                  })}
                </CommandGroup>
              </>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
