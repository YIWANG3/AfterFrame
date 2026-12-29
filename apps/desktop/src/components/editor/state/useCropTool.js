// Crop / transform tool. Owns the pointer-interaction state (resize / pan
// handles, straighten-ruler drag) and the commit operations (aspect ratio,
// quarter-turn / flip, free angle, zoom). What a gesture does to the crop is
// cropGestures.js's: here it is made to start, and become a step of the history.
//
// Reads the viewport + the photo's geometry (useEditDocument's `geometryRef`), which it
// writes by a command of the document's (canvasCommands.setCrop), and returns
// the pointer/commit handlers the crop UI wires up. It owns `activeInteraction`
// (drives cursor), `pointerStateRef` (in-flight drag), and `angleDragStartRef`.

import { useEffect, useRef, useState } from "react";
import { sameEditAs, setCrop } from "../doc/canvasCommands";
import { photoOf } from "../doc/commands";
import { getBasePlacement } from "../imageMath";
import { aspectCrop, editOf, panCrop, resizeCrop, straighten, turnEdit, turnedSize, zoomCrop } from "./cropGestures";
import { useViewportWheel } from "./useViewportWheel";

// How the photo's crop is written, and told from another: `crops` of the tool. An added picture
// has its own (useCropSubject).
const OF_PHOTO = {
  geometryOf: (doc) => photoOf(doc).geometry,
  crop: setCrop,
  isSame: sameEditAs,
};

export function useCropTool({
  crops = OF_PHOTO, open, previewSource, transformedPreview, viewportSize, placement,
  viewportRef, cropViewRef, setCropView, pointFromClient,
  apply, record, recordGeometry, commitCurrent, geometryRef, editRef, view,
}) {
  const pointerStateRef = useRef(null);
  const angleDragStartRef = useRef(null); // the document the ruler was taken hold of on
  const [activeInteraction, setActiveInteraction] = useState(null);

  const currentEdit = () => editOf(geometryRef.current, cropViewRef.current);
  // What a gesture came to, in the rest of the geometry it goes with. `from`: the document a
  // drag began on, whose margins, colours and LUT the photo has again too (setCrop).
  const put = (write, geometry, { crop, zoom, angle }, { from = null, ...more } = {}) => (
    write((doc, { head }) => crops.crop(doc, { ...geometry, crop, angle }, { head, from }), { zoom, from, ...more })
  );

  function commitAspect(aspectKey) {
    if (!transformedPreview || !placement) return;
    put(record, { ...geometryRef.current, aspect: aspectKey, customAspect: null }, aspectCrop(currentEdit(), aspectKey, transformedPreview));
  }

  // `change`: the geometry → the turned or mirrored one. Of the edit there is when the
  // button is pressed, not of the one that is rendered: two presses are two turns. The
  // crop goes with the photo, in a frame too: the frame is laid out again around it.
  function commitTurn(change) {
    if (!previewSource) return;
    flushWheelCommit(); // a pending wheel pan, which the turn keeps, is its own step (F8)
    const geometry = geometryRef.current;
    const to = turnEdit({ geometry, zoom: cropViewRef.current.zoom }, change(geometry), previewSource, viewportSize);
    (crops.record ?? recordGeometry)(to.geometry, { zoom: to.zoom });
  }

  // A drag, from the document it begins on (`from`): a window made another size in the
  // middle of it changes where that is on screen, and nothing of it. A camera's margins are
  // worked out from that one too on every move (editHistory's follow): an undo in the middle
  // of it has another step under it.
  function beginDrag(event, mode, more) {
    event.preventDefault();
    if (!placement) return;
    cancelWheelCommit(); // don't let a pending wheel commit fire mid-drag (F8)
    pointerStateRef.current = {
      mode,
      pointerId: event.pointerId,
      source: previewSource,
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
        source: previewSource, from: editRef.current.doc, edit: currentEdit(), point, carried: true,
      });
    }
    // On the photo as the drag has it turned: an undo in the middle of it can show it
    // turned otherwise.
    const geometry = crops.geometryOf(drag.from);
    const preview = turnedSize(geometry, previewSource);
    const placed = getBasePlacement(viewportSize, preview);
    put(apply, geometry, drag.mode === "image-pan"
      ? panCrop(drag.edit, point.x - drag.point.x, point.y - drag.point.y, preview, placed)
      : resizeCrop(drag.edit, drag.handle, point, geometry, preview, placed), { stash: !drag.moved, from: drag.from });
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
    if (drag.carried || !crops.isSame(drag.from, editRef.current.doc)) commitCurrent();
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
  });

  function beginAngleDrag() {
    angleDragStartRef.current = editRef.current.doc;
  }

  function updateAngle(angle) {
    if (!placement) return;
    put(apply, geometryRef.current, straighten(currentEdit(), angle, transformedPreview));
  }

  function endAngleDrag() {
    if (!angleDragStartRef.current) return;
    if (!crops.isSame(angleDragStartRef.current, editRef.current.doc)) {
      commitCurrent();
    }
    angleDragStartRef.current = null;
  }

  // The crop panel's zoom slider, live: its release is the caller's to record. `from` is
  // the edit it began on.
  function updateZoom(zoom, from) {
    if (!placement) return;
    put(apply, geometryRef.current, zoomCrop(currentEdit(), zoom, transformedPreview, from));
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
