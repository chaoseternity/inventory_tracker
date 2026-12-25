"use client"

import * as React from "react"
import Link from "next/link"
import {
  ImagePlusIcon,
  InfoIcon,
  LightbulbIcon,
  MicIcon,
  MicOffIcon,
  RotateCcwIcon,
  SendIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react"

import { ConfirmDialog } from "@/components/workspace/confirm-dialog"
import { ChatMessageItem, ChatPendingItem } from "@/components/workspace/sops/chat-message"
import { CitationSheet } from "@/components/workspace/sops/citation-sheet"
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { FieldError } from "@/components/ui/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupText,
  InputGroupTextarea,
} from "@/components/ui/input-group"
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { pluralize } from "@/lib/client/format"
import { countMessages, MAX_MESSAGE_CHARS, SUGGESTED_QUESTIONS, tooLongMessage } from "@/lib/client/sops/chat"
import { imageFromClipboard } from "@/lib/client/sops/chat-image"
import { useSopChat } from "@/lib/client/sops/use-chat"
import { useReadAloud, useVoiceInput } from "@/lib/client/sops/use-speech"
import type { SOPCitation, SOPDocument } from "@/lib/types"
import { cn } from "@/lib/utils"

export function AskPanel({
  userName,
  documents,
  isAdmin,
  className,
}: {
  userName: string
  documents: SOPDocument[]
  isAdmin: boolean
  className?: string
}) {
  const chat = useSopChat()
  const { state } = chat
  const voice = useVoiceInput(chat.setDraft)
  const readAloud = useReadAloud()
  const [confirmClear, setConfirmClear] = React.useState(false)
  const [citation, setCitation] = React.useState<SOPCitation | null>(null)
  const [citationOpen, setCitationOpen] = React.useState(false)
  const threadRef = React.useRef<HTMLDivElement>(null)
  const imageInputRef = React.useRef<HTMLInputElement>(null)

  const off = state.allowance?.off ?? false
  const busy = state.pending || off
  // A natively disabled button inside an InputGroup dims the whole group, so the buttons in the
  // box are marked aria-disabled instead (Base UI still blocks the click).
  const soft = { focusableWhenDisabled: true, className: "aria-disabled:opacity-50" } as const
  const length = state.draft.trim().length
  const tooLong = length > MAX_MESSAGE_CHARS
  const canSend = !busy && !tooLong && (length > 0 || state.image !== null)
  const count = countMessages(state.messages)
  const firstName = userName.trim().split(/\s+/)[0] || "there"

  // Keep the newest message in view without moving the page itself.
  React.useEffect(() => {
    if (state.messages.length === 0 && !state.pending) return
    const viewport = threadRef.current?.closest<HTMLElement>("[data-slot=scroll-area-viewport]")
    if (viewport) viewport.scrollTop = viewport.scrollHeight
  }, [state.messages.length, state.pending])

  const send = (text?: string) => {
    voice.stop()
    void chat.send(text)
  }

  const openCitation = (next: SOPCitation) => {
    setCitation(next)
    setCitationOpen(true)
  }

  return (
    <Card className={cn("gap-0 py-0", className)}>
      <CardHeader className="border-b py-3">
        <CardTitle>Ask the assistant</CardTitle>
        <CardDescription>
          Answers from the club&apos;s SOPs and the live inventory, with sources. Powered by Google Gemini.
          {count > 0 ? ` ${pluralize(count, "message")} in this chat.` : ""}
        </CardDescription>
        {state.messages.length > 0 ? (
          <CardAction>
            <Button variant="ghost" size="sm" onClick={() => setConfirmClear(true)}>
              <RotateCcwIcon data-icon="inline-start" />
              New chat
            </Button>
          </CardAction>
        ) : null}
      </CardHeader>

      <ScrollArea className="min-h-0 flex-1">
        <div ref={threadRef} className="flex flex-col gap-3 p-3">
          {documents.length === 0 ? (
            <Alert>
              <InfoIcon />
              <AlertTitle>No SOP documents yet</AlertTitle>
              <AlertDescription>
                Until documents are added, the assistant can only answer from the inventory and general knowledge.
                {isAdmin ? (
                  <>
                    {" "}
                    <Link href="/sops/new">Add a document</Link>
                  </>
                ) : null}
              </AlertDescription>
            </Alert>
          ) : null}

          {state.messages.length === 0 && !state.pending ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <SparklesIcon />
                </EmptyMedia>
                <EmptyTitle>Hello {firstName}, what do you need to know?</EmptyTitle>
                <EmptyDescription>
                  Ask about a procedure, a piece of gear or where something is kept. Answers come from the official
                  SOPs first, then the live inventory; anything from general knowledge is marked as such.
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                {SUGGESTED_QUESTIONS.map((question) => (
                  <Button
                    key={question}
                    variant="outline"
                    className="h-auto w-full justify-start py-1.5 text-left text-wrap whitespace-normal"
                    disabled={busy}
                    onClick={() => send(question)}
                  >
                    {question}
                  </Button>
                ))}
              </EmptyContent>
            </Empty>
          ) : (
            <ItemGroup className="gap-3">
              {state.messages.map((message) => (
                <ChatMessageItem
                  key={message.id}
                  message={message}
                  userName={userName}
                  speaking={readAloud.speakingId === message.id}
                  canReadAloud={readAloud.supported}
                  onReadAloud={() => readAloud.toggle(message.id, message.content)}
                  onOpenCitation={openCitation}
                />
              ))}
              {state.pending ? <ChatPendingItem /> : null}
            </ItemGroup>
          )}
        </div>
      </ScrollArea>

      <div className="flex flex-col gap-2 border-t p-3">
        {state.allowance ? (
          <Alert>
            <InfoIcon />
            <AlertTitle>{off ? "The assistant is turned off for your account" : "No questions left for today"}</AlertTitle>
            <AlertDescription>
              {state.allowance.message}
              {!off && state.draft ? " Your question is still in the box." : ""}
            </AlertDescription>
          </Alert>
        ) : null}

        {voice.listening ? (
          <Alert>
            <MicIcon />
            <AlertTitle>Listening</AlertTitle>
            <AlertDescription>Speak your question now.</AlertDescription>
            <AlertAction>
              <Button variant="outline" size="xs" onClick={voice.stop}>
                Done
              </Button>
            </AlertAction>
          </Alert>
        ) : null}

        {voice.error ? (
          <Alert>
            <MicOffIcon />
            <AlertTitle>Voice input</AlertTitle>
            <AlertDescription>{voice.error}</AlertDescription>
            <AlertAction>
              <Button variant="ghost" size="icon-xs" aria-label="Dismiss" onClick={voice.dismissError}>
                <XIcon />
              </Button>
            </AlertAction>
          </Alert>
        ) : null}

        {state.image ? (
          <Item variant="outline" size="xs">
            <ItemMedia variant="image">
              {/* eslint-disable-next-line @next/next/no-img-element -- a data URL the person attached */}
              <img src={state.image.dataUrl} alt="" />
            </ItemMedia>
            <ItemContent className="min-w-0">
              <ItemTitle className="w-full">
                <span className="truncate">{state.image.name}</span>
              </ItemTitle>
              <ItemDescription>Will be sent with your question</ItemDescription>
            </ItemContent>
            <ItemActions>
              <Button variant="ghost" size="icon-sm" aria-label="Remove the picture" onClick={chat.removeImage}>
                <XIcon />
              </Button>
            </ItemActions>
          </Item>
        ) : null}

        <InputGroup>
          <InputGroupTextarea
            aria-label="Your question"
            aria-invalid={tooLong || undefined}
            placeholder="Ask about a procedure, gear or where something is kept"
            className="max-h-40 min-h-10"
            rows={1}
            value={state.draft}
            disabled={off}
            onChange={(event) => chat.setDraft(event.target.value)}
            onPaste={(event) => {
              const file = imageFromClipboard(event.clipboardData?.items)
              if (file) {
                event.preventDefault()
                void chat.attachImage(file)
              }
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                if (canSend) send()
              }
            }}
          />
          <InputGroupAddon align="block-end">
            <Tooltip>
              <TooltipTrigger
                render={
                  <InputGroupButton
                    size="icon-xs"
                    variant="outline"
                    aria-label="Attach a picture"
                    {...soft}
                    disabled={busy}
                    onClick={() => imageInputRef.current?.click()}
                  />
                }
              >
                <ImagePlusIcon />
              </TooltipTrigger>
              <TooltipContent>Attach a picture, or paste one into the box</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger
                render={
                  <InputGroupButton
                    size="icon-xs"
                    variant={voice.listening ? "default" : "outline"}
                    aria-label={voice.listening ? "Stop listening" : "Ask by voice"}
                    aria-pressed={voice.listening}
                    {...soft}
                    disabled={busy}
                    onClick={() => voice.toggle(state.draft)}
                  />
                }
              >
                {voice.listening ? <MicOffIcon /> : <MicIcon />}
              </TooltipTrigger>
              <TooltipContent>
                {!voice.supported
                  ? "Voice input needs Chrome, Edge or Safari"
                  : voice.listening
                    ? "Listening. Press to stop"
                    : "Ask by voice"}
              </TooltipContent>
            </Tooltip>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<InputGroupButton size="xs" variant="outline" {...soft} disabled={busy} aria-label="Suggested questions" />}
              >
                <LightbulbIcon />
                <span className="hidden sm:inline">Suggestions</span>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="start" className="w-80 max-w-[calc(100vw-2rem)]">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Suggested questions</DropdownMenuLabel>
                  {SUGGESTED_QUESTIONS.map((question) => (
                    <DropdownMenuItem key={question} className="whitespace-normal" onClick={() => send(question)}>
                      {question}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            {length > MAX_MESSAGE_CHARS * 0.9 ? (
              <InputGroupText className="ml-auto tabular-nums">
                {length} / {MAX_MESSAGE_CHARS}
              </InputGroupText>
            ) : null}
            <InputGroupButton
              size="sm"
              variant="default"
              focusableWhenDisabled
              className={cn("aria-disabled:opacity-50", length > MAX_MESSAGE_CHARS * 0.9 ? "" : "ml-auto")}
              disabled={!canSend}
              onClick={() => send()}
            >
              Ask
              <SendIcon data-icon="inline-end" />
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
        {tooLong ? <FieldError>{tooLongMessage(length)}</FieldError> : null}
        {chat.imageError ? <FieldError>{chat.imageError}</FieldError> : null}
        <input
          ref={imageInputRef}
          type="file"
          accept="image/*"
          className="sr-only"
          tabIndex={-1}
          aria-label="Picture to attach"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ""
            if (file) void chat.attachImage(file)
          }}
        />
      </div>

      <ConfirmDialog
        open={confirmClear}
        onOpenChange={setConfirmClear}
        title="Start a new chat?"
        description="This clears the conversation in this tab. It cannot be brought back."
        confirmLabel="Clear chat"
        destructive
        onConfirm={chat.clear}
      />
      <CitationSheet
        open={citationOpen}
        citation={citation}
        document={citation ? documents.find((doc) => doc.id === citation.document_id) : undefined}
        onOpenChange={setCitationOpen}
      />
    </Card>
  )
}
