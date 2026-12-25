"use client"

import * as React from "react"
import { ScanLineIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { InputGroupAddon } from "@/components/ui/input-group"
import { CodeCombobox, type CodeSuggestion } from "@/components/workspace/code-combobox"
import { EquipmentStatusBadge, StatusBadge } from "@/components/workspace/status"
import type { CodeMatch } from "@/lib/client/codes/search"
import type { SuggestionMark } from "@/lib/client/kiosk/station"
import { useAutoFocus } from "@/lib/client/kiosk/use-auto-focus"
import type { Equipment } from "@/lib/types"

function Mark({ mark, item }: { mark: SuggestionMark; item: Equipment }) {
  if (mark === "staged") return <StatusBadge tone="gray">In the list</StatusBadge>
  if (mark === "with_member") return <StatusBadge tone="blue">With this member</StatusBadge>
  if (mark === "not_with_member") return <StatusBadge tone="gray">Not with this member</StatusBadge>
  if (mark === "return_instead") return <StatusBadge tone="amber">With this member — return?</StatusBadge>
  return <EquipmentStatusBadge status={item.status} />
}

/**
 * The item field of the station: a scanner types into it, and a person can type a name, a
 * label code or a tag and pick from the matches (arrow keys and Enter, or a tap).
 * Enter without a chosen match submits exactly what was typed, as a scanned code.
 */
export function ItemSearch({
  search,
  markFor,
  onCode,
  onPick,
  disabled,
  focus,
}: {
  search: (query: string) => CodeMatch<Equipment>[]
  markFor: (item: Equipment) => SuggestionMark
  onCode: (code: string) => void
  onPick: (item: Equipment) => void
  disabled?: boolean
  /** Put the cursor in the field (no dialog is open, nothing is syncing). */
  focus: boolean
}) {
  const inputRef = React.useRef<HTMLInputElement | null>(null)
  const [query, setQuery] = React.useState("")
  useAutoFocus(inputRef, focus)

  const deferred = React.useDeferredValue(query)
  const suggestions = React.useMemo<CodeSuggestion<Equipment>[]>(
    () =>
      search(deferred).map((match) => ({
        id: String(match.item.id),
        value: match.code,
        name: match.name,
        code: match.code,
        detail: match.item.tags.slice(0, 3).join(" · "),
        nameRanges: match.nameRanges,
        codeRanges: match.codeRanges,
        badge: <Mark mark={markFor(match.item)} item={match.item} />,
        item: match.item,
      })),
    [deferred, search, markFor]
  )

  return (
    <form
      className="flex min-w-0 flex-1 gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        const typed = query.trim()
        if (!typed) return
        setQuery("")
        onCode(typed)
      }}
    >
      <CodeCombobox
        size="lg"
        inputRef={inputRef}
        aria-label="Item code, name or tag"
        placeholder="Scan, or type a name, code or tag"
        disabled={disabled}
        value={query}
        onValueChange={setQuery}
        suggestions={suggestions}
        enterHint="adds"
        emptyText={(typed) => `No equipment matches “${typed}”.`}
        onPick={(suggestion) => {
          setQuery("")
          onPick(suggestion.item)
          inputRef.current?.focus()
        }}
      >
        <InputGroupAddon>
          <ScanLineIcon />
        </InputGroupAddon>
      </CodeCombobox>
      <Button type="submit" className="h-14 px-5 text-base">
        Add
      </Button>
    </form>
  )
}
