"use client";

/** Drag-and-drop of files onto an area: whether something is being dragged over it, and the handlers to spread on it. */
import { useCallback, useRef, useState, type DragEvent } from "react";

export function useFileDrop(onFiles: (files: File[]) => void, options: { disabled?: boolean } = {}) {
  const disabled = options.disabled ?? false;
  const [over, setOver] = useState(false);
  // dragenter/dragleave also fire for child elements; counting them avoids flicker.
  const depth = useRef(0);

  const onDragEnter = useCallback(
    (event: DragEvent) => {
      if (disabled) return;
      event.preventDefault();
      depth.current += 1;
      setOver(true);
    },
    [disabled]
  );
  const onDragOver = useCallback(
    (event: DragEvent) => {
      if (disabled) return;
      event.preventDefault();
    },
    [disabled]
  );
  const onDragLeave = useCallback(() => {
    depth.current = Math.max(0, depth.current - 1);
    if (depth.current === 0) setOver(false);
  }, []);
  const onDrop = useCallback(
    (event: DragEvent) => {
      event.preventDefault();
      depth.current = 0;
      setOver(false);
      if (disabled) return;
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (files.length > 0) onFiles(files);
    },
    [disabled, onFiles]
  );

  return { over, handlers: { onDragEnter, onDragOver, onDragLeave, onDrop } };
}
