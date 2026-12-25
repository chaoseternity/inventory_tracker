"use client"

import { FileTextIcon, SparklesIcon, TriangleAlertIcon, Volume2Icon, VolumeXIcon } from "lucide-react"

import { SopMarkdown } from "@/components/workspace/sops/sop-markdown"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Item, ItemContent, ItemFooter, ItemMedia, ItemTitle } from "@/components/ui/item"
import { Spinner } from "@/components/ui/spinner"
import { initialsOf } from "@/lib/client/format"
import type { ChatMessage } from "@/lib/client/sops/chat"
import { formatTime } from "@/lib/timezone"
import type { SOPCitation } from "@/lib/types"

function AssistantAvatar() {
  return (
    <Avatar size="sm">
      <AvatarFallback>
        <SparklesIcon className="size-3.5" />
      </AvatarFallback>
    </Avatar>
  )
}

/** One turn of the conversation: a question, an answer with its sources, or a note that something went wrong. */
export function ChatMessageItem({
  message,
  userName,
  speaking,
  canReadAloud,
  onReadAloud,
  onOpenCitation,
}: {
  message: ChatMessage
  userName: string
  speaking: boolean
  canReadAloud: boolean
  onReadAloud: () => void
  onOpenCitation: (citation: SOPCitation) => void
}) {
  if (message.isError) {
    return (
      <Alert variant="destructive" role="listitem">
        <TriangleAlertIcon />
        <AlertTitle>The assistant could not answer</AlertTitle>
        <AlertDescription>{message.content}</AlertDescription>
      </Alert>
    )
  }

  const isUser = message.role === "user"
  const time = message.created_at ? formatTime(message.created_at, "") : ""

  return (
    <Item variant={isUser ? "muted" : "default"} className="items-start" role="listitem">
      <ItemMedia>
        {isUser ? (
          <Avatar size="sm">
            <AvatarFallback>{initialsOf(userName)}</AvatarFallback>
          </Avatar>
        ) : (
          <AssistantAvatar />
        )}
      </ItemMedia>
      <ItemContent className="min-w-0 gap-2">
        <ItemTitle>
          {isUser ? "You" : "Assistant"}
          {time ? <span className="font-normal text-muted-foreground">{time}</span> : null}
        </ItemTitle>
        {message.image ? (
          <Dialog>
            <DialogTrigger
              render={<Button variant="outline" className="h-auto w-fit p-1" aria-label="Open the attached picture" />}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- a data URL the person attached */}
              <img src={message.image} alt="Picture attached to the question" className="max-h-40 w-auto rounded-md object-contain" />
            </DialogTrigger>
            <DialogContent className="sm:max-w-3xl">
              <DialogHeader>
                <DialogTitle>Attached picture</DialogTitle>
                <DialogDescription>Sent with your question.</DialogDescription>
              </DialogHeader>
              {/* eslint-disable-next-line @next/next/no-img-element -- a data URL the person attached */}
              <img src={message.image} alt="Picture attached to the question" className="max-h-[70dvh] w-full rounded-md object-contain" />
            </DialogContent>
          </Dialog>
        ) : null}
        {isUser ? (
          <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">{message.content}</p>
        ) : (
          <SopMarkdown>{message.content}</SopMarkdown>
        )}
      </ItemContent>
      {!isUser && ((message.citations?.length ?? 0) > 0 || canReadAloud) ? (
        <ItemFooter className="flex-wrap items-start pl-8.5">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {message.citations && message.citations.length > 0 ? (
              <>
                <span className="text-xs text-muted-foreground">Sources</span>
                {message.citations.map((citation, index) => (
                  <Button
                    key={`${citation.document_id}-${index}`}
                    variant="outline"
                    size="xs"
                    className="max-w-48"
                    onClick={() => onOpenCitation(citation)}
                  >
                    <FileTextIcon data-icon="inline-start" />
                    <span className="truncate">{citation.document_title}</span>
                  </Button>
                ))}
              </>
            ) : null}
          </div>
          {canReadAloud ? (
            <Button variant="ghost" size="xs" aria-pressed={speaking} onClick={onReadAloud}>
              {speaking ? <VolumeXIcon data-icon="inline-start" /> : <Volume2Icon data-icon="inline-start" />}
              {speaking ? "Stop reading" : "Read aloud"}
            </Button>
          ) : null}
        </ItemFooter>
      ) : null}
    </Item>
  )
}

export function ChatPendingItem() {
  return (
    <Item className="items-center" role="listitem" aria-live="polite">
      <ItemMedia>
        <AssistantAvatar />
      </ItemMedia>
      <ItemContent>
        <span className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner />
          Checking the SOPs, the inventory and general knowledge…
        </span>
      </ItemContent>
    </Item>
  )
}
