"use client"

import * as React from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { CircleAlertIcon } from "lucide-react"
import { Controller, useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"
import useSWR from "swr"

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
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { CodeCombobox, nextCodeRows } from "@/components/workspace/code-combobox"
import { LocationField } from "@/components/workspace/inventory/location-field"
import { TagPicker } from "@/components/workspace/inventory/tag-picker"
import { equipmentStatusLabel } from "@/components/workspace/status"
import { errorMessage, fetcher } from "@/lib/client/api"
import { findCodeClash } from "@/lib/client/codes/keys"
import { suggestNextCodes } from "@/lib/client/codes/series"
import { createEquipment, EQUIPMENT_KEY, TAGS_KEY, updateEquipment } from "@/lib/client/inventory/api"
import {
  codesOfSimilarItems,
  CONDITION_OPTIONS,
  conditionAfterStatusChange,
  DescriptionFormSchema,
  EquipmentFormSchema,
  formValuesFromEquipment,
  isDerivedStatus,
  NEW_EQUIPMENT_DEFAULTS,
  statusAfterConditionChange,
  statusLockedByCondition,
  statusOptionsFor,
  toCreatePayload,
  toUpdatePayload,
  type DescriptionFormValues,
  type EquipmentFormValues,
} from "@/lib/client/inventory/equipment-form"
import type { Condition, Equipment, EquipmentDetail, EquipmentStatus, Tag } from "@/lib/types"

function SubmitError({ title, message }: { title: string; message: string | null }) {
  if (!message) return null
  return (
    <Alert variant="destructive">
      <CircleAlertIcon />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  )
}

/**
 * Add a new item, or edit every field of an existing one (admins). Condition and status move
 * together, and a status that comes from a loan or an event is shown but not editable.
 */
export function ItemFormDialog({
  open,
  onOpenChange,
  item,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The item to edit; leave out to add a new one. */
  item?: EquipmentDetail | null
  onSaved: (saved: Equipment | EquipmentDetail) => void
}) {
  const editing = !!item
  const { data: tagList } = useSWR<Tag[]>(open ? TAGS_KEY : null, fetcher, { revalidateOnFocus: false })
  const availableTags = React.useMemo(() => (tagList ?? []).map((tag) => tag.name).filter(Boolean), [tagList])
  const [submitError, setSubmitError] = React.useState<string | null>(null)

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    control,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<EquipmentFormValues>({
    resolver: zodResolver(EquipmentFormSchema),
    defaultValues: NEW_EQUIPMENT_DEFAULTS,
  })

  // Start from the item (or a blank form) every time the dialog opens.
  React.useEffect(() => {
    if (!open) return
    reset(item ? formValuesFromEquipment(item) : NEW_EQUIPMENT_DEFAULTS)
    setSubmitError(null)
  }, [open, item, reset])

  // Label code: offer the next free number of the series that items like this one use, and
  // say at once when the code is already on another item (the server refuses a repeat).
  const { data: catalogue } = useSWR<Equipment[]>(open ? EQUIPMENT_KEY : null, fetcher, { revalidateOnFocus: false })
  const others = React.useMemo(() => (catalogue ?? []).filter((other) => other.id !== item?.id), [catalogue, item?.id])
  const typedCode = useWatch({ control, name: "serial_number" }) ?? ""
  const typedName = useWatch({ control, name: "name" }) ?? ""
  const chosenTags = useWatch({ control, name: "tags" })
  const nextCodes = React.useMemo(
    () =>
      nextCodeRows(
        suggestNextCodes(
          others.map((other) => other.serial_number),
          { typed: typedCode, like: codesOfSimilarItems(others, { name: typedName, tags: chosenTags ?? [] }) }
        )
      ),
    [others, typedCode, typedName, chosenTags]
  )
  const clash = findCodeClash(typedCode, others, (other) => other.serial_number)

  const condition = useWatch({ control, name: "condition" })
  const status = useWatch({ control, name: "status" })
  const derived = isDerivedStatus(status)
  const statusOptions = statusOptionsFor(condition)

  const changeCondition = (next: Condition) => {
    setValue("condition", next, { shouldDirty: true, shouldValidate: true })
    setValue("status", statusAfterConditionChange(next, status), { shouldDirty: true })
  }
  const changeStatus = (next: EquipmentStatus) => {
    setValue("status", next, { shouldDirty: true })
    setValue("condition", conditionAfterStatusChange(next, condition), { shouldDirty: true })
  }

  const submit = handleSubmit(async (values) => {
    setSubmitError(null)
    try {
      const saved = item
        ? await updateEquipment(item.id, toUpdatePayload(values))
        : await createEquipment(toCreatePayload(values))
      // Adding is announced by the page that asked for it (it offers to open the new item).
      if (item) toast.success("Changes saved")
      onSaved(saved)
      onOpenChange(false)
    } catch (error) {
      setSubmitError(errorMessage(error))
    }
  })

  return (
    <Dialog open={open} onOpenChange={(next) => (isSubmitting ? undefined : onOpenChange(next))}>
      <DialogContent className="max-h-[90dvh] max-w-[calc(100%-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit item" : "Add item"}</DialogTitle>
          <DialogDescription>
            {editing
              ? "Change what is recorded about this item."
              : "Add one piece of equipment. To add many at once, import a spreadsheet."}
          </DialogDescription>
        </DialogHeader>
        <form id="item-form" onSubmit={submit} noValidate>
          <FieldGroup>
            <Field data-invalid={!!errors.name}>
              <FieldLabel htmlFor="item-name">Name</FieldLabel>
              <Input id="item-name" autoComplete="off" aria-invalid={!!errors.name} {...register("name")} />
              <FieldError errors={[errors.name]} />
            </Field>
            <Field data-invalid={!!errors.tags}>
              <FieldLabel htmlFor="item-tags">Tags</FieldLabel>
              <Controller
                control={control}
                name="tags"
                render={({ field }) => (
                  <TagPicker
                    id="item-tags"
                    value={field.value}
                    onChange={(tags) => field.onChange(tags)}
                    available={availableTags}
                    invalid={!!errors.tags}
                  />
                )}
              />
              <FieldError errors={[errors.tags as { message?: string } | undefined]} />
            </Field>
            <Field data-invalid={!!errors.description}>
              <FieldLabel htmlFor="item-description">Description</FieldLabel>
              <Textarea id="item-description" aria-invalid={!!errors.description} {...register("description")} />
              <FieldError errors={[errors.description]} />
            </Field>
            <div className="grid gap-5 sm:grid-cols-2">
              <Field data-invalid={!!errors.serial_number}>
                <FieldLabel htmlFor="item-code">Label code</FieldLabel>
                <Controller
                  control={control}
                  name="serial_number"
                  render={({ field }) => (
                    <CodeCombobox
                      id="item-code"
                      mono
                      openOnFocus
                      placeholder={nextCodes[0] ? `e.g. ${nextCodes[0].value}` : "e.g. A-B-C-1"}
                      invalid={!!errors.serial_number || clash?.kind === "taken"}
                      inputRef={field.ref}
                      onBlur={field.onBlur}
                      value={field.value ?? ""}
                      onValueChange={field.onChange}
                      // A warning below the field says more than the list would: keep it in view.
                      suggestions={clash ? [] : nextCodes}
                    />
                  )}
                />
                {clash?.kind === "taken" ? (
                  <FieldError>
                    Already used by “{clash.owner.name}”. Each item needs its own code.
                    {nextCodes[0] ? ` The next free one is ${nextCodes[0].value}.` : ""}
                  </FieldError>
                ) : clash?.kind === "lookalike" ? (
                  <FieldDescription>
                    Very close to {clash.owner.serial_number} (“{clash.owner.name}”): easy to mix up.
                  </FieldDescription>
                ) : null}
                <FieldDescription>The equipment ID printed on its label.</FieldDescription>
                <FieldError errors={[errors.serial_number]} />
              </Field>
              <Field data-invalid={!!errors.location}>
                <FieldLabel htmlFor="item-location">Home location</FieldLabel>
                <Controller
                  control={control}
                  name="location"
                  render={({ field }) => (
                    <LocationField
                      id="item-location"
                      value={field.value}
                      onChange={(location) => field.onChange(location)}
                      invalid={!!errors.location}
                    />
                  )}
                />
                <FieldError errors={[errors.location]} />
              </Field>
              <Field>
                <FieldLabel htmlFor="item-condition">Condition</FieldLabel>
                <Select
                  value={condition}
                  onValueChange={(next) => changeCondition(next as Condition)}
                  items={CONDITION_OPTIONS.map((option) => ({ value: option, label: option }))}
                >
                  <SelectTrigger id="item-condition" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {CONDITION_OPTIONS.map((option) => (
                        <SelectItem key={option} value={option}>
                          {option}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="item-status">Status</FieldLabel>
                <Select
                  value={status}
                  onValueChange={(next) => changeStatus(next as EquipmentStatus)}
                  disabled={derived || statusLockedByCondition(condition)}
                  items={Array.from(new Set<EquipmentStatus>([status, ...statusOptions])).map((option) => ({
                    value: option,
                    label: equipmentStatusLabel(option),
                  }))}
                >
                  <SelectTrigger id="item-status" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {statusOptions.map((option) => (
                        <SelectItem key={option} value={option}>
                          {equipmentStatusLabel(option)}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                {derived ? (
                  <FieldDescription>
                    {status === "Checked Out"
                      ? "Set by the loan. It changes when the item is returned."
                      : "Set by the event it is allocated to."}
                  </FieldDescription>
                ) : statusLockedByCondition(condition) ? (
                  <FieldDescription>Follows the condition.</FieldDescription>
                ) : null}
              </Field>
            </div>
            <SubmitError title={editing ? "Could not save" : "Could not add the item"} message={submitError} />
          </FieldGroup>
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={isSubmitting} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="item-form" disabled={isSubmitting || (editing && !isDirty)}>
            {isSubmitting ? <Spinner data-icon="inline-start" /> : null}
            {editing ? "Save changes" : "Add item"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Verified members may correct an item's description, nothing else. */
export function DescriptionDialog({
  open,
  onOpenChange,
  item,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  item: EquipmentDetail
  onSaved: (saved: EquipmentDetail) => void
}) {
  const [submitError, setSubmitError] = React.useState<string | null>(null)
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<DescriptionFormValues>({
    resolver: zodResolver(DescriptionFormSchema),
    defaultValues: { description: item.description ?? "" },
  })

  React.useEffect(() => {
    if (!open) return
    reset({ description: item.description ?? "" })
    setSubmitError(null)
  }, [open, item.description, reset])

  const submit = handleSubmit(async (values) => {
    setSubmitError(null)
    try {
      const saved = await updateEquipment(item.id, { description: values.description })
      toast.success("Description saved")
      onSaved(saved)
      onOpenChange(false)
    } catch (error) {
      setSubmitError(errorMessage(error))
    }
  })

  return (
    <Dialog open={open} onOpenChange={(next) => (isSubmitting ? undefined : onOpenChange(next))}>
      <DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit description</DialogTitle>
          <DialogDescription>
            Members can correct the description of {item.name}. Everything else is changed by an admin.
          </DialogDescription>
        </DialogHeader>
        <form id="item-description-form" onSubmit={submit} noValidate>
          <FieldGroup>
            <Field data-invalid={!!errors.description}>
              <FieldLabel htmlFor="item-description-only">Description</FieldLabel>
              <Textarea
                id="item-description-only"
                aria-invalid={!!errors.description}
                {...register("description")}
              />
              <FieldError errors={[errors.description]} />
            </Field>
            <SubmitError title="Could not save" message={submitError} />
          </FieldGroup>
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={isSubmitting} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="item-description-form" disabled={isSubmitting || !isDirty}>
            {isSubmitting ? <Spinner data-icon="inline-start" /> : null}
            Save description
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
