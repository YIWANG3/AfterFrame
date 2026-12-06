// How large a canvas Chromium draws (R2's question 4). Past 268,435,456 pixels in all
// (16384 × 16384), or 65535 along an edge, a 2D canvas or an OffscreenCanvas draws
// nothing: its pixels read back empty, toBlob gives null and convertToBlob throws
// (Electron 43.2.0, probed 2026-12-05). A save drawn on one is drawn smaller than that
// instead (saveDocument.js), or not at all where it is to go over the photo.

export const CANVAS_MAX_AREA = 16384 * 16384;
export const CANVAS_MAX_EDGE = 65535;
/** Chromium's limit, as takeCanvasLimit gives it. */
export const CANVAS_LIMIT = Object.freeze({ area: CANVAS_MAX_AREA, edge: CANVAS_MAX_EDGE });

// The e2e backdoor's (window.__afterframeTest.setCanvasAreaLimit): the area the next save
// takes for the limit, so that a spec need not make a photo of 268 million pixels.
let nextArea = null;

export function setCanvasAreaLimit(area) {
  if (!(Number.isInteger(area) && area > 0)) throw new RangeError(`setCanvasAreaLimit: ${area} is no number of pixels`);
  nextArea = area;
}

/** The limit a save goes by, { area, edge }: the backdoor's area, once, where it set one. */
export function takeCanvasLimit() {
  const area = nextArea ?? CANVAS_MAX_AREA;
  nextArea = null;
  return { area, edge: CANVAS_MAX_EDGE };
}

/** Whether a canvas { w, h } is drawn under `limit` (takeCanvasLimit's). */
export const fitsCanvas = ({ w, h }, { area, edge }) => w * h <= area && Math.max(w, h) <= edge;

/** By how much { w, h } is scaled down to fit under `limit`, 1 where it fits. */
export const fitFactor = ({ w, h }, { area, edge }) => Math.min(1, Math.sqrt(area / (w * h)), edge / Math.max(w, h));
