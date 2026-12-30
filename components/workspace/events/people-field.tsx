"use client"

import * as React from "react"
import { SearchIcon } from "lucide-react"

import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldLabel } from "@/components/ui/field"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { ScrollArea } from "@/components/ui/scroll-area"
import { matchesUserSearch, type DirectoryUser } from "@/lib/user-directory"

/**
 * Choose several members: a search box over a list of tick boxes, as in the classic event
 * form. People already chosen stay ticked while the list is filtered.
 */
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
  const [query, setQuery] = React.useState("")
  const shown = people.filter((person) => matchesUserSearch(person, query))
  const toggle = (personId: number) =>
    onChange(value.includes(personId) ? value.filter((existing) => existing !== personId) : [...value, personId])

  return (
    <div className="flex flex-col gap-2">
      <InputGroup>
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <InputGroupInput
          id={id}
          type="search"
          placeholder={placeholder}
          aria-invalid={invalid || undefined}
          disabled={disabled}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </InputGroup>
      <ScrollArea className="h-32 rounded-md border">
        {shown.length === 0 ? (
          <p className="p-3 text-sm text-muted-foreground">No one matches that.</p>
        ) : (
          <div className="flex flex-col gap-2.5 p-3">
            {shown.map((person) => {
              const boxId = `${id}-${person.id}`
              return (
                <Field key={person.id} orientation="horizontal">
                  <Checkbox
                    id={boxId}
                    checked={value.includes(person.id)}
                    disabled={disabled}
                    onCheckedChange={() => toggle(person.id)}
                  />
                  <FieldLabel htmlFor={boxId} className="font-normal">
                    {person.name}
                  </FieldLabel>
                </Field>
              )
            })}
          </div>
        )}
      </ScrollArea>
    </div>
  )
}
