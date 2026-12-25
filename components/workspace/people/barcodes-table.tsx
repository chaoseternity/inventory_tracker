"use client"

import * as React from "react"
import Link from "next/link"
import { BarcodeIcon, EllipsisIcon, Link2Icon, PencilIcon, PlusIcon, SearchIcon, Trash2Icon, UnlinkIcon, XIcon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ConfirmDialog } from "@/components/workspace/confirm-dialog"
import { DataTable, type DataTableColumn } from "@/components/workspace/data-table"
import { BarcodeFormDialog, LinkAccountDialog } from "@/components/workspace/people/barcode-dialogs"
import { StatusBadge } from "@/components/workspace/status"
import { errorMessage } from "@/lib/client/api"
import {
  accountOptions,
  barcodeRows,
  deleteBarcode,
  filterBarcodes,
  parseLinkFilter,
  updateBarcode,
  type BarcodeRow,
  type LinkFilter,
} from "@/lib/client/people/barcodes"
import { formatDate } from "@/lib/timezone"
import type { NFCCard, User } from "@/lib/types"

type Target = { card: NFCCard; action: "edit" | "link" | "unlink" | "delete" }

const LINK_ITEMS: { value: LinkFilter; label: string }[] = [
  { value: "all", label: "All barcodes" },
  { value: "linked", label: "Linked to an account" },
  { value: "unlinked", label: "Not linked" },
]

