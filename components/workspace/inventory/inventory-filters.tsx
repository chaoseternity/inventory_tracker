"use client"

import * as React from "react"
import { LayoutGridIcon, ListFilterIcon, SearchIcon, TableIcon, XIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group"
import { Popover, PopoverContent, PopoverHeader, PopoverTitle, PopoverTrigger } from "@/components/ui/popover"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { equipmentStatusLabel } from "@/components/workspace/status"
import {
  CONDITIONS,
  EQUIPMENT_STATUSES,
  idPartLevels,
  INVENTORY_SORTS,
  setIdPart,
  type InventoryQuery,
  type InventorySort,
  type InventoryView,
  type StatusFilter,
} from "@/lib/client/inventory/filters"
import type { Condition } from "@/lib/types"

const ALL = "__all__"

interface Option {
  value: string
  label: string
}

/** A dropdown whose first choice means "no filter". */
function FilterSelect({
  id,
  label,
  allLabel,
  value,
  options,
  extra,
  onChange,
  className,
}: {
  id?: string
  label: string
  allLabel: string
  value: string | null
  options: Option[]
  /** Choices shown under a divider (groups such as "Overdue"). */
  extra?: Option[]
  onChange: (value: string | null) => void
  className?: string
}) {
  const all: Option[] = [{ value: ALL, label: allLabel }, ...options, ...(extra ?? [])]
  // A value from an old link that no item has any more still shows as what it is.
  const items = value && !all.some((option) => option.value === value) ? [...all, { value, label: value }] : all
  return (
    <Select
      value={value ?? ALL}
      onValueChange={(next) => onChange(next === ALL || next === null ? null : String(next))}
      items={items}
    >
      <SelectTrigger id={id} aria-label={label} className={className}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} align="start">
        <SelectGroup>
          <SelectItem value={ALL}>{allLabel}</SelectItem>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
          {value && !all.some((option) => option.value === value) ? <SelectItem value={value}>{value}</SelectItem> : null}
        </SelectGroup>
        {extra && extra.length > 0 ? (
          <>
            <SelectSeparator />
            <SelectGroup>
              {extra.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </>
        ) : null}
      </SelectContent>
    </Select>
  )
}

const STATUS_OPTIONS: Option[] = EQUIPMENT_STATUSES.map((status) => ({
  value: status,
  label: equipmentStatusLabel(status),
}))
const STATUS_GROUPS: Option[] = [
  { value: "overdue", label: "Overdue" },
  { value: "unavailable", label: "Any unavailable" },
]

export function InventoryFilters({
  query,
  search,
  onSearchChange,
  onChange,
  tags,
  locations,
  codeSource,
  moreCount,
}: {
  query: InventoryQuery
  /** The text in the search box (kept by the parent so typing is instant). */
  search: string
  onSearchChange: (value: string) => void
  onChange: (patch: Partial<InventoryQuery>) => void
  tags: string[]
  locations: string[]
  /** All items: the label-code filter offers the code parts that exist. */
  codeSource: Parameters<typeof idPartLevels>[0]
  /** How many of the filters inside "More filters" are set. */
  moreCount: number
}) {
  const levels = React.useMemo(() => idPartLevels(codeSource, query.idParts), [codeSource, query.idParts])

  return (
    <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
      <InputGroup className="lg:max-w-xs">
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <InputGroupInput
          type="search"
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder="Search name, code, location or tag"
          aria-label="Search equipment"
        />
        {search ? (
          <InputGroupAddon align="inline-end">
            <InputGroupButton size="icon-xs" aria-label="Clear search" onClick={() => onSearchChange("")}>
              <XIcon />
            </InputGroupButton>
          </InputGroupAddon>
        ) : null}
      </InputGroup>

      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
        <FilterSelect
          label="Status"
          allLabel="All statuses"
          value={query.status}
          options={STATUS_OPTIONS}
          extra={STATUS_GROUPS}
          onChange={(value) => onChange({ status: value as StatusFilter | null })}
          className="w-full sm:w-40"
        />
        <FilterSelect
          label="Tag"
          allLabel="All tags"
          value={query.tag}
          options={tags.map((tag) => ({ value: tag, label: tag }))}
          onChange={(value) => onChange({ tag: value })}
          className="w-full sm:w-40"
        />
        <Popover>
          <PopoverTrigger render={<Button variant="outline" className="justify-start" />}>
            <ListFilterIcon data-icon="inline-start" />
            More filters
            {moreCount > 0 ? <Badge variant="secondary">{moreCount}</Badge> : null}
          </PopoverTrigger>
          <PopoverContent align="start" className="w-80 max-w-[calc(100vw-2rem)]">
            <PopoverHeader>
              <PopoverTitle>More filters</PopoverTitle>
            </PopoverHeader>
            <FieldGroup className="gap-4">
              <Field>
                <FieldLabel htmlFor="filter-condition">Condition</FieldLabel>
                <FilterSelect
                  id="filter-condition"
                  label="Condition"
                  allLabel="Any condition"
                  value={query.condition}
                  options={CONDITIONS.map((condition) => ({ value: condition, label: condition }))}
                  onChange={(value) => onChange({ condition: value as Condition | null })}
                  className="w-full"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="filter-location">Home location</FieldLabel>
                <FilterSelect
                  id="filter-location"
                  label="Home location"
                  allLabel="Any location"
                  value={query.location}
                  options={locations.map((location) => ({ value: location, label: location }))}
                  onChange={(value) => onChange({ location: value })}
                  className="w-full"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="filter-code-0">Label code starts with</FieldLabel>
                {levels.length === 0 ? (
                  <FieldDescription>No item has a label code yet.</FieldDescription>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    {levels.map((options, level) => (
                      <FilterSelect
                        key={level}
                        id={`filter-code-${level}`}
                        label={`Label code part ${level + 1}`}
                        allLabel="Any"
                        value={query.idParts[level] ?? null}
                        options={options.map((part) => ({ value: part, label: part }))}
                        onChange={(value) => onChange({ idParts: setIdPart(query.idParts, level, value) })}
                        className="w-full font-mono"
                      />
                    ))}
                  </div>
                )}
                <FieldDescription>Codes read A-B-C-D. Pick the first part, then narrow it down.</FieldDescription>
              </Field>
            </FieldGroup>
          </PopoverContent>
        </Popover>
      </div>

      <div className="flex items-center gap-2 lg:ml-auto">
        <Select
          value={query.sort}
          onValueChange={(next) => onChange({ sort: next as InventorySort })}
          items={INVENTORY_SORTS.map((sort) => ({ value: sort.value, label: `Sort: ${sort.label}` }))}
        >
          <SelectTrigger aria-label="Sort by" className="min-w-0 flex-1 lg:w-52 lg:flex-none">
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false} align="end">
            <SelectGroup>
              {INVENTORY_SORTS.map((sort) => (
                <SelectItem key={sort.value} value={sort.value}>
                  {sort.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <ToggleGroup
          variant="outline"
          spacing={0}
          value={[query.view]}
          onValueChange={(next) => {
            const view = (next as InventoryView[])[0]
            if (view) onChange({ view })
          }}
          aria-label="Show as"
        >
          <ToggleGroupItem value="table" aria-label="Table">
            <TableIcon />
          </ToggleGroupItem>
          <ToggleGroupItem value="cards" aria-label="Cards">
            <LayoutGridIcon />
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
    </div>
  )
}
