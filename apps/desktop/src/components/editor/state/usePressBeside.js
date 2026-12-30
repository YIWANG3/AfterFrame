// A press on the stage beside the picture. In Crop it is done with, as anything in hand is by a
// click beside it; elsewhere the frame round the photo is selected by it, or nothing is.

import { useRef } from "react";
import { boardOf } from "../doc/commands";
import { frameOf } from "../doc/frameCommands";

// How near the crop's box a press is still its handles', and how far one may go and be a click.
const CROP_SLACK = 16;
const CLICK_SLACK = 3;
const isInRect = ({ x, y }, rect, slack = 0) => (
  !!rect && x >= rect.x - slack && x <= rect.x + rect.width + slack && y >= rect.y - slack && y <= rect.y + rect.height + slack
);

/**
 * @param {object} options
 *   pointFromClient, cropRect: useEditorViewport's
 *   onLeaveCrop(): Crop is left, where it is still the mode
 *   framedRect: where the artboard is on screen, or null: there is none round the photo
 *   editRef: useEditDocument's; setSelectedIds: the editor's
 * @returns {object} pressInCrop(event): the viewport's on its way down (capture);
 *   pressBeside(event): TextCanvas's
 */
export function usePressBeside({ pointFromClient, cropRect, onLeaveCrop, framedRect, editRef, setSelectedIds }) {
  // As of the last render: a click beside the crop's box is over once its drag, if any, is.
  const leaveCropRef = useRef(null);
  leaveCropRef.current = onLeaveCrop;

  // A drag there moves the photo, and near the box's edge it is its handles that are meant.
  function pressInCrop(event) {
    const { currentTarget, target, clientX, clientY } = event;
    if (event.button || !currentTarget.contains(target) || target.closest("[data-editor-wheel-scope], [data-crop-handle], [data-crop-ruler], button")) return;
    if (!cropRect || isInRect(pointFromClient(clientX, clientY), cropRect, CROP_SLACK)) return;
    const end = () => {
      for (const [name, listener] of listeners) window.removeEventListener(name, listener, true);
    };
    const listeners = [
      ["pointermove", (move) => { if (Math.hypot(move.clientX - clientX, move.clientY - clientY) > CLICK_SLACK) end(); }],
      // Once the drag it may have begun is let go of: nothing is left in the middle of one.
      ["pointerup", () => { end(); setTimeout(() => leaveCropRef.current(), 0); }],
      ["pointercancel", end],
    ];
    for (const [name, listener] of listeners) window.addEventListener(name, listener, true);
  }

  // On the frame round the photo that is selected, as by its row, the artboard where it has no
  // template; past that, nothing is.
  function pressBeside(event) {
    const at = pointFromClient(event.clientX, event.clientY);
    const { doc } = editRef.current;
    setSelectedIds(new Set(isInRect(at, framedRect) ? [(frameOf(doc) ?? boardOf(doc)).id] : []));
  }

  return { pressInCrop, pressBeside };
}
