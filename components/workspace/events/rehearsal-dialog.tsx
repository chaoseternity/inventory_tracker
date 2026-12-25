"use client"

import * as React from "react"
import { toast } from "sonner"
import { CircleAlertIcon } from "lucide-react"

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
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSeparator,
  FieldSet,
} from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { errorMessage } from "@/lib/client/api"
import { rehearsalDraftOf, saveRehearsalOptions, toggleId, type RehearsalDraft } from "@/lib/client/events/actions"
import { SECTION_LABELS, formatEventRange } from "@/lib/client/events/schedule"
import type { AppEvent, EventSection } from "@/lib/types"

/** A section's rehearsal options: is it going, with which of its equipment, and which crew. */
export function RehearsalDialog({
  open,
  onOpenChange,
  event,
  section,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  event: AppEvent
  section: EventSection
  onSaved: (event: AppEvent) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col">
        <DialogHeader>
          <DialogTitle>{SECTION_LABELS[section]} section rehearsal</DialogTitle>
          <DialogDescription>
            Rehearsal: {formatEventRange(event.rehearsal_start_time, event.rehearsal_end_time)}
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so it always starts from what is saved. */}
        <RehearsalForm event={event} section={section} onSaved={onSaved} onCancel={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

function RehearsalForm({
  event,
  section,
  onSaved,
  onCancel,
}: {
  event: AppEvent
  section: EventSection
  onSaved: (event: AppEvent) => void
  onCancel: () => void
}) {
  const formId = React.useId()
  const [draft, setDraft] = React.useState<RehearsalDraft>(() => rehearsalDraftOf(event, section))
  const [saving, setSaving] = React.useState(false)
  const [serverError, setServerError] = React.useState<string | null>(null)
  const equipment = event.section_equipment[section] ?? []
  const crew = event.section_deployments[section] ?? []
  const label = SECTION_LABELS[section]

  const save = async (submitEvent: React.FormEvent) => {
    submitEvent.preventDefault()
    setSaving(true)
    setServerError(null)
    try {
      const result = await saveRehearsalOptions(event.id, section, draft)
      toast.success(`${label} rehearsal options saved`)
      onSaved(result.event)
    } catch (error) {
      setServerError(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <form id={formId} onSubmit={save} className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 py-1">
        <FieldGroup>
          {serverError ? (
            <Alert variant="destructive">
              <CircleAlertIcon />
              <AlertTitle>The rehearsal options were not saved</AlertTitle>
              <AlertDescription>{serverError}</AlertDescription>
            </Alert>
          ) : null}

          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor={`${formId}-going`}>The {label} section is going to the rehearsal</FieldLabel>
              <FieldDescription>Turn this off and no equipment or crew is marked for the rehearsal.</FieldDescription>
            </FieldContent>
            <Switch
              id={`${formId}-going`}
              checked={draft.participating}
              onCheckedChange={(participating) => setDraft((current) => ({ ...current, participating }))}
            />
          </Field>

          {draft.participating ? (
            <>
              <FieldSeparator />
              <FieldSet>
                <FieldLegend variant="label">Equipment needed at the rehearsal</FieldLegend>
                <FieldDescription>Choose from the equipment attached to this section.</FieldDescription>
                {equipment.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No equipment attached to this section yet.</p>
                ) : (
                  <FieldGroup data-slot="checkbox-group">
                    {equipment.map((item) => (
                      <Field key={item.id} orientation="horizontal">
                        <Checkbox
                          id={`${formId}-eq-${item.id}`}
                          checked={draft.equipmentIds.includes(item.id)}
                          onCheckedChange={() =>
                            setDraft((current) => ({ ...current, equipmentIds: toggleId(current.equipmentIds, item.id) }))
                          }
                        />
                        <FieldLabel htmlFor={`${formId}-eq-${item.id}`} className="font-normal">
                          {item.name}
                          <span className="text-muted-foreground">{item.location}</span>
                        </FieldLabel>
                      </Field>
                    ))}
                  </FieldGroup>
                )}
              </FieldSet>
              <FieldSeparator />
              <FieldSet>
                <FieldLegend variant="label">Crew attending the rehearsal</FieldLegend>
                <FieldDescription>Choose from the members on this section&apos;s crew.</FieldDescription>
                {crew.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No members on this section&apos;s crew yet.</p>
                ) : (
                  <FieldGroup data-slot="checkbox-group">
                    {crew.map((member) => (
                      <Field key={member.id} orientation="horizontal">
                        <Checkbox
                          id={`${formId}-crew-${member.id}`}
                          checked={draft.userIds.includes(member.id)}
                          onCheckedChange={() =>
                            setDraft((current) => ({ ...current, userIds: toggleId(current.userIds, member.id) }))
                          }
                        />
                        <FieldLabel htmlFor={`${formId}-crew-${member.id}`} className="font-normal">
                          {member.name}
                        </FieldLabel>
                      </Field>
                    ))}
                  </FieldGroup>
                )}
              </FieldSet>
            </>
          ) : null}
        </FieldGroup>
      </form>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" form={formId} disabled={saving}>
          {saving ? <Spinner data-icon="inline-start" /> : null}
          Save rehearsal options
        </Button>
      </DialogFooter>
    </>
  )
}
