// How the edit is looked at out of Crop: the view fitted to it, dragged and zoomed. Nothing of
// it is saved (useEditorView has it, editorView.js the numbers).

import { useState } from "react";
import {
  baseViewFor, fitTransformFor, maxScaleFor, panViewBy, screenViewFor, shownTransformFor, zoomViewBy,
} from "./editorView";

/**
 * @param {object} options
 *   view: which view the stage has (editorView.viewKind)
 *   editorView: useEditorView's
 *   geometryRef, layoutRef: useEditDocument's
 *   transformedPreview: the photo's preview, turned
 *   viewportSize, placement, outputView, pointFromClient: useEditorViewport's
 *   sourceImageRef: the photo's picture on the stage, null while another is read
 * @returns {object}
 *   baseView: where the output is with the view as it was fitted; shownTransform: what the view
 *     is of that; screenOutputView: where that puts it on screen
 *   viewPanning: the view is dragged
 *   fitTransform(), resetViewToFit(): the view that fits, and the stage in it
 *   beginOutputViewPan(event), panView(dx, dy), zoomView(factor)
 */
export function useStageView({
  view, editorView: { cropView, artboardView, setArtboardView }, geometryRef, layoutRef, transformedPreview, viewportSize, placement, outputView,
  pointFromClient, sourceImageRef,
}) {
  const [viewPanning, setViewPanning] = useState(false); // for the cursor, and what waits for its end
  const baseView = baseViewFor(view, outputView);
  const shownTransform = shownTransformFor(view, artboardView, baseView, viewportSize);
  const screenOutputView = screenViewFor(view, baseView, shownTransform);

  // The view that fits the edit there is now, in the margins its document is laid out with,
  // as the stage shows it: after a change, that is, not for one to come. Null without a
  // picture to fit: useArtboardFit makes the view right once there is one.
  function fitTransform() {
    if (!transformedPreview) return null;
    const edited = { ...geometryRef.current, pad: layoutRef.current.pad };
    return fitTransformFor(view, edited, { transformedPreview, viewportSize, placement });
  }

  function resetViewToFit() {
    const fitted = fitTransform();
    if (fitted) setArtboardView(fitted);
  }

  // A drag on the picture out of Crop: the view goes with it, the edit stays as it is.
  function beginOutputViewPan(event) {
    event.preventDefault();
    event.stopPropagation();
    const target = event.currentTarget;
    const startPoint = pointFromClient(event.clientX, event.clientY);
    const startTransform = shownTransform;
    const picture = { rect: baseView?.rect, viewport: viewportSize };
    target?.setPointerCapture?.(event.pointerId);
    setViewPanning(true);

    const onMove = (moveEvent) => {
      if (moveEvent.pointerId !== event.pointerId) return;
      if (!sourceImageRef.current) return; // the stage is held: an undo in the middle of a drag
      const point = pointFromClient(moveEvent.clientX, moveEvent.clientY);
      setArtboardView(panViewBy(startTransform, point.x - startPoint.x, point.y - startPoint.y, picture));
    };

    const onUp = (upEvent) => {
      if (upEvent.pointerId !== event.pointerId) return;
      if (target?.hasPointerCapture?.(upEvent.pointerId)) target.releasePointerCapture(upEvent.pointerId);
      setViewPanning(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  // The same by the wheel (useViewportWheel).
  function panView(dx, dy) {
    setArtboardView((current) => panViewBy(current, dx, dy, { rect: baseView?.rect, viewport: viewportSize }));
  }
  function zoomView(factor) {
    const maxScale = maxScaleFor(view, fitTransform().scale, cropView.zoom);
    setArtboardView((current) => zoomViewBy(current, factor, { rect: baseView?.rect, placement, maxScale }));
  }

  return { baseView, shownTransform, screenOutputView, viewPanning, fitTransform, resetViewToFit, beginOutputViewPan, panView, zoomView };
}
