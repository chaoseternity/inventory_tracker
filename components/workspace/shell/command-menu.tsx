"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import useSWR from "swr"

import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command"
import { fetcher } from "@/lib/client/api"
import { navGroupsFor } from "@/lib/client/nav"
import { equipmentLabelCode } from "@/lib/equipment-code"
import type { Equipment, Role } from "@/lib/types"

const OPEN_EVENT = "workspace:open-command-menu"

/** Opens the command palette from anywhere (sidebar search, header button). */
export function openCommandMenu() {
  window.dispatchEvent(new Event(OPEN_EVENT))
}

export function CommandMenu({ role }: { role: Role }) {
  const router = useRouter()
  const [open, setOpen] = React.useState(false)

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        setOpen((value) => !value)
      }
    }
    const onOpen = () => setOpen(true)
    window.addEventListener("keydown", onKey)
    window.addEventListener(OPEN_EVENT, onOpen)
    return () => {
      window.removeEventListener("keydown", onKey)
      window.removeEventListener(OPEN_EVENT, onOpen)
    }
  }, [])

  // The catalogue is only fetched once the palette has been opened.
  const { data: equipment } = useSWR<Equipment[]>(open ? "/api/equipment" : null, fetcher, {
    revalidateOnFocus: false,
  })

  const go = (href: string) => {
    setOpen(false)
    router.push(href)
  }

  const pages = navGroupsFor(role, { includeHidden: true }).flatMap((group) => group.items)

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title="Search"
      description="Jump to a page or find a piece of equipment"
    >
      <Command>
        <CommandInput placeholder="Search pages and equipment…" />
        <CommandList>
          <CommandEmpty>Nothing matches that.</CommandEmpty>
          <CommandGroup heading="Go to">
            {pages.map((item) => (
              <CommandItem
                key={item.href}
                value={`${item.title} ${item.keywords?.join(" ") ?? ""}`}
                onSelect={() => go(item.href)}
              >
                <item.icon />
                <span>{item.title}</span>
                <span className="ml-auto hidden truncate text-xs text-muted-foreground sm:inline">
                  {item.summary}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
          {equipment && equipment.length > 0 ? (
            <CommandGroup heading="Equipment">
              {equipment.map((item) => (
                <CommandItem
                  key={item.id}
                  value={`${item.name} ${item.serial_number ?? ""} ${equipmentLabelCode(item)} ${item.tags.join(" ")}`}
                  onSelect={() => go(`/inventory/${item.id}`)}
                >
                  <span className="truncate">{item.name}</span>
                  <CommandShortcut>{equipmentLabelCode(item)}</CommandShortcut>
                </CommandItem>
              ))}
            </CommandGroup>
          ) : null}
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
