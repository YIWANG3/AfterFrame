// What a drag, a handle and the arrow keys do to layers, from where they were as it began
// (doc/transformNodes.js): written live on the way, and one step once it is let go of.

import { useRef } from "react";
import { startGesture, transformed } from "../doc/transformNodes";

/**
 * @param {object} edit  useEditDocument's: { editRef, contextOf, crossings, applyDoc,
 *   commitCurrent, flushLayerCommit, nudge, endNudge }
 * @returns {{ start, move, end, nudge, endNudge }}
 *   start(ids): something was pressed, and has moved. A run of edits that is waiting is a step
 *     of its own first: its timer would make one of half the drag
 *   move(moves, { moving }): where it is by now, transformNodes' moves, all of the way since
 *     `start`. moving: whether what is dragged can go to the other side, off the photo or back
 *     onto it; nothing does that is scaled or turned
 *   end(): let go of: a step, where anything came of it
 *   nudge(ids, { dx, dy }): an arrow key's press, or one of its repeats, as far again. All a key
 *     held down does is one step (editHistory.nudge)
 *   endNudge(): the key let go of
 */
export function useLayerGestures({ editRef, contextOf, crossings, applyDoc, commitCurrent, flushLayerCommit, nudge: nudgeDoc, endNudge: endRun }) {
  const gestureRef = useRef(null);
  const runRef = useRef(null); // { ids, gesture, dx, dy, doc }: `doc`, as its last press left it

  function written(doc, gesture, moves, { moving }) {
    const next = transformed(doc, gesture, moves, { judges: moving ? "panel" : false });
    crossings.note(doc, next, { dragged: true });
    return next;
  }

  return {
    start(ids) {
      flushLayerCommit();
      const { doc } = editRef.current;
      gestureRef.current = startGesture(doc, ids, contextOf(doc));
    },
    move(moves, { moving = false } = {}) {
      const gesture = gestureRef.current;
      if (gesture) applyDoc((doc) => written(doc, gesture, moves, { moving }));
    },
    end() {
      gestureRef.current = null;
      commitCurrent();
    },
    nudge(ids, { dx, dy }) {
      nudgeDoc(ids, (doc) => {
        const last = runRef.current;
        // Undone, or anything else done, with the key still down: it goes on from there, not from
        // where the way so far had taken it.
        const goesOn = last && last.doc === doc && last.ids.join() === ids.join();
        const run = goesOn ? last : { ids, gesture: startGesture(doc, ids, contextOf(doc)), dx: 0, dy: 0 };
        run.dx += dx;
        run.dy += dy;
        const way = { dx: run.dx, dy: run.dy };
        run.doc = written(doc, run.gesture, Object.fromEntries(run.gesture.items.map(({ id }) => [id, way])), { moving: true });
        runRef.current = run;
        return run.doc;
      });
    },
    endNudge() {
      runRef.current = null;
      endRun();
    },
  };
}
