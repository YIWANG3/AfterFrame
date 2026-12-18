// A piece of the view (R5's C6, the plan's 4.8): what is drawn past the caps a canvas is given
// (canvasHelpers' MAX_CANVAS_EDGE and MAX_CANVAS_PIXELS) is what is seen and a margin about
// it, at the screen's density, not the whole at a density it fits at, stretched. A node past
// its cap (layerCompositor.js) and the framed artboard past its caps (PlanCanvas's window)
// are cut by one rule, and the artboard is put on the layer canvas's px by one rule. Pure.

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
