"use client"

import { FlashlightIcon, FocusIcon, SwitchCameraIcon, TriangleAlertIcon, XIcon } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { AspectRatio } from "@/components/ui/aspect-ratio"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Toggle } from "@/components/ui/toggle"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import type { useCameraScanner } from "@/lib/client/audit/use-camera-scanner"

export const AUDIT_CAMERA_ELEMENT_ID = "workspace-audit-camera"

/**
 * The camera viewfinder and its controls. The picture itself is drawn by html5-qrcode into
 * the empty element below (see lib/client/audit/use-camera-scanner.ts).
 */
export function AuditCamera({ camera }: { camera: ReturnType<typeof useCameraScanner> }) {
  const activeZoom = camera.zoomLevels.find((level) => Math.abs(camera.zoom - level) < 0.2)
  return (
    <div className="flex flex-col gap-3">
      <div className="mx-auto w-full max-w-sm">
        <AspectRatio
          ratio={1}
          className="touch-none overflow-hidden rounded-lg bg-muted select-none"
          onPointerDown={(event) => {
            const rect = event.currentTarget.getBoundingClientRect()
            void camera.focusAt(
              (event.clientX - rect.left) / Math.max(1, rect.width),
              (event.clientY - rect.top) / Math.max(1, rect.height)
            )
          }}
        >
          <div
            id={AUDIT_CAMERA_ELEMENT_ID}
            className="size-full [&_video]:size-full [&_video]:object-cover"
            aria-label="Camera picture"
          />
        </AspectRatio>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button variant="outline" size="sm" onClick={camera.flip}>
          <SwitchCameraIcon data-icon="inline-start" />
          Flip camera
        </Button>
        {camera.hasTorch ? (
          <Toggle
            variant="outline"
            size="sm"
            pressed={camera.torchOn}
            onPressedChange={() => void camera.toggleTorch()}
            aria-label={camera.torchOn ? "Turn the torch off" : "Turn the torch on"}
          >
            <FlashlightIcon />
            Torch
          </Toggle>
        ) : null}
        {camera.zoomLevels.length > 0 ? (
          <ToggleGroup
            variant="outline"
            size="sm"
            spacing={0}
            value={activeZoom ? [String(activeZoom)] : []}
            onValueChange={(value) => {
              const next = value[0]
              if (next) void camera.applyZoom(Number(next))
            }}
            aria-label="Zoom, for small barcodes"
          >
            {camera.zoomLevels.map((level) => (
              <ToggleGroupItem key={level} value={String(level)} aria-label={`Zoom ${level}x`}>
                {level}x
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        ) : null}
        <Button variant="outline" size="sm" onClick={() => void camera.focusAt(0.5, 0.5)}>
          <FocusIcon data-icon="inline-start" />
          Refocus
        </Button>
        <Button variant="ghost" size="sm" onClick={() => void camera.stop()}>
          <XIcon data-icon="inline-start" />
          Close camera
        </Button>
        {camera.focusState !== "idle" ? (
          <Badge variant="secondary" role="status">
            {camera.focusState === "focusing" ? "Focusing…" : "Focused"}
          </Badge>
        ) : null}
      </div>

      {camera.error ? (
        <Alert variant="destructive">
          <TriangleAlertIcon />
          <AlertTitle>The camera could not start</AlertTitle>
          <AlertDescription>
            <p>{camera.error}</p>
            <Button variant="outline" size="sm" onClick={camera.retry}>
              Try the camera again
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <p className="text-center text-sm text-muted-foreground">
          Point the camera at a QR code or barcode label. Items are counted without tapping. Tap the picture to
          focus, and hold the label 15–20 cm away.
        </p>
      )}
    </div>
  )
}
