// Crop / transform tool. Owns the pointer-interaction state (resize / pan
// handles, straighten-ruler drag) and the commit operations (aspect ratio,
// quarter-turn / flip, free angle, zoom). What a gesture does to the crop is
// cropGestures.js's: here it is made to start, and become a step of the history.
//
// Reads the viewport geometry + transform history it operates on, and returns
// the pointer/commit handlers the crop UI wires up. It owns `activeInteraction`
// (drives cursor), `pointerStateRef` (in-flight drag), and `angleDragStartRef`.

import { useEffect, useRef, useState } from "react";
import { getBasePlacement } from "../imageMath";
import { aspectCrop, editOf, panCrop, resizeCrop, straighten, turnEdit, turnedSize, zoomCrop } from "./cropGestures";
import { cloneState, stateEquals } from "./editorStateModel";
import { useViewportWheel } from "./useViewportWheel";

export function useCropTool({
  open, previewSource, transformedPreview, viewportSize, placement,
  viewportRef, editorStateRef, cropViewRef, setCropView, pointFromClient,
  apply, record, recordGeometry, commitCurrent, geometryRef, editRef, view,
}) {
  const pointerStateRef = useRef(null);
  const angleDragStartRef = useRef(null);
  const [activeInteraction, setActiveInteraction] = useState(null);

  const currentEdit = () => editOf(editorStateRef.current, cropViewRef.current);
  // What a gesture came to, in the rest of the state it goes with.
  const put = (write, state, { crop, zoom, angle }, more) => write({ ...state, crop, freeAngle: angle }, { zoom, ...more });

  function commitAspect(aspectKey) {
    if (!transformedPreview || !placement) return;
    put(record, { ...editorStateRef.current, aspectKey, customAspect: null }, aspectCrop(currentEdit(), aspectKey, transformedPreview));
  }

  // `change`: the geometry → the turned or mirrored one. Of the edit there is when the
  // button is pressed, not of the one that is rendered: two presses are two turns. The
  // crop goes with the photo, in a frame too: the frame is laid out again around it.
  function commitTurn(change) {
    if (!previewSource) return;
    flushWheelCommit(); // a pending wheel pan, which the turn keeps, is its own step (F8)
    const geometry = geometryRef.current;
    const to = turnEdit({ geometry, zoom: cropViewRef.current.zoom }, change(geometry), previewSource, viewportSize);
    recordGeometry(to.geometry, { zoom: to.zoom });
  }

  // A drag, from the state it begins in: a window made another size in the middle of
  // it changes where that is on screen, and nothing of it. And from the document it
  // begins on (`from`), which a camera's margins are worked out from on every move: an
  // undo in the middle of it has another step under it (transition.writeState).
  function beginDrag(event, mode, more) {
    event.preventDefault();
    if (!placement) return;
    cancelWheelCommit(); // don't let a pending wheel commit fire mid-drag (F8)
    pointerStateRef.current = {
      mode,
      pointerId: event.pointerId,
      source: previewSource,
      state: cloneState(editorStateRef.current),
      from: editRef.current.doc,
      edit: currentEdit(),
      ...more,
    };
    setActiveInteraction(mode);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function beginCropResize(handle, event) {
    event.stopPropagation();
    beginDrag(event, "crop-resize", { handle });
  }

  function beginImagePan(event) {
    beginDrag(event, "image-pan", { point: pointFromClient(event.clientX, event.clientY) });
  }

  function handlePointerMove(event) {
    const drag = pointerStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !placement) return;
    const point = pointFromClient(event.clientX, event.clientY);
    // Another rendition of the photo came in the middle of it: the crop it began with is
    // in fractions of the one before. It goes on from the crop carried over to this one
    // (useCarriedCrop), and from the document that is on it.
    if (drag.source !== previewSource) {
      Object.assign(drag, {
        source: previewSource, state: cloneState(editorStateRef.current), from: editRef.current.doc, edit: currentEdit(), point, carried: true,
      });
    }
    // On the photo as the drag has it turned: an undo in the middle of it can show it
    // turned otherwise.
    const preview = turnedSize(drag.state, previewSource);
    const placed = getBasePlacement(viewportSize, preview);
    put(apply, drag.state, drag.mode === "image-pan"
      ? panCrop(drag.edit, point.x - drag.point.x, point.y - drag.point.y, preview, placed)
      : resizeCrop(drag.edit, drag.handle, point, drag.state, preview, placed), { stash: !drag.moved, from: drag.from });
    drag.moved = true;
  }

  function handlePointerEnd(event) {
    const drag = pointerStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    pointerStateRef.current = null;
    setActiveInteraction(null);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (drag.carried || !stateEquals(drag.state, editorStateRef.current)) commitCurrent();
  }

  // The end of a drag does not get here once the editor is closed, or in Split,
  // whose own handlers have the pointer then. What was held is let go of: the
  // editor stays mounted, so it would be the next photo's, moved by the mouse with
  // no button down, in the way of Done or recorded by it.
  useEffect(() => {
    if (open) return;
    pointerStateRef.current = null;
    angleDragStartRef.current = null;
    setActiveInteraction(null);
  }, [open]);

  const { flushCommit: flushWheelCommit, cancelCommit: cancelWheelCommit } = useViewportWheel({
    viewportRef,
    open,
    transformedPreview,
    placement,
    editorStateRef,
    cropViewRef,
    setCropView,
    applyState: apply,
    commitState: commitCurrent,
    view,
  });

  function beginAngleDrag() {
    angleDragStartRef.current = cloneState(editorStateRef.current);
  }

  function updateAngle(angle) {
    if (!placement) return;
    put(apply, editorStateRef.current, straighten(currentEdit(), angle, transformedPreview));
  }

  function endAngleDrag() {
    if (!angleDragStartRef.current) return;
    if (!stateEquals(angleDragStartRef.current, editorStateRef.current)) {
      commitCurrent();
    }
    angleDragStartRef.current = null;
  }

  // The crop panel's zoom slider, live: its release is the caller's to record. `from` is
  // the edit it began on.
  function updateZoom(zoom, from) {
    if (!placement) return;
    put(apply, editorStateRef.current, zoomCrop(currentEdit(), zoom, transformedPreview, from));
  }

  return {
    activeInteraction,
    commitAspect, commitTurn,
    beginCropResize, beginImagePan,
    handlePointerMove, handlePointerEnd,
    beginAngleDrag, updateAngle, endAngleDrag,
    updateZoom,
    flushWheelCommit,
  };
}
