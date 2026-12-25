"use client"

import * as React from "react"
import { FlashlightIcon, FocusIcon, RefreshCcwIcon, VideoOffIcon } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Toggle } from "@/components/ui/toggle"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { activeZoomPreset, CAMERA_PROBLEM_TEXT, zoomPresets } from "@/lib/client/scan/codes"
import { useCameraScanner } from "@/lib/client/scan/use-camera-scanner"
import { cn } from "@/lib/utils"

/**
 * The live camera picture with its controls (torch, zoom, refocus) and its own "starting" and
 * "cannot use the camera" states. Every code it reads is passed to `onCode`; the caller
 * decides what it means. Used by the Scan page and by the check-out station.
 */
export function CameraView({
  onCode,
  paused = false,
  className,
}: {
  onCode: (code: string) => void
  /** Stop reading codes (a result is on screen); the camera stays open. */
  paused?: boolean
  className?: string
}) {
  const reactId = React.useId()
  const elementId = `camera-${reactId.replace(/[^a-zA-Z0-9]/g, "")}`
  const viewfinderRef = React.useRef<HTMLDivElement | null>(null)
  const camera = useCameraScanner(elementId, viewfinderRef, onCode)
  const { pause, resume, state } = camera

  React.useEffect(() => {
    if (state !== "scanning") return
    if (paused) pause()
    else resume()
  }, [paused, pause, resume, state])

  const presets = zoomPresets(camera.zoomRange)
  const activePreset = activeZoomPreset(camera.zoomLevel, presets)
  const problem = camera.problem ? CAMERA_PROBLEM_TEXT[camera.problem] : null

  return (
    <div className={cn("flex flex-col gap-3", className)}>
      {problem ? (
        <Alert variant="destructive">
          <VideoOffIcon />
          <AlertTitle>{problem.title}</AlertTitle>
          <AlertDescription>
            <p>{problem.description}</p>
            <Button variant="outline" size="sm" onClick={camera.restart}>
              <RefreshCcwIcon data-icon="inline-start" />
              Try the camera again
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      <div
        ref={viewfinderRef}
        hidden={state === "error"}
        className="relative min-h-64 overflow-hidden rounded-xl border bg-muted"
        onPointerDown={(event) => {
          if (state === "scanning") camera.focusAt(event.clientX, event.clientY)
        }}
      >
        {state === "starting" ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
            <Spinner />
            <p className="text-sm text-muted-foreground">Starting the camera…</p>
          </div>
        ) : null}
        <div id={elementId} className="w-full [&_video]:w-full" />
        {camera.focusMark ? (
          <Badge
            variant="secondary"
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
            style={{ left: camera.focusMark.x, top: camera.focusMark.y }}
          >
            {camera.focusMark.status === "focusing" ? "Focusing…" : "Focused"}
          </Badge>
        ) : null}
      </div>

      {state === "scanning" ? (
        <div className="flex flex-wrap items-center gap-2">
          {camera.hasTorch ? (
            <Toggle variant="outline" pressed={camera.torchOn} onPressedChange={camera.toggleTorch} aria-label="Torch">
              <FlashlightIcon />
              Torch
            </Toggle>
          ) : null}
          {presets.length > 0 ? (
            <ToggleGroup
              variant="outline"
              spacing={0}
              aria-label="Zoom"
              value={activePreset === null ? [] : [String(activePreset)]}
              onValueChange={(next) => {
                const picked = next[0]
                if (picked) camera.setZoom(Number(picked))
              }}
            >
              {presets.map((zoom) => (
                <ToggleGroupItem key={zoom} value={String(zoom)} aria-label={`Zoom ${zoom}x`}>
                  {zoom}x
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          ) : null}
          <Button variant="outline" onClick={() => camera.focusAt()}>
            <FocusIcon data-icon="inline-start" />
            Refocus
          </Button>
          <p className="min-w-0 flex-1 basis-full text-xs text-muted-foreground sm:basis-0">
            Tap the picture to focus. Hold the code 15–20 cm away.
          </p>
        </div>
      ) : null}
    </div>
  )
}
