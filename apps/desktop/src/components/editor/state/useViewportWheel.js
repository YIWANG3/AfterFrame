import { useEffect, useRef } from "react";
import { clampImagePlacement, MAX_IMAGE_ZOOM } from "../imageMath";
import { wheelZoomFactor } from "../../../utils/wheelZoom";
import { movesView } from "./editorView";

const MIN_CROP_SIZE = 48;

// What a wheel event over the editor does, going by what the tool shows (`kind`,
// editorView.js), or null:
//   zoom-crop   a vertical wheel or a pinch: the crop box and the photo with it
//   zoom-view   the same where the box would be smaller than it may be: the view
//               alone, if it can be
//   pan-photo   a horizontal trackpad scroll in the crop tool: the photo under the box
//   pan-view    the same in any other: the view alone
// The two on the view are no edits: what is saved, and the history, stay as they are.
export function wheelAction(event, { cropRect }, kind, pageHeight) {
  const isZoom = event.ctrlKey || event.metaKey || Math.abs(event.deltaY) > Math.abs(event.deltaX);
  if (!isZoom) {
    return { type: movesView(kind) ? "pan-view" : "pan-photo", dx: -event.deltaX, dy: -event.deltaY };
  }
  const factor = wheelZoomFactor(event, pageHeight);
  if (factor === 1) return null;
  if (cropRect.width * factor >= MIN_CROP_SIZE && cropRect.height * factor >= MIN_CROP_SIZE) {
    return { type: "zoom-crop", factor };
  }
  return movesView(kind) ? { type: "zoom-view", factor } : null;
}

// Wires native wheel events on the editor viewport (wheelAction). `view`: what the
// tool shows and how to move it, { kind, pan(dx, dy), zoom(factor) }.
//
// Wheel events from the side panel and tool rail are excluded (they handle
// their own scrolling).
export function useViewportWheel({
  viewportRef,
  open,
  transformedPreview,
  placement,
  editorStateRef,
  applyState,
  commitState,
  view,
}) {
  // Hold the latest preview+placement+view in a ref so the wheel handler closes
  // over fresh values without us having to re-attach on every render.
  const ctxRef = useRef(null);
  ctxRef.current = { transformedPreview, placement, view };
  const commitTimerRef = useRef(null);

  function scheduleCommit() {
    if (commitTimerRef.current) clearTimeout(commitTimerRef.current);
    commitTimerRef.current = setTimeout(() => {
      commitTimerRef.current = null;
      commitState?.();
    }, 160);
  }

  // Run any pending debounced commit NOW — undo/redo call this first so the
  // pending wheel edit becomes a real history entry before the index moves,
  // instead of being swallowed or over-rewinding (review F8).
  function flushCommit() {
    if (!commitTimerRef.current) return;
    clearTimeout(commitTimerRef.current);
    commitTimerRef.current = null;
    commitState?.();
  }

  // Drop a pending commit without recording it — drag starts call this so the
  // debounce timer can't fire mid-drag and insert an intermediate history entry.
  function cancelCommit() {
    if (!commitTimerRef.current) return;
    clearTimeout(commitTimerRef.current);
    commitTimerRef.current = null;
  }

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return undefined;
    function onWheel(event) {
      if (
        event.target instanceof Element &&
        event.target.closest("[data-editor-wheel-scope='panel'], [data-editor-wheel-scope='toolbar']")
      ) {
        return;
      }
      const { transformedPreview: tp, placement: pl, view: shown } = ctxRef.current || {};
      if (!tp || !pl) return;
      event.preventDefault();
      const current = editorStateRef.current;
      if (!current.cropRect) return;

      const action = wheelAction(event, current, shown.kind, el.clientHeight);
      if (!action) return;
      if (action.type === "pan-view") {
        shown.pan(action.dx, action.dy);
        return;
      }
      if (action.type === "zoom-view") {
        shown.zoom(action.factor);
        return;
      }
      if (action.type === "zoom-crop") {
        // Workspace zoom anchored to crop box center. The box by no more than the
        // photo has left to zoom: what is cropped stays the same.
        const factor = Math.min(action.factor, Math.max(1, MAX_IMAGE_ZOOM / current.imageZoom));
        if (factor === 1) return;
        const nextZoom = Math.min(current.imageZoom * action.factor, MAX_IMAGE_ZOOM);
        const pt = {
          x: current.cropRect.x + current.cropRect.width / 2,
          y: current.cropRect.y + current.cropRect.height / 2,
        };

        const nextCrop = {
          x: pt.x + (current.cropRect.x - pt.x) * factor,
          y: pt.y + (current.cropRect.y - pt.y) * factor,
          width: current.cropRect.width * factor,
          height: current.cropRect.height * factor,
        };

        const oldCenterX = pl.centerX + current.imageOffsetX;
        const oldCenterY = pl.centerY + current.imageOffsetY;
        const newCenterX = pt.x + (oldCenterX - pt.x) * factor;
        const newCenterY = pt.y + (oldCenterY - pt.y) * factor;

        const next = clampImagePlacement(
          {
            ...current,
            imageZoom: nextZoom,
            cropRect: nextCrop,
            imageOffsetX: newCenterX - pl.centerX,
            imageOffsetY: newCenterY - pl.centerY,
          },
          tp,
          pl,
        );
        applyState(next);
        scheduleCommit();
      } else {
        // Horizontal trackpad scroll = pan image inside crop.
        const next = clampImagePlacement(
          {
            ...current,
            imageOffsetX: current.imageOffsetX + action.dx,
            imageOffsetY: current.imageOffsetY + action.dy,
          },
          tp,
          pl,
        );
        applyState(next);
        scheduleCommit();
      }
    }
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      if (commitTimerRef.current) {
        clearTimeout(commitTimerRef.current);
        commitTimerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return { flushCommit, cancelCommit };
}
