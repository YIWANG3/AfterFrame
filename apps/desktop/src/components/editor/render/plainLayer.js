// The photo's layer at the plan's `plain` stage, of the preview (R4's 丙 13): the photo as
// it is seen, cut, straightened and graded, with no margins and no nodes. What the photo's
// row in the layers panel, the layout's samples, the Frame tool's thumbnails and the
// colours of a palette background are made of. Planned for a document of the photo alone,
// of the edit as it is now, and drawn by the canvas executor's paint(), cut of the turned
// preview.

import { geometryFromLegacy } from "../../../../shared/editGeometry.mjs";
import { photoDoc } from "../doc/photoDoc";
import { paint } from "./executors/canvas2d";
import { pictureCutOf, planDocument } from "./renderPlan";
import { sourceId } from "./roiRaster";

/**
 * The plan of it.
 * @param {object} edit  what geometryFromLegacy takes: { quarterTurns, flipX, flipY,
 *   freeAngle, crop, overflow }, the editor's state's
 * @param {object} o  s1: the photo's own size { w, h }; tier: the turned preview's { w, h }
 */
export function plainLayerPlan(edit, { s1, tier }) {
  const doc = photoDoc({ s1, photo: { geometry: geometryFromLegacy(edit) } });
  return planDocument(doc, null, { kind: "layer", stage: "plain", tier }, { sources: { s1: { w: s1.w, h: s1.h } } });
}

/**
 * It drawn, on a canvas of its own that the caller releases.
 * @param {object} plan  plainLayerPlan's
 * @param {object} picture  pickPicture's of the preview tier
 * @param {number} strength  the LUT's, 0..1 (none drawn where the picture has no graded copy)
 */
export function drawPlainLayer(plan, picture, strength) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(plan.size.w));
  canvas.height = Math.max(1, Math.round(plan.size.h));
  paint(plan, {}, canvas.getContext("2d"), { layers: false, picture, strength });
  return canvas;
}

/**
 * What of the turned preview `base` it is, { x, y, width, height } in its px: plainLayerPlan's
 * cut, without the plan.
 */
export function plainCutOf(edit, { s1, base }) {
  return pictureCutOf(geometryFromLegacy(edit), { s1, size: { w: base.width, h: base.height } });
}

/**
 * What its pixels are, without the strength: the turned preview `base`, the cut, the angle
 * and the LUT it is graded by (`grade`, null for none). A view moved or zoomed leaves it
 * alone.
 */
export function plainPartsKey(edit, { s1, base, grade = null }) {
  return [sourceId(base), Object.values(plainCutOf(edit, { s1, base })).join(), edit.freeAngle || 0, grade ?? "none"].join("|");
}
