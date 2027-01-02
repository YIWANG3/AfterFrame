// A crop, and what is attached to the photo, on another picture of the same scene that is of
// another shape: another rendition of the photo (state/cropGestures.js, useCarriedCrop.js),
// or a picture made of it (photoSources.js). Fractions of the one are not those of the other,
// so they are scaled from its middle: the two lie middle on middle, as large as the one goes
// into the other.

import { scaledNodeSizes } from "./nodeSizes";

// Less apart is as good as the same shape. Past 0.5% by what no two sizes in whole px are, so
// that the way there and the way back never fall on two sides of it by a float.
const SAME_WITHIN = 1.005 + 1e-9;

/**
 * How the fractions of one picture, as [x, y] factors from its middle, are another's; null
 * where they are as good as the same shape, and the fractions are the same ones.
 * @param {{ width, height }} from  in px of any scale; and `to`
 * @param {boolean} first  `from` is the one the photo was opened with, all of which is in the
 *   others; that makes the way back the same way
 */
export function shapeChange(from, to, first) {
  const shape = (from.width / from.height) / (to.width / to.height);
  if (Math.max(shape, 1 / shape) < SAME_WITHIN) return null;
  // Px of `to` to a px of `from`.
  const scale = first
    ? Math.min(to.width / from.width, to.height / from.height)
    : 1 / Math.min(from.width / to.width, from.height / to.height);
  return [(from.width * scale) / to.width, (from.height * scale) / to.height];
}

// All of a side, where it is but for a float: there and back is not quite it, and what goes by
// whether the photo is cropped (slices.js isWholeCrop) would say it is.
const orAll = (side) => (Math.abs(side - 1) < 1e-9 ? 1 : side);

/** A crop box by such factors, which are of the turned picture, as the box is. */
export const scaledCrop = ({ cx, cy, w, h }, [x, y]) => ({ cx: 0.5 + (cx - 0.5) * x, cy: 0.5 + (cy - 0.5) * y, w: orAll(w * x), h: orAll(h * y) });

/** What such factors make of a node with an anchor, as a patch for it: its point of the
 *  picture, and its sizes, which are of the picture's width. They are of the picture as it is
 *  not turned, as the anchor is. */
export function scaledOnPhoto(node, [x, y]) {
  const { u, v } = node.anchor;
  return { ...scaledNodeSizes(node, x), anchor: { u: 0.5 + (u - 0.5) * x, v: 0.5 + (v - 0.5) * y } };
}
