// A piece of the view (R5's C6, the plan's 4.8): what is drawn past the caps a canvas is given
// (canvasHelpers' MAX_CANVAS_EDGE and MAX_CANVAS_PIXELS) is what is seen and a margin about
// it, at the screen's density, not the whole at a density it fits at, stretched. A node past
// its cap (layerCompositor.js) and the framed artboard past its caps (PlanCanvas's window)
// are cut by one rule, and the artboard is put on the layer canvas's px by one rule. Pure.

import { MAX_CANVAS_EDGE, MAX_CANVAS_PIXELS } from "./canvasHelpers";

/** The margins a piece of the view is made with about what is seen, in the target's px: the
 *  first whose piece is within the pixels it may have (the plan's 4.8, risk 8: 256, less
 *  where that is too large, none at the last). */
export const VIEW_MARGINS = Object.freeze([256, 128, 64, 0]);

const areaOf = (rect) => (rect ? rect.width * rect.height : 0);

/**
 * A piece within `maxPixels` px: at the density `d0` with the largest of VIEW_MARGINS whose
 * `needAt(d0, m)` (a rect, or null for none) is within them; where even none is, without a
 * margin at a lower density (to 1/64 px), lowered again till it is (the need at a lower
 * density is a px or two more each way than its share), at most 8 times.
 * @returns {{ d: number, m: number, need: object|null }} the last `needAt` asked
 */
export function pieceWithin(d0, maxPixels, needAt) {
  let [d, m, need] = [d0, 0, null];
  for (m of VIEW_MARGINS) {
    need = needAt(d, m);
    if (areaOf(need) <= maxPixels) break;
  }
  for (let tries = 0; areaOf(need) > maxPixels && d > 1 / 64 && tries < 8; tries += 1) {
    d = Math.max(1 / 64, Math.min(d - 1 / 64, Math.floor(d * Math.sqrt(maxPixels / areaOf(need)) * 64) / 64));
    need = needAt(d, 0);
  }
  return { d, m, need };
}

/**
 * The artboard's box `rect` (css px of the parent) on a canvas whose corner is at `corner` in
 * the parent (parentCornerOf's, css px), `density` px a css px: in whole px from the canvas's
 * corner, each side rounded, a px at least. Where the layer canvas puts the output in a frame
 * (LayerCanvas's `wholePx`), and the framed artboard's window its part of it: the same px.
 */
export function artboardDeviceBox(rect, corner, density) {
  return {
    x: Math.round((rect.x - corner.x) * density), y: Math.round((rect.y - corner.y) * density),
    width: Math.max(1, Math.round(rect.width * density)), height: Math.max(1, Math.round(rect.height * density)),
  };
}

/** How large a canvas the window's composition may make (drawFramed's `limit`, canvasLimit's
 *  form): the caps of the canvas under it, not the largest a canvas draws. The photo blurred
 *  behind a frame is worked on a copy as large as the artboard's box where its blur is light
 *  (frameBackdrop's drawBlurredCover): of the box at 10× on a stage, Chromium's limit, 268 MP,
 *  4.7 to 5.2 s a window and 1.9 GB of GPU memory at a blur of 2 (C6's review, skeptic 1). */
export const WINDOW_LIMIT = Object.freeze({ area: MAX_CANVAS_PIXELS, edge: MAX_CANVAS_EDGE });

/** How much denser than the artboard's stretched canvas a window must be to be drawn over it:
 *  a window no sharper than what is under it is not drawn (a viewport past the layer canvas's
 *  budget at the fit: 1.641 against 1.995 px a css px, C6's measure at 3200 × 1900 css, DPR 2,
 *  with the 16 MP budget before R5's C6c; now a viewport past 24 MP). */
export const WINDOW_GAIN = 1.02;

/**
 * The framed artboard's window (R5's C6, the plan's 2.13): where the canvas the artboard is
 * drawn on is stretched (`stretched`: artboardBacking's caps, 4096 px a side and 16 MP), what
 * of the artboard is on the stage (`viewport`, its css size, the canvases' parent) and a margin
 * about it is drawn over it at the layer canvas's `density`, as a node past its cap is
 * (pieceWithin: 256 to 0 px about it, then a lower density, within `maxPixels`). In whole px of
 * the artboard's box at that density (artboardDeviceBox's: `rect`, `corner`), from its corner.
 * None where the canvas is not stretched, nor where the window is not WINDOW_GAIN denser than
 * it (`underDensity`, its px a css px), unless `always` (on the export's lattice the stage is
 * the file at its width, however dense the canvas under it is).
 * @returns {null | { box, density, margin, x, y, width, height, seen }} `seen`: what of the
 *   artboard is on the stage (no margin), null where none is (then the window is 0 × 0)
 */
