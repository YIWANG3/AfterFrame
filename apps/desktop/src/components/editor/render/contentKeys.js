// Keys that say what a picture of the photo is (docs/edit-document.md 5.1): two pictures with
// one key are the same pixels. R4 makes only the first of them.

import { stableHash } from "../../../../shared/editGeometry.mjs";

// A number to 1e-6 of what it is in: a turn or a drag leaves rounding errors in a crop or an
// angle that draw the same pixels, a move of the crop is more than that.
function steady(value) {
  if (typeof value === "number") return Math.round(value * 1e6) / 1e6 + 0;
  if (Array.isArray(value)) return value.map(steady);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, steady(v)]));
  return value;
}

/**
 * The photo node's content with no adjustments (contentKey with the adjustments left out):
 * what the layer is at the plan's geometry or before-lut stage.
 * @param {object} o
 *   geometry: the node's (shared/editGeometry.mjs)
 *   rendition: which picture of the photo its pixels are of (a renditionKey, or what stands
 *     in for one: the preview's identity)
 *   s1: that picture's size { w, h }
 */
export function contentKey0({ geometry, rendition, s1 }) {
  return stableHash({ geometry: steady(geometry), rendition, s1: { w: s1.w, h: s1.h } });
}
