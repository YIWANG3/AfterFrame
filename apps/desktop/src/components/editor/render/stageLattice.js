// The framed stage on the export's lattice (R5's C5b; the owner's decision on 173, 2026-12-16:
// 「改产品，按导出格子画」): in a frame the stage draws the plan a save at the artboard's width
// on screen makes (W, in the screen's px), one to one on the screen's px, so that the stage
// and a file saved at that width put every pixel in the same place. Where that cannot be
// (past the photo's own width, past the canvases' caps, during a zoom), the stage is what it
// was: the plan at the photo's own size, stretched over the layout's box. Pure.

import { MAX_CANVAS_EDGE, MAX_CANVAS_PIXELS } from "./canvasHelpers";
import { planDocument } from "./renderPlan";

/** How long the output's size on screen is still before what is drawn at it is made at it:
 *  the framed canvas's size, the layer canvas's zoom, the stage's width (useStageWidth). */
export const RESIZE_SETTLE_MS = 150;

/** Past this many px the layer canvas is drawn at a lower density (R5's plan 4.1: 2560 ×
 *  1440 at DPR 2 is 14.7 MP): of the viewport, a budget apart from canvasHelpers'
 *  MAX_CANVAS_PIXELS, which is each picture's and the artboard's. */
export const LAYER_CANVAS_PIXELS = 16e6;

/** The stage's width in the screen's px: the output's box on screen (css px) at `dpr`. */
export const stageWidthOf = (rect, dpr) => Math.round(rect.width * dpr);

/**
 * The width a stage's plan is made at, or null for the plan at the photo's own size: null
 * without a width, at or past the photo's own (`ownW`: that plan is the lattice there), and
 * where the lattice could not be drawn one to one (its longer side past MAX_CANVAS_EDGE or
 * its pixels past MAX_CANVAS_PIXELS, the framed canvas's caps): its height is at most
 * W·aL + 1 (`aL` the layout's h over w; two roundings, the photo's and the margins'). So past
 * the caps a zoom's settle makes no new plan, as before C5b. C6 can relax the caps here.
 */
export function latticeWidthOf(W, { ownW = null, aL } = {}) {
  if (!(W >= 1) || !(aL > 0)) return null;
  if (ownW !== null && W >= ownW) return null;
  const most = Math.floor(W * aL + 1);
  if (Math.max(W, most) > MAX_CANVAS_EDGE || W * most > MAX_CANVAS_PIXELS) return null;
  return W;
}

/**
 * The stage's plan of `doc`: at the width `W` (latticeWidthOf's), the export's lattice there
 * (planDocument's view at a width); without one, or at or past the photo's own width
 * (`ownW`), the view at the photo's own size, as before C5b. What usePlanView and the test
 * api's renderPreviewAt at a width both make.
 */
export function stagePlanOf(doc, layout, { sources, W = null, ownW = null }) {
  if (W === null || (ownW !== null && W >= ownW)) return planDocument(doc, layout, { kind: "view", scale: 1 }, { sources });
  return planDocument(doc, layout, { kind: "view", width: W }, { sources });
}

/** The layer canvas's density, its px per css px, of a stage `size` ({ width, height }, css
 *  px) at `dpr`: the screen's, lower past LAYER_CANVAS_PIXELS. */
export function layerDensityOf(size, dpr) {
  const k = Math.min(1, Math.sqrt(LAYER_CANVAS_PIXELS / Math.max(1, (size.width * dpr + 1) * (size.height * dpr + 1))));
  return dpr * k;
}

/**
 * Where the framed stage is drawn: the output's box on screen `rect` (the parent's css px)
 * and `plan`, the stage's. Exact where the lattice is `on` and the plan is as wide as the
 * box in the screen's px and within the caps: its corner on the parent's px grid
 * (round(x·dpr)/dpr), W/dpr × H/dpr, with { W, H, exact: true }; the height the plan's, never
 * the box's (the box is the preview's shape, not the layout's). Else `rect` itself, the same
 * object: during a zoom (the plan is the last width's), past the caps, past the photo's own
 * width, without a frame.
 */
export function stageBoxOf(rect, plan, dpr, { on }) {
  if (!on || !rect || !plan?.size) return rect;
  const { w: W, h: H } = plan.size;
  if (W !== stageWidthOf(rect, dpr) || Math.max(W, H) > MAX_CANVAS_EDGE || W * H > MAX_CANVAS_PIXELS) return rect;
  return { x: Math.round(rect.x * dpr) / dpr, y: Math.round(rect.y * dpr) / dpr, width: W / dpr, height: H / dpr, W, H, exact: true };
}

/** What a canvas put at a box's corner in its parent adds to it so that it is on a px of the
 *  screen (css px): the parent's page corner `parentRect` ({ left, top }) from the screen's px
 *  before it. Both stage canvases add it (one corner rule, R5's C5b). */
export function parentCornerOf(parentRect, dpr) {
  const at = (v) => (Math.round(v * dpr) - v * dpr) / dpr;
  return { x: at(parentRect.left), y: at(parentRect.top) };
}
