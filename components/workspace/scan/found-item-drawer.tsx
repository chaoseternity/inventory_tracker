"use client"

import * as React from "react"
import Link from "next/link"
import { zodResolver } from "@hookform/resolvers/zod"
import { useForm } from "react-hook-form"
import useSWR from "swr"
import { toast } from "sonner"
import {
  ArrowDownLeftIcon,
  ArrowUpRightIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  ExternalLinkIcon,
  ScanLineIcon,
} from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer"
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { ConditionBadge, DueBadge, EquipmentStatusBadge } from "@/components/workspace/status"
import type { ScanViewer } from "@/components/workspace/scan/scan-client"
import { errorMessage, fetcher } from "@/lib/client/api"
import { dueState } from "@/lib/client/format"
import { checkOutItem, returnItem } from "@/lib/client/scan/actions"
import {
  borrowerOptions,
  buildCheckOutInput,
  CHECK_OUT_DEFAULTS,
  CheckOutFormSchema,
  type BorrowerOption,
  type CheckOutFormValues,
} from "@/lib/client/scan/checkout-form"
import { itemActions } from "@/lib/client/scan/codes"
import { equipmentLabelCode } from "@/lib/equipment-code"
import { formatDate, formatDateTime, isDateOnly } from "@/lib/timezone"
import type { Equipment, EquipmentDetail } from "@/lib/types"
import { useNow } from "@/lib/use-now"

