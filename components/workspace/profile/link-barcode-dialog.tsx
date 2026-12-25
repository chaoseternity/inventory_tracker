"use client"

import * as React from "react"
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
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { CodeCombobox, type CodeSuggestion } from "@/components/workspace/code-combobox"
import { errorMessage, fetcher } from "@/lib/client/api"
import { memberEntries } from "@/lib/client/codes/equipment"
import { createCodeSearch } from "@/lib/client/codes/search"
import { pluralize } from "@/lib/client/format"
import {
  BARCODE_MAX_LENGTH,
  decideLink,
  linkBarcodeToSelf,
  lookUpBarcode,
  ownUnlinkedCards,
  validateBarcodeInput,
  type LinkDecision,
} from "@/lib/client/profile/barcode-link"
import type { NFCCard } from "@/lib/types"

/** Two steps: find the barcode, then confirm linking it to your own account. */
export function LinkBarcodeDialog({
  open,
  onOpenChange,
  self,
  onLinked,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  self: { id: number; name: string }
  onLinked: () => void
}) {
  const [value, setValue] = React.useState("")
  const [inputError, setInputError] = React.useState<string | null>(null)
  const [looking, setLooking] = React.useState(false)
  const [linking, setLinking] = React.useState(false)
  const [decision, setDecision] = React.useState<LinkDecision | null>(null)

  // Barcodes already registered under this person's name and not linked yet are offered as
  // suggestions. A failed load only means no suggestions: typing and scanning still work.
  const { data: cards } = useSWR<NFCCard[]>(open ? "/api/nfc/cards" : null, fetcher, { revalidateOnFocus: false })
  const own = React.useMemo(() => ownUnlinkedCards(cards ?? [], self), [cards, self])
  const search = React.useMemo(() => createCodeSearch(memberEntries(own)), [own])
  const suggestions = React.useMemo<CodeSuggestion<NFCCard>[]>(() => {
    const row = (card: NFCCard): CodeSuggestion<NFCCard> => ({
      id: String(card.id),
      value: card.nfc_value,
      name: card.member_name,
      code: card.nfc_value,
      detail: "registered under your name, not linked yet",
      item: card,
    })
    return value.trim() ? search(value).map((match) => row(match.item)) : own.map(row)
  }, [own, search, value])

  const reset = () => {
    setValue("")
    setInputError(null)
    setDecision(null)
    setLooking(false)
    setLinking(false)
  }

  const find = async (event: React.FormEvent) => {
    event.preventDefault()
    const problem = validateBarcodeInput(value)
    setInputError(problem)
    setDecision(null)
    if (problem) return
    setLooking(true)
    try {
      setDecision(decideLink(await lookUpBarcode(value), self, value))
    } catch (error) {
      setInputError(errorMessage(error))
    } finally {
      setLooking(false)
    }
  }

  const link = async () => {
    if (!decision || (decision.kind !== "link" && decision.kind !== "register")) return
    setLinking(true)
    try {
      const card = await linkBarcodeToSelf(decision, self.id)
      toast.success(`Barcode ${card.nfc_value} is now linked to your account`)
      onLinked()
      onOpenChange(false)
      reset()
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setLinking(false)
    }
  }

  const actionable = decision?.kind === "link" || decision?.kind === "register"

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (linking) return
        onOpenChange(next)
        if (!next) reset()
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Link your member barcode</DialogTitle>
          <DialogDescription>
            Loans made at the kiosk with a linked barcode appear on your profile and can be returned from your account.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={find} noValidate>
          <Field data-invalid={inputError ? true : undefined}>
            <FieldLabel htmlFor="link-barcode-value">Barcode</FieldLabel>
            <div className="flex gap-2">
              <CodeCombobox
                id="link-barcode-value"
                mono
                autoFocus
                openOnFocus
                maxLength={BARCODE_MAX_LENGTH}
                placeholder={own[0] ? `Scan or type, e.g. ${own[0].nfc_value}` : "Scan or type, e.g. M-0042"}
                invalid={!!inputError}
                value={value}
                onValueChange={(next) => {
                  setValue(next)
                  setInputError(null)
                  setDecision(null)
                }}
                suggestions={suggestions}
              />
              <Button type="submit" variant="outline" disabled={looking || linking}>
                {looking ? <Spinner data-icon="inline-start" /> : null}
                Find
              </Button>
            </div>
            {inputError ? (
              <FieldError>{inputError}</FieldError>
            ) : (
              <FieldDescription>It is printed under the bars on your member card.</FieldDescription>
            )}
          </Field>
        </form>

        {decision?.kind === "register" ? (
          <Alert>
            <AlertTitle>{decision.nfcValue} is not registered yet</AlertTitle>
            <AlertDescription>
              It will be registered under your name, {decision.memberName}, and linked to your account.
            </AlertDescription>
          </Alert>
        ) : decision?.kind === "link" ? (
          <Alert>
            <AlertTitle>
              {decision.nfcValue} is registered to {decision.memberName}
            </AlertTitle>
            <AlertDescription>
              It is not linked to any account yet. Link it only if this is your own barcode.
              {decision.openLoans > 0 ? ` It currently holds ${pluralize(decision.openLoans, "item")}.` : ""}
            </AlertDescription>
          </Alert>
        ) : decision?.kind === "already-yours" ? (
          <Alert>
            <AlertTitle>{decision.nfcValue} is already linked to your account</AlertTitle>
            <AlertDescription>There is nothing to do.</AlertDescription>
          </Alert>
        ) : decision?.kind === "taken" ? (
          <Alert variant="destructive">
            <AlertTitle>{decision.nfcValue} belongs to another account</AlertTitle>
            <AlertDescription>
              It is registered to {decision.memberName} and already linked. Ask an admin if that is wrong.
            </AlertDescription>
          </Alert>
        ) : null}

        <DialogFooter>
          <Button
            variant="outline"
            disabled={linking}
            onClick={() => {
              onOpenChange(false)
              reset()
            }}
          >
            Cancel
          </Button>
          <Button disabled={!actionable || linking} onClick={link}>
            {linking ? <Spinner data-icon="inline-start" /> : null}
            {decision?.kind === "register" ? "Register and link" : "Link barcode"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
