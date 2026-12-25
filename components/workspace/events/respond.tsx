"use client"

import * as React from "react"
import useSWR from "swr"
import {
  CalendarIcon,
  CameraIcon,
  CheckIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleXIcon,
  ClockIcon,
  LinkIcon,
  MapPinIcon,
  MicIcon,
  VideoIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Field, FieldDescription, FieldLegend, FieldSet } from "@/components/ui/field"
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { StatusBadge } from "@/components/workspace/status"
import { ApiError, errorMessage } from "@/lib/client/api"
import {
  answerInvitation,
  autoAnswerFor,
  failureKind,
  isClosed,
  loadInvitation,
  showsRehearsal,
  withAnswer,
  type Invitation,
  type InvitationAnswer,
} from "@/lib/client/events/rsvp"
import { RESPONSE_TONE, SECTION_TEAM_LABELS, formatEventRange } from "@/lib/client/events/schedule"
import { initialsOf } from "@/lib/client/format"
import type { DeploymentResponseStatus, EventSection } from "@/lib/types"

const SECTION_ICONS: Record<EventSection, LucideIcon> = { photo: CameraIcon, video: VideoIcon, av: MicIcon }

const ANSWER_LABELS: Record<DeploymentResponseStatus, string> = {
  confirmed: "You are confirmed",
  declined: "You said you are not free",
  pending: "Waiting for your answer",
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-4 px-4 py-8">
      <header className="flex flex-col gap-1 text-center">
        <p className="text-sm text-muted-foreground">Inventory Tracker · production crew</p>
        <h1 className="text-xl font-semibold tracking-tight text-balance">Are you free for this event?</h1>
      </header>
      {children}
    </main>
  )
}

/**
 * The page an invited member opens from their email. No sign-in: the token in the address is
 * the credential. They see the event and say whether they are free; they can change their
 * answer until the event ends.
 */
