// What crop_assets' arguments cut out of a photo, in the terms of the shared
// geometry (../../shared/editGeometry.mjs): the flips, then the turns, then the
// angle about the middle of the box, which is of the turned photo. Only which
// box; ../ipc/saveFile.js puts it on whole pixels, once, as it does an editor's.

const { affine, cropFits, geometryFromLegacy, makeFrames } = require("../../shared/editGeometry.mjs");
const { turnsError } = require("../../shared/saveQuality.mjs");

const GRAVITIES = Object.freeze(["center", "top", "bottom", "left", "right"]);

// Closer than this (px) to the photo's edge, a box touches it and has none of it.
const TOUCHES = 1e-6;

// "4:3" → 4 / 3 ("4x3" too).
function parseRatio(value) {
  const sides = String(value).split(/[:x]/).map(Number);
  if (sides.length !== 2 || !sides.every((side) => Number.isFinite(side) && side > 0)) {
    throw new Error(`invalid ratio ${JSON.stringify(value)}; expected like '4:3'`);
  }
  return sides[0] / sides[1];
}

function parseRect(rect) {
  const box = { x: Number(rect.x) || 0, y: Number(rect.y) || 0, width: Number(rect.w), height: Number(rect.h) };
  if (!Object.values(box).every(Number.isFinite) || box.width <= 0 || box.height <= 0) {
    throw new Error(`rect needs a w and an h above 0, as fractions of the photo: ${JSON.stringify(rect)}`);
  }
  return box;
}

/**
 * The arguments, checked before any photo is read: what is wrong with them is
 * wrong for every photo.
 * @param {object} args  crop_assets'
 * @returns {object} { quarterTurns, freeAngle, flipX, flipY, rect, ratio, gravity }:
 *   rect { x, y, width, height } or null, ratio a number or null
 */
function cropRequest(args) {
  const quarterTurns = Number(args.quarter_turns) || 0;
  const refused = turnsError(quarterTurns);
  if (refused) throw new Error(refused);
  const gravity = String(args.gravity || "center");
  if (!GRAVITIES.includes(gravity)) throw new Error(`gravity must be one of ${GRAVITIES.join(", ")}, not ${JSON.stringify(gravity)}`);
  return {
    quarterTurns,
    freeAngle: Number(args.free_angle) || 0,
    flipX: !!args.flip_x,
    flipY: !!args.flip_y,
    rect: args.rect ? parseRect(args.rect) : null,
    ratio: args.ratio ? parseRatio(args.ratio) : null,
    gravity,
  };
}

// The largest box of the ratio in a w × h photo. It is on whole pixels to begin
// with: of an odd number of spare pixels the extra one is cut from the right (the
// bottom), and the rounding after this has nothing left to round.
function ratioBox(ratio, gravity, { w, h }) {
  const wide = w / h > ratio;
  const width = wide ? Math.max(1, Math.round(h * ratio)) : w;
  const height = wide ? h : Math.max(1, Math.round(w / ratio));
  const along = (spare, start, end) => {
    if (gravity === start) return 0;
    return gravity === end ? spare : Math.floor(spare / 2);
  };
  return {
    x: along(w - width, "left", "right") / w,
    y: along(h - height, "top", "bottom") / h,
    width: width / w,
    height: height / h,
  };
}

// The rect inside the photo: one that starts before the left or the top edge is
// moved in to it, what then reaches past the right or the bottom is cut short.
function clipped({ x, y, width, height }) {
  const left = Math.max(0, x);
  const top = Math.max(0, y);
  return { x: left, y: top, width: Math.min(width, 1 - left), height: Math.min(height, 1 - top) };
}

// Is nothing of the photo under the box? Two rectangles are apart where they are
// along an axis of the one or of the other: the photo's (S2), or the box's (S3).
function missesPhoto({ s2, s3, M }) {
  const apart = (m, of, from) => {
    const box = affine.bbox(affine.quad(m, { x: 0, y: 0, w: of.w, h: of.h }));
    return box.x >= from.w - TOUCHES || box.y >= from.h - TOUCHES
      || box.x + box.w <= TOUCHES || box.y + box.h <= TOUCHES;
  };
  return apart(M("S3", "S2"), s3, s2) || apart(M("S2", "S3"), s2, s3);
}

/**
 * The box a request cuts out of one photo.
 * @param {object} request  cropRequest's
 * @param {object} s1  the photo's size { w, h }, upright
 * @returns {object} { crop, overflow }: the box { x, y, width, height }, fractions of
 *   the turned photo, null for all of it; and whether it leaves the photo, which only
 *   one under an angle does (what no photo covers is empty). That one is the box asked
 *   for; sharpLattice then moves it in to the rectangle around the turned photo, and cuts
 *   it down to that where it is larger
 * @throws {RangeError} for a rect with nothing of the photo in it
 */
function cropBox({ quarterTurns, freeAngle, flipX, flipY, rect, ratio, gravity }, s1) {
  // The ratio comes with no turn (crop_assets refuses the two together).
  if (ratio) return { crop: ratioBox(ratio, gravity, s1), overflow: false };
  const cutting = (normalizedCrop) => {
    const geometry = geometryFromLegacy({ quarterTurns, flipX, flipY, freeAngle, normalizedCrop });
    return { geometry, frames: makeFrames(geometry, { s1 }) };
  };
  if (rect && missesPhoto(cutting(rect).frames)) {
    const { x, y, width: w, height: h } = rect;
    throw new RangeError(`rect is outside the photo: ${JSON.stringify({ x, y, w, h })}`);
  }
  const crop = rect && !freeAngle ? clipped(rect) : rect;
  const { geometry, frames } = cutting(crop);
  return { crop, overflow: !cropFits(geometry, frames.s2) };
}

module.exports = { GRAVITIES, cropRequest, cropBox };
