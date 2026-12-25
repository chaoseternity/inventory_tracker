"use client"

import * as React from "react"
import Link from "next/link"
import {
  CircleAlertIcon,
  CircleCheckIcon,
  FileSpreadsheetIcon,
  InfoIcon,
  SearchXIcon,
  TriangleAlertIcon,
  UploadIcon,
} from "lucide-react"
import { toast } from "sonner"
import useSWR from "swr"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Progress } from "@/components/ui/progress"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ConfirmDialog } from "@/components/workspace/confirm-dialog"
import { DataTable, type DataTableColumn } from "@/components/workspace/data-table"
import { Page, PageHeader } from "@/components/workspace/page"
import { EquipmentStatusBadge, StatusBadge, type Tone } from "@/components/workspace/status"
import { api, fetcher } from "@/lib/client/api"
import { pluralize } from "@/lib/client/format"
import { EQUIPMENT_KEY } from "@/lib/client/inventory/api"
import {
  buildBatchItems,
  buildImportPlan,
  deleteMissingRequest,
  filterPlanRows,
  IMPORT_FILE_ACCEPT,
  IMPORT_READ_ERROR,
  IMPORT_STEPS,
  importOutcome,
  importOutcomeTitle,
  importReducer,
  INITIAL_IMPORT_STATE,
  isAmbiguous,
  isOnLoan,
  needsAttention,
  readImportFile,
  runImport,
  stepIndex,
  type ImportPlan,
  type ImportPlanRow,
  type ImportRowFilter,
  type ImportRowKind,
  type ImportStep,
  type ImportSummary,
} from "@/lib/client/inventory/import-wizard"
import { downloadSpreadsheet } from "@/lib/client/inventory/labels"
import { equipmentLabelCode } from "@/lib/equipment-code"
import type { Equipment } from "@/lib/types"

const KIND: Record<ImportRowKind, { label: string; tone: Tone }> = {
  new: { label: "New item", tone: "green" },
  update: { label: "Update", tone: "blue" },
  unchanged: { label: "No change", tone: "gray" },
}

const NEW_ITEM = "__new__"

function Steps({ step }: { step: ImportStep }) {
  const current = stepIndex(step)
  return (
    <ol className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm" aria-label="Import steps">
      {IMPORT_STEPS.map((entry, index) => (
        <li
          key={entry.id}
          aria-current={index === current ? "step" : undefined}
          className={index === current ? "flex items-center gap-2 font-medium" : "flex items-center gap-2 text-muted-foreground"}
        >
          <Badge variant={index === current ? "default" : index < current ? "secondary" : "outline"}>{index + 1}</Badge>
          {entry.label}
        </li>
      ))}
    </ol>
  )
}

