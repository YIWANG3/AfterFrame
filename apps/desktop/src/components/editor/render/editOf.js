// The photo's geometry in the three forms its pixels are drawn and kept by. Each is worked
// out once for a geometry, which nothing changes in place: the same object for the same one.
//
// They are three because the last digits of a crop count. By way of its corner a crop's
// centre can come back a digit off, and a cut that begins on half a pixel then goes the other
// way: what is cut of the photo has the centre as the document has it (freedGeometry). What
// the main process is told is the corner, held inside the photo (editOf), and what is found or
// sampled in the photo goes by that box (clampedGeometry).

import { d4ToLegacy, geometryFromLegacy } from "../../../../shared/editGeometry.mjs";
import { getNormalizedCrop } from "../imageMath";

const once = (make) => {
  const made = new WeakMap(); // geometry → what is made of it
  return (geometry) => {
    if (!made.has(geometry)) made.set(geometry, make(geometry));
    return made.get(geometry);
  };
};

/**
 * What the photo is turned, mirrored, straightened and cut by, in the words of the main
 * process (sharp) and of renderContent.
 * @param {object} geometry  the photo's
 * @returns {{ quarterTurns, flipX, flipY, freeAngle, normalizedCrop }}  normalizedCrop: the crop
 *   by its corner { x, y, width, height }, held inside the photo where it is not straightened
 *   and may not leave it (imageMath.getNormalizedCrop)
 */
export const editOf = once(({ orient, angle, crop, overflow }) => ({
  ...d4ToLegacy(orient),
  freeAngle: angle,
  normalizedCrop: getNormalizedCrop({ crop, freeAngle: angle, overflow }),
}));

/** The photo's own geometry but for the ratio its crop is held to, which draws nothing: the
 *  crop's centre and whether it may leave the photo are as they are. What the photo as it is
 *  seen is cut by (plainLayer.js, stageDraft.js). */
export const freedGeometry = once(({ orient, angle, crop, overflow }) => (
  geometryFromLegacy({ ...d4ToLegacy(orient), freeAngle: angle, crop, overflow })
));

/** The photo's geometry with editOf's box for its crop, as held inside the photo as that is, and
 *  with nothing said of leaving it: what the sharp raster, the LUTs' thumbnails and the cut-out
 *  go by. */
export const clampedGeometry = once((geometry) => geometryFromLegacy(editOf(geometry)));
