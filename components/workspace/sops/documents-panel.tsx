"use client"

import * as React from "react"
import Link from "next/link"
import { FileTextIcon, FolderOpenIcon, PlusIcon, SearchIcon, SearchXIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { pluralize } from "@/lib/client/format"
import { ALL_CATEGORIES, categoryFilterOptions, excerpt, filterDocuments } from "@/lib/client/sops/documents"
import { formatDate } from "@/lib/timezone"
import type { SOPDocument } from "@/lib/types"
import { cn } from "@/lib/utils"

/** The SOP library: search by title, text or file name, narrow by category, open a document. */
export function DocumentsPanel({
  documents,
  isAdmin,
  className,
}: {
  documents: SOPDocument[]
  isAdmin: boolean
  className?: string
}) {
  const [query, setQuery] = React.useState("")
  const [category, setCategory] = React.useState(ALL_CATEGORIES)
  const categories = React.useMemo(() => categoryFilterOptions(documents), [documents])
  const visible = React.useMemo(() => filterDocuments(documents, query, category), [documents, query, category])
  const filtering = query.trim() !== "" || category !== ALL_CATEGORIES

  return (
    <Card className={cn("gap-0 py-0", className)}>
      <CardHeader className="border-b py-3">
        <CardTitle>Documents</CardTitle>
        <CardDescription>
          {filtering
            ? `${visible.length} of ${pluralize(documents.length, "document")}`
            : pluralize(documents.length, "document")}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2 border-b py-3">
        <InputGroup className="min-w-40 flex-1">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label="Search documents"
            placeholder="Search title or text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </InputGroup>
        <Select
          value={category}
          onValueChange={(value) => setCategory(String(value))}
          items={categories.map((c) => ({ value: c, label: c === ALL_CATEGORIES ? "All categories" : c }))}
        >
          <SelectTrigger aria-label="Category" className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {categories.map((c) => (
                <SelectItem key={c} value={c}>
                  {c === ALL_CATEGORIES ? "All categories" : c}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </CardContent>

      <ScrollArea className="min-h-0 flex-1">
        {visible.length === 0 ? (
          <Empty className="p-8">
            <EmptyHeader>
              <EmptyMedia variant="icon">{filtering ? <SearchXIcon /> : <FolderOpenIcon />}</EmptyMedia>
              <EmptyTitle>{filtering ? "No documents match" : "No documents yet"}</EmptyTitle>
              <EmptyDescription>
                {filtering
                  ? "Try another word or category."
                  : isAdmin
                    ? "Add PDF, Word, Markdown or text SOPs. The assistant answers from them."
                    : "An admin has not added any SOPs yet."}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              {filtering ? (
                <Button
                  variant="outline"
                  onClick={() => {
                    setQuery("")
                    setCategory(ALL_CATEGORIES)
                  }}
                >
                  Clear search
                </Button>
              ) : isAdmin ? (
                <Button render={<Link href="/sops/new" />} nativeButton={false}>
                  <PlusIcon data-icon="inline-start" />
                  Add the first document
                </Button>
              ) : null}
            </EmptyContent>
          </Empty>
        ) : (
          <ItemGroup className="gap-1 p-2">
            {visible.map((doc) => (
              <Item key={doc.id} size="sm" role="listitem" render={<Link href={`/sops/${doc.id}`} />}>
                <ItemMedia variant="icon">
                  <FileTextIcon />
                </ItemMedia>
                <ItemContent className="min-w-0">
                  <ItemTitle className="w-full">
                    <span className="truncate">{doc.title}</span>
                  </ItemTitle>
                  <ItemDescription>{excerpt(doc.content)}</ItemDescription>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <Badge variant="outline" className="font-normal">
                      {doc.category}
                    </Badge>
                    <span>Updated {formatDate(doc.updated_at)}</span>
                    {doc.uploaded_by_name ? <span>by {doc.uploaded_by_name}</span> : null}
                  </div>
                </ItemContent>
              </Item>
            ))}
          </ItemGroup>
        )}
      </ScrollArea>
    </Card>
  )
}