export function RespondToInvitation({ token, action }: { token: string; action: string | null }) {
  const { data, error, isLoading, isValidating, mutate } = useSWR<Invitation>(
    ["invitation", token],
    () => loadInvitation(token),
    { revalidateOnFocus: false, revalidateOnReconnect: false, shouldRetryOnError: false }
  )
  const [sending, setSending] = React.useState<InvitationAnswer | null>(null)
  const [submitError, setSubmitError] = React.useState<string | null>(null)
  /** Set when the server says the link itself is no good (it was removed meanwhile). */
  const [deadLink, setDeadLink] = React.useState<string | null>(null)
  const [endedMeanwhile, setEndedMeanwhile] = React.useState(false)

  const answer = React.useCallback(
    async (status: InvitationAnswer) => {
      setSending(status)
      setSubmitError(null)
      try {
        await answerInvitation(token, status)
        await mutate((current) => (current ? withAnswer(current, status, new Date()) : current), {
          revalidate: false,
        })
      } catch (cause) {
        if (failureKind(cause) === "link") setDeadLink(errorMessage(cause))
        else {
          if (cause instanceof ApiError && cause.status === 410) setEndedMeanwhile(true)
          setSubmitError(errorMessage(cause))
        }
      } finally {
        setSending(null)
      }
    },
    [token, mutate]
  )

  // The buttons in the email open this page with ?action=confirm|decline; that answer is sent
  // once, and only for an invitation that is still unanswered and still open.
  const autoAnswered = React.useRef(false)
  React.useEffect(() => {
    if (!data || autoAnswered.current) return
    autoAnswered.current = true
    const auto = autoAnswerFor(action, data)
    if (auto) void answer(auto)
  }, [data, action, answer])

  if (isLoading) {
    return (
      <Frame>
        <Card aria-busy="true">
          <CardHeader>
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-6 w-56" />
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
            <span className="sr-only" role="status">
              Loading your invitation…
            </span>
          </CardContent>
        </Card>
      </Frame>
    )
  }

  if (deadLink || error || !data) {
    // A bad link cannot be fixed by trying again; anything else (offline, busy server) can.
    const temporary = !deadLink && !!error && failureKind(error) === "temporary"
    return (
      <Frame>
        <Card>
          <CardContent>
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">{temporary ? <CircleAlertIcon /> : <LinkIcon />}</EmptyMedia>
                <EmptyTitle>
                  {temporary ? "Your invitation could not be loaded" : "This invitation link does not work"}
                </EmptyTitle>
                <EmptyDescription role="alert">
                  {deadLink ?? (error ? errorMessage(error) : "This invitation link is invalid or has expired.")}
                </EmptyDescription>
                {temporary ? null : (
                  <EmptyDescription>
                    Ask your section&apos;s in-charge to send you the invitation again.
                  </EmptyDescription>
                )}
              </EmptyHeader>
              {temporary ? (
                <EmptyContent>
                  <Button size="lg" onClick={() => void mutate()} disabled={isValidating}>
                    {isValidating ? <Spinner data-icon="inline-start" /> : null}
                    Try again
                  </Button>
                </EmptyContent>
              ) : null}
            </Empty>
          </CardContent>
        </Card>
      </Frame>
    )
  }

  const status = data.responseStatus
  const closed = isClosed(data) || endedMeanwhile
  const SectionIcon = SECTION_ICONS[data.section] ?? CameraIcon
  const options: Array<{ value: InvitationAnswer; label: string; hint: string; icon: LucideIcon }> = [
    { value: "confirmed", label: "I am free", hint: "Confirm that you can crew this event", icon: CheckIcon },
    { value: "declined", label: "Not free", hint: "Decline this event", icon: XIcon },
  ]

  return (
    <Frame>
      <div aria-live="polite" className="flex flex-col gap-4 empty:hidden">
        {status === "confirmed" ? (
          <Alert>
            <CircleCheckIcon />
            <AlertTitle>You are confirmed</AlertTitle>
            <AlertDescription>
              Thank you, {data.userName}. Your section&apos;s in-charge can see that you are free.
            </AlertDescription>
          </Alert>
        ) : null}
        {status === "declined" ? (
          <Alert>
            <CircleXIcon />
            <AlertTitle>Marked as not available</AlertTitle>
            <AlertDescription>
              You have declined this event.
              {closed ? "" : " You can change your answer below if your availability changes."}
            </AlertDescription>
          </Alert>
        ) : null}
        {submitError ? (
          <Alert variant="destructive">
            <CircleAlertIcon />
            <AlertTitle>Your answer was not saved</AlertTitle>
            <AlertDescription>{submitError}</AlertDescription>
          </Alert>
        ) : null}
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge variant="secondary">
              <SectionIcon data-icon="inline-start" />
              {SECTION_TEAM_LABELS[data.section] ?? SECTION_TEAM_LABELS.photo}
            </Badge>
            <StatusBadge tone={RESPONSE_TONE[status]}>{ANSWER_LABELS[status]}</StatusBadge>
          </div>
          <CardTitle className="text-lg text-balance">{data.eventName}</CardTitle>
          {data.eventDescription ? <CardDescription>{data.eventDescription}</CardDescription> : null}
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <ItemGroup>
            <Item variant="muted" size="sm">
              <ItemMedia>
                <Avatar>
                  <AvatarFallback>{initialsOf(data.userName)}</AvatarFallback>
                </Avatar>
              </ItemMedia>
              <ItemContent>
                <ItemDescription>Crew member</ItemDescription>
                <ItemTitle>{data.userName}</ItemTitle>
              </ItemContent>
            </Item>
            <Item size="xs">
              <ItemMedia variant="icon">
                <CalendarIcon />
              </ItemMedia>
              <ItemContent>
                <ItemTitle>Event schedule</ItemTitle>
                <ItemDescription className="line-clamp-none">
                  {formatEventRange(data.startTime, data.endTime, { long: true })}
                </ItemDescription>
              </ItemContent>
            </Item>
            <Item size="xs">
              <ItemMedia variant="icon">
                <MapPinIcon />
              </ItemMedia>
              <ItemContent>
                <ItemTitle>Location</ItemTitle>
                <ItemDescription className="line-clamp-none">{data.location}</ItemDescription>
              </ItemContent>
            </Item>
            {showsRehearsal(data) ? (
              <Item size="xs">
                <ItemMedia variant="icon">
                  <ClockIcon />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>
                    Rehearsal session
                    {data.attendingRehearsal ? <Badge variant="outline">Required</Badge> : null}
                  </ItemTitle>
                  <ItemDescription className="line-clamp-none">
                    {formatEventRange(data.rehearsalStartTime, data.rehearsalEndTime, { long: true })}
                  </ItemDescription>
                </ItemContent>
              </Item>
            ) : null}
          </ItemGroup>

          <Separator />

          <FieldSet disabled={closed}>
            <FieldLegend variant="label">Select your availability</FieldLegend>
            {closed ? (
              <FieldDescription>This event has ended, so responses are closed.</FieldDescription>
            ) : null}
            <Field>
              {options.map((option) => {
                const selected = status === option.value
                return (
                  <Button
                    key={option.value}
                    type="button"
                    size="lg"
                    variant={selected ? "default" : "outline"}
                    className="h-auto min-h-14 justify-start gap-3 px-4 py-3 text-left whitespace-normal"
                    aria-pressed={selected}
                    disabled={closed || sending !== null}
                    onClick={() => void answer(option.value)}
                  >
                    {sending === option.value ? <Spinner /> : <option.icon />}
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-base font-medium">{option.label}</span>
                      <span className="text-xs font-normal opacity-80">
                        {sending === option.value ? "Saving your answer…" : option.hint}
                      </span>
                    </span>
                    {selected ? <span className="text-xs font-normal">Selected</span> : null}
                  </Button>
                )
              })}
            </Field>
          </FieldSet>
        </CardContent>
        <CardFooter>
          <p className="text-xs text-muted-foreground">
            This link is personal to you. Your answer is saved as soon as you tap it.
          </p>
        </CardFooter>
      </Card>
    </Frame>
  )
}
