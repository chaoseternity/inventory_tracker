"use client"

import * as React from "react"
import { createPortal } from "react-dom"
import { DownloadIcon, PackageIcon, PrinterIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { downloadUrl, generateLabelImages, labelCodeValue, type LabelImages } from "@/lib/client/inventory/labels"
import type { Condition } from "@/lib/types"
import { cn, parseEquipmentId } from "@/lib/utils"

export interface LabelEquipment {
  id: number
  name: string
  serial_number: string | null
  tags: string[]
  location: string
  condition: Condition
}

/**
 * The sticker for one item: QR code and Code 128 barcode of its label code, to print or download.
 * Printing shows only the element with id `printable-equipment-label` (see the print rules in
 * app/globals.css).
 */
export function LabelDialog({
  open,
  onOpenChange,
  equipment,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  equipment: LabelEquipment
}) {
  const code = labelCodeValue(equipment)
  // Images carry the code they encode, so a previous item's label is never shown or printed.
  const [images, setImages] = React.useState<LabelImages | null>(null)
  const [failed, setFailed] = React.useState(false)

  React.useEffect(() => {
    if (!open) return
    let cancelled = false
    setFailed(false)
    generateLabelImages(code)
      .then((result) => {
        if (!cancelled) setImages(result)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [open, code])

  const current = images && images.code === code ? images : null
  const ready = !!current?.qrUrl && (!!current.barcodeUrl || !!current.barcodeError)

  return (
    <>
      {/* The copy that is printed. It sits directly under <body>, outside the dialog, so the print
          rules can place it at the top of the page; on screen it is not shown. */}
      {open
        ? createPortal(
            <Sticker
              id="printable-equipment-label"
              equipment={equipment}
              code={code}
              images={current}
              className="hidden print:flex"
            />,
            document.body
          )
        : null}
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[90dvh] max-w-[calc(100%-2rem)] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Label for {equipment.name}</DialogTitle>
            <DialogDescription>
              Print the sticker, or download the QR code and barcode. Both encode <strong>{code}</strong>.
            </DialogDescription>
          </DialogHeader>

          <Sticker equipment={equipment} code={code} images={current} className="flex" />

          {failed ? (
            <p role="alert" className="text-sm text-destructive">
              The label images could not be made. Close this and try again.
            </p>
          ) : null}

          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="outline"
              disabled={!current?.qrUrl}
              onClick={() => current && downloadUrl(current.qrUrl, `QR_${code}.png`)}
            >
              <DownloadIcon data-icon="inline-start" />
              QR code
            </Button>
            <Button
              variant="outline"
              disabled={!current?.barcodeUrl}
              onClick={() => current && downloadUrl(current.barcodeUrl, `Barcode_${code}.png`)}
            >
              <DownloadIcon data-icon="inline-start" />
              Barcode
            </Button>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            <Button disabled={!ready} onClick={() => window.print()}>
              <PrinterIcon data-icon="inline-start" />
              Print label
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

/** The sticker itself. Always black on white, whatever the theme, because it is printed. */
function Sticker({
  equipment,
  code,
  images,
  id,
  className,
}: {
  equipment: LabelEquipment
  code: string
  images: LabelImages | null
  id?: string
  className?: string
}) {
  const parsed = parseEquipmentId(equipment.serial_number)
  return (
    <div
      id={id}
      className={cn("flex-col items-center gap-3 rounded-lg border bg-white p-4 text-center text-black", className)}
    >
      <div className="flex w-full items-center justify-between gap-2 text-xs">
        <span className="flex items-center gap-1.5 font-semibold tracking-wide uppercase">
          <PackageIcon className="size-4" />
          Inventory Tracker
        </span>
        {equipment.tags.length > 0 ? <span className="truncate">{equipment.tags.join(" • ")}</span> : null}
      </div>
      <Separator className="bg-black/20" />
      <div className="flex flex-col items-center gap-1">
        <span className="text-sm leading-tight font-semibold">{equipment.name}</span>
        {equipment.serial_number ? <span className="font-mono text-xs font-semibold">{parsed.formatted}</span> : null}
      </div>
      <div className="flex w-full flex-col items-center justify-center gap-4 sm:flex-row">
        {images?.qrUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- a generated data URL
          <img src={images.qrUrl} alt={`QR code for ${code}`} className="size-24" />
        ) : (
          <Skeleton className="size-24" />
        )}
        {images?.barcodeUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- a generated data URL
          <img src={images.barcodeUrl} alt={`Barcode for ${code}`} className="h-18 max-w-48 object-contain" />
        ) : images?.barcodeError ? (
          <span className="max-w-36 text-xs">{images.barcodeError}</span>
        ) : (
          <Skeleton className="h-18 w-36" />
        )}
      </div>
      <Separator className="bg-black/20" />
      <div className="flex w-full items-center justify-between gap-2 text-xs">
        <span className="truncate">Location: {equipment.location}</span>
        <span>Condition: {equipment.condition}</span>
      </div>
    </div>
  )
}
