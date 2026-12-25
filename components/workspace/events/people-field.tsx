"use client"

import * as React from "react"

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
import { matchesUserSearch, type DirectoryUser } from "@/lib/user-directory"

/** Pick several members by typing part of a name (admins can also search by email). */
export function PeopleField({
  id,
  people,
  value,
  onChange,
  placeholder,
  disabled = false,
  invalid = false,
}: {
  id: string
  people: DirectoryUser[]
  value: number[]
  onChange: (ids: number[]) => void
  placeholder: string
  disabled?: boolean
  invalid?: boolean
}) {
  const anchor = useComboboxAnchor()
  const selected = React.useMemo(() => {
    const byId = new Map(people.map((person) => [person.id, person]))
    return value.map((personId) => byId.get(personId)).filter((person): person is DirectoryUser => !!person)
  }, [people, value])

  return (
    <Combobox<DirectoryUser, true>
      multiple
      items={people}
      value={selected}
      onValueChange={(next, details) => {
        // The combobox empties the whole selection when Escape is pressed with its list closed.
        // Here Escape only leaves the dialog, like in every other field; it never drops people.
        if (details.reason === "escape-key") {
          details.allowPropagation()
          return
        }
        onChange(next.map((person) => person.id))
      }}
      itemToStringLabel={(person) => person.name}
      isItemEqualToValue={(a, b) => a.id === b.id}
      filter={(person, query) => matchesUserSearch(person, query)}
      disabled={disabled}
    >
      <ComboboxChips ref={anchor}>
        <ComboboxValue>
          {(chosen: DirectoryUser[]) => (
            <>
              {chosen.map((person) => (
                <ComboboxChip key={person.id}>{person.name}</ComboboxChip>
              ))}
              <ComboboxChipsInput
                id={id}
                placeholder={chosen.length > 0 ? "" : placeholder}
                aria-invalid={invalid || undefined}
              />
            </>
          )}
        </ComboboxValue>
      </ComboboxChips>
      <ComboboxContent anchor={anchor}>
        <ComboboxEmpty>No one matches that.</ComboboxEmpty>
        <ComboboxList>
          {(person: DirectoryUser) => (
            <ComboboxItem key={person.id} value={person}>
              <span className="truncate">{person.name}</span>
              {person.email ? <span className="truncate text-muted-foreground">{person.email}</span> : null}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}
