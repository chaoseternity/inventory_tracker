"use client"

import * as React from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { CircleAlertIcon, UsersRoundIcon } from "lucide-react"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import useSWR from "swr"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldTitle } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Spinner } from "@/components/ui/spinner"
import { errorMessage, fetcher } from "@/lib/client/api"
import {
  ambiguousNameCandidates,
  checkOutEquipment,
  USERS_KEY,
  type NameCandidate,
} from "@/lib/client/inventory/api"
import {
  borrowerProblem,
  buildCheckoutRequest,
  CHECKOUT_DEFAULTS,
  CheckoutFormSchema,
  ownName,
  type Borrower,
  type CheckoutFormValues,
  type CheckoutViewer,
} from "@/lib/client/inventory/checkout"
import { matchesUserSearch, type DirectoryUser } from "@/lib/user-directory"

/** Admins choose who the loan is for from the member directory (searchable by name or email). */
function MemberPicker({
  id,
  members,
  value,
  onChange,
}: {
  id: string
  members: DirectoryUser[]
  value: DirectoryUser | null
  onChange: (member: DirectoryUser | null) => void
}) {
  return (
    <Combobox
      items={members}
      value={value}
      onValueChange={(next) => onChange((next as DirectoryUser | null) ?? null)}
      itemToStringLabel={(member: DirectoryUser) => member.name}
      itemToStringValue={(member: DirectoryUser) => String(member.id)}
      isItemEqualToValue={(a: DirectoryUser, b: DirectoryUser) => a.id === b.id}
      filter={(member: DirectoryUser, query: string) => matchesUserSearch(member, query)}
      autoHighlight
    >
      <ComboboxInput id={id} placeholder="Search members…" className="w-full" />
      <ComboboxContent>
        <ComboboxEmpty>No member matches.</ComboboxEmpty>
        <ComboboxList>
          {(member: DirectoryUser) => (
            <ComboboxItem key={member.id} value={member}>
              <ItemContent>
                <ItemTitle>{member.name}</ItemTitle>
                {member.email ? <ItemDescription>{member.email}</ItemDescription> : null}
              </ItemContent>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}

/**
 * Check an item out: what it is for, when it is due back, where it is going and, for admins,
 * which member it is for. Refusals (already reserved, no longer available) are shown in the
 * server's words; if a typed name fits several members the admin picks the right one.
 */
export function CheckoutDialog({
  open,
  onOpenChange,
  equipment,
  viewer,
  onDone,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  equipment: { id: number; name: string }
  viewer: CheckoutViewer
  onDone: () => void
}) {
  const directory = useSWR<DirectoryUser[]>(open && viewer.isAdmin ? USERS_KEY : null, fetcher, {
    revalidateOnFocus: false,
  })
  const members = React.useMemo(
    () => [...(directory.data ?? [])].filter((member) => member.name).sort((a, b) => a.name.localeCompare(b.name)),
    [directory.data]
  )
  const self = React.useMemo<DirectoryUser>(
    () => members.find((member) => member.id === viewer.id) ?? { id: viewer.id, name: ownName(viewer), image: null, email: viewer.email },
    [members, viewer]
  )

  // undefined = not touched yet (yourself); null = the box was cleared (also yourself, until someone is picked).
  const [member, setMember] = React.useState<DirectoryUser | null | undefined>(undefined)
  const [typedName, setTypedName] = React.useState("")
  const [borrowerError, setBorrowerError] = React.useState<string | null>(null)
  const [submitError, setSubmitError] = React.useState<string | null>(null)
  const [ambiguity, setAmbiguity] = React.useState<{ message: string; candidates: NameCandidate[] } | null>(null)
  const [candidateId, setCandidateId] = React.useState<string>("")

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<CheckoutFormValues>({ resolver: zodResolver(CheckoutFormSchema), defaultValues: CHECKOUT_DEFAULTS })

  React.useEffect(() => {
    if (!open) return
    reset(CHECKOUT_DEFAULTS)
    setMember(undefined)
    setTypedName("")
    setBorrowerError(null)
    setSubmitError(null)
    setAmbiguity(null)
    setCandidateId("")
  }, [open, equipment.id, reset])

  // Without the directory an admin can still type a name; the server resolves it.
  const typing = viewer.isAdmin && !!directory.error
  const shown = member === undefined ? self : member
  const picked = member ?? self

  const borrower = (): Borrower => {
    if (!viewer.isAdmin) return { kind: "self" }
    if (ambiguity) {
      const candidate = ambiguity.candidates.find((c) => String(c.id) === candidateId)
      return candidate ? { kind: "member", id: candidate.id, name: candidate.name } : { kind: "name", name: "" }
    }
    if (typing) return typedName.trim() ? { kind: "name", name: typedName } : { kind: "self" }
    return picked.id === viewer.id ? { kind: "self" } : { kind: "member", id: picked.id, name: picked.name }
  }

  const submit = handleSubmit(async (values) => {
    const who = borrower()
    const problem = ambiguity && who.kind === "name" ? "Choose which member this loan is for" : borrowerProblem(who)
    setBorrowerError(problem)
    if (problem) return
    setSubmitError(null)
    try {
      await checkOutEquipment(equipment.id, buildCheckoutRequest(viewer, who, values))
      const forName = who.kind === "self" ? null : who.name.trim()
      toast.success(forName ? `Checked out to ${forName}` : `${equipment.name} checked out`)
      onDone()
      onOpenChange(false)
    } catch (error) {
      const candidates = ambiguousNameCandidates(error)
      if (candidates && candidates.length > 0) {
        setAmbiguity({ message: errorMessage(error), candidates })
        setCandidateId("")
      } else {
        setSubmitError(errorMessage(error))
      }
    }
  })

  return (
    <Dialog open={open} onOpenChange={(next) => (isSubmitting ? undefined : onOpenChange(next))}>
      <DialogContent className="max-h-[90dvh] max-w-[calc(100%-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Check out {equipment.name}</DialogTitle>
          <DialogDescription>
            {viewer.isAdmin
              ? "Record who is taking it and what for."
              : "The loan is recorded under your account."}
          </DialogDescription>
        </DialogHeader>
        <form id="checkout-form" onSubmit={submit} noValidate>
          <FieldGroup>
            {viewer.isAdmin ? (
              ambiguity ? (
                <Field data-invalid={!!borrowerError}>
                  <Alert>
                    <UsersRoundIcon />
                    <AlertTitle>Which member is it for?</AlertTitle>
                    <AlertDescription>{ambiguity.message}</AlertDescription>
                  </Alert>
                  <RadioGroup
                    value={candidateId}
                    onValueChange={(next) => {
                      setCandidateId(String(next))
                      setBorrowerError(null)
                    }}
                    aria-label="Members with this name"
                  >
                    {ambiguity.candidates.map((candidate) => (
                      <FieldLabel key={candidate.id} htmlFor={`checkout-candidate-${candidate.id}`}>
                        <Field orientation="horizontal">
                          <RadioGroupItem id={`checkout-candidate-${candidate.id}`} value={String(candidate.id)} />
                          <ItemContent>
                            <FieldTitle>{candidate.name}</FieldTitle>
                            <FieldDescription>{candidate.email ?? `Account #${candidate.id}`}</FieldDescription>
                          </ItemContent>
                        </Field>
                      </FieldLabel>
                    ))}
                  </RadioGroup>
                  <FieldError>{borrowerError}</FieldError>
                </Field>
              ) : typing ? (
                <Field data-invalid={!!borrowerError}>
                  <FieldLabel htmlFor="checkout-for-name">For</FieldLabel>
                  <Input
                    id="checkout-for-name"
                    value={typedName}
                    placeholder={ownName(viewer)}
                    onChange={(event) => setTypedName(event.target.value)}
                  />
                  <FieldDescription>
                    The member list could not be loaded ({errorMessage(directory.error)}). Type the member&apos;s name,
                    or leave it empty to check out for yourself.
                  </FieldDescription>
                  <FieldError>{borrowerError}</FieldError>
                </Field>
              ) : (
                <Field>
                  <FieldLabel htmlFor="checkout-for">For</FieldLabel>
                  {directory.isLoading ? (
                    <Input id="checkout-for" value="Loading members…" readOnly disabled />
                  ) : (
                    <MemberPicker id="checkout-for" members={members} value={shown} onChange={setMember} />
                  )}
                  <FieldDescription>
                    {picked.id === viewer.id
                      ? shown
                        ? "Yourself. Choose a member to check out on their behalf."
                        : "Choose a member, or leave this empty to check out for yourself."
                      : "The loan goes on this member's account and they get the reminders."}
                  </FieldDescription>
                </Field>
              )
            ) : (
              <Field>
                <FieldLabel htmlFor="checkout-self">For</FieldLabel>
                <Input id="checkout-self" value={ownName(viewer)} readOnly disabled />
              </Field>
            )}
            <Field data-invalid={!!errors.notes}>
              <FieldLabel htmlFor="checkout-notes">Purpose</FieldLabel>
              <Input
                id="checkout-notes"
                placeholder="What is it for?"
                autoComplete="off"
                aria-invalid={!!errors.notes}
                {...register("notes")}
              />
              <FieldError errors={[errors.notes]} />
            </Field>
            <div className="grid gap-5 sm:grid-cols-2">
              <Field data-invalid={!!errors.expected_return_at}>
                <FieldLabel htmlFor="checkout-due">Due back</FieldLabel>
                <Input
                  id="checkout-due"
                  type="date"
                  aria-invalid={!!errors.expected_return_at}
                  {...register("expected_return_at")}
                />
                <FieldDescription>Optional. Due by the end of that day.</FieldDescription>
                <FieldError errors={[errors.expected_return_at]} />
              </Field>
              <Field data-invalid={!!errors.checkout_location}>
                <FieldLabel htmlFor="checkout-location">Where it is going</FieldLabel>
                <Input
                  id="checkout-location"
                  placeholder="Optional"
                  autoComplete="off"
                  aria-invalid={!!errors.checkout_location}
                  {...register("checkout_location")}
                />
                <FieldError errors={[errors.checkout_location]} />
              </Field>
            </div>
            {submitError ? (
              <Alert variant="destructive">
                <CircleAlertIcon />
                <AlertTitle>Could not check out</AlertTitle>
                <AlertDescription>{submitError}</AlertDescription>
              </Alert>
            ) : null}
          </FieldGroup>
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={isSubmitting} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="checkout-form" disabled={isSubmitting}>
            {isSubmitting ? <Spinner data-icon="inline-start" /> : null}
            Check out
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
