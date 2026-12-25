"use client"

import * as React from "react"
import Link from "next/link"
import { CircleAlertIcon, PlusIcon, SearchIcon, SearchXIcon, TagIcon, Trash2Icon, XIcon } from "lucide-react"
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
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { ConfirmDialog } from "@/components/workspace/confirm-dialog"
import { DataTable, type DataTableColumn } from "@/components/workspace/data-table"
import { Page, PageHeader } from "@/components/workspace/page"
import { EquipmentStatusBadge } from "@/components/workspace/status"
import { errorMessage, fetcher } from "@/lib/client/api"
import { pluralize } from "@/lib/client/format"
import {
  addTagToEquipment,
  createTag,
  deleteTag,
  EQUIPMENT_KEY,
  removeTagFromEquipment,
  TAGS_KEY,
} from "@/lib/client/inventory/api"
import { TAG_NAME_MAX, tagNameProblem } from "@/lib/client/inventory/equipment-form"
import { inventoryHref } from "@/lib/client/inventory/filters"
import {
  addableEquipment,
  tagRows,
  withEquipmentTagged,
  withEquipmentUntagged,
  withTagAdded,
  withTagRemoved,
  type TagRow,
} from "@/lib/client/inventory/tags"
import { equipmentLabelCode } from "@/lib/equipment-code"
import type { Equipment, Tag } from "@/lib/types"

