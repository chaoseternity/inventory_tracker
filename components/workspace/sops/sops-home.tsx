"use client"

import * as React from "react"
import Link from "next/link"
import useSWR from "swr"
import { PlusIcon } from "lucide-react"

import { Page, PageHeader } from "@/components/workspace/page"
import { AskPanel } from "@/components/workspace/sops/ask-panel"
import { DocumentsPanel } from "@/components/workspace/sops/documents-panel"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { fetcher } from "@/lib/client/api"
import { SOP_LIST_KEY } from "@/lib/client/sops/documents"
import type { SOPDocument } from "@/lib/types"
import { cn } from "@/lib/utils"

export type SopsTab = "ask" | "documents"

/**
 * The two things people come here for: ask the assistant, or open a document. Side by side on a
 * wide screen; on a phone the tabs switch between them (both stay mounted so the chat is not lost).
 */
export function SopsHome({
  initialDocuments,
  initialTab,
  userName,
  isAdmin,
}: {
  initialDocuments: SOPDocument[]
  initialTab: SopsTab
  userName: string
  isAdmin: boolean
}) {
  const { data } = useSWR<SOPDocument[]>(SOP_LIST_KEY, fetcher, { fallbackData: initialDocuments })
  const documents = Array.isArray(data) ? data : initialDocuments
  const [tab, setTab] = React.useState<SopsTab>(initialTab)

  const changeTab = (next: SopsTab) => {
    setTab(next)
    // Keep the choice in the address so "Back" from a document returns to the same tab.
    window.history.replaceState(null, "", next === "documents" ? "/sops?tab=documents" : "/sops")
  }

  return (
    <Page>
      <PageHeader
        title="SOPs & assistant"
        description="Procedures, and an assistant that answers from them"
        actions={
          isAdmin ? (
            <Button render={<Link href="/sops/new" />} nativeButton={false}>
              <PlusIcon data-icon="inline-start" />
              Add document
            </Button>
          ) : null
        }
      />
      <Tabs value={tab} onValueChange={(value) => changeTab(value as SopsTab)} className="lg:hidden">
        <TabsList className="w-full">
          <TabsTrigger value="ask">Ask</TabsTrigger>
          <TabsTrigger value="documents">
            Documents
            <Badge variant="secondary">{documents.length}</Badge>
          </TabsTrigger>
        </TabsList>
      </Tabs>
      <div className="grid min-h-0 gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <AskPanel
          userName={userName}
          documents={documents}
          isAdmin={isAdmin}
          className={cn(
            tab === "ask" ? "flex" : "hidden",
            "h-[calc(100dvh-15rem)] min-h-96 lg:flex lg:h-[calc(100dvh-11.5rem)]"
          )}
        />
        <DocumentsPanel
          documents={documents}
          isAdmin={isAdmin}
          className={cn(tab === "documents" ? "flex" : "hidden", "lg:flex lg:h-[calc(100dvh-11.5rem)] lg:min-h-96")}
        />
      </div>
    </Page>
  )
}
