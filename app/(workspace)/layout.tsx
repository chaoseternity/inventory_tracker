import type { CSSProperties, ReactNode } from "react"
import { redirect } from "next/navigation"

import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { AppSidebar } from "@/components/workspace/shell/app-sidebar"
import { CommandMenu } from "@/components/workspace/shell/command-menu"
import { SiteHeader } from "@/components/workspace/shell/site-header"
import { auth } from "@/lib/auth"

/**
 * Shell of the new UI: the shadcn "sidebar" and "dashboard" blocks wired to the app's
 * navigation (lib/client/nav.ts). Every page under app/(workspace) renders inside it.
 */
export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  const session = await auth()
  if (!session) redirect("/signin")

  const user = {
    id: String(session.user.id ?? ""),
    name: session.user.name ?? "",
    email: session.user.email ?? "",
    image: session.user.image ?? null,
    role: session.user.role,
  }

  return (
    <TooltipProvider>
      <SidebarProvider
        style={
          {
            "--sidebar-width": "calc(var(--spacing) * 60)",
            "--header-height": "calc(var(--spacing) * 12)",
          } as CSSProperties
        }
      >
        <AppSidebar variant="inset" user={user} />
        <SidebarInset>
          <SiteHeader />
          <div className="@container/main flex min-w-0 flex-1 flex-col">{children}</div>
        </SidebarInset>
        <CommandMenu role={user.role} />
        <Toaster position="bottom-right" richColors closeButton />
      </SidebarProvider>
    </TooltipProvider>
  )
}
