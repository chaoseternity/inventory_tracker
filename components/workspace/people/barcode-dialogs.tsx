"use client"

import * as React from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { Controller, useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"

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
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { CodeCombobox, nextCodeRows } from "@/components/workspace/code-combobox"
import { errorMessage } from "@/lib/client/api"
import { findCodeClash } from "@/lib/client/codes/keys"
import { suggestNextCodes } from "@/lib/client/codes/series"
import {
  createBarcode,
  detailsPatch,
  matchesAccount,
  NewBarcodeSchema,
  updateBarcode,
  type AccountOption,
  type NewBarcode,
} from "@/lib/client/people/barcodes"
import type { NFCCard } from "@/lib/types"

/** Pick an account by name or email. `null` means "no account". */
export function AccountPicker({
  id,
  options,
  value,
  onChange,
  disabled,
}: {
  id?: string
  options: AccountOption[]
  value: AccountOption | null
  onChange: (value: AccountOption | null) => void
  disabled?: boolean
}) {
  return (
    <Combobox
      items={options}
      value={value}
      onValueChange={(next) => onChange((next as AccountOption | null) ?? null)}
      itemToStringLabel={(option: AccountOption) => option.name}
      itemToStringValue={(option: AccountOption) => String(option.id)}
      isItemEqualToValue={(a: AccountOption, b: AccountOption) => a?.id === b?.id}
      filter={(option: AccountOption, query: string) => matchesAccount(option, query)}
      disabled={disabled}
    >
      <ComboboxInput id={id} placeholder="Search by name or email" showClear disabled={disabled} className="w-full" />
      <ComboboxContent>
        <ComboboxEmpty>No member matches.</ComboboxEmpty>
        <ComboboxList>
          {(option: AccountOption) => (
            <ComboboxItem key={option.id} value={option}>
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{option.name}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {option.email}
                  {option.otherBarcode ? ` · already has ${option.otherBarcode}` : ""}
                </span>
              </span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}

const EMPTY_CARDS: NFCCard[] = []

/**
 * One form for both "Add a barcode" (card is null: barcode, name, notes, optional account) and
 * "Edit name and notes" (the barcode itself cannot be changed).
 */
export function BarcodeFormDialog({
  open,
  onOpenChange,
  card,
  accounts,
  cards = EMPTY_CARDS,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  card: NFCCard | null
  accounts: AccountOption[]
  /** The barcodes already registered: for offering the next free one and warning about a repeat. */
  cards?: NFCCard[]
  onSaved: () => Promise<unknown> | void
}) {
  const adding = card === null
  const form = useForm<NewBarcode>({
    // When editing, the barcode field is not shown; it is filled with the card's own value.
    resolver: zodResolver(NewBarcodeSchema),
    defaultValues: { nfc_value: "", member_name: "", notes: "" },
  })
  const [account, setAccount] = React.useState<AccountOption | null>(null)
  const [serverError, setServerError] = React.useState<string | null>(null)
  const { errors, isSubmitting } = form.formState

  // While typing a new barcode: offer the next free number of the series in use, and say at
  // once when the barcode is already registered (or reads the same as one that is).
  const typedCode = useWatch({ control: form.control, name: "nfc_value" }) ?? ""
  const codes = React.useMemo(() => cards.map((existing) => existing.nfc_value), [cards])
  const clash = adding ? findCodeClash(typedCode, cards, (existing) => existing.nfc_value) : null
  const nextCodes = React.useMemo(() => nextCodeRows(suggestNextCodes(codes, { typed: typedCode })), [codes, typedCode])
  const freeCode = nextCodes[0]?.value

  // Fill the form each time the dialog opens.
  React.useEffect(() => {
    if (!open) return
    form.reset({ nfc_value: card?.nfc_value ?? "", member_name: card?.member_name ?? "", notes: card?.notes ?? "" })
    setAccount(null)
    setServerError(null)
  }, [open, card, form])

  const submit = form.handleSubmit(async (values) => {
    setServerError(null)
    try {
      if (card) {
        const patch = detailsPatch(card, values)
        if (patch) await updateBarcode(card.id, patch)
        await onSaved()
        toast.success(patch ? `Saved ${card.nfc_value}` : "Nothing to change")
      } else {
        const response = await createBarcode(values, account?.id ?? null)
        await onSaved()
        if (response.already_applied) toast.info(`${response.card.nfc_value} was already registered to ${response.card.member_name}`)
        else toast.success(`Added ${response.card.nfc_value} for ${response.card.member_name}`)
      }
      onOpenChange(false)
    } catch (error) {
      setServerError(errorMessage(error))
    }
  })

  return (
    <Dialog open={open} onOpenChange={(next) => (isSubmitting ? undefined : onOpenChange(next))}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{adding ? "Add a member barcode" : `Edit ${card.nfc_value}`}</DialogTitle>
          <DialogDescription>
            {adding
              ? "Register the barcode on a member card so it can be scanned at the kiosk."
              : "Correct the name on this barcode or its notes. The barcode itself cannot be changed."}
          </DialogDescription>
        </DialogHeader>
        <form id="barcode-form" onSubmit={submit} noValidate>
          <FieldGroup>
            {adding ? (
              <Field data-invalid={errors.nfc_value ? true : undefined}>
                <FieldLabel htmlFor="barcode-value">Barcode</FieldLabel>
                <Controller
                  control={form.control}
                  name="nfc_value"
                  render={({ field }) => (
                    <CodeCombobox
                      id="barcode-value"
                      mono
                      autoFocus
                      openOnFocus
                      placeholder={nextCodes[0] ? `Scan or type, e.g. ${nextCodes[0].value}` : "Scan or type, e.g. M-0042"}
                      invalid={!!errors.nfc_value || clash?.kind === "taken"}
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
                    {clash.owner.nfc_value} is already registered to {clash.owner.member_name}.
                    {freeCode ? ` The next free one is ${freeCode}.` : ""}
                  </FieldError>
                ) : clash?.kind === "lookalike" ? (
                  <FieldDescription>
                    Very close to {clash.owner.nfc_value} ({clash.owner.member_name}). Check the card before adding it.
                  </FieldDescription>
                ) : null}
                <FieldError errors={[errors.nfc_value]} />
              </Field>
            ) : null}
            <Field data-invalid={errors.member_name ? true : undefined}>
              <FieldLabel htmlFor="barcode-member-name">Member name</FieldLabel>
              <Input
                id="barcode-member-name"
                autoComplete="off"
                aria-invalid={errors.member_name ? true : undefined}
                {...form.register("member_name")}
              />
              <FieldError errors={[errors.member_name]} />
            </Field>
            <Field data-invalid={errors.notes ? true : undefined}>
              <FieldLabel htmlFor="barcode-notes">Notes</FieldLabel>
              <Textarea
                id="barcode-notes"
                placeholder="Optional, e.g. replacement card"
                aria-invalid={errors.notes ? true : undefined}
                {...form.register("notes")}
              />
              <FieldError errors={[errors.notes]} />
            </Field>
            {adding ? (
              <Field>
                <FieldLabel htmlFor="barcode-account">Account</FieldLabel>
                <AccountPicker id="barcode-account" options={accounts} value={account} onChange={setAccount} disabled={isSubmitting} />
                <FieldDescription>Optional. Loans made with a linked barcode appear on that member&apos;s profile.</FieldDescription>
              </Field>
            ) : null}
            {serverError ? <FieldError>{serverError}</FieldError> : null}
          </FieldGroup>
        </form>
        <DialogFooter>
          <Button variant="outline" disabled={isSubmitting} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="barcode-form" disabled={isSubmitting}>
            {isSubmitting ? <Spinner data-icon="inline-start" /> : null}
            {adding ? "Add barcode" : "Save changes"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Link a barcode to an account, or move it to another one. */
export function LinkAccountDialog({
  open,
  onOpenChange,
  card,
  accounts,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  card: NFCCard | null
  accounts: AccountOption[]
  onSaved: () => Promise<unknown> | void
}) {
  const [account, setAccount] = React.useState<AccountOption | null>(null)
  const [saving, setSaving] = React.useState(false)
  const [serverError, setServerError] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!open) return
    setAccount(accounts.find((option) => option.id === card?.user_id) ?? null)
    setServerError(null)
    // Only when the dialog opens: the list reloading underneath must not reset the choice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, card?.id])

  const unchanged = (account?.id ?? null) === (card?.user_id ?? null)

  const save = async () => {
    if (!card || !account) return
    setSaving(true)
    setServerError(null)
    try {
      await updateBarcode(card.id, { user_id: account.id })
      await onSaved()
      toast.success(`${card.nfc_value} is now linked to ${account.name}`)
      onOpenChange(false)
    } catch (error) {
      setServerError(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (saving ? undefined : onOpenChange(next))}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Link {card?.nfc_value} to an account</DialogTitle>
          <DialogDescription>
            Loans made with {card?.member_name}&apos;s barcode will be recorded under the account you pick: they appear on
            that profile and get due reminders by email.
          </DialogDescription>
        </DialogHeader>
        <Field data-invalid={serverError ? true : undefined}>
          <FieldLabel htmlFor="link-account">Account</FieldLabel>
          <AccountPicker id="link-account" options={accounts} value={account} onChange={setAccount} disabled={saving} />
          {serverError ? <FieldError>{serverError}</FieldError> : null}
        </Field>
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!account || unchanged || saving} onClick={save}>
            {saving ? <Spinner data-icon="inline-start" /> : null}
            Link account
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
