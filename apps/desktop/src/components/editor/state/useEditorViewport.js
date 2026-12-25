// Viewport geometry for the editor. Owns the viewport element ref + its measured
// size (ResizeObserver), and derives the base placement (how the transformed
// preview is fitted into the viewport) and where the crop and the photo are on it.
// Also converts client coords to viewport-relative points for pointer handlers.
//
// Inputs are the cross-cutting derived values it reads: `transformedPreview`
// (photo + rotation/flip, owned by EditorOverlay), `editorState`, how the edit is
// looked at: the `kind` of view (editorView.js) and the crop tool's `cropZoom`, and
// `pad`, the margins as the document's layout has them, which the file is saved with,
// and `inset`, what the stage gives up on its left to the layers panel (none by default),
// or a function of the measured size that says it (imageMath.layersInsetFor).

import { useEffect, useMemo, useRef, useState } from "react";
import { getBasePlacement, getNormalizedCrop } from "../imageMath";
import { placeEdit, zoomFor } from "./editorView";

const NOWHERE = { cropRect: null, imageRect: null, outputView: null };

export function useEditorViewport({ open, transformedPreview, editorState, kind, cropZoom, pad = null, inset = 0 }) {
  const viewportRef = useRef(null);
  const [measured, setViewportSize] = useState({ width: 0, height: 0 });
  // Its corner on the page, css px: what is put on the screen's px goes by it (parentCornerOf).
  const [viewportCorner, setViewportCorner] = useState({ left: 0, top: 0 });
  // With what the stage gives up on its left to the layers panel (imageMath.layersInset):
  // the stage is laid out as in a window that much narrower, moved right by as much.
  const viewportSize = useMemo(
    () => ({ ...measured, left: typeof inset === "function" ? inset(measured) : inset }),
    [measured, inset],
  );

  useEffect(() => {
    if (!open || typeof ResizeObserver === "undefined") return undefined;
    const element = viewportRef.current;
    if (!element) return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setViewportSize({ width, height });
      const { left, top } = element.getBoundingClientRect();
      setViewportCorner((was) => (was.left === left && was.top === top ? was : { left, top }));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [open]);

  // Where the whole photo is fitted: the same whatever the crop and the margins are.
  // Nowhere until there is a photo, and a stage that has been measured.
  const { width, height, left } = viewportSize;
  const placement = useMemo(
    () => (width > 0 && height > 0 ? getBasePlacement({ width, height, left }, transformedPreview) : null),
    [width, height, left, transformedPreview],
  );

  // Of the crop's numbers, not of the state: what is cut and drawn goes by it, and is
  // not made anew for a margin or a LUT.
  const { crop: { cx, cy, w, h }, freeAngle, overflow } = editorState;
  const placed = !!placement;
  const normalizedCrop = useMemo(
    () => (placed ? getNormalizedCrop({ crop: { cx, cy, w, h }, freeAngle, overflow }) : null),
    [placed, cx, cy, w, h, freeAngle, overflow],
  );

  // Where the crop box and the photo are on the stage, and the composed output view
  // (cropped content + margins): the basis for LAYER positioning and what the
  // artboard view shows. The crop itself without margins.
  const zoom = zoomFor(kind, cropZoom);
  const { cropRect, imageRect, outputView } = useMemo(
    () => (placement ? placeEdit({ crop: { cx, cy, w, h }, freeAngle, pad }, zoom, transformedPreview, placement) : NOWHERE),
    [placement, transformedPreview, cx, cy, w, h, freeAngle, pad, zoom],
  );

  function pointFromClient(clientX, clientY) {
    const viewport = viewportRef.current;
    if (!viewport) return { x: 0, y: 0 };
    const rect = viewport.getBoundingClientRect();
    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
    };
  }

  return { viewportRef, viewportSize, viewportCorner, placement, cropRect, imageRect, normalizedCrop, outputView, pointFromClient };
}
