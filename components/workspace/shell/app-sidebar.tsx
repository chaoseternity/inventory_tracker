"use client"

import * as React from "react"
import Link from "next/link"
import { PackageIcon } from "lucide-react"

import { NavMain } from "@/components/workspace/shell/nav-main"
import { NavUser, type ShellUser } from "@/components/workspace/shell/nav-user"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar"
import { HOME_PATH, navGroupsFor } from "@/lib/client/nav"

export function AppSidebar({
  user,
  ...props
}: React.ComponentProps<typeof Sidebar> & { user: ShellUser }) {
  const groups = React.useMemo(() => navGroupsFor(user.role), [user.role])
  return (
    <Sidebar collapsible="icon" {...props}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size="lg"
              tooltip="Inventory Tracker"
              render={<Link href={HOME_PATH} />}
            >
              <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <PackageIcon className="size-4" />
              </div>
              <div className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-medium">Inventory Tracker</span>
                <span className="truncate text-xs text-muted-foreground">
                  Equipment &amp; events
                </span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <NavMain groups={groups} />
      </SidebarContent>
      <SidebarFooter>
        <NavUser user={user} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
