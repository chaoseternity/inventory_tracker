"use client"

import * as React from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { Controller, useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"
import { CircleAlertIcon } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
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
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSeparator,
  FieldSet,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { PeopleField } from "@/components/workspace/events/people-field"
import { errorMessage } from "@/lib/client/api"
import { createEvent, updateEvent } from "@/lib/client/events/actions"
import {
  EMPTY_EVENT_FORM,
  eventFormSchema,
  eventToFormValues,
  peopleOptions,
  toCreatePayload,
  toUpdatePayload,
  type EventFormValues,
} from "@/lib/client/events/form"
import { useMemberDirectory } from "@/lib/client/events/hooks"
import type { AppEvent } from "@/lib/types"

interface EventFormProps {
  /** The event being edited; leave out to create a new one. */
  event?: AppEvent | null
  /** Editing only: admins may rename; OICs may not. */
  canRename?: boolean
  /** Editing only: admins choose the OICs; OICs may not. */
  canAssignOics?: boolean
  onSaved: (event: AppEvent) => void
}

/** "New event" and "Edit event" share this form (the same fields and rules as before). */
export function EventFormDialog({
  open,
  onOpenChange,
  ...form
}: EventFormProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const editing = !!form.event
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit event" : "New event"}</DialogTitle>
          <DialogDescription>
            {editing
              ? "Change when and where it happens, its rehearsal, and who is in charge."
              : "Say when and where it happens and who is in charge. Crew and equipment are added on the event's page."}
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so every opening starts from the current values. */}
        <EventForm {...form} onCancel={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

function EventForm({
  event,
  canRename = true,
  canAssignOics = true,
  onSaved,
  onCancel,
}: EventFormProps & { onCancel: () => void }) {
  const formId = React.useId()
  const editing = !!event
  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<EventFormValues>({
    resolver: zodResolver(eventFormSchema),
    defaultValues: event ? eventToFormValues(event) : EMPTY_EVENT_FORM,
  })
  const hasRehearsal = useWatch({ control, name: "hasRehearsal" })
  const [serverError, setServerError] = React.useState<string | null>(null)

  const directory = useMemberDirectory(true)
  const people = React.useMemo(() => peopleOptions(directory.data ?? [], event), [directory.data, event])

  const submit = handleSubmit(async (values) => {
    setServerError(null)
    try {
      const saved = event
        ? await updateEvent(event.id, toUpdatePayload(values, { canRename, canAssignOics }))
        : await createEvent(toCreatePayload(values))
      toast.success(event ? "Event updated" : "Event created")
      onSaved(saved)
    } catch (error) {
      setServerError(errorMessage(error))
    }
  })

  const peopleFields = [
    { name: "photoIcIds", label: "Photo ICs" },
    { name: "videoIcIds", label: "Video ICs" },
    { name: "avIcIds", label: "AV ICs" },
  ] as const

  return (
    <>
      <form id={formId} onSubmit={submit} noValidate className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 py-1">
        <FieldGroup>
          {serverError ? (
            <Alert variant="destructive">
              <CircleAlertIcon />
              <AlertTitle>{editing ? "The event was not saved" : "The event was not created"}</AlertTitle>
              <AlertDescription>{serverError}</AlertDescription>
            </Alert>
          ) : null}

          <FieldSet>
            <FieldLegend variant="label">Details</FieldLegend>
            <FieldGroup>
              <Field data-invalid={!!errors.name} data-disabled={!canRename}>
                <FieldLabel htmlFor={`${formId}-name`}>Name</FieldLabel>
                <Input
                  id={`${formId}-name`}
                  placeholder="Annual media festival"
                  autoComplete="off"
                  disabled={!canRename}
                  aria-invalid={!!errors.name}
                  {...register("name")}
                />
                {!canRename ? <FieldDescription>Only admins can rename an event.</FieldDescription> : null}
                <FieldError errors={[errors.name]} />
              </Field>
              <Field data-invalid={!!errors.location}>
                <FieldLabel htmlFor={`${formId}-location`}>Location</FieldLabel>
                <Input
                  id={`${formId}-location`}
                  placeholder="Main auditorium"
                  autoComplete="off"
                  aria-invalid={!!errors.location}
                  {...register("location")}
                />
                <FieldError errors={[errors.location]} />
              </Field>
              <Field data-invalid={!!errors.description}>
                <FieldLabel htmlFor={`${formId}-description`}>Description</FieldLabel>
                <Textarea
                  id={`${formId}-description`}
                  placeholder="Optional. A line or two about the event."
                  aria-invalid={!!errors.description}
                  {...register("description")}
                />
                <FieldError errors={[errors.description]} />
              </Field>
              <div className="grid gap-5 sm:grid-cols-2">
                <Field data-invalid={!!errors.startTime}>
                  <FieldLabel htmlFor={`${formId}-start`}>Starts</FieldLabel>
                  <Input
                    id={`${formId}-start`}
                    type="datetime-local"
                    aria-invalid={!!errors.startTime}
                    {...register("startTime")}
                  />
                  <FieldError errors={[errors.startTime]} />
                </Field>
                <Field data-invalid={!!errors.endTime}>
                  <FieldLabel htmlFor={`${formId}-end`}>Ends</FieldLabel>
                  <Input
                    id={`${formId}-end`}
                    type="datetime-local"
                    aria-invalid={!!errors.endTime}
                    {...register("endTime")}
                  />
                  <FieldError errors={[errors.endTime]} />
                </Field>
              </div>
            </FieldGroup>
          </FieldSet>

          <FieldSeparator />

          <FieldSet>
            <FieldLegend variant="label">Rehearsal</FieldLegend>
            <FieldGroup>
              <Field orientation="horizontal">
                <FieldContent>
                  <FieldLabel htmlFor={`${formId}-rehearsal`}>This event has a rehearsal</FieldLabel>
                  <FieldDescription>
                    Each section then decides whether it goes, with which equipment and crew.
                  </FieldDescription>
                </FieldContent>
                <Controller
                  control={control}
                  name="hasRehearsal"
                  render={({ field }) => (
                    <Switch id={`${formId}-rehearsal`} checked={field.value} onCheckedChange={field.onChange} />
                  )}
                />
              </Field>
              {hasRehearsal ? (
                <div className="grid gap-5 sm:grid-cols-2">
                  <Field data-invalid={!!errors.rehearsalStartTime}>
                    <FieldLabel htmlFor={`${formId}-reh-start`}>Rehearsal starts</FieldLabel>
                    <Input
                      id={`${formId}-reh-start`}
                      type="datetime-local"
                      aria-invalid={!!errors.rehearsalStartTime}
                      {...register("rehearsalStartTime")}
                    />
                    <FieldError errors={[errors.rehearsalStartTime]} />
                  </Field>
                  <Field data-invalid={!!errors.rehearsalEndTime}>
                    <FieldLabel htmlFor={`${formId}-reh-end`}>Rehearsal ends</FieldLabel>
                    <Input
                      id={`${formId}-reh-end`}
                      type="datetime-local"
                      aria-invalid={!!errors.rehearsalEndTime}
                      {...register("rehearsalEndTime")}
                    />
                    <FieldError errors={[errors.rehearsalEndTime]} />
                  </Field>
                </div>
              ) : null}
            </FieldGroup>
          </FieldSet>

          <FieldSeparator />

          <FieldSet>
            <FieldLegend variant="label">People in charge</FieldLegend>
            <FieldDescription>
              OICs run the whole event. Section ICs manage their own section&apos;s crew and equipment.
            </FieldDescription>
            <FieldGroup>
              {directory.error ? (
                <Alert variant="destructive">
                  <CircleAlertIcon />
                  <AlertTitle>The member list is unavailable</AlertTitle>
                  <AlertDescription>{errorMessage(directory.error)}</AlertDescription>
                </Alert>
              ) : null}
              <Field data-invalid={!!errors.oicIds} data-disabled={!canAssignOics}>
                <FieldLabel htmlFor={`${formId}-oics`}>
                  Overall in-charges (OICs)
                  {directory.isLoading ? <Spinner /> : null}
                </FieldLabel>
                <Controller
                  control={control}
                  name="oicIds"
                  render={({ field }) => (
                    <PeopleField
                      id={`${formId}-oics`}
                      people={people}
                      value={field.value}
                      onChange={field.onChange}
                      placeholder="Search members…"
                      disabled={!canAssignOics}
                      invalid={!!errors.oicIds}
                    />
                  )}
                />
                {!canAssignOics ? <FieldDescription>Only admins can change the OICs.</FieldDescription> : null}
                <FieldError errors={[errors.oicIds]} />
              </Field>
              {peopleFields.map(({ name, label }) => (
                <Field key={name} data-invalid={!!errors[name]}>
                  <FieldLabel htmlFor={`${formId}-${name}`}>{label}</FieldLabel>
                  <Controller
                    control={control}
                    name={name}
                    render={({ field }) => (
                      <PeopleField
                        id={`${formId}-${name}`}
                        people={people}
                        value={field.value}
                        onChange={field.onChange}
                        placeholder="Search members…"
                        invalid={!!errors[name]}
                      />
                    )}
                  />
                  <FieldError errors={[errors[name]]} />
                </Field>
              ))}
            </FieldGroup>
          </FieldSet>
        </FieldGroup>
      </form>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={isSubmitting}>
          Cancel
        </Button>
        <Button type="submit" form={formId} disabled={isSubmitting}>
          {isSubmitting ? <Spinner data-icon="inline-start" /> : null}
          {editing ? "Save changes" : "Create event"}
        </Button>
      </DialogFooter>
    </>
  )
}
