// The crop panel's own: its zoom slider, a drag of which is one step, its turns and mirrors,
// and its Reset.

import { useRef } from "react";
import { DEFAULT_GEOMETRY } from "../../../../shared/editDocument.mjs";
import { sameGeometryAs, setCrop } from "../doc/canvasCommands";
import { editOf } from "./cropGestures";

/**
 * @param {object} options
 *   cropped: what Crop is of, as its tool goes by it: { geometryRef, viewRef, setView }
 *   cropSubject: useCropSubject's, or null: the photo
 *   placement: useEditorViewport's
 *   updateZoom, flushWheelCommit, commitTurn: useCropTool's
 *   commitCurrent, record, untouchedGeometryRef: useEditDocument's
 * @returns {object}
 *   zoomSliderFromRef: the edit (cropGestures.editOf) the slider began on, or null
 *   flushZoomSlider(), changeZoom(value), turnPhoto(change), reset(), each described where it is
 */
export function useCropPanel({
  cropped, cropSubject, placement, updateZoom, flushWheelCommit, commitTurn, commitCurrent, record, untouchedGeometryRef,
}) {
  // The edit the image scale slider began on, once it has moved
  // the photo in this gesture: its release records a step only then. The slider reports
  // a release on every key up and click, Cmd and Shift included, and recording the live
  // state there could cut off the redo steps.
  const zoomSliderFromRef = useRef(null);

  // The zoom slider's gesture so far, as a step of its own: at its release,
  // and before an undo or redo that comes while it is still going (Cmd+Z
  // with an arrow key held, or the mouse still down), which would otherwise
  // drop it and undo the step before it as well. Before a turn or mirror too,
  // which would be one step with it.
  function flushZoomSlider() {
    if (!zoomSliderFromRef.current) return;
    zoomSliderFromRef.current = null;
    commitCurrent();
  }

  // Live while the slider drags, one undo step when it is let
  // go (or a key press ends): recording every step filled the
  // 80-step history in one drag.
  function changeZoom(value) {
    if (!placement) return;
    if (!zoomSliderFromRef.current) {
      flushWheelCommit?.(); // a pending wheel pan is its own step (F8)
      zoomSliderFromRef.current = editOf(cropped.geometryRef.current, cropped.viewRef.current);
    }
    updateZoom(value, zoomSliderFromRef.current);
  }

  // The crop panel's turns and mirrors.
  function turnPhoto(change) {
    flushZoomSlider(); // an arrow key still held on the slider is its own step, not one with the turn
    commitTurn(change);
  }

  // The crop panel's Reset, of what is set there. The margins, the split and the LUT are
  // other panels' to clear.
  function reset() {
    const untouched = cropSubject ? DEFAULT_GEOMETRY : untouchedGeometryRef.current;
    if (!untouched) return;
    // A wheel pan or the zoom slider still going is its own step first, or the undo of the
    // reset would not bring it back.
    flushWheelCommit?.();
    flushZoomSlider();
    // With nothing to reset only the zoom goes back. `record` would compare with the
    // current step, which can differ in what Reset leaves alone.
    if (sameGeometryAs(cropped.geometryRef.current, untouched)) cropped.setView({ zoom: 1 });
    else if (cropSubject) cropSubject.crops.record(untouched, { zoom: 1 });
    else record((doc, { head }) => setCrop(doc, untouched, { head }), { zoom: 1 });
  }

  return { zoomSliderFromRef, flushZoomSlider, changeZoom, turnPhoto, reset };
}
