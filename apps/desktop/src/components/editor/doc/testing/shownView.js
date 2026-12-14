// The way between the stored numbers of v1 layers and those the editor shows (shownBasis.js)
// for the tests that give it as they gave today's display conversion: a photo of `s1`
// pixels, the part of it the crop keeps and the margins around that, on an artboard that
// hugs the photo as doc/layout.js lays one out. Only tests import this.

import { geometryFromLegacy, makeFrames } from "../../../../../shared/editGeometry.mjs";
import { shownBasisOf } from "../shownBasis";

/**
 * @param {object} of
 *   s1: the photo's pixels { w, h }, upright
 *   crop: the box the crop keeps, { x, y, width, height } or { cx, cy, w, h } of the turned
 *     photo; null for all of it
 *   pad: the margins, in the short edge of what the crop keeps; null for none
 *   quarterTurns, flipX, flipY, freeAngle: the photo's turns, mirrors and angle
 */
export function shownView({ s1, crop = null, pad = null, quarterTurns = 0, flipX = false, flipY = false, freeAngle = 0 }) {
  const geometry = geometryFromLegacy({ quarterTurns, flipX, flipY, freeAngle, normalizedCrop: crop });
  const { s3 } = makeFrames(geometry, { s1 });
  const short = Math.min(s3.w, s3.h);
  const margins = { top: 0, right: 0, bottom: 0, left: 0, ...pad };
  const content = { w: s3.w / short, h: s3.h / short };
  const layout = {
    size: { w: content.w + margins.left + margins.right, h: content.h + margins.top + margins.bottom },
    pad: margins,
    photo: { box: { x: margins.left, y: margins.top, ...content } },
  };
  return shownBasisOf({ geometry, s1, layout });
}
