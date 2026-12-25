"use client"

import { usePathname } from "next/navigation"
import { SearchIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { Separator } from "@/components/ui/separator"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { openCommandMenu } from "@/components/workspace/shell/command-menu"
import { findNavItem } from "@/lib/client/nav"

export function SiteHeader() {
  const pathname = usePathname()
  const item = findNavItem(pathname)
  return (
    <header className="flex h-(--header-height) shrink-0 items-center gap-2 border-b transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-(--header-height)">
      <div className="flex w-full items-center gap-1 px-4 lg:gap-2 lg:px-6">
        <SidebarTrigger className="-ml-1" />
        <Separator orientation="vertical" className="mx-2 h-4 data-vertical:self-auto" />
        <h1 className="truncate text-base font-medium">{item?.title ?? "Inventory Tracker"}</h1>
        {item?.preview ? <Badge variant="outline">Preview</Badge> : null}
        <div className="ml-auto flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => openCommandMenu()}>
            <SearchIcon data-icon="inline-start" />
            <span className="hidden sm:inline">Search</span>
            <Kbd className="hidden sm:inline-flex">⌘K</Kbd>
          </Button>
        </div>
      </div>
    </header>
  )
}
