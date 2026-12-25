"use client"

import * as React from "react"
import { Autocomplete } from "@base-ui/react/autocomplete"

import { ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from "@/components/ui/combobox"
import { Kbd } from "@/components/ui/kbd"
import { splitByRanges, type MatchRange } from "@/lib/client/codes/search"
import type { SeriesSuggestion } from "@/lib/client/codes/series"
import { cn } from "@/lib/utils"

export interface CodeSuggestion<T = unknown> {
  id: string
  /** What goes into the field when this row is chosen (unless `onPick` does something else). */
  value: string
  /** Main line: an item or member name, or a sentence ("Next free code"). */
  name: string
  /** The code, shown in a fixed-width face. */
  code?: string
  /** A few more words after the code. */
  detail?: string
  nameRanges?: readonly MatchRange[]
  codeRanges?: readonly MatchRange[]
  badge?: React.ReactNode
  item: T
}

/** Rows offering the next free code of each numbered series (lib/client/codes/series.ts). */
export function nextCodeRows(series: readonly SeriesSuggestion[]): CodeSuggestion<SeriesSuggestion>[] {
  return series.map((entry) => ({
    id: entry.prefix.toLowerCase(),
    value: entry.code,
    name: "Next free code",
    code: entry.code,
    detail: `after ${entry.after}`,
    item: entry,
  }))
}

function Marked({ text, ranges }: { text: string; ranges?: readonly MatchRange[] }) {
  if (!ranges || ranges.length === 0) return <>{text}</>
  return (
    <>
      {splitByRanges(text, ranges).map((part, index) =>
        part.match ? (
          <span key={index} className="font-semibold text-foreground underline underline-offset-2">
            {part.text}
          </span>
        ) : (
          <React.Fragment key={index}>{part.text}</React.Fragment>
        )
      )}
    </>
  )
}

/**
 * A code field with suggestions: the installed shadcn combobox parts on Base UI's
 * "autocomplete" root (the free-text mode of the same component).
 *
 * It stays a plain text field for a USB or Bluetooth scanner. Nothing is highlighted until an
 * arrow key is pressed (hovering does not count), so the Enter a scanner sends is never taken
 * by a suggestion: it submits the form the field is in with exactly what was typed. A
 * suggestion is chosen only with the arrow keys and Enter, or with a click or tap.
 */
export function CodeCombobox<T>({
  value,
  onValueChange,
  suggestions,
  onPick,
  size = "default",
  mono = false,
  openOnFocus = false,
  enterHint,
  emptyText,
  children,
  className,
  inputRef,
  invalid,
  ...inputProps
}: {
  value: string
  onValueChange: (value: string) => void
  suggestions: CodeSuggestion<T>[]
  /** Called when a row is chosen. Without it, the row's `value` is put in the field. */
  onPick?: (suggestion: CodeSuggestion<T>) => void
  /** "lg" is the kiosk: a tall field and rows big enough for a finger. */
  size?: "default" | "lg"
  /** Show what is typed in a fixed-width face (pure code fields). */
  mono?: boolean
  /** Offer suggestions as soon as the field is clicked, before anything is typed. */
  openOnFocus?: boolean
  /** What Enter does with the typed text, e.g. "look up": shown under the list. Leave out to show no hint. */
  enterHint?: string
  /** Shown when nothing matches. Without it the list simply stays closed when there is nothing to offer. */
  emptyText?: (typed: string) => React.ReactNode
  /** Input-group addons: an icon in front, a button at the end. */
  children?: React.ReactNode
  className?: string
  inputRef?: React.Ref<HTMLInputElement>
  invalid?: boolean
} & Omit<React.ComponentProps<"input">, "value" | "onChange" | "size" | "children" | "className" | "ref">) {
  const anchorRef = React.useRef<HTMLDivElement | null>(null)
  const [open, setOpen] = React.useState(false)
  const typed = value.trim()
  const lg = size === "lg"

  return (
    <Autocomplete.Root
      items={suggestions}
      // The list arrives already matched and ranked (lib/client/codes/search.ts).
      mode="none"
      value={value}
      onValueChange={(next, details) => {
        // A chosen row is handled by the row's own click below.
        if (details.reason === "item-press") return
        onValueChange(next)
      }}
      itemToStringValue={(suggestion: CodeSuggestion<T>) => suggestion.value}
      highlightItemOnHover={false}
      openOnInputClick={openOnFocus}
      open={open && (suggestions.length > 0 || (!!emptyText && typed.length > 0))}
      onOpenChange={setOpen}
    >
      <div ref={anchorRef} className={cn("min-w-0 flex-1", className)}>
        <ComboboxInput
          ref={inputRef}
          showTrigger={false}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={invalid || undefined}
          className={cn("w-full", lg && "h-14 [&_input]:text-lg", !lg && "h-9", mono && "[&_input]:font-mono")}
          {...inputProps}
        >
          {children}
        </ComboboxInput>
      </div>
      <ComboboxContent anchor={anchorRef}>
        {emptyText && typed ? <ComboboxEmpty>{emptyText(typed)}</ComboboxEmpty> : null}
        <ComboboxList>
          {(suggestion: CodeSuggestion<T>) => (
            <ComboboxItem
              key={suggestion.id}
              value={suggestion}
              className={cn("cursor-pointer hover:bg-accent hover:text-accent-foreground", lg && "min-h-12 py-2 text-base")}
              onClick={() => (onPick ? onPick(suggestion) : onValueChange(suggestion.value))}
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate">
                  <Marked text={suggestion.name} ranges={suggestion.nameRanges} />
                </span>
                {suggestion.code || suggestion.detail ? (
                  <span className="truncate text-xs text-muted-foreground">
                    {suggestion.code ? (
                      <span className="font-mono">
                        <Marked text={suggestion.code} ranges={suggestion.codeRanges} />
                      </span>
                    ) : null}
                    {suggestion.code && suggestion.detail ? " · " : ""}
                    {suggestion.detail}
                  </span>
                ) : null}
              </span>
              {suggestion.badge}
            </ComboboxItem>
          )}
        </ComboboxList>
        {enterHint && typed ? (
          <p className="flex flex-wrap items-center gap-1 border-t px-2 py-1.5 text-xs text-muted-foreground">
            <Kbd>Enter</Kbd> {enterHint} “<span className="max-w-40 truncate font-mono">{typed}</span>” as typed
            <span className="ml-auto hidden items-center gap-1 sm:flex">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> to choose
            </span>
          </p>
        ) : null}
      </ComboboxContent>
    </Autocomplete.Root>
  )
}
