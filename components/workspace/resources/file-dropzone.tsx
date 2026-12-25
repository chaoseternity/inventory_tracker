"use client"

import * as React from "react"
import { UploadIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { useFileDrop } from "@/lib/client/resources/use-file-drop"
import { cn } from "@/lib/utils"

/**
 * Choose files with a button or by dropping them on the area. Built from the shadcn Empty block;
 * the button is the keyboard path, the drop target is a convenience on top.
 */
export function FileDropzone({
  onFiles,
  accept,
  multiple = false,
  disabled = false,
  icon,
  title,
  description,
  buttonLabel = "Choose file",
  inputLabel,
  className,
}: {
  onFiles: (files: File[]) => void
  accept?: string
  multiple?: boolean
  disabled?: boolean
  icon?: React.ReactNode
  title: React.ReactNode
  description?: React.ReactNode
  buttonLabel?: string
  /** Accessible name of the hidden file input. */
  inputLabel: string
  className?: string
}) {
  const inputRef = React.useRef<HTMLInputElement>(null)
  const drop = useFileDrop(onFiles, { disabled })
  return (
    <Empty
      {...drop.handlers}
      data-drag-over={drop.over || undefined}
      className={cn("border p-4 data-drag-over:border-ring data-drag-over:bg-muted/50", className)}
    >
      <EmptyHeader>
        <EmptyMedia variant="icon">{icon ?? <UploadIcon />}</EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        {description ? <EmptyDescription>{description}</EmptyDescription> : null}
      </EmptyHeader>
      <EmptyContent>
        <Button type="button" variant="outline" disabled={disabled} onClick={() => inputRef.current?.click()}>
          {buttonLabel}
        </Button>
        <input
          ref={inputRef}
          type="file"
          className="sr-only"
          tabIndex={-1}
          aria-label={inputLabel}
          accept={accept}
          multiple={multiple}
          disabled={disabled}
          onChange={(event) => {
            const files = Array.from(event.target.files ?? [])
            // Reset so choosing the same file again still fires a change.
            event.target.value = ""
            if (files.length > 0) onFiles(files)
          }}
        />
      </EmptyContent>
    </Empty>
  )
}
