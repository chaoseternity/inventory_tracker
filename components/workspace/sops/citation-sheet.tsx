"use client"

import * as React from "react"
import Link from "next/link"
import { ArrowUpRightIcon, QuoteIcon } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { locateSnippet } from "@/lib/client/sops/documents"
import type { SOPCitation, SOPDocument } from "@/lib/types"

/**
 * A quick look at the passage an answer cites: the document text with the cited words marked,
 * and a way through to the document's own page.
 */
export function CitationSheet({
  open,
  citation,
  document,
  onOpenChange,
}: {
  open: boolean
  /** Kept by the caller after closing, so the sheet does not empty while it slides away. */
  citation: SOPCitation | null
  /** The cited document, if it is still in the library. */
  document: SOPDocument | undefined
  onOpenChange: (open: boolean) => void
}) {
  const location = React.useMemo(
    () => (citation && document ? locateSnippet(document.content, citation.snippet) : null),
    [citation, document]
  )
  const markRef = React.useRef<HTMLElement>(null)

  React.useEffect(() => {
    if (!open || !location) return
    // Wait for the sheet to be laid out, then bring the marked passage into view.
    const timer = window.setTimeout(() => markRef.current?.scrollIntoView({ block: "center" }), 250)
    return () => window.clearTimeout(timer)
  }, [open, location])

  return (
    <Sheet open={open && citation !== null} onOpenChange={onOpenChange}>
      <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        <SheetHeader className="pr-12">
          <SheetTitle>{document?.title ?? citation?.document_title ?? "Source"}</SheetTitle>
          <SheetDescription>
            {citation?.section_title ? `Cited section: ${citation.section_title}` : "Cited by the assistant"}
          </SheetDescription>
        </SheetHeader>
        {citation ? (
          <ScrollArea className="min-h-0 flex-1">
            <div className="flex flex-col gap-4 px-4 pb-4">
              {!document ? (
                <Alert>
                  <QuoteIcon />
                  <AlertTitle>This document is no longer in the library</AlertTitle>
                  <AlertDescription>{citation.snippet ? `“${citation.snippet}”` : "The cited passage is not available."}</AlertDescription>
                </Alert>
              ) : location ? (
                <>
                  <p className="text-sm text-muted-foreground">The passage the assistant used is marked below.</p>
                  <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">
                    {location.before}
                    <mark ref={markRef} className="rounded bg-primary/15 px-0.5 font-medium text-foreground">
                      {location.match}
                    </mark>
                    {location.after}
                  </p>
                </>
              ) : (
                <>
                  {citation.snippet ? (
                    <Alert>
                      <QuoteIcon />
                      <AlertTitle>Cited passage</AlertTitle>
                      <AlertDescription>“{citation.snippet}”</AlertDescription>
                    </Alert>
                  ) : null}
                  <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">{document.content}</p>
                </>
              )}
            </div>
          </ScrollArea>
        ) : null}
        {document ? (
          <SheetFooter className="border-t">
            <Button render={<Link href={`/sops/${document.id}`} />} nativeButton={false}>
              Open document
              <ArrowUpRightIcon data-icon="inline-end" />
            </Button>
          </SheetFooter>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}
