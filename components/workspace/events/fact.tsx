import type { ReactNode } from "react"

/** One labelled fact in an event's summary ("When", "Where", "Photo ICs" …). */
export function Fact({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={["flex min-w-0 flex-col gap-1.5", className].filter(Boolean).join(" ")}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-2 text-sm">{children}</dd>
    </div>
  )
}