/** The item a scan found: what it is, where it is now, and what you can do with it. */
export function FoundItemDrawer({
  item,
  viewer,
  onClose,
  onChanged,
}: {
  item: Equipment | null
  viewer: ScanViewer
  /** "Scan another": close and let the camera read again. */
  onClose: () => void
  /** Something was checked out or returned: lists elsewhere should reload. */
  onChanged: () => void
}) {
  // Keep showing the item while the drawer slides away.
  const [last, setLast] = React.useState<Equipment | null>(item)
  if (item && item !== last) setLast(item)
  const shown = item ?? last

  return (
    <Drawer
      open={item !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DrawerContent className="mx-auto w-full max-w-lg">
        {shown ? <FoundItem key={shown.id} item={shown} viewer={viewer} onClose={onClose} onChanged={onChanged} /> : null}
      </DrawerContent>
    </Drawer>
  )
}

type Outcome = { kind: "checked_out"; who: string; dueAt: string | null } | { kind: "returned" }

function FoundItem({
  item,
  viewer,
  onClose,
  onChanged,
}: {
  item: Equipment
  viewer: ScanViewer
  onClose: () => void
  onChanged: () => void
}) {
  const now = useNow()
  const {
    data: detail,
    error: loadError,
    isLoading,
    mutate,
  } = useSWR<EquipmentDetail>(`/api/equipment/${item.id}`, fetcher)

  const [checkingOut, setCheckingOut] = React.useState(false)
  const [returning, setReturning] = React.useState(false)
  const [problem, setProblem] = React.useState<string | null>(null)
  const [outcome, setOutcome] = React.useState<Outcome | null>(null)

  const status = detail?.status ?? item.status
  const condition = detail?.condition ?? item.condition
  const loan = detail
    ? detail.active_checkout
    : item.active_checkout_id
      ? {
          checked_out_by_name: item.checked_out_by_name ?? "someone",
          checked_out_at: item.checked_out_at ?? "",
          expected_return_at: item.expected_return_at,
        }
      : null
  const actions = itemActions(viewer.role, status)

  const changed = () => {
    void mutate()
    onChanged()
  }

  const doReturn = async () => {
    setReturning(true)
    setProblem(null)
    try {
      await returnItem(item.id)
      setOutcome({ kind: "returned" })
      toast.success(`Returned ${item.name}.`)
      changed()
    } catch (error) {
      setProblem(errorMessage(error))
      toast.error(errorMessage(error))
    } finally {
      setReturning(false)
    }
  }

  return (
    <>
      <DrawerHeader>
        <DrawerTitle>{item.name}</DrawerTitle>
        <DrawerDescription>
          {equipmentLabelCode(item)} · {detail?.location ?? item.location}
        </DrawerDescription>
      </DrawerHeader>

      <div className="flex flex-col gap-4 overflow-y-auto p-4">
        <div className="flex flex-wrap items-center gap-2">
          {isLoading ? <Skeleton className="h-5 w-24" /> : <EquipmentStatusBadge status={status} />}
          <ConditionBadge condition={condition} />
          {loan?.expected_return_at && !outcome && now !== null ? (
            <DueBadge due={dueState(loan.expected_return_at, now)} />
          ) : null}
        </div>

        {loan && !outcome ? (
          <p className="text-sm text-muted-foreground">
            With <span className="font-medium text-foreground">{loan.checked_out_by_name}</span>
            {loan.checked_out_at ? <> since {formatDateTime(loan.checked_out_at)}</> : null}
            {loan.expected_return_at ? (
              <>
                , due{" "}
                {isDateOnly(loan.expected_return_at)
                  ? formatDate(loan.expected_return_at)
                  : formatDateTime(loan.expected_return_at)}
              </>
            ) : null}
            .
          </p>
        ) : null}
        {status.startsWith("In Event") && item.active_event_name ? (
          <p className="text-sm text-muted-foreground">
            In use at <span className="font-medium text-foreground">{item.active_event_name}</span>
            {item.active_event_end_time ? <> until {formatDateTime(item.active_event_end_time)}</> : null}.
          </p>
        ) : null}

        {loadError ? (
          <Alert variant="destructive">
            <CircleAlertIcon />
            <AlertTitle>Could not load the latest details</AlertTitle>
            <AlertDescription>{errorMessage(loadError)}</AlertDescription>
          </Alert>
        ) : null}

        {outcome ? (
          <Alert>
            <CircleCheckIcon />
            <AlertTitle>{outcome.kind === "returned" ? "Returned" : `Checked out to ${outcome.who}`}</AlertTitle>
            <AlertDescription>
              {outcome.kind === "returned"
                ? "It is available again."
                : outcome.dueAt
                  ? `Due back ${isDateOnly(outcome.dueAt) ? formatDate(outcome.dueAt) : formatDateTime(outcome.dueAt)}.`
                  : "No due date was set."}
            </AlertDescription>
          </Alert>
        ) : null}

        {problem ? (
          <Alert variant="destructive">
            <CircleAlertIcon />
            <AlertTitle>That did not go through</AlertTitle>
            <AlertDescription>{problem}</AlertDescription>
          </Alert>
        ) : null}

        {checkingOut && !outcome ? (
          <CheckOutForm
            item={item}
            viewer={viewer}
            onCancel={() => setCheckingOut(false)}
            onProblem={setProblem}
            onDone={(who, dueAt) => {
              setCheckingOut(false)
              setProblem(null)
              setOutcome({ kind: "checked_out", who, dueAt })
              changed()
            }}
          />
        ) : null}
      </div>

      {checkingOut && !outcome ? null : (
        <DrawerFooter>
          {outcome ? (
            <Button className="h-12 text-base" autoFocus onClick={onClose}>
              <ScanLineIcon data-icon="inline-start" />
              Scan another
            </Button>
          ) : (
            <>
              {actions.canCheckOut ? (
                <Button
                  className="h-12 text-base"
                  onClick={() => {
                    setProblem(null)
                    setCheckingOut(true)
                  }}
                >
                  <ArrowUpRightIcon data-icon="inline-start" />
                  Check out
                </Button>
              ) : null}
              {actions.canReturn ? (
                <Button className="h-12 text-base" disabled={returning} onClick={() => void doReturn()}>
                  {returning ? <Spinner data-icon="inline-start" /> : <ArrowDownLeftIcon data-icon="inline-start" />}
                  Return
                </Button>
              ) : null}
              <Button variant="outline" className="h-12 text-base" onClick={onClose}>
                <ScanLineIcon data-icon="inline-start" />
                Scan another
              </Button>
            </>
          )}
          <Button variant="ghost" className="h-10" nativeButton={false} render={<Link href={`/inventory/${item.id}`} />}>
            <ExternalLinkIcon data-icon="inline-start" />
            Open item page
          </Button>
        </DrawerFooter>
      )}
    </>
  )
}

function CheckOutForm({
  item,
  viewer,
  onCancel,
  onProblem,
  onDone,
}: {
  item: Equipment
  viewer: ScanViewer
  onCancel: () => void
  onProblem: (message: string | null) => void
  onDone: (who: string, dueAt: string | null) => void
}) {
  // Admins choose who the loan is for; everyone else checks out for themselves.
  const { data: directory, error: directoryError } = useSWR<BorrowerOption[]>(
    viewer.isAdmin ? "/api/users" : null,
    fetcher,
    { revalidateOnFocus: false }
  )
  const options = borrowerOptions(viewer, directory ?? [])
  const [borrowerId, setBorrowerId] = React.useState<number>(viewer.id)

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<CheckOutFormValues>({ resolver: zodResolver(CheckOutFormSchema), defaultValues: CHECK_OUT_DEFAULTS })

  const submit = handleSubmit(async (values) => {
    onProblem(null)
    const borrower = options.find((option) => option.id === borrowerId) ?? null
    const input = buildCheckOutInput(viewer, borrower && borrower.id !== viewer.id ? borrower : null, values)
    try {
      const checkout = await checkOutItem(item.id, input)
      toast.success(`Checked out ${item.name} to ${checkout.checked_out_by_name}.`)
      onDone(checkout.checked_out_by_name, checkout.expected_return_at)
    } catch (error) {
      onProblem(errorMessage(error))
      toast.error(errorMessage(error))
    }
  })

  return (
    <form onSubmit={submit} noValidate>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="scan-borrower">Checked out by</FieldLabel>
          {viewer.isAdmin ? (
            <>
              <Select
                value={String(borrowerId)}
                onValueChange={(next) => setBorrowerId(Number(next))}
                items={options.map((option) => ({
                  value: String(option.id),
                  label: option.id === viewer.id ? `${option.name} (me)` : option.name,
                }))}
              >
                <SelectTrigger id="scan-borrower" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    {options.map((option) => (
                      <SelectItem key={option.id} value={String(option.id)}>
                        {option.id === viewer.id ? `${option.name} (me)` : option.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              {directoryError ? (
                <FieldError>Could not load the member list: {errorMessage(directoryError)}</FieldError>
              ) : null}
            </>
          ) : (
            <>
              <Input id="scan-borrower" value={viewer.name} readOnly disabled />
              <FieldDescription>Loans are recorded under your own account.</FieldDescription>
            </>
          )}
        </Field>
        <Field data-invalid={!!errors.notes}>
          <FieldLabel htmlFor="scan-purpose">Purpose</FieldLabel>
          <Input
            id="scan-purpose"
            placeholder="What is it needed for?"
            autoComplete="off"
            autoFocus
            aria-invalid={!!errors.notes}
            {...register("notes")}
          />
          <FieldError errors={[errors.notes]} />
        </Field>
        <Field data-invalid={!!errors.expected_return_at}>
          <FieldLabel htmlFor="scan-due">Expected return date (optional)</FieldLabel>
          <Input id="scan-due" type="date" aria-invalid={!!errors.expected_return_at} {...register("expected_return_at")} />
          <FieldError errors={[errors.expected_return_at]} />
        </Field>
        <Field data-invalid={!!errors.checkout_location}>
          <FieldLabel htmlFor="scan-location">Where it will be used (optional)</FieldLabel>
          <Input
            id="scan-location"
            autoComplete="off"
            aria-invalid={!!errors.checkout_location}
            {...register("checkout_location")}
          />
          <FieldError errors={[errors.checkout_location]} />
        </Field>
        <div className="flex flex-col gap-2">
          <Button type="submit" className="h-12 text-base" disabled={isSubmitting}>
            {isSubmitting ? <Spinner data-icon="inline-start" /> : <ArrowUpRightIcon data-icon="inline-start" />}
            Check out
          </Button>
          <Button type="button" variant="outline" className="h-12 text-base" disabled={isSubmitting} onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </FieldGroup>
    </form>
  )
}
