// The framed stage on the export's lattice (R5's C5b; the owner's decision on 173, 2026-12-16:
// 「改产品，按导出格子画」): in a frame the stage draws the plan a save at the artboard's width
// on screen makes (W, in the screen's px), one to one on the screen's px, so that the stage
// and a file saved at that width put every pixel in the same place. Past the canvases' caps
// too (R5's C6b-2): there what of it is seen is drawn so (PlanCanvas's window) over the plan at
// the photo's own size stretched. Where that cannot be (past the photo's own width, during a
// zoom), the stage is what it was: the plan at the photo's own size, stretched over the
// layout's box. Pure.

import { artboardBacking } from "./artboardBacking";
import { planDocument } from "./renderPlan";

/** How long the output's size on screen is still before what is drawn at it is made at it:
 *  the framed canvas's size, the layer canvas's zoom, the stage's width (useStageWidth). */
export const RESIZE_SETTLE_MS = 150;

/** Past this many px the layer canvas is drawn at a lower density: of the viewport, a budget
 *  apart from canvasHelpers' MAX_CANVAS_PIXELS, which is each picture's, each piece's of the
 *  view and the artboard's and its window's (they stay within 16 MP). 24 MP since R5's C6c (the
 *  owner's 「提到 2400 万」, 2026-12-18; 16 MP before, R5's plan 4.1): the editor full screen on
 *  a 6K Pro Display XDR at DPR 2 (a viewport of about 19.8 MP) or a Studio Display at "More
 *  Space" (about 22.5 MP, 6.3 % under 24) is drawn at the screen's density, and the framed
 *  stage is on the export's lattice there; an 8K at DPR 2 (about 32 MP) is still drawn lower.
 *  The cost is on viewports past 16 MP at their DPR only: the backing up to 96 MB, not 64 (read
 *  at C6c on a page emulated at DPR 2, 30 layers in a frame: 79.4 MB at 3008 × 1692 css, 89.9
 *  MB at 3200 × 1800, and all the page's canvases 19 and 32 MiB more; 96.0 MB at 3600 × 2200,
 *  as at any viewport at or past 24 MP). There the pictures, made at the screen's density, are
 *  larger, and the compositor keeps more for them (layerCacheBytesOf, R5's C6d); and a framed
 *  artboard at the fit past 4096 px wide on the lattice, or off it past 24 MP, gets a window over
 *  it (PlanCanvas): R5's PR says what that costs. */
export const LAYER_CANVAS_PIXELS = 24e6;

/** What the stage's compositor keeps of the layers' pictures (layerCompositor's maxBytes) on a
 *  layer canvas of up to LAYER_CACHE_PIXELS: 96 MiB (R5's plan, risk 19). */
export const LAYER_CACHE_BYTES = 96 * 2 ** 20;
/** The layer canvas's px LAYER_CACHE_BYTES holds for: its budget before R5's C6c, 16 MP. */
export const LAYER_CACHE_PIXELS = 16e6;

