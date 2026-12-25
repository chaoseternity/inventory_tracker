"use client"

import * as React from "react"
import Link from "next/link"
import { DownloadIcon, ExternalLinkIcon, PencilIcon, Trash2Icon } from "lucide-react"

import { SectionBadge } from "@/components/workspace/resources/section-badge"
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
import { formatFileSize } from "@/lib/client/format"
import { fileTypeLabel, isImageResource, isPreviewable, resourceFileUrl } from "@/lib/client/resources/resources"
import { formatDate, formatDateTime } from "@/lib/timezone"
import type { ResourceItem } from "@/lib/types"

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  )
}

/** A quick look at one file: its notes, the facts about it, a preview for pictures, and its actions. */
export function ResourceSheet({
  open,
  onOpenChange,
  item,
  canModify,
  showProfileLink,
  onEdit,
  onDelete,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Kept by the caller after closing, so the sheet does not empty while it slides away. */
  item: ResourceItem | null
  canModify: boolean
  /** Admins can follow the uploader's name to their profile. */
  showProfileLink: boolean
  onEdit: () => void
  onDelete: () => void
}) {
  return (
    <Sheet open={open && item !== null} onOpenChange={onOpenChange}>
      <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-md">
        {item ? (
          <>
            <SheetHeader className="pr-12">
              <SheetTitle className="break-words">{item.title}</SheetTitle>
              <SheetDescription className="break-all">{item.file_name}</SheetDescription>
            </SheetHeader>
            <ScrollArea className="min-h-0 flex-1">
              <div className="flex flex-col gap-4 px-4 pb-4">
                {isImageResource(item) ? (
                  // eslint-disable-next-line @next/next/no-img-element -- served by the app's own file route
                  <img
                    src={resourceFileUrl(item.id)}
                    alt={item.title}
                    className="max-h-72 w-full rounded-lg border bg-muted object-contain"
                  />
                ) : null}
                {item.description ? (
                  <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">{item.description}</p>
                ) : (
                  <p className="text-sm text-muted-foreground">No notes were added for this file.</p>
                )}
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
                  <Fact label="Section">
                    <SectionBadge section={item.section} />
                  </Fact>
                  <Fact label="Type">{fileTypeLabel(item.file_name)}</Fact>
                  <Fact label="Size">{formatFileSize(item.file_size)}</Fact>
                  <Fact label="Session date">{item.session_date ? formatDate(item.session_date) : "—"}</Fact>
                  <Fact label="Uploaded">{formatDateTime(item.created_at)}</Fact>
                  <Fact label="Uploaded by">
                    {item.uploaded_by_name ? (
                      showProfileLink && item.uploaded_by ? (
                        <Link href={`/profile?id=${item.uploaded_by}`} className="underline underline-offset-4">
                          {item.uploaded_by_name}
                        </Link>
                      ) : (
                        item.uploaded_by_name
                      )
                    ) : (
                      "—"
                    )}
                  </Fact>
                </dl>
              </div>
            </ScrollArea>
            <SheetFooter className="border-t">
              <Button nativeButton={false} render={<a href={resourceFileUrl(item.id, { download: true })} download />}>
                <DownloadIcon data-icon="inline-start" />
                Download
              </Button>
              {isPreviewable(item) ? (
                <Button
                  variant="outline"
                  nativeButton={false}
                  render={<a href={resourceFileUrl(item.id)} target="_blank" rel="noopener noreferrer" />}
                >
                  <ExternalLinkIcon data-icon="inline-start" />
                  Open in browser
                </Button>
              ) : null}
              {canModify ? (
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="outline" onClick={onEdit}>
                    <PencilIcon data-icon="inline-start" />
                    Edit details
                  </Button>
                  <Button variant="destructive" onClick={onDelete}>
                    <Trash2Icon data-icon="inline-start" />
                    Delete
                  </Button>
                </div>
              ) : null}
            </SheetFooter>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}
