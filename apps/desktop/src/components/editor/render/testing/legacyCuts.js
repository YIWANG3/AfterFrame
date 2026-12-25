// The whole pixels a crop came to before every cut was the render plan's (RC1's P1-C2;
// renderPlan.js: latticeOf's cut, pictureCutOf), frozen: the canvas save's (contentRect,
// getOutputDimensions) and the preview's (previewCutRect, previewContentRect,
// getContentDims), as render/renderContent.js and imageMath.js had them. What the frozen
// draft is made with (todaysDraft.js), and what the plan's are compared with. And the
// margins the view was fitted by, worked out of a crop on the preview's pixels (laidOut):
// what a document's layout has in the margins, but for the rounding of those. Only tests
// import this.

import { steady } from "../../../../utils/math";
import { getNormalizedCrop, resolveCanvasPad } from "../../imageMath";

const wholePixels = ({ x, y, width, height }) => ({
  x: Math.round(x),
  y: Math.round(y),
  width: Math.max(1, Math.round(width)),
  height: Math.max(1, Math.round(height)),
});

const cropIn = (crop, W, H) => (crop
  ? { x: crop.x * W, y: crop.y * H, width: crop.width * W, height: crop.height * H }
  : { x: 0, y: 0, width: W, height: H });

/** The crop in the pixels of a W×H photo, or the whole photo without one. */
export function contentRect(crop, W, H) {
  return wholePixels(cropIn(crop, W, H));
}

/** A rect of a W×H picture as the preview cut it: whole pixels, moved back by the pixel that
 *  rounding can put it past the right or the bottom edge; with an angle it stays. */
export function previewCutRect(rect, W, H, freeAngle = 0) {
  const r = wholePixels({ x: steady(rect.x), y: steady(rect.y), width: steady(rect.width), height: steady(rect.height) });
  if (freeAngle) return r;
  return { ...r, x: Math.max(0, Math.min(r.x, W - r.width)), y: Math.max(0, Math.min(r.y, H - r.height)) };
}

/** contentRect for a cut the preview made of a W×H picture. */
export function previewContentRect(crop, W, H, freeAngle = 0) {
  return previewCutRect(cropIn(crop, W, H), W, H, freeAngle);
}

/** The crop of the turned preview, or all of it without one, in whole pixels. */
export function getContentDims(transformedPreview, crop) {
  const w = transformedPreview.width;
  const h = transformedPreview.height;
  if (!crop) return { width: w, height: h };
  return {
    width: Math.max(1, Math.round(steady(crop.width * w))),
    height: Math.max(1, Math.round(steady(crop.height * h))),
  };
}

/** What editorView's placeEdit is given of a crop, { crop, angle, canvas }: with the margins it
 *  comes to on this preview. */
export function laidOut({ crop, angle, canvas }, transformedPreview) {
  const { width, height } = getContentDims(transformedPreview, getNormalizedCrop({ crop, freeAngle: angle }));
  return { crop, angle, pad: resolveCanvasPad(canvas, width, height) };
}

/** The content expanded by `pad` margins (fractions of its short edge); without margins
 *  the content itself. */
export function getOutputDimensions(transformedPreview, pad, crop) {
  const p = { top: 0, right: 0, bottom: 0, left: 0, ...(pad || {}) };
  const c = getContentDims(transformedPreview, crop);
  const short = Math.min(c.width, c.height);
  return {
    width: Math.round(c.width + (p.left + p.right) * short),
    height: Math.round(c.height + (p.top + p.bottom) * short),
  };
}