export function windowOf({ rect, corner, viewport, density, underDensity, stretched, always = false, maxPixels = MAX_CANVAS_PIXELS }) {
  if (!stretched || !(always || density > WINDOW_GAIN * underDensity)) return null;
  // The stage from the canvas's corner, `m` px about it, on the box at `d`.
  const cut = (box, d, m) => {
    const x0 = Math.max(0, Math.floor(-corner.x * d - m - box.x));
    const y0 = Math.max(0, Math.floor(-corner.y * d - m - box.y));
    const x1 = Math.min(box.width, Math.ceil((viewport.width - corner.x) * d + m - box.x));
    const y1 = Math.min(box.height, Math.ceil((viewport.height - corner.y) * d + m - box.y));
    return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
  };
  let box = null;
  const { d, m, need } = pieceWithin(density, maxPixels, (dAt, mAt) => {
    box = artboardDeviceBox(rect, corner, dAt);
    return cut(box, dAt, mAt);
  });
  const seen = need && m !== 0 ? cut(box, d, 0) : need;
  return { box, density: d, margin: m, ...(need ?? { x: 0, y: 0, width: 0, height: 0 }), seen };
}

/** How much denser than the canvas under it (its px a css px over the canvas's) a window may
 *  be and still be put off while a change is on its way from the panel (R5's C6d, the lead's
 *  decision of 2026-12-18 on C6c's review, S2 #2: the fit put off, a window much denser drawn at
 *  each change, the line between them by the readings). By how much denser, not by the fit: the
 *  gain grows with the zoom from 1 where the artboard passes the caps, so on every screen a
 *  window just past them is put off too (this Mac's window, 1440 × 891 at DPR 2, from 2.42 × to
 *  3.03 × the fit; CI's, 1024 × 681 at DPR 1, from 7.46 × to 9.33 ×; 184 #13g). Read at
 *  eb69689a, bar-id and blur-card on the lattice: at the fit 1.002 to 1.007 at 3200 × 1900 css
 *  (DPR 2, by CDP), 1.035 to 1.039 at 3600 × 2200. The window hidden, 13b's bottom edge on the
 *  bar (the screen's px, 10 % to 90 %; 0.8 with the window, on a px's edge), read at C6d's
 *  review (30467980, gains 1.005 to 1.15 by 0.005, 1.2, 1.25, 1.34, in both windows): at most
 *  1.6 at every gain to 1.34, as at the fit (1.45 on 3200 × 1900); by its phase 0.83 to 0.99 at
 *  its best to 1.05, 1.25 to 1.47 to 1.12, 1.45 and more past; 1.86 at 1.5 (C6d). So to 1.34
 *  hidden is within 13b's sharp edge (BAR_EDGE, 1.65), no softer at its worst than at the fit;
 *  at 1.5 it is not. Hence 1.25, with room below that; a window denser is drawn at each change
 *  as before (73feb68d): zoomed in to 4 × the fit in this Mac's window (1.65), to 10 × in CI's
 *  (1.34). */
export const WINDOW_DEFER_GAIN = 1.25;

/**
 * Whether the window `win` (windowOf's) is put off (R5's C6d): while a change is on its way
 * (`onItsWay`: a panel's slider dragged, a number scrubbed or typed, no step yet), where it is
 * at most WINDOW_DEFER_GAIN denser than the canvas under it (`underDensity`, its px a css px,
 * as windowOf's). Then it is not drawn at each change, and hidden while it shows what is no more:
 * the canvas under it, drawn at each change, is seen; drawn once the change is a step, or once
 * what it shows has been still (PlanCanvas). A denser one is drawn at each change as before:
 * hidden, the artboard would be seen that much softer.
 */
export function windowPutOff(win, underDensity, onItsWay) {
  return !!win && !!onItsWay && win.density <= WINDOW_DEFER_GAIN * underDensity;
}

/** Whether a window drawn (`drawn`, its rect of the artboard's px) holds `seen` (its rect,
 *  or null for none), on a box of the same size and density. */
export function windowCovers(drawn, seen) {
  if (!seen) return true;
  return !!drawn && seen.x >= drawn.x && seen.y >= drawn.y
    && seen.x + seen.width <= drawn.x + drawn.width && seen.y + seen.height <= drawn.y + drawn.height;
}
