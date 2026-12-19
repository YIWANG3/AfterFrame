// A text's or a sticker's picture past what a canvas draws (canvasLimit.js): the part of
// it that can land on the target, and only that, on a canvas of its own. A text or a
// sticker is drawn on a canvas of its whole picture first (its glyphs, or the sticker with
// its outline), and that canvas onto the target with its shadows. A picture past 65535 px
// a side or 268,435,456 px in all is a canvas that draws nothing, and drawing from it does
// not throw: the layer was missing from the file, and the save said "Saved" (a line of
// text eight times the photo's width; type or a sticker that bleeds far off a large photo).
//
// The cut is the target, taken into the picture's own px (the inverse of the layer's place
// and turn, less the picture's corner), grown by how far its shadows fall and a pixel, made
// whole px and held to the picture. Only a picture that does not fit is cut: every other
// is drawn whole, its calls as they were. A cut that does not fit either (a target close
// to the limit itself, a huge sticker turned on one) is not drawn smaller or without the
// layer: LayerTooLarge, before anything is written.
//
// The cut is in whole px of the picture's canvas, { x, y, width, height }: the canvas made
// for it is that large, its drawing moved by (-x, -y), and it is drawn where that part of
// the whole picture would be, (x, y) further on. Moved by whole px, what is on it is what
// the whole picture had there.

import { CANVAS_LIMIT, fitsCanvas } from "./canvasLimit";

/** A layer whose part on the target is itself past what a canvas draws: nothing is saved.
 *  `cut` { width, height }: how large that part is, px. */
export class LayerTooLarge extends Error {
  constructor(cut) {
    super(`A layer is too large to draw: its part on the picture is ${cut.width} × ${cut.height} px, past what a canvas draws`);
    this.name = "LayerTooLarge";
    this.cut = cut;
  }
}

// The e2e backdoor's (window.__afterframeTest.setLayerCanvasLimit): the area a layer's
// picture is held to, until it is set back with null, so that a spec need not make a
// target of 268 million pixels to see a cut that does not fit.
let lowered = null;

export function setLayerCanvasLimit(area) {
  if (area !== null && !(Number.isInteger(area) && area > 0)) throw new RangeError(`setLayerCanvasLimit: ${area} is no number of pixels`);
  lowered = area === null ? null : { area, edge: CANVAS_LIMIT.edge };
}

/** The limit a layer's picture goes by, { area, edge }: Chromium's, or the backdoor's. */
export const layerCanvasLimit = () => lowered ?? CANVAS_LIMIT;

/**
 * The part of a layer's picture to draw, where the whole of it is past what a canvas draws.
 * @param {object} picture  { x, y, width, height }: the picture's canvas, whole px; its
 *   corner in the layer's own px, about its place and before its turn, where it is drawn
 * @param {object} place  { x, y, rotation }: the layer's place on the target, px, and its
 *   turn, degrees (the target's transform: translate(x, y), rotate)
 * @param {object} target  { width, height }: what the layer is drawn on, px from (0, 0)
 * @param {object} [o]  reach: how far its shadows fall past what casts them, px
 *   (layerShadows.shadowReach), 0 without any; limit: layerCanvasLimit()'s by default
 * @returns {object|null} null where the whole picture fits: it is drawn whole. Else the cut
 *   { x, y, width, height }, whole px of the picture; empty (width or height 0) where none
 *   of it lands on the target
 * @throws {LayerTooLarge} where the cut does not fit either
 */
export function layerCut(picture, place, target, { reach = 0, limit = layerCanvasLimit() } = {}) {
  if (fitsCanvas({ w: picture.width, h: picture.height }, limit)) return null;
  const angle = ((place.rotation || 0) * Math.PI) / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  // The target's corners in the picture's px: about the place, turned back, less the corner.
  const corners = [[0, 0], [target.width, 0], [0, target.height], [target.width, target.height]].map(([tx, ty]) => {
    const dx = tx - place.x, dy = ty - place.y;
    return [dx * cos + dy * sin - picture.x, -dx * sin + dy * cos - picture.y];
  });
  const grow = reach + 1;
  const xs = corners.map(([u]) => u), ys = corners.map(([, v]) => v);
  const left = Math.max(0, Math.floor(Math.min(...xs) - grow));
  const top = Math.max(0, Math.floor(Math.min(...ys) - grow));
  const right = Math.min(picture.width, Math.ceil(Math.max(...xs) + grow));
  const bottom = Math.min(picture.height, Math.ceil(Math.max(...ys) + grow));
  const cut = { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
  // None of it on the target is nothing to draw, however long the band it would be.
  if (isEmptyCut(cut)) return cut;
  if (!fitsCanvas({ w: cut.width, h: cut.height }, limit)) throw new LayerTooLarge(cut);
  return cut;
}

/** Whether a cut (layerCut's) has nothing of the picture: nothing of it is drawn. */
export const isEmptyCut = (cut) => !!cut && (cut.width === 0 || cut.height === 0);
