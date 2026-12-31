// What is set of the artboard, the margins, the ratio, the background and the size it is
// exported at, and of the photo on it, its corners, shadow and border. A slider shows on its
// way what is one step once it is let go of.

import { useRef } from "react";
import { setExportScale } from "../doc/artboardCommands";
import { isOfPhoto, sameOutputShape, setBackground, setFill, setMargins, setPhotoStyle, setRatio } from "../doc/canvasCommands";
import { boardOf } from "../doc/commands";
import { padEquals } from "../imageMath";

/**
 * @param {object} options
 *   editRef, apply, record, command, commitCurrent: useEditDocument's
 *   turns: useTurns's, which the changes of the frame wait in
 *   readPhoto: useLayoutEnv's
 *   fit(): the view fitted to what is saved (useStageView)
 * @returns {object}
 *   bgLiveRef: whether a slider or the colour picker shows a background that is no step yet
 *   applyCanvasPad(pad, { record }): the margins, shown, or as a step
 *   onPad(patch), onPadCommit(), onAspect(aspect), onFill(fill, { live }), onFillCommit(): the
 *     artboard's controls' (panelProps.artboardPropsOf)
 *   chooseExportScale(scale): the size the artboard is exported at, as asked
 *   applyPhotoStyle(style): the photo's corners and shadow, shown
 *   dropFrameChanges(): the changes of the frame still waiting are not made any more
 */
export function useBoardCommands({ editRef, apply, record, command, commitCurrent, turns, readPhoto, fit }) {
  const bgLiveRef = useRef(false); // a slider or the colour picker shows a background that is no step yet

  function applyCanvasPad(nextPad, { record: isStep = false } = {}) {
    if (padEquals(boardOf(editRef.current.doc).size.pad, nextPad)) return;
    // Layers are stored in full-photo coords, so a margin change doesn't move
    // them — the display derivation reflows automatically. Just record + fit.
    const make = (doc, { head }) => setMargins(doc, nextPad, head);
    if (isStep) record(make);
    else apply(make);
    fit();
  }

  // What `make` makes of the document, a ratio or a background, as one history
  // step; a new shape refits the view.
  function recordCanvas(make) {
    const { doc } = editRef.current;
    record(make);
    if (!sameOutputShape(doc, editRef.current.doc)) fit();
  }

  // A canvas setting (the background, the ratio) in turn with the frame's changes that
  // wait: one asked for before it does not land on it. `make` makes it of the
  // document there is then. The frame is laid out again on it, in colours that
  // read on it, and that is no part of the step. On a background made from the photo,
  // once the photo as it is seen is read: those colours are there from the first frame.
  function recordCanvasInTurn(make) {
    return turns.take(async (dropped) => {
      if (isOfPhoto(boardOf(make(editRef.current.doc, { head: null })).fill)) {
        await readPhoto({ isWanted: () => !dropped() });
        if (dropped()) return;
      }
      bgLiveRef.current = false;
      recordCanvas(make);
    });
  }

  return {
    bgLiveRef,
    applyCanvasPad,
    // Live (no history) while dragging the slider: keeps it smooth.
    onPad: (patch) => applyCanvasPad({ ...boardOf(editRef.current.doc).size.pad, ...patch }),
    onPadCommit: () => commitCurrent(),
    onAspect: (aspect) => recordCanvasInTurn((doc, { head }) => setRatio(doc, aspect, head)),
    onFill: (fill, { live = false } = {}) => {
      // A slider, or the colour picker, mid-drag: show it, record on release.
      if (live) {
        bgLiveRef.current = true;
        apply((doc, { head }) => setFill(doc, fill, head));
        return;
      }
      // A margin, corners and a shadow come with a background made
      // from the photo, as apply_frame gives them (setBackground).
      recordCanvasInTurn((doc, { head }) => setBackground(doc, fill, head));
    },
    // The colour picker let go of: the background it has put on screen, as it is now. None
    // (a press that chose nothing, the picker closed after a drag): no step.
    onFillCommit: () => {
      if (!bgLiveRef.current) return;
      const { fill } = boardOf(editRef.current.doc);
      recordCanvasInTurn((doc, { head }) => setBackground(doc, fill, head));
    },
    // One step.
    chooseExportScale: (scale) => {
      command((doc) => setExportScale(doc, scale));
    },
    // While a slider drags (no history), then committed as one step by its release.
    applyPhotoStyle: (style) => {
      apply((doc, { head }) => setPhotoStyle(doc, style, head));
    },
    // A background a slider or the colour picker has put on screen stays there, so it becomes
    // a step of its own.
    dropFrameChanges: () => {
      turns.drop();
      if (!bgLiveRef.current) return;
      bgLiveRef.current = false;
      commitCurrent();
    },
  };
}
