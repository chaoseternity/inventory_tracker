import type { ReactNode } from "react"
import Link from "next/link"
import { ChevronLeftIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/** Standard page padding and vertical rhythm. Use `width="narrow"` for forms and reading pages. */
export function Page({
  children,
  width = "full",
  className,
}: {
  children: ReactNode
  width?: "full" | "wide" | "narrow"
  className?: string
}) {
  return (
    <div
      className={cn(
        "mx-auto flex w-full flex-1 flex-col gap-6 px-4 py-4 md:py-6 lg:px-6",
        width === "wide" && "max-w-6xl",
        width === "narrow" && "max-w-3xl",
        className
      )}
    >
      {children}
    </div>
  )
}

/** Title row: what this page is, one line of context, and the page's main actions on the right. */
export function PageHeader({
  title,
  description,
  actions,
  backHref,
  backLabel,
  children,
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  backHref?: string
  backLabel?: string
  children?: ReactNode
}) {
  return (
    <div className="flex flex-col gap-3">
      {backHref ? (
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2 w-fit text-muted-foreground"
          nativeButton={false}
          render={<Link href={backHref} />}
        >
          <ChevronLeftIcon data-icon="inline-start" />
          {backLabel ?? "Back"}
        </Button>
      ) : null}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="truncate font-heading text-2xl font-semibold tracking-tight md:text-3xl">{title}</h2>
          {description ? (
            <p className="text-sm text-balance text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </div>
  )
}

/** A titled block inside a page (e.g. "History", "On loan to you"). */
export function PageSection({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={cn("flex flex-col gap-3", className)}>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <h3 className="text-sm font-medium">{title}</h3>
          {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
        </div>
        {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  )
}