export function TagsManager({ initialTags, initialEquipment }: { initialTags: Tag[]; initialEquipment: Equipment[] }) {
  const tagsQuery = useSWR<Tag[]>(TAGS_KEY, fetcher, { fallbackData: initialTags })
  const equipmentQuery = useSWR<Equipment[]>(EQUIPMENT_KEY, fetcher, { fallbackData: initialEquipment })
  const tags = tagsQuery.data ?? initialTags
  const equipment = equipmentQuery.data ?? initialEquipment

  const [search, setSearch] = React.useState("")
  const [createOpen, setCreateOpen] = React.useState(false)
  const [openTagId, setOpenTagId] = React.useState<number | null>(null)
  const [sheetOpen, setSheetOpen] = React.useState(false)
  const [deleting, setDeleting] = React.useState<TagRow | null>(null)

  const rows = React.useMemo(() => tagRows(tags, equipment, search), [tags, equipment, search])
  const allRows = React.useMemo(() => tagRows(tags, equipment), [tags, equipment])
  // `openTagId` stays set while the sheet slides shut, so its content does not vanish mid-animation.
  const sheetRow = allRows.find((row) => row.tag.id === openTagId) ?? null
  const openTag = (id: number) => {
    setOpenTagId(id)
    setSheetOpen(true)
  }

  const loadError = tagsQuery.error ?? equipmentQuery.error

  const doDelete = async (row: TagRow) => {
    try {
      await deleteTag(row.tag.id)
      await tagsQuery.mutate(withTagRemoved(tags, row.tag.id), { revalidate: true })
      toast.success(`Deleted the tag ${row.tag.name}`)
      if (openTagId === row.tag.id) setSheetOpen(false)
    } catch (error) {
      toast.error(errorMessage(error))
      throw error
    }
  }

  const columns = React.useMemo<DataTableColumn<TagRow>[]>(
    () => [
      {
        id: "name",
        header: "Tag",
        cell: (row) => <span className="font-medium">{row.tag.name}</span>,
        sortValue: (row) => row.tag.name.toLowerCase(),
        className: "max-w-48 truncate sm:max-w-none",
      },
      {
        id: "count",
        header: "Equipment",
        cell: (row) => (
          <span className={row.items.length === 0 ? "text-muted-foreground" : undefined}>
            {row.items.length === 0 ? "Not used" : pluralize(row.items.length, "item")}
          </span>
        ),
        sortValue: (row) => row.items.length,
      },
      {
        id: "actions",
        header: <span className="sr-only">Actions</span>,
        align: "right",
        cell: (row) => (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Delete the tag ${row.tag.name}`}
            onClick={() => setDeleting(row)}
          >
            <Trash2Icon />
          </Button>
        ),
      },
    ],
    []
  )

  return (
    <Page width="wide">
      <PageHeader
        title="Tags"
        description={`${pluralize(tags.length, "tag")}, used to group equipment and to filter the inventory.`}
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <PlusIcon data-icon="inline-start" />
            New tag
          </Button>
        }
      />

      {loadError ? (
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>This list may be out of date</AlertTitle>
          <AlertDescription>{errorMessage(loadError)}</AlertDescription>
        </Alert>
      ) : null}

      {tags.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <TagIcon />
            </EmptyMedia>
            <EmptyTitle>No tags yet</EmptyTitle>
            <EmptyDescription>Every item needs at least one tag, so make the first tag before adding equipment.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => setCreateOpen(true)}>
              <PlusIcon data-icon="inline-start" />
              New tag
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <div className="flex flex-col gap-3">
          <InputGroup className="sm:max-w-xs">
            <InputGroupAddon>
              <SearchIcon />
            </InputGroupAddon>
            <InputGroupInput
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search tags"
              aria-label="Search tags"
            />
          </InputGroup>
          <DataTable
            columns={columns}
            rows={rows}
            getRowId={(row) => String(row.tag.id)}
            onRowClick={(row) => openTag(row.tag.id)}
            initialSort={{ columnId: "name", direction: "asc" }}
            noun={["tag", "tags"]}
            empty={
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <SearchXIcon />
                  </EmptyMedia>
                  <EmptyTitle>No tag matches</EmptyTitle>
                  <EmptyDescription>No tag has “{search.trim()}” in its name.</EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button variant="outline" onClick={() => setSearch("")}>
                    Clear search
                  </Button>
                </EmptyContent>
              </Empty>
            }
          />
        </div>
      )}

      <CreateTagDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        existing={tags}
        onCreated={async (tag, alreadyThere) => {
          await tagsQuery.mutate(withTagAdded(tags, tag), { revalidate: true })
          if (alreadyThere) toast.info(`The tag ${tag.name} already exists`)
          else toast.success(`Created the tag ${tag.name}`)
          openTag(tag.id)
        }}
      />

      <Sheet open={sheetOpen && sheetRow !== null} onOpenChange={setSheetOpen}>
        <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-md">
          {sheetRow ? (
            <TagSheetBody
              row={sheetRow}
              equipment={equipment}
              onEquipmentChange={(next) => equipmentQuery.mutate(next, { revalidate: true })}
              onDelete={() => setDeleting(sheetRow)}
            />
          ) : null}
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => (open ? undefined : setDeleting(null))}
        title={deleting ? `Delete the tag ${deleting.tag.name}?` : "Delete this tag?"}
        description={
          deleting && deleting.items.length > 0
            ? `${pluralize(deleting.items.length, "item")} still ${deleting.items.length === 1 ? "carries" : "carry"} this tag. A tag in use cannot be deleted: remove it from ${deleting.items.length === 1 ? "that item" : "those items"} first.`
            : "It is not used by any equipment. This cannot be undone."
        }
        confirmLabel="Delete tag"
        destructive
        onConfirm={() => (deleting ? doDelete(deleting) : undefined)}
      />
    </Page>
  )
}

function CreateTagDialog({
  open,
  onOpenChange,
  existing,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  existing: Tag[]
  onCreated: (tag: Tag, alreadyThere: boolean) => void | Promise<void>
}) {
  const [name, setName] = React.useState("")
  const [problem, setProblem] = React.useState<string | null>(null)
  const [saving, setSaving] = React.useState(false)

  React.useEffect(() => {
    if (!open) return
    setName("")
    setProblem(null)
  }, [open])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    const invalid = tagNameProblem(name)
    setProblem(invalid)
    if (invalid) return
    setSaving(true)
    try {
      const tag = await createTag(name.trim())
      // The server answers with the existing tag when the name is already taken (ignoring case).
      await onCreated(tag, existing.some((other) => other.id === tag.id))
      onOpenChange(false)
    } catch (error) {
      setProblem(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (saving ? undefined : onOpenChange(next))}>
      <DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>New tag</DialogTitle>
          <DialogDescription>A short name for a kind of equipment, such as Camera or Tripod.</DialogDescription>
        </DialogHeader>
        <form id="tag-form" onSubmit={submit} noValidate>
          <Field data-invalid={!!problem}>
            <FieldLabel htmlFor="tag-name">Name</FieldLabel>
            <Input
              id="tag-name"
              value={name}
              maxLength={TAG_NAME_MAX}
              autoComplete="off"
              aria-invalid={!!problem}
              onChange={(event) => {
                setName(event.target.value)
                if (problem) setProblem(null)
              }}
            />
            <FieldDescription>Up to {TAG_NAME_MAX} characters, no commas. A tag cannot be renamed later.</FieldDescription>
            <FieldError>{problem}</FieldError>
          </Field>
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="tag-form" disabled={saving}>
            {saving ? <Spinner data-icon="inline-start" /> : null}
            Create tag
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function TagSheetBody({
  row,
  equipment,
  onEquipmentChange,
  onDelete,
}: {
  row: TagRow
  equipment: Equipment[]
  onEquipmentChange: (next: Equipment[]) => unknown
  onDelete: () => void
}) {
  const { tag, items } = row
  const [busyId, setBusyId] = React.useState<number | null>(null)
  const [adding, setAdding] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [removing, setRemoving] = React.useState<Equipment | null>(null)
  const addable = React.useMemo(() => addableEquipment(equipment, tag.name), [equipment, tag.name])

  const add = async (item: Equipment) => {
    setAdding(true)
    try {
      await addTagToEquipment(tag.id, item.id)
      await onEquipmentChange(withEquipmentTagged(equipment, item.id, tag.name))
      toast.success(`${item.name} tagged ${tag.name}`)
      setQuery("")
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setAdding(false)
    }
  }

  const remove = async (item: Equipment) => {
    setBusyId(item.id)
    try {
      await removeTagFromEquipment(tag.id, item.id)
      await onEquipmentChange(withEquipmentUntagged(equipment, item.id, tag.name))
      toast.success(`Removed ${tag.name} from ${item.name}`)
    } catch (error) {
      toast.error(errorMessage(error))
      throw error
    } finally {
      setBusyId(null)
    }
  }

  return (
    <>
      <SheetHeader>
        <SheetTitle>{tag.name}</SheetTitle>
        <SheetDescription>
          {items.length === 0 ? "No equipment carries this tag." : `${pluralize(items.length, "item")} with this tag.`}
        </SheetDescription>
      </SheetHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4">
        {/* At the top: notifications appear over the foot of the sheet. */}
        <div className="flex flex-wrap gap-2">
          {items.length > 0 ? (
            <Button variant="outline" size="sm" nativeButton={false} render={<Link href={inventoryHref({ tag: tag.name })} />}>
              Show in inventory
            </Button>
          ) : null}
          <Button variant="outline" size="sm" onClick={onDelete}>
            <Trash2Icon data-icon="inline-start" />
            Delete tag
          </Button>
        </div>
        <Field>
          <FieldLabel htmlFor="tag-add-equipment">Add equipment</FieldLabel>
          <Combobox
            items={addable}
            value={null}
            inputValue={query}
            onInputValueChange={(next) => setQuery(next)}
            onValueChange={(next) => {
              if (next) void add(next as Equipment)
            }}
            itemToStringLabel={(item: Equipment) => item.name}
            itemToStringValue={(item: Equipment) => String(item.id)}
            filter={(item: Equipment, q: string) => {
              const needle = q.trim().toLowerCase()
              return (
                !needle ||
                item.name.toLowerCase().includes(needle) ||
                (item.serial_number ?? "").toLowerCase().includes(needle)
              )
            }}
            limit={50}
            disabled={adding}
            autoHighlight
          >
            <ComboboxInput
              id="tag-add-equipment"
              className="w-full"
              placeholder={addable.length === 0 ? "Everything has this tag" : "Search by name or label code"}
              disabled={adding || addable.length === 0}
            />
            <ComboboxContent>
              <ComboboxEmpty>No equipment matches.</ComboboxEmpty>
              <ComboboxList>
                {(item: Equipment) => (
                  <ComboboxItem key={item.id} value={item}>
                    <ItemContent>
                      <ItemTitle>{item.name}</ItemTitle>
                      <ItemDescription>
                        {equipmentLabelCode(item)} · {item.location}
                      </ItemDescription>
                    </ItemContent>
                  </ComboboxItem>
                )}
              </ComboboxList>
            </ComboboxContent>
          </Combobox>
        </Field>

        {items.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <TagIcon />
              </EmptyMedia>
              <EmptyTitle>Not used yet</EmptyTitle>
              <EmptyDescription>Search above to tag equipment, or delete the tag if it is not needed.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ItemGroup className="gap-2">
            {items.map((item) => (
              <Item key={item.id} variant="outline" size="sm" role="listitem">
                <ItemContent>
                  <ItemTitle>
                    <Link href={`/inventory/${item.id}`} className="underline-offset-4 hover:underline">
                      {item.name}
                    </Link>
                  </ItemTitle>
                  <ItemDescription>
                    {equipmentLabelCode(item)} · {item.location}
                  </ItemDescription>
                </ItemContent>
                <ItemActions>
                  <EquipmentStatusBadge status={item.status} />
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    disabled={busyId === item.id}
                    aria-label={`Remove the tag ${tag.name} from ${item.name}`}
                    onClick={() => setRemoving(item)}
                  >
                    {busyId === item.id ? <Spinner /> : <XIcon />}
                  </Button>
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
        )}

      </div>

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => (open ? undefined : setRemoving(null))}
        title={removing ? `Remove ${tag.name} from ${removing.name}?` : "Remove this tag?"}
        description="The item itself stays in the inventory."
        confirmLabel="Remove tag"
        destructive
        onConfirm={() => (removing ? remove(removing) : undefined)}
      />
    </>
  )
}