export function BarcodesTable({
  cards,
  users,
  loading,
  onChanged,
}: {
  cards: NFCCard[]
  users: User[]
  loading?: boolean
  /** Reload the list after a change. */
  onChanged: () => Promise<unknown> | void
}) {
  const [query, setQuery] = React.useState("")
  const [link, setLink] = React.useState<LinkFilter>("all")
  // The target stays set while its dialog closes, so the wording does not change mid-animation.
  const [target, setTarget] = React.useState<Target | null>(null)
  const [open, setOpen] = React.useState(false)
  const [adding, setAdding] = React.useState(false)

  const start = (card: NFCCard, action: Target["action"]) => {
    setTarget({ card, action })
    setOpen(true)
  }
  const isOpen = (action: Target["action"]) => open && target?.action === action

  const allRows = React.useMemo(() => barcodeRows(cards, users), [cards, users])
  const rows = filterBarcodes(allRows, { query, link })
  const filtered = query.trim() !== "" || link !== "all"
  const accounts = React.useMemo(() => accountOptions(target?.card.id ?? null, users, cards), [target, users, cards])
  const newAccounts = React.useMemo(() => accountOptions(null, users, cards), [users, cards])
  const targetAccount = target ? allRows.find((row) => row.card.id === target.card.id)?.account ?? null : null

  const unlink = async () => {
    if (!target) return
    try {
      await updateBarcode(target.card.id, { user_id: null })
      await onChanged()
      toast.success(`${target.card.nfc_value} is no longer linked to an account`)
    } catch (error) {
      toast.error(errorMessage(error))
      throw error
    }
  }

  const remove = async () => {
    if (!target) return
    try {
      await deleteBarcode(target.card.id)
      await onChanged()
      toast.success(`Deleted barcode ${target.card.nfc_value}`)
    } catch (error) {
      toast.error(errorMessage(error))
      throw error
    }
  }

  const columns: DataTableColumn<BarcodeRow>[] = [
    {
      id: "member",
      header: "Member name",
      sortValue: (row) => row.card.member_name,
      cell: (row) => (
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-medium">{row.card.member_name}</span>
          <span className="truncate font-mono text-xs text-muted-foreground sm:hidden">{row.card.nfc_value}</span>
        </div>
      ),
      className: "max-w-40 sm:max-w-none",
    },
    {
      id: "barcode",
      header: "Barcode",
      sortValue: (row) => row.card.nfc_value,
      cell: (row) => <span className="font-mono">{row.card.nfc_value}</span>,
      className: "hidden sm:table-cell",
    },
    {
      id: "account",
      header: "Linked account",
      sortValue: (row) => row.account?.name ?? (row.linked ? "~" : ""),
      cell: (row) =>
        row.account ? (
          <Button
            variant="link"
            className="h-auto max-w-full justify-start p-0"
            nativeButton={false} render={<Link href={`/profile?id=${row.account.id}`} />}
          >
            <span className="truncate">{row.account.name}</span>
          </Button>
        ) : row.linked ? (
          <StatusBadge tone="amber">Account #{row.card.user_id} not found</StatusBadge>
        ) : (
          <StatusBadge tone="gray">Not linked</StatusBadge>
        ),
    },
    {
      id: "notes",
      header: "Notes",
      cell: (row) => <span className="text-muted-foreground">{row.card.notes || "—"}</span>,
      className: "hidden max-w-64 truncate md:table-cell",
    },
    {
      id: "added",
      header: "Added",
      sortValue: (row) => row.card.created_at,
      cell: (row) => formatDate(row.card.created_at),
      className: "hidden lg:table-cell",
    },
    {
      id: "actions",
      header: <span className="sr-only">Actions</span>,
      align: "right",
      className: "w-12",
      cell: (row) => (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for barcode ${row.card.nfc_value}`} />}
          >
            <EllipsisIcon />
          </DropdownMenuTrigger>
          {/* data-no-row-click: clicks in the menu must not also trigger the row. */}
          <DropdownMenuContent align="end" className="w-auto min-w-52" data-no-row-click>
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => start(row.card, "edit")}>
                <PencilIcon />
                Edit name and notes…
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => start(row.card, "link")}>
                <Link2Icon />
                {row.linked ? "Move to another account…" : "Link to an account…"}
              </DropdownMenuItem>
              {row.linked ? (
                <DropdownMenuItem onClick={() => start(row.card, "unlink")}>
                  <UnlinkIcon />
                  Unlink account…
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem variant="destructive" onClick={() => start(row.card, "delete")}>
                <Trash2Icon />
                Delete barcode…
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="w-full sm:max-w-xs">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            placeholder="Search by name, barcode or account"
            aria-label="Search member barcodes"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query ? (
            <InputGroupAddon align="inline-end">
              <InputGroupButton size="icon-xs" aria-label="Clear search" onClick={() => setQuery("")}>
                <XIcon />
              </InputGroupButton>
            </InputGroupAddon>
          ) : null}
        </InputGroup>
        <Select value={link} onValueChange={(value) => setLink(parseLinkFilter(String(value)))} items={LINK_ITEMS}>
          <SelectTrigger className="w-48" aria-label="Filter by link">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {LINK_ITEMS.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <Button className="ml-auto" onClick={() => setAdding(true)}>
          <PlusIcon data-icon="inline-start" />
          Add barcode
        </Button>
      </div>

      <DataTable
        columns={columns}
        rows={rows}
        getRowId={(row) => String(row.card.id)}
        onRowClick={(row) => start(row.card, "edit")}
        initialSort={{ columnId: "member", direction: "asc" }}
        noun={["barcode", "barcodes"]}
        empty={
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <BarcodeIcon />
              </EmptyMedia>
              <EmptyTitle>
                {loading ? "Loading barcodes…" : filtered ? "No barcodes match" : "No member barcodes yet"}
              </EmptyTitle>
              <EmptyDescription>
                {filtered
                  ? "Nothing matches this search and filter."
                  : "Member barcodes are scanned at the kiosk to check equipment out and back in."}
              </EmptyDescription>
            </EmptyHeader>
            {loading ? null : (
              <EmptyContent>
                {filtered ? (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setQuery("")
                      setLink("all")
                    }}
                  >
                    Clear filters
                  </Button>
                ) : (
                  <Button onClick={() => setAdding(true)}>
                    <PlusIcon data-icon="inline-start" />
                    Add barcode
                  </Button>
                )}
              </EmptyContent>
            )}
          </Empty>
        }
      />

      <p className="text-sm text-muted-foreground">
        A barcode linked to an account records kiosk loans under that member, so they show on the member&apos;s profile
        and get due reminders by email.
      </p>

      <BarcodeFormDialog
        open={adding}
        onOpenChange={setAdding}
        card={null}
        accounts={newAccounts}
        cards={cards}
        onSaved={onChanged}
      />
      <BarcodeFormDialog
        open={isOpen("edit")}
        onOpenChange={setOpen}
        card={target?.card ?? null}
        accounts={accounts}
        onSaved={onChanged}
      />
      <LinkAccountDialog
        open={isOpen("link")}
        onOpenChange={setOpen}
        card={target?.card ?? null}
        accounts={accounts}
        onSaved={onChanged}
      />
      <ConfirmDialog
        open={isOpen("unlink")}
        onOpenChange={setOpen}
        title={`Unlink ${target?.card.nfc_value ?? "this barcode"} from ${targetAccount?.name ?? "its account"}?`}
        description="The barcode keeps working at the kiosk, but new loans made with it will no longer appear on that member's profile or get email reminders."
        confirmLabel="Unlink account"
        onConfirm={unlink}
      />
      <ConfirmDialog
        open={isOpen("delete")}
        onOpenChange={setOpen}
        destructive
        title={`Delete barcode ${target?.card.nfc_value ?? ""}?`}
        description={`${target?.card.member_name ?? "This member"} will no longer be able to check out with it. A barcode that still has equipment checked out cannot be deleted. This cannot be undone.`}
        confirmLabel="Delete barcode"
        onConfirm={remove}
      />
    </div>
  )
}