/**
 * What the compositor keeps (`bytes`, its maxBytes, LAYER_CACHE_BYTES by default) on a layer
 * canvas of `px` backing px (what is on its ctx): `bytes` up to LAYER_CACHE_PIXELS, as much more
 * past that as the canvas is larger, up to LAYER_CANVAS_PIXELS (144 MiB at 24 MP) and no more
 * (R5's C6d; the lead's decision of 2026-12-18 on C6c's review, S2 #1). Past 16 MP the layer
 * canvas is at the screen's density since C6c, and with it every picture of a node within its
 * cap (its px grow as the canvas's do), but not a piece or a stand-in (canvasHelpers'
 * MAX_CANVAS_PIXELS, layerCompositor's STAND_IN_PIXELS): a budget grown as the canvas is halves
 * nothing that 16 MP's did not, on the same view. With 96 MiB it did (C6c's review, the probe at
 * 3200 × 1800 css, DPR 2, 4× the fit: a text past its cap, its piece 64 MB and its stand-in 16
 * MB, and a sticker beside it: the cache 88.2 MB, over budget, the sticker made at half the
 * density, 2× soft on the screen, where 16 MP read 97.3 MB and 1.186×; 3200 × 1900 alike, 89.2 MB
 * and 2×, 98.5 MB and 1.219×). The cost is on viewports past 16 MP at their DPR only, where the
 * nodes seen and near need more than 96 MiB: the budget at most 48 MiB more (at 24 MP); what is
 * kept can grow by more than that, where 96 MiB had halved it to under 96. Read at C6d (A B B A
 * against R5's eb69689a, DPR 2 emulated): that probe kept 126.1 MiB, not 84.1, at 3200 × 1800
 * css at 4× (the sticker whole, and the stand-in of a text near the view made ahead) and 130.6,
 * not 85.1, at 3200 × 1900, all the page's canvases as much more after a GC (+42.0, +45.5 MiB);
 * framed, +15.4 and +17.3; G13's 30 layers in a frame at the fit, nothing; the renderer's and
 * GPU's working sets within their spread. One run a side at C6d's check: 150.4 MB kept, not 89.8,
 * at 3600 × 2200 at 4× (+57.8 MiB); at 10× all the page's canvases +14.9 to +66.8 MiB (3008 ×
 * 1692 to 3600 × 2200).
 */
export function layerCacheBytesOf(px, bytes = LAYER_CACHE_BYTES) {
  return (bytes * Math.min(LAYER_CANVAS_PIXELS, Math.max(LAYER_CACHE_PIXELS, px))) / LAYER_CACHE_PIXELS;
}

/** The stage's width in the screen's px: the output's box on screen (css px) at `dpr`. */
export const stageWidthOf = (rect, dpr) => Math.round(rect.width * dpr);

/**
 * The width a stage's plan is made at, or null for the plan at the photo's own size: null
 * without a width and at or past the photo's own (`ownW`: that plan is the lattice there).
 * Past the canvases' caps too (R5's C6b-2): see latticeStretched.
 */
export function latticeWidthOf(W, { ownW = null } = {}) {
  if (!(W >= 1)) return null;
  if (ownW !== null && W >= ownW) return null;
  return W;
}

/** Whether the lattice's px (`size`, a plan's { w, h }) are past the framed canvas's caps
 *  (artboardBacking's: 4096 px a side, 16 MP): its canvas is then drawn smaller and stretched,
 *  of the plan at the photo's own size, and what is seen is drawn on the lattice over it. */
export function latticeStretched(size) {
  const { W, H } = artboardBacking({ rect: { width: size.w, height: size.h } });
  return W !== size.w || H !== size.h;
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
 * box in the screen's px: its corner on the parent's px grid (round(x·dpr)/dpr), W/dpr ×
 * H/dpr, with { W, H, exact: true }, and `windowed: true` past the canvas's caps
 * (latticeStretched); the height the plan's, never the box's (the box is the preview's shape,
 * not the layout's). Else `rect` itself, the same object: during a zoom (the plan is the last
 * width's), past the photo's own width, without a frame.
 */
export function stageBoxOf(rect, plan, dpr, { on }) {
  if (!on || !rect || !plan?.size) return rect;
  const { w: W, h: H } = plan.size;
  if (W !== stageWidthOf(rect, dpr)) return rect;
  return {
    x: Math.round(rect.x * dpr) / dpr, y: Math.round(rect.y * dpr) / dpr, width: W / dpr, height: H / dpr, W, H, exact: true,
    ...(latticeStretched(plan.size) && { windowed: true }),
  };
}

/** What a canvas put at a box's corner in its parent adds to it so that it is on a px of the
 *  screen (css px): the parent's page corner `parentRect` ({ left, top }) from the screen's px
 *  before it. Both stage canvases add it (one corner rule, R5's C5b). */
export function parentCornerOf(parentRect, dpr) {
  const at = (v) => (Math.round(v * dpr) - v * dpr) / dpr;
  return { x: at(parentRect.left), y: at(parentRect.top) };
}
