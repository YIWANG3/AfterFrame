// Viewport geometry for the editor. Owns the viewport element ref + its measured
// size (ResizeObserver), and derives the base placement (how the transformed
// preview is fitted into the viewport) and where the crop and the photo are on it.
// Also converts client coords to viewport-relative points for pointer handlers.
//
// Inputs are the cross-cutting derived values it reads: `transformedPreview`
// (photo + rotation/flip, owned by EditorOverlay), `editorState`, how the edit is
// looked at: the `kind` of view (editorView.js) and the crop tool's `cropZoom`, and
// `pad`, the margins as the document's layout has them, which the file is saved with.

import { useEffect, useMemo, useRef, useState } from "react";
import { getBasePlacement, getNormalizedCrop } from "../imageMath";
import { placeEdit, zoomFor } from "./editorView";

const NOWHERE = { cropRect: null, imageRect: null, outputView: null };

export function useEditorViewport({ open, transformedPreview, editorState, kind, cropZoom, pad = null }) {
  const viewportRef = useRef(null);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    if (!open || typeof ResizeObserver === "undefined") return undefined;
    const element = viewportRef.current;
    if (!element) return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setViewportSize({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [open]);

  // Where the whole photo is fitted: the same whatever the crop and the margins are.
  // Nowhere until there is a photo, and a stage that has been measured.
  const { width, height } = viewportSize;
  const placement = useMemo(
    () => (width > 0 && height > 0 ? getBasePlacement({ width, height }, transformedPreview) : null),
    [width, height, transformedPreview],
  );

  // Of the crop's numbers, not of the state: what is cut and drawn goes by it, and is
  // not made anew for a margin or a LUT.
  const { crop: { cx, cy, w, h }, freeAngle, canvas } = editorState;
  const placed = !!placement;
  const normalizedCrop = useMemo(
    () => (placed ? getNormalizedCrop({ crop: { cx, cy, w, h }, freeAngle }) : null),
    [placed, cx, cy, w, h, freeAngle],
  );

  // Where the crop box and the photo are on the stage, and the composed output view
  // (cropped content + margins): the basis for LAYER positioning and what Text, Frame
  // and LUT show. The crop itself without margins.
  const zoom = zoomFor(kind, cropZoom);
  const { cropRect, imageRect, outputView } = useMemo(
    () => (placement ? placeEdit({ crop: { cx, cy, w, h }, freeAngle, canvas, pad }, zoom, transformedPreview, placement) : NOWHERE),
    [placement, transformedPreview, cx, cy, w, h, freeAngle, canvas, pad, zoom],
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

  return { viewportRef, viewportSize, placement, cropRect, imageRect, normalizedCrop, outputView, pointFromClient };
}
