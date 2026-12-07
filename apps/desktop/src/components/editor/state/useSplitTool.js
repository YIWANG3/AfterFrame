// The split tool (docs/split-carousel-plan.md): the panels' ratio and count, the region
// the panels are cut from, and its drag (a corner with the ratio locked, or the whole of
// it). All of it is the artboard's slices (doc/slices.js), written into the document:
// a ratio, a count and Reset are a step each, a drag is live and a step as it is let go.
//
// The region is normalized to the artboard and shown on `box`, the whole artboard fitted
// to the stage (editorView.splitBoxOf). The default one is not written: it is worked out
// of the artboard whenever it is read, so looking at it is no edit. Everything here reads
// the slices through resolveSlices, as the export does: one count and one region.

import { useEffect, useMemo, useRef, useState } from "react";
import { docEquals } from "../../../../shared/editDocument.mjs";
import { boardOf } from "../doc/commands";
import {
  initialSlices, panelAspectOf, resetSliceRegion, resolveSlices, setSliceAspect, setSliceCount, setSliceRegion,
  sliceWindows, slicesOf,
} from "../doc/slices";
import { denormalizeSplitRect, moveSplitRect, normalizeSplitRect, resizeSplitRect } from "../splitMath";
import { readPref, writePref } from "../../../utils/prefs";

// The panel ratio is remembered (utils/prefs.js): a photo opens with the one last picked.
// The panel count and the region belong to that photo.
const ASPECT_PREF = "split.aspect";

/** The slices a photo opens with: the ratio last picked (doc/slices.initialSlices). */
export function rememberedSlices() {
  return initialSlices(readPref(ASPECT_PREF, null, (value) => (value && typeof value === "object" ? value : undefined)));
}

const asRect = (region) => region && { x: region.x, y: region.y, width: region.w, height: region.h };
const asRegion = (rect) => rect && { x: rect.x, y: rect.y, w: rect.width, h: rect.height };
const sameBox = (a, b) => !!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
// Two normalized regions, a rounding error apart at most: one held at the artboard's edge
// comes back from a drag 2e-16 from where it was.
const sameRegion = (a, b) => !!a && !!b && ["x", "y", "w", "h"].every((side) => Math.abs(a[side] - b[side]) < 1e-9);

/**
 * @param {object} options
 *   active: the split tool is the one in use
 *   doc, layout: the live document and its layout (doc/layout.js)
 *   board: the artboard's whole pixels at the photo's own size ({ w, h },
 *     exportPixelsOf(…, { native: true })), which the panels are cut on; or null
 *   box: the artboard on screen ({ x, y, width, height }), or null
 *   history: command, applyDoc, commitCurrent (doc/editHistory.js), and live(): the
 *     live { doc, transition }
 *   pointFromClient: (clientX, clientY) => the point on the stage
 */
