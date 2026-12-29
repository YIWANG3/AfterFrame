import { useEffect, useRef } from "react";
import { wheelZoomFactor } from "../../../utils/wheelZoom";
import { editOf, panCrop, wheelZoom } from "./cropGestures";
import { movesView } from "./editorView";

// What a wheel event over the editor does, going by what the stage shows (`kind`,
// editorView.js), or null:
//   zoom-crop   a vertical wheel or a pinch in the crop tool: its zoom, of the crop box
//               and the photo with it
//   zoom-view   the same in any other: the view alone
//   pan-photo   a horizontal trackpad scroll in the crop tool: the photo under the box
//   pan-view    the same in any other: the view alone
// Only pan-photo is an edit: the rest leave what is saved, and the history, as it is.
export function wheelAction(event, kind, pageHeight) {
  const isZoom = event.ctrlKey || event.metaKey || Math.abs(event.deltaY) > Math.abs(event.deltaX);
  if (!isZoom) {
    return { type: movesView(kind) ? "pan-view" : "pan-photo", dx: -event.deltaX, dy: -event.deltaY };
  }
  const factor = wheelZoomFactor(event, pageHeight);
  if (factor === 1) return null;
  return { type: movesView(kind) ? "zoom-view" : "zoom-crop", factor };
}

// Wires native wheel events on the editor viewport (wheelAction). `view`: what the
// stage shows and how to move it, { kind, pan(dx, dy), zoom(factor) }. Not `open` (in
// Split), the wheel does nothing: the event is only kept from the page. `geometryRef`,
// `apply`, `commitCurrent`: useEditDocument's, for the pan that is an edit; `crops`: how that is
// written (useCropTool).
//
// Wheel events over a card on the stage (data-editor-wheel-scope: the panels, the
// insert bar) are excluded: they scroll that card, or nothing.
export function useViewportWheel({
  crops,
  viewportRef,
  open,
  transformedPreview,
  placement,
  geometryRef,
  cropViewRef,
  setCropView,
  apply,
  commitCurrent,
  view,
}) {
  // Hold the latest preview+placement+view in a ref so the wheel handler closes
  // over fresh values without us having to re-attach on every render.
  const ctxRef = useRef(null);
  ctxRef.current = { crops, geometryRef, cropViewRef, setCropView, apply, transformedPreview, placement, view };
  const commitTimerRef = useRef(null);

  function scheduleCommit() {
    if (commitTimerRef.current) clearTimeout(commitTimerRef.current);
    commitTimerRef.current = setTimeout(() => {
      commitTimerRef.current = null;
      commitCurrent?.();
    }, 160);
  }

  // Run any pending debounced commit NOW — undo/redo call this first so the
  // pending wheel pan becomes a real history entry before the index moves,
  // instead of being swallowed or over-rewinding (review F8).
  function flushCommit() {
    if (!commitTimerRef.current) return;
    clearTimeout(commitTimerRef.current);
    commitTimerRef.current = null;
    commitCurrent?.();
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
        event.target.closest("[data-editor-wheel-scope]")
      ) {
        return;
      }
      const { transformedPreview: tp, placement: pl, view: shown } = ctxRef.current || {};
      if (!tp || !pl) return;
      event.preventDefault();
      if (!open) return;
      const action = wheelAction(event, shown.kind, el.clientHeight);
      if (!action) return;
      if (action.type === "pan-view") {
        shown.pan(action.dx, action.dy);
        return;
      }
      if (action.type === "zoom-view") {
        shown.zoom(action.factor);
        return;
      }
      const now = ctxRef.current;
      const geometry = now.geometryRef.current;
      const edit = editOf(geometry, now.cropViewRef.current);
      if (action.type === "zoom-crop") {
        const zoom = wheelZoom(edit, action.factor, tp, pl);
        if (zoom !== edit.zoom) now.setCropView({ zoom });
        return;
      }
      // Horizontal trackpad scroll = pan image inside crop.
      const { crop } = panCrop(edit, action.dx, action.dy, tp, pl);
      now.apply((doc, { head }) => now.crops.crop(doc, { ...geometry, crop }, { head }));
      scheduleCommit();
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
