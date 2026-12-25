"use client"

import * as React from "react"

import { Badge } from "@/components/ui/badge"
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxValue,
  useComboboxAnchor,
} from "@/components/ui/combobox"

/** The tags of an item as plain badges (read-only places: lists, the item page). */
export function TagBadges({ tags, empty = "No tags" }: { tags: readonly string[]; empty?: string }) {
  if (tags.length === 0) return <span className="text-muted-foreground">{empty}</span>
  return (
    <span className="flex flex-wrap gap-1">
      {tags.map((tag) => (
        <Badge key={tag} variant="secondary">
          {tag}
        </Badge>
      ))}
    </span>
  )
}

/**
 * Choose one or more of the existing tags: type to narrow the list, Enter to add, Backspace
 * to remove the last one. New tags are made on the Tags page, as before.
 */
export function TagPicker({
  id,
  value,
  onChange,
  available,
  invalid,
  placeholder = "Search tags…",
}: {
  id?: string
  value: string[]
  onChange: (tags: string[]) => void
  available: readonly string[]
  invalid?: boolean
  placeholder?: string
}) {
  const anchor = useComboboxAnchor()
  // Tags the item already has stay selectable even if the tag list has not loaded them.
  const items = React.useMemo(
    () => Array.from(new Set([...available, ...value])).sort((a, b) => a.localeCompare(b)),
    [available, value]
  )
  return (
    <Combobox multiple autoHighlight items={items} value={value} onValueChange={(next) => onChange(next as string[])}>
      <ComboboxChips ref={anchor}>
        <ComboboxValue>
          {(selected: string[]) => (
            <>
              {selected.map((tag) => (
                <ComboboxChip key={tag} aria-label={tag}>
                  {tag}
                </ComboboxChip>
              ))}
              <ComboboxChipsInput
                id={id}
                aria-invalid={invalid || undefined}
                placeholder={selected.length === 0 ? placeholder : "Add another tag…"}
              />
            </>
          )}
        </ComboboxValue>
      </ComboboxChips>
      <ComboboxContent anchor={anchor}>
        <ComboboxEmpty>No matching tags.</ComboboxEmpty>
        <ComboboxList>
          {(tag: string) => (
            <ComboboxItem key={tag} value={tag}>
              {tag}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}
