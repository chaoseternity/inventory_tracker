"use client"

import * as React from "react"
import { CircleAlertIcon, PackagePlusIcon, SearchIcon, UserPlusIcon } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Spinner } from "@/components/ui/spinner"
import { EquipmentStatusBadge } from "@/components/workspace/status"
import { errorMessage } from "@/lib/client/api"
import { equipmentPickerDetail, matchesEquipmentSearch } from "@/lib/client/events/actions"
import { useEquipmentCatalogue, useMemberDirectory } from "@/lib/client/events/hooks"
import type { Equipment, SectionDeploymentItem, SectionEquipmentItem } from "@/lib/types"
import { matchesUserSearch, type DirectoryUser } from "@/lib/user-directory"

/**
 * Search a list, tick what belongs, then save: the same steps as the classic "Deploy members"
 * and "Manage equipment" windows. Nothing is sent until Save, and unticking removes.
 */
function ChecklistDialog<T extends { id: number }>({
  open,
  onOpenChange,
  title,
  description,
  searchPlaceholder,
  emptyText,
  unavailableTitle,
  items,
  loading,
  error,
  current,
  matches,
  primary,
  secondary,
  trailing,
  onSave,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  searchPlaceholder: string
  emptyText: string
  unavailableTitle: string
  items: T[] | undefined
  loading: boolean
  error: unknown
  /** Ids ticked when the window opens: what is saved already. */
  current: number[]
  matches: (item: T, query: string) => boolean
  primary: (item: T) => string
  secondary?: (item: T) => string | null | undefined
  trailing?: (item: T) => React.ReactNode
  /** Sends the difference. A failure keeps the window open with the message. */
  onSave: (toAdd: T[], toRemove: number[]) => Promise<void>
}) {
  const [query, setQuery] = React.useState("")
  const [selected, setSelected] = React.useState<number[]>(current)
  const [saving, setSaving] = React.useState(false)
  const [problem, setProblem] = React.useState<string | null>(null)

  // Start from what is saved each time the window opens.
  React.useEffect(() => {
    if (!open) return
    setQuery("")
    setSelected(current)
    setProblem(null)
    // Only when the window opens: the event reloading underneath must not undo the ticks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const shown = (items ?? []).filter((item) => matches(item, query))
  const toggle = (id: number) =>
    setSelected((ids) => (ids.includes(id) ? ids.filter((existing) => existing !== id) : [...ids, id]))

  const save = async () => {
    setSaving(true)
    setProblem(null)
    try {
      const toAdd = (items ?? []).filter((item) => selected.includes(item.id) && !current.includes(item.id))
      const toRemove = current.filter((id) => !selected.includes(id))
      await onSave(toAdd, toRemove)
      onOpenChange(false)
    } catch (failure) {
      setProblem(errorMessage(failure))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (saving ? undefined : onOpenChange(next))}>
      <DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {problem ? (
          <Alert variant="destructive">
            <CircleAlertIcon />
            <AlertTitle>Could not save</AlertTitle>
            <AlertDescription>{problem}</AlertDescription>
          </Alert>
        ) : null}
        <InputGroup>
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label={searchPlaceholder}
            placeholder={searchPlaceholder}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </InputGroup>
        {loading ? (
          <div className="flex justify-center p-6">
            <Spinner />
          </div>
        ) : error ? (
          <Alert variant="destructive">
            <CircleAlertIcon />
            <AlertTitle>{unavailableTitle}</AlertTitle>
            <AlertDescription>{errorMessage(error)}</AlertDescription>
          </Alert>
        ) : (
          <ScrollArea className="h-72 rounded-md border">
            {shown.length === 0 ? (
              <p className="p-3 text-sm text-muted-foreground">{emptyText}</p>
            ) : (
              <div className="flex flex-col gap-3 p-3">
                {shown.map((item) => {
                  const fieldId = `checklist-${item.id}`
                  const detail = secondary?.(item)
                  return (
                    <Field key={item.id} orientation="horizontal">
                      <Checkbox
                        id={fieldId}
                        checked={selected.includes(item.id)}
                        disabled={saving}
                        onCheckedChange={() => toggle(item.id)}
                      />
                      <FieldContent>
                        <FieldLabel htmlFor={fieldId}>{primary(item)}</FieldLabel>
                        {detail ? <FieldDescription>{detail}</FieldDescription> : null}
                      </FieldContent>
                      {trailing?.(item)}
                    </Field>
                  )
                })}
              </div>
            )}
          </ScrollArea>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={saving || loading || !!error} onClick={() => void save()}>
            {saving ? <Spinner data-icon="inline-start" /> : null}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * "Deploy members": tick the members for this section's crew and save. Newly ticked members
 * are added (each is emailed an invitation); unticked ones are removed from the crew.
 */
export function CrewPicker({
  crew,
  sectionLabel,
  onSave,
  size = "sm",
}: {
  crew: SectionDeploymentItem[]
  sectionLabel: string
  onSave: (toAdd: DirectoryUser[], toRemove: number[]) => Promise<void>
  size?: "sm" | "default"
}) {
  const [open, setOpen] = React.useState(false)
  const directory = useMemberDirectory(open)
  return (
    <>
      <Button variant="outline" size={size} onClick={() => setOpen(true)}>
        <UserPlusIcon data-icon="inline-start" />
        Deploy members
      </Button>
      <ChecklistDialog
        open={open}
        onOpenChange={setOpen}
        title={`Deploy ${sectionLabel} members`}
        description={`Select members to deploy for the ${sectionLabel} section. Each new member is emailed an invitation when you save.`}
        searchPlaceholder="Search members by name…"
        emptyText="No members match that."
        unavailableTitle="The member list is unavailable"
        items={directory.data}
        loading={directory.isLoading}
        error={directory.error}
        current={crew.map((member) => member.id)}
        matches={matchesUserSearch}
        primary={(member) => member.name}
        secondary={(member) => member.email}
        onSave={onSave}
      />
    </>
  )
}

/**
 * "Manage equipment": tick what this section is taking and save. Each row shows whether the
 * item is available right now, so a clash is visible before it is added.
 */
export function EquipmentPicker({
  attached,
  sectionLabel,
  onSave,
  size = "sm",
}: {
  attached: SectionEquipmentItem[]
  sectionLabel: string
  onSave: (toAdd: Equipment[], toRemove: number[]) => Promise<void>
  size?: "sm" | "default"
}) {
  const [open, setOpen] = React.useState(false)
  const catalogue = useEquipmentCatalogue(open)
  return (
    <>
      <Button variant="outline" size={size} onClick={() => setOpen(true)}>
        <PackagePlusIcon data-icon="inline-start" />
        Manage equipment
      </Button>
      <ChecklistDialog
        open={open}
        onOpenChange={setOpen}
        title={`Manage ${sectionLabel} equipment`}
        description={`Select the equipment the ${sectionLabel} section is taking.`}
        searchPlaceholder="Search equipment by name, location or tag…"
        emptyText="No equipment matches that."
        unavailableTitle="The equipment list is unavailable"
        items={catalogue.data}
        loading={catalogue.isLoading}
        error={catalogue.error}
        current={attached.map((item) => item.id)}
        matches={matchesEquipmentSearch}
        primary={(item) => item.name}
        secondary={equipmentPickerDetail}
        trailing={(item) => <EquipmentStatusBadge status={item.status} />}
        onSave={onSave}
      />
    </>
  )
}