export function ImportWizard({ initialItems }: { initialItems: Equipment[] }) {
  const { data: items = initialItems, mutate } = useSWR<Equipment[]>(EQUIPMENT_KEY, fetcher, {
    fallbackData: initialItems,
    // The review must not shift under the admin while they read it.
    revalidateOnFocus: false,
  })
  const [state, dispatch] = React.useReducer(importReducer, INITIAL_IMPORT_STATE)
  const [filter, setFilter] = React.useState<ImportRowFilter>("all")
  const [confirmDelete, setConfirmDelete] = React.useState(false)
  const [exporting, setExporting] = React.useState(false)
  const fileInput = React.useRef<HTMLInputElement>(null)

  const plan = React.useMemo(() => buildImportPlan(state.rows, items, state.choices), [state.rows, items, state.choices])
  const deletion = deleteMissingRequest(plan, state.deleteMissing)

  const chooseFile = async (file: File | undefined) => {
    if (!file) return
    const info = { name: file.name, size: file.size }
    dispatch({ type: "file-reading", file: info })
    setFilter("all")
    try {
      dispatch({ type: "file-read", file: info, rows: await readImportFile(file) })
    } catch {
      dispatch({ type: "file-failed", file: info, error: IMPORT_READ_ERROR })
    }
  }

  const start = async () => {
    // What is sent is exactly what was reviewed: pairing and delete list are fixed here.
    const batchItems = buildBatchItems(
      state.rows,
      plan.rows.map((row) => row.match)
    )
    const deleteIds = deletion.ids
    dispatch({ type: "start" })
    const summary = await runImport({
      items: batchItems,
      deleteIds,
      post: (body) => api<Record<string, unknown> | null>("/api/equipment/batch", { method: "POST", json: body }),
      onProgress: (progress) => dispatch({ type: "progress", progress }),
    })
    dispatch({ type: "finished", summary })
    if (summary.anyApplied) void mutate()
    const outcome = importOutcome(summary)
    if (outcome === "clean") toast.success(importOutcomeTitle(outcome))
    else toast.error(importOutcomeTitle(outcome))
  }

  const exportCurrent = async () => {
    setExporting(true)
    try {
      await downloadSpreadsheet(items)
    } catch {
      toast.error("The spreadsheet could not be made. Try again.")
    } finally {
      setExporting(false)
    }
  }

  return (
    <Page width="wide">
      <PageHeader
        backHref="/inventory"
        backLabel="Inventory"
        title="Import equipment"
        description="Add and update many items at once from a spreadsheet. Nothing changes until you confirm."
      >
        <Steps step={state.step} />
      </PageHeader>

      {state.step === "choose" ? (
        <Card>
          <CardHeader>
            <CardTitle>Choose a spreadsheet</CardTitle>
            <CardDescription>
              An .xlsx or .xls file whose first row has the columns Tag, ID, Name, Description, Condition and Location.
              Rows with an ID update the item with that ID; rows without one are paired by name.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <Field data-invalid={!!state.fileError}>
              <FieldLabel htmlFor="import-file">Spreadsheet file</FieldLabel>
              <Input
                id="import-file"
                ref={fileInput}
                type="file"
                accept={IMPORT_FILE_ACCEPT}
                disabled={state.reading}
                aria-invalid={!!state.fileError}
                onChange={(event) => {
                  void chooseFile(event.target.files?.[0])
                  // Choosing the same file again after fixing it must read it again.
                  event.target.value = ""
                }}
              />
              <FieldDescription>
                The easiest way to get the layout right is to export the current inventory, edit it and import it back.
              </FieldDescription>
            </Field>
            {state.reading ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                <Spinner />
                Reading {state.file?.name}…
              </p>
            ) : null}
            {state.fileError ? (
              <Alert variant="destructive">
                <CircleAlertIcon />
                <AlertTitle>{state.file ? `${state.file.name} cannot be imported` : "This file cannot be imported"}</AlertTitle>
                <AlertDescription>{state.fileError}</AlertDescription>
              </Alert>
            ) : null}
          </CardContent>
          <CardFooter className="flex-wrap gap-2">
            <Button variant="outline" disabled={exporting || items.length === 0} onClick={exportCurrent}>
              {exporting ? <Spinner data-icon="inline-start" /> : <FileSpreadsheetIcon data-icon="inline-start" />}
              Export current inventory
            </Button>
            {state.rows.length > 0 ? (
              <Button variant="ghost" onClick={() => dispatch({ type: "go", step: "review" })}>
                Back to the review of {state.file?.name}
              </Button>
            ) : null}
          </CardFooter>
        </Card>
      ) : null}

      {state.step === "review" ? (
        <ReviewStep
          plan={plan}
          fileName={state.file?.name ?? "the file"}
          notice={state.fileNotice}
          filter={filter}
          onFilter={setFilter}
          onChoose={(row, id) => dispatch({ type: "choose-match", row, id })}
          onBack={() => dispatch({ type: "go", step: "choose" })}
          onNext={() => dispatch({ type: "go", step: "confirm" })}
        />
      ) : null}

      {state.step === "confirm" || state.step === "running" ? (
        <Card>
          <CardHeader>
            <CardTitle>Confirm the import</CardTitle>
            <CardDescription>
              {state.file?.name}: {pluralize(plan.counts.total, "row")}. New items start as Available; items that
              already exist keep their status.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <PlanCounts plan={plan} />
            {plan.counts.attention > 0 ? (
              <Alert>
                <TriangleAlertIcon />
                <AlertTitle>{pluralize(plan.counts.attention, "row")} worth a second look</AlertTitle>
                <AlertDescription>
                  They will be imported as shown in the review. Go back to check which item each one is paired with.
                </AlertDescription>
              </Alert>
            ) : null}

            {plan.missing.length > 0 ? (
              <div className="flex flex-col gap-3 rounded-lg border p-4">
                <Field orientation="horizontal">
                  <Checkbox
                    id="import-delete-missing"
                    checked={state.deleteMissing}
                    disabled={state.step === "running"}
                    onCheckedChange={(checked) => dispatch({ type: "set-delete-missing", value: checked === true })}
                  />
                  <FieldContent>
                    <FieldLabel htmlFor="import-delete-missing">
                      Delete the {pluralize(plan.missing.length, "item")} that {plan.missing.length === 1 ? "is" : "are"}{" "}
                      not in this file
                    </FieldLabel>
                    <FieldDescription>
                      Leave this off to only add and update. Items with history are retired instead of deleted
                      {plan.missingOnLoan > 0
                        ? `, and the ${plan.missingOnLoan} on loan ${plan.missingOnLoan === 1 ? "is" : "are"} kept.`
                        : "."}
                    </FieldDescription>
                  </FieldContent>
                </Field>
                {deletion.problem ? (
                  <Alert variant="destructive">
                    <CircleAlertIcon />
                    <AlertTitle>These cannot be deleted in one import</AlertTitle>
                    <AlertDescription>{deletion.problem}</AlertDescription>
                  </Alert>
                ) : null}
                <MissingTable items={plan.missing} />
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Every item in the inventory appears in this file.</p>
            )}

            {state.step === "running" ? (
              <div className="flex flex-col gap-2" role="status">
                <Progress
                  value={state.progress ? Math.round((state.progress.sent / Math.max(1, state.progress.total)) * 100) : 0}
                  aria-label="Import progress"
                />
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Spinner />
                  {state.progress?.label ?? "Starting…"} Keep this page open.
                </p>
              </div>
            ) : null}
          </CardContent>
          <CardFooter className="flex-wrap justify-between gap-2">
            <Button
              variant="outline"
              disabled={state.step === "running"}
              onClick={() => dispatch({ type: "go", step: "review" })}
            >
              Back to review
            </Button>
            <Button
              disabled={state.step === "running" || !!deletion.problem}
              variant={deletion.ids.length > 0 ? "destructive" : "default"}
              onClick={() => (deletion.ids.length > 0 ? setConfirmDelete(true) : void start())}
            >
              {state.step === "running" ? <Spinner data-icon="inline-start" /> : <UploadIcon data-icon="inline-start" />}
              {deletion.ids.length > 0
                ? `Import ${pluralize(plan.counts.total, "row")} and delete ${deletion.ids.length}`
                : `Import ${pluralize(plan.counts.total, "row")}`}
            </Button>
          </CardFooter>
        </Card>
      ) : null}

      {state.step === "result" && state.summary ? (
        <ResultStep
          summary={state.summary}
          onAgain={() => {
            dispatch({ type: "reset" })
            setFilter("all")
          }}
        />
      ) : null}

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${pluralize(deletion.ids.length, "item")} that ${deletion.ids.length === 1 ? "is" : "are"} not in the file?`}
        description={
          plan.missingOnLoan > 0
            ? `Items never used are removed for good; items with history are retired. ${plan.missingOnLoan} of them ${plan.missingOnLoan === 1 ? "is" : "are"} on loan and will be kept. This cannot be undone.`
            : "Items never used are removed for good; items with history are retired. This cannot be undone."
        }
        confirmLabel="Import and delete"
        destructive
        onConfirm={() => {
          // The dialog closes at once; progress shows on the page.
          void start()
        }}
      />
    </Page>
  )
}

function PlanCounts({ plan }: { plan: ImportPlan }) {
  return (
    <div className="flex flex-wrap gap-2">
      <StatusBadge tone="green">{plan.counts.new} new</StatusBadge>
      <StatusBadge tone="blue">{pluralize(plan.counts.update, "update")}</StatusBadge>
      <StatusBadge tone="gray">{plan.counts.unchanged} unchanged</StatusBadge>
      {plan.missing.length > 0 ? <StatusBadge tone="amber">{plan.missing.length} not in the file</StatusBadge> : null}
    </div>
  )
}

function ReviewStep({
  plan,
  fileName,
  notice,
  filter,
  onFilter,
  onChoose,
  onBack,
  onNext,
}: {
  plan: ImportPlan
  fileName: string
  notice: string | null
  filter: ImportRowFilter
  onFilter: (filter: ImportRowFilter) => void
  onChoose: (row: number, id: number | null) => void
  onBack: () => void
  onNext: () => void
}) {
  const rows = React.useMemo(() => filterPlanRows(plan.rows, filter), [plan.rows, filter])
  const tabs: { value: ImportRowFilter; label: string; count: number }[] = [
    { value: "all", label: "All", count: plan.counts.total },
    { value: "new", label: "New", count: plan.counts.new },
    { value: "update", label: "Updates", count: plan.counts.update },
    { value: "unchanged", label: "Unchanged", count: plan.counts.unchanged },
    { value: "attention", label: "Check", count: plan.counts.attention },
  ]

  const columns = React.useMemo<DataTableColumn<ImportPlanRow>[]>(
    () => [
      {
        id: "row",
        header: "Row",
        cell: (row) => <span className="text-muted-foreground tabular-nums">#{row.index + 1}</span>,
        className: "hidden w-14 align-top sm:table-cell",
      },
      {
        id: "item",
        header: "In the file",
        cell: (row) => (
          <div className="flex min-w-0 flex-col gap-1">
            <span className="font-medium break-words whitespace-normal">{row.row.name || "(no name)"}</span>
            <span className="font-mono text-xs text-muted-foreground">{row.row.serial_number || "No ID"}</span>
            <span className="md:hidden">
              <RowOutcome row={row} />
            </span>
          </div>
        ),
        className: "max-w-56 align-top",
      },
      {
        id: "kind",
        header: "What happens",
        cell: (row) => <RowOutcome row={row} />,
        className: "hidden align-top md:table-cell",
      },
      {
        id: "detail",
        header: "Details",
        cell: (row) => <RowDetail row={row} onChoose={onChoose} />,
        className: "min-w-56 align-top whitespace-normal",
      },
    ],
    [onChoose]
  )

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-medium">Review {fileName}</h2>
        <p className="text-sm text-muted-foreground">
          {pluralize(plan.counts.total, "row")}: {plan.counts.new} new, {pluralize(plan.counts.update, "update")},{" "}
          {plan.counts.unchanged} unchanged.
          {plan.missing.length > 0
            ? ` ${pluralize(plan.missing.length, "item")} in the inventory ${plan.missing.length === 1 ? "is" : "are"} not in the file; you decide about ${plan.missing.length === 1 ? "it" : "them"} in the next step.`
            : ""}
        </p>
      </div>
      {notice ? (
        <Alert>
          <InfoIcon />
          <AlertTitle>Not the whole sheet</AlertTitle>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      <Tabs value={filter} onValueChange={(next) => onFilter(next as ImportRowFilter)}>
        <TabsList className="h-auto max-w-full flex-wrap justify-start">
          {tabs.map((tab) => (
            <TabsTrigger key={tab.value} value={tab.value}>
              {tab.label}
              <Badge variant="secondary">{tab.count}</Badge>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <DataTable
        key={filter}
        columns={columns}
        rows={rows}
        getRowId={(row) => String(row.index)}
        pageSize={25}
        noun={["row", "rows"]}
        empty={
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <SearchXIcon />
              </EmptyMedia>
              <EmptyTitle>No rows here</EmptyTitle>
              <EmptyDescription>
                {filter === "attention" ? "No row needs a second look." : "No row in the file falls in this group."}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        }
      />
      <div className="flex flex-wrap justify-between gap-2">
        <Button variant="outline" onClick={onBack}>
          Choose another file
        </Button>
        <Button onClick={onNext}>Continue</Button>
      </div>
    </div>
  )
}

function RowOutcome({ row }: { row: ImportPlanRow }) {
  const kind = KIND[row.kind]
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <StatusBadge tone={kind.tone}>{kind.label}</StatusBadge>
      {needsAttention(row) ? <StatusBadge tone="amber">Check</StatusBadge> : null}
    </span>
  )
}

function candidateLabel(item: Equipment): string {
  return `${item.name} · ${equipmentLabelCode(item)} · ${item.location}`
}

function RowDetail({ row, onChoose }: { row: ImportPlanRow; onChoose: (row: number, id: number | null) => void }) {
  const canChoose = row.candidates.length > 0
  // The item it is paired with may not be among the free candidates (it is this row's own).
  const options = row.item && !row.candidates.some((c) => c.id === row.item!.id) ? [row.item, ...row.candidates] : row.candidates
  return (
    <div className="flex min-w-0 flex-col gap-1.5 text-sm">
      {row.item ? (
        <span>
          {row.kind === "unchanged" ? "Same as " : "Updates "}
          <Link href={`/inventory/${row.item.id}`} target="_blank" className="font-medium underline underline-offset-4">
            {row.item.name}
          </Link>{" "}
          <span className="text-muted-foreground">
            ({equipmentLabelCode(row.item)}, matched by {row.match.by === "serial" ? "ID" : row.chosen ? "your choice" : "name"})
          </span>
        </span>
      ) : (
        <span className="text-muted-foreground">
          {[row.row.condition, row.row.location, row.row.tags.join(", ")].filter(Boolean).join(" · ")}
        </span>
      )}
      {row.changes.length > 0 ? (
        <ul className="flex flex-col gap-0.5">
          {row.changes.map((change) => (
            <li key={change.field} className="break-words">
              <span className="text-muted-foreground">{change.label}:</span> {change.from} → {change.to}
            </li>
          ))}
        </ul>
      ) : null}
      {row.kept.length > 0 ? (
        <span className="text-muted-foreground">Blank cells keep the current {row.kept.join(", ")}.</span>
      ) : null}
      {isAmbiguous(row) ? (
        <span>
          {row.match.sameNameCount} items share this name and the row has no ID. Check that it is paired with the right
          one.
        </span>
      ) : null}
      {row.warnings.map((warning) => (
        <span key={warning}>{warning}</span>
      ))}
      {canChoose ? (
        <Select
          value={row.item ? String(row.item.id) : NEW_ITEM}
          onValueChange={(next) => onChoose(row.index, next === NEW_ITEM ? null : Number(next))}
          items={[
            { value: NEW_ITEM, label: "Add as a new item" },
            ...options.map((item) => ({ value: String(item.id), label: candidateLabel(item) })),
          ]}
        >
          <SelectTrigger size="sm" className="w-full max-w-sm" aria-label={`Which item row ${row.index + 1} refers to`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false} align="start">
            <SelectGroup>
              <SelectItem value={NEW_ITEM}>Add as a new item</SelectItem>
              {options.map((item) => (
                <SelectItem key={item.id} value={String(item.id)}>
                  {candidateLabel(item)}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      ) : null}
    </div>
  )
}

const MISSING_PREVIEW = 8

function MissingTable({ items }: { items: Equipment[] }) {
  const [all, setAll] = React.useState(false)
  const shown = all ? items : items.slice(0, MISSING_PREVIEW)
  return (
    <div className="flex flex-col gap-2">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Not in the file</TableHead>
            <TableHead className="hidden sm:table-cell">Label code</TableHead>
            <TableHead>Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((item) => (
            <TableRow key={item.id}>
              <TableCell className="max-w-40 truncate sm:max-w-72">
                <Link href={`/inventory/${item.id}`} target="_blank" className="underline-offset-4 hover:underline">
                  {item.name}
                </Link>
              </TableCell>
              <TableCell className="hidden font-mono text-xs sm:table-cell">{item.serial_number || "—"}</TableCell>
              <TableCell>
                <span className="flex flex-wrap items-center gap-1.5">
                  <EquipmentStatusBadge status={item.status} />
                  {isOnLoan(item) ? <span className="text-xs text-muted-foreground">kept</span> : null}
                </span>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {items.length > MISSING_PREVIEW ? (
        <Button variant="ghost" size="sm" className="self-start" onClick={() => setAll((value) => !value)}>
          {all ? "Show fewer" : `Show all ${items.length}`}
        </Button>
      ) : null}
    </div>
  )
}

function ResultStep({ summary, onAgain }: { summary: ImportSummary; onAgain: () => void }) {
  const outcome = importOutcome(summary)
  const facts: { label: string; value: number }[] = [
    { label: "Created (as Available)", value: summary.created },
    { label: "Updated or already up to date", value: summary.updated },
    { label: "Deleted", value: summary.deleted },
    { label: "Retired instead of deleted", value: summary.retired },
    { label: "Failed", value: summary.failed.length },
    { label: "Not sent", value: summary.notSent },
  ].filter((fact, index) => index < 2 || fact.value > 0)

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {outcome === "clean" ? <CircleCheckIcon className="size-4" /> : <TriangleAlertIcon className="size-4" />}
          {importOutcomeTitle(outcome)}
        </CardTitle>
        <CardDescription>
          {summary.anyApplied
            ? "The inventory has been updated. New items start as Available; existing items keep their status."
            : "Nothing was changed."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {facts.map((fact) => (
            <div key={fact.label} className="flex flex-col gap-1 rounded-lg border p-3">
              <dt className="text-xs text-muted-foreground">{fact.label}</dt>
              <dd className="text-xl font-semibold tabular-nums">{fact.value}</dd>
            </div>
          ))}
        </dl>

        {summary.fatalError ? (
          <Alert variant="destructive">
            <CircleAlertIcon />
            <AlertTitle>The import stopped</AlertTitle>
            <AlertDescription>
              {summary.fatalError}
              {summary.notSent > 0 ? ` ${pluralize(summary.notSent, "row")} were not sent.` : ""}
            </AlertDescription>
          </Alert>
        ) : null}
        {summary.deleteSkippedReason ? (
          <Alert variant="destructive">
            <CircleAlertIcon />
            <AlertTitle>Nothing was deleted</AlertTitle>
            <AlertDescription>{summary.deleteSkippedReason}</AlertDescription>
          </Alert>
        ) : null}

        {summary.failed.length > 0 ? (
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">{pluralize(summary.failed.length, "row")} could not be imported</h3>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Row</TableHead>
                  <TableHead>Reason</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {summary.failed.map((failure, index) => (
                  <TableRow key={`${failure.label}-${index}`}>
                    <TableCell className="max-w-40 align-top break-words whitespace-normal">{failure.label}</TableCell>
                    <TableCell className="align-top break-words whitespace-normal">{failure.reason}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : null}

        {summary.notices.length > 0 ? (
          <Alert>
            <InfoIcon />
            <AlertTitle>Notes from the server</AlertTitle>
            <AlertDescription>
              <ul className="flex list-disc flex-col gap-1 pl-4">
                {summary.notices.map((notice, index) => (
                  <li key={`${notice}-${index}`}>{notice}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        ) : null}
      </CardContent>
      <CardFooter className="flex-wrap gap-2">
        <Button nativeButton={false} render={<Link href="/inventory" />}>Back to inventory</Button>
        <Button variant="outline" onClick={onAgain}>
          Import another file
        </Button>
      </CardFooter>
    </Card>
  )
}