export function useSplitTool({ active, doc, layout, board, box, history, pointFromClient }) {
  const pointerStateRef = useRef(null);
  const [activeInteraction, setActiveInteraction] = useState(null);

  const slices = doc ? slicesOf(boardOf(doc)) : initialSlices(null);
  const custom = slices.custom ?? initialSlices(null).custom;
  const resolved = useMemo(() => (doc && layout ? resolveSlices(doc, layout) : { region: null, count: null }), [doc, layout]);
  const { region, count } = resolved;
  const windows = useMemo(() => sliceWindows(region, count, board), [region, count, board?.w, board?.h]); // eslint-disable-line react-hooks/exhaustive-deps
  const rectPx = useMemo(() => (region && box ? denormalizeSplitRect(asRect(region), box) : null), [region, box]);
  const regionAspect = panelAspectOf(slices) * (count ?? 1);

  // The end of a drag does not get here once the editor is closed or another tool is
  // picked: the viewport's pointer is the crop tool's then. What was held is let go of,
  // or the next photo's region would be moved by the mouse with no button down; where it
  // was moved to is a step, as at its release. Not once the document is another (the
  // editor closed, an undo): there is nothing of the drag's to make one of.
  useEffect(() => {
    if (active) return;
    const drag = pointerStateRef.current;
    pointerStateRef.current = null;
    setActiveInteraction(null);
    if (drag?.moved && docEquals(history.live().doc, drag.at)) history.commitCurrent();
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  // A command on the live document, with its own layout.
  const command = (make) => history.command((now) => make(now, history.live().transition.layoutOf(now)));

  /** Panels of another ratio. `custom` ({ width, height }) with "custom": the panel's W:H. */
  function commitAspect(aspectKey, given) {
    if (!doc) return;
    command((now, nowLayout) => setSliceAspect(now, aspectKey, given ? { w: given.width, h: given.height } : null, nowLayout));
    writePref(ASPECT_PREF, { aspectKey, custom: given ?? { width: custom.w, height: custom.h } });
  }

  /** So many panels, or null: as many as fit. */
  function commitCount(nextCount) {
    if (!doc) return;
    command((now, nowLayout) => setSliceCount(now, nextCount, nowLayout));
  }

  function resetRegion() {
    if (!doc) return;
    command((now) => resetSliceRegion(now));
  }

  function begin(mode, handle, event) {
    event.preventDefault();
    event.stopPropagation();
    if (!rectPx || !box) return;
    pointerStateRef.current = {
      mode, handle, pointerId: event.pointerId, box, aspect: regionAspect,
      startPoint: pointFromClient(event.clientX, event.clientY),
      startDoc: history.live().doc, at: history.live().doc, startRect: rectPx, startRegion: region, moved: false,
    };
    setActiveInteraction(mode);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }
  const beginResize = (handle, event) => begin("split-resize", handle, event);
  const beginMove = (event) => begin("split-move", null, event);

  function letGo() {
    pointerStateRef.current = null;
    setActiveInteraction(null);
  }

  // Whether the document is still the one the drag last showed (`drag.at`): an undo or a
  // redo while it is held is another, and stands. Equal, not the same object: another
  // rendition of the same shape makes the same document anew.
  const stillOwn = (drag) => docEquals(history.live().doc, drag.at);

  function handlePointerMove(event) {
    const drag = pointerStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    // The artboard is elsewhere on the stage, or of another shape (another rendition of
    // the photo came, the window was resized): the drag is over, the region as it is, and
    // a step, as at its release. (After an undo while it was held the document is the
    // step's, and none is made.)
    if (!sameBox(drag.box, box)) {
      letGo();
      if (drag.moved) history.commitCurrent();
      return;
    }
    // An undo or a redo while it is held: that stands, and the drag is over.
    if (!stillOwn(drag)) {
      letGo();
      return;
    }
    const point = pointFromClient(event.clientX, event.clientY);
    // Where it was pressed, the region is as it was.
    if (point.x === drag.startPoint.x && point.y === drag.startPoint.y) {
      if (!drag.moved) return;
      history.applyDoc(() => drag.startDoc);
      drag.at = history.live().doc;
      drag.moved = false;
      return;
    }
    const nextPx = drag.mode === "split-move"
      ? moveSplitRect(drag.startRect, box, point.x - drag.startPoint.x, point.y - drag.startPoint.y)
      : resizeSplitRect(drag.startRect, drag.handle, point, box, drag.aspect);
    const next = asRegion(normalizeSplitRect(nextPx, box));
    const now = slicesOf(boardOf(history.live().doc));
    if (!now.auto && sameRegion(now.region, next)) return;
    drag.moved = true;
    history.applyDoc((live) => setSliceRegion(live, next));
    drag.at = history.live().doc;
  }

  function handlePointerEnd(event) {
    const drag = pointerStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    letGo();
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    // An undo or a redo while it was held: that stands, and nothing of the drag's does.
    if (!stillOwn(drag)) return;
    // Nothing to make a step of: the region was pressed and not moved.
    const now = slicesOf(boardOf(history.live().doc));
    if (!drag.moved || now.auto) return;
    // Back where it began: as it was, the default one too, and no step.
    if (sameRegion(now.region, drag.startRegion)) history.applyDoc(() => drag.startDoc);
    else history.commitCurrent();
  }

  return {
    aspectKey: slices.aspectKey,
    custom: { width: custom.w, height: custom.h },
    count,
    isAutoCount: slices.count == null,
    auto: !(slices.auto === false && slices.region),
    region,
    rect: asRect(region),
    rectPx,
    windows,
    board,
    activeInteraction,
    commitAspect, commitCount, resetRegion,
    beginResize, beginMove,
    handlePointerMove, handlePointerEnd,
  };
}
