"use client"

import * as React from "react"
import Link from "next/link"
import useSWR from "swr"
import { MailIcon } from "lucide-react"
import { toast } from "sonner"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { StatusBadge } from "@/components/workspace/status"
import { errorMessage, fetcher } from "@/lib/client/api"
import { EVENT_SECTIONS, eventHref, eventKey, resendInvitation, SECTION_LABELS } from "@/lib/client/profile/event-peek"
import { eventStatusTone, rsvpOf } from "@/lib/client/profile/profile"
import { formatDateTime } from "@/lib/timezone"
import type { AppEvent, EventMember, EventSection } from "@/lib/types"

function Person({ member, linked }: { member: Pick<EventMember, "id" | "name">; linked: boolean }) {
  // Only admins can open other people's profiles, so only they get a link.
  if (!linked) return <span className="truncate">{member.name}</span>
  return (
    <Button
      variant="link"
      className="h-auto min-w-0 shrink justify-start p-0"
      nativeButton={false} render={<Link href={`/profile?id=${member.id}`} />}
    >
      <span className="truncate">{member.name}</span>
    </Button>
  )
}

function People({ members, linked }: { members: EventMember[]; linked: boolean }) {
  if (members.length === 0) return <span className="text-muted-foreground">None assigned</span>
  return (
    <span className="flex min-w-0 flex-wrap gap-x-3 gap-y-1">
      {members.map((member) => (
        <Person key={member.id} member={member} linked={linked} />
      ))}
    </span>
  )
}

/** A quick look at one event from a person's profile: when, where, who is in charge, gear and crew. */
export function EventPeekSheet({
  open,
  eventId,
  fallbackTitle,
  linkPeople,
  onClose,
}: {
  open: boolean
  /** Stays set while the sheet closes, so its content does not change mid-animation. */
  eventId: number | null
  fallbackTitle?: string
  /** Show names as links to their profiles (admins only). */
  linkPeople: boolean
  onClose: () => void
}) {
  const { data: event, error, isLoading } = useSWR<AppEvent>(eventKey(eventId), fetcher, { revalidateOnFocus: false })
  const [resending, setResending] = React.useState<string | null>(null)

  const resend = async (section: EventSection, userId: number) => {
    if (!eventId) return
    setResending(`${section}-${userId}`)
    try {
      const outcome = await resendInvitation(eventId, section, userId)
      if (outcome.ok) toast.success(outcome.message)
      else toast.error(outcome.message)
    } catch (cause) {
      toast.error(errorMessage(cause, "Failed to resend invitation email"))
    } finally {
      setResending(null)
    }
  }

  return (
    <Sheet open={open && eventId !== null} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader className="pr-12">
          <SheetTitle>{event?.name ?? fallbackTitle ?? "Event"}</SheetTitle>
          <SheetDescription>
            {event ? `${formatDateTime(event.start_time)} – ${formatDateTime(event.end_time)}` : "Event details"}
          </SheetDescription>
          {eventId !== null ? (
            <div>
              <Button variant="outline" size="sm" nativeButton={false} render={<Link href={eventHref(eventId)} />}>
                Open event page
              </Button>
            </div>
          ) : null}
        </SheetHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 pb-6">
          {isLoading ? (
            <div className="flex flex-col gap-3" aria-busy="true">
              <Skeleton className="h-5 w-24" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-24 w-full" />
            </div>
          ) : error || !event ? (
            <Alert variant="destructive">
              <AlertTitle>Could not load this event</AlertTitle>
              <AlertDescription>{error ? errorMessage(error, "Failed to load event details.") : "Event not found."}</AlertDescription>
            </Alert>
          ) : (
            <>
              <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-2 text-sm">
                <dt className="text-muted-foreground">Status</dt>
                <dd>
                  <StatusBadge tone={eventStatusTone(event.status)}>{event.status}</StatusBadge>
                </dd>
                <dt className="text-muted-foreground">Location</dt>
                <dd>{event.location}</dd>
                <dt className="text-muted-foreground">When</dt>
                <dd>
                  {formatDateTime(event.start_time)} – {formatDateTime(event.end_time)}
                </dd>
                {event.has_rehearsal ? (
                  <>
                    <dt className="text-muted-foreground">Rehearsal</dt>
                    <dd>
                      {formatDateTime(event.rehearsal_start_time)} – {formatDateTime(event.rehearsal_end_time)}
                    </dd>
                  </>
                ) : null}
                {event.description ? (
                  <>
                    <dt className="text-muted-foreground">About</dt>
                    <dd className="whitespace-pre-wrap">{event.description}</dd>
                  </>
                ) : null}
              </dl>

              <Separator />

              <section className="flex flex-col gap-2 text-sm">
                <h4 className="font-medium">In charge</h4>
                <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-2">
                  <dt className="text-muted-foreground">Overall (OIC)</dt>
                  <dd className="min-w-0">
                    <People members={event.oics} linked={linkPeople} />
                  </dd>
                  {EVENT_SECTIONS.map((section) => (
                    <React.Fragment key={section}>
                      <dt className="text-muted-foreground">{SECTION_LABELS[section]} IC</dt>
                      <dd className="min-w-0">
                        <People members={event.section_ics[section]} linked={linkPeople} />
                      </dd>
                    </React.Fragment>
                  ))}
                </dl>
              </section>

              {EVENT_SECTIONS.map((section) => {
                const equipment = event.section_equipment[section]
                const crew = event.section_deployments[section]
                return (
                  <React.Fragment key={section}>
                    <Separator />
                    <section className="flex flex-col gap-3 text-sm">
                      <h4 className="font-medium">{SECTION_LABELS[section]} section</h4>
                      <div className="flex flex-col gap-1.5">
                        <p className="text-muted-foreground">Equipment ({equipment.length})</p>
                        {equipment.length === 0 ? (
                          <p className="text-muted-foreground">No equipment assigned</p>
                        ) : (
                          <ul className="flex flex-col gap-1">
                            {equipment.map((item) => (
                              <li key={item.id} className="flex items-baseline justify-between gap-3">
                                <span className="truncate">{item.name}</span>
                                {item.serial_number ? (
                                  <span className="shrink-0 font-mono text-xs text-muted-foreground">{item.serial_number}</span>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <p className="text-muted-foreground">Crew ({crew.length})</p>
                        {crew.length === 0 ? (
                          <p className="text-muted-foreground">No members deployed</p>
                        ) : (
                          <ul className="flex flex-col gap-1">
                            {crew.map((member) => {
                              const rsvp = rsvpOf(member.response_status ?? null)
                              const busy = resending === `${section}-${member.id}`
                              return (
                                <li key={member.id} className="flex items-center justify-between gap-2">
                                  <span className="flex min-w-0 items-center">
                                    <Person member={member} linked={linkPeople} />
                                  </span>
                                  <span className="flex shrink-0 items-center gap-1">
                                    <StatusBadge tone={rsvp.tone}>{rsvp.label}</StatusBadge>
                                    <Tooltip>
                                      <TooltipTrigger
                                        render={
                                          <Button
                                            variant="ghost"
                                            size="icon-sm"
                                            disabled={busy}
                                            aria-label={`Resend the availability invitation to ${member.name}`}
                                            onClick={() => void resend(section, member.id)}
                                          />
                                        }
                                      >
                                        {busy ? <Spinner /> : <MailIcon />}
                                      </TooltipTrigger>
                                      <TooltipContent>Resend availability invitation email</TooltipContent>
                                    </Tooltip>
                                  </span>
                                </li>
                              )
                            })}
                          </ul>
                        )}
                      </div>
                    </section>
                  </React.Fragment>
                )
              })}
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
