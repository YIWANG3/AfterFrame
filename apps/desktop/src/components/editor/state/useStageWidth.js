// The width the framed stage's plan is made at (R5's C5b): the artboard's width on screen in
// the screen's px, as it settles. A zoom, a pan, the layers panel opening or the window's
// size changing the box leave the last width until it has been still RESIZE_SETTLE_MS (the
// stage is stretched meanwhile, as before C5b); the lattice turned on, another photo, another
// layout (a change of the document: a pad scrubbed) or another density apply it at once.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { RESIZE_SETTLE_MS, stageWidthOf } from "../render/stageLattice";

const sameScene = (a, b) => !!a && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));

/**
 * @param {object} o
 *   on     the lattice is on (EditorOverlay's latticeOn); off: { width: null, settled:
 *          undefined }, and the stage is what it was before C5b
 *   rect   the output's box on screen (css px)
 *   dpr    the screen's px per css px
 *   scene  [the photo, the layout, dpr]: compared element by element (Object.is) with the
 *          last committed render's; another applies the width at once
 * @returns {{ width, settled }} the width the stage's plan is made at, and whether it is the
 *   box's width now (false during a zoom, until it has been still)
 */
export function useStageWidth({ on, rect, dpr, scene }) {
  const live = on && rect ? stageWidthOf(rect, dpr) : null;
  const [applied, setApplied] = useState(null);
  // The scene of the last committed render: what a render's scene is compared with. Read in
  // render, written only in a commit (a render thrown away, or StrictMode's second, changes
  // nothing). None where that render had no lattice: until the render that turns it on is
  // committed, the width follows the box at once. That render can be rendered again before
  // it commits with the box fitted to the new view (useArtboardFit fits as it renders: the
  // tool's change from crop), and the box it was first rendered with is not the one shown.
  const seen = useRef(null);
  const now = live !== null && (applied === null || !sameScene(seen.current, scene)) ? live : live === null ? null : applied;
  // Derived state (React's "storing information from previous renders"): set in the render
  // that needs it, which React renders again before it commits. Only when it changes: not at
  // every change of the document, which leaves the width as it was (a drag).
  if (now !== applied) setApplied(now);
  useLayoutEffect(() => {
    seen.current = live === null ? null : scene;
  });
  // The box's width taken once it has been still: one timer, cleared when it changes again,
  // when the lattice goes off and on unmount.
  useEffect(() => {
    if (live === null || live === now) return undefined;
    const timer = setTimeout(() => setApplied(live), RESIZE_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [live, now]);
  return live === null ? { width: null, settled: undefined } : { width: now, settled: now === live };
}
