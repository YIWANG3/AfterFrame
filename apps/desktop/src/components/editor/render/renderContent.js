// The photo as an edit leaves it: its turns and flips, the crop cut out of it
// (straightened), the LUT. Nothing around it and nothing on it: the margins,
// the background and the layers go on after (composeArtboard, saveImage).
//
// renderContent makes it at the photo's own resolution, for a file. previewContent
// makes it from pictures that are turned, and graded, already: the preview's.

import { affine } from "../../../../shared/editGeometry.mjs";
import { steady } from "../../../utils/math";
import { IN_MEMORY, buildTransformedCanvas, cutRotatedCrop, getSourceDimensions, releaseCanvasImage } from "./canvasHelpers";

const wholePixels = ({ x, y, width, height }) => ({
  x: Math.round(x),
  y: Math.round(y),
  width: Math.max(1, Math.round(width)),
  height: Math.max(1, Math.round(height)),
});

const cropIn = (crop, W, H) => (crop
  ? { x: crop.x * W, y: crop.y * H, width: crop.width * W, height: crop.height * H }
  : { x: 0, y: 0, width: W, height: H });

/** The crop in the pixels of a W×H photo, or the whole photo without one. Rounded
 *  like the preview basis (getOutputDimensions/getContentDims), so both pipelines
 *  share pixels; but not from steady lengths, which only what is on screen needs. */
export function contentRect(crop, W, H) {
  return wholePixels(cropIn(crop, W, H));
}

/** A rect of a W×H picture as the preview cuts it: whole pixels, of the size
 *  getContentDims gives (and contentRect, but for a length within a thousandth of half
 *  a pixel), and moved back by the pixel that rounding can put it past the right or the
 *  bottom edge, where the cut would end in a transparent line. With an angle it stays:
 *  the upright box of a straightened photo may reach past it. The same cut of a crop
 *  that is the same but for a rounding (steady), as a cut that is another is made anew. */
export function previewCutRect(rect, W, H, freeAngle = 0) {
  const r = wholePixels({ x: steady(rect.x), y: steady(rect.y), width: steady(rect.width), height: steady(rect.height) });
  if (freeAngle) return r;
  return { ...r, x: Math.max(0, Math.min(r.x, W - r.width)), y: Math.max(0, Math.min(r.y, H - r.height)) };
}

/** contentRect for a cut the preview makes of a W×H picture. */
export function previewContentRect(crop, W, H, freeAngle = 0) {
  return previewCutRect(cropIn(crop, W, H), W, H, freeAngle);
}

/**
 * Cut the edit's content out of the photo, at the photo's own resolution. The
 * caller has the photo decoded (canvasHelpers.decodeWithin) and releases the
 * canvas.
 *
 * @param {object} o
 * @param {CanvasImageSource} o.sourceImage
 * @param {number} o.quarterTurns
 * @param {boolean} o.flipX
 * @param {boolean} o.flipY
 * @param {number} o.freeAngle
 * @param {object|null} o.normalizedCrop  fractions of the turned photo
 * @param {object} [o.cut]  what to cut instead, px of the turned photo (a render plan's,
 *   renderPlan.latticeOf): turned by the angle about its centre; contentRect of the crop
 *   where it is not given
 * @param {Function|null} [o.gradeContent]  the LUT: async (canvas) => graded canvas
 * @param {Function} [o.trace]  called with the name of each step done
 * @param {boolean} [o.inMemory]  the canvases it makes kept in memory (IN_MEMORY), for a
 *   source that is: read without the GPU
 * @returns {Promise<{canvas, rect, fullW, fullH}>} the content, its rect in
 *   the turned photo, and the turned photo's size
 */
export async function renderContent({ sourceImage, quarterTurns, flipX, flipY, freeAngle, normalizedCrop, cut = null, gradeContent = null, trace, inMemory = false }) {
  const attrs = inMemory ? IN_MEMORY : undefined;
  const { width: sourceWidth, height: sourceHeight } = getSourceDimensions(sourceImage);
  // Quarter turns + flips only: that is the basis the preview, the crop rect and
  // the layers are expressed in. The free angle is applied when the crop is cut
  // (photo turns under the axis-aligned crop box, about the box's centre).
  // With no turn, no flip and no free angle the crop is a plain 1:1 copy of
  // photo pixels, so it is cut straight from the photo, without a full-size
  // copy of it first: the same bytes come out. A free angle resamples, and
  // Chromium resamples a picture a little differently from a canvas copy of
  // it, so a straightened photo still goes through the copy.
  const direct = ((quarterTurns % 4) + 4) % 4 === 0 && !flipX && !flipY && !freeAngle;
  const transformedFull = direct
    ? null
    : buildTransformedCanvas(sourceImage, sourceWidth, sourceHeight, quarterTurns * 90, flipX, flipY, attrs);
  const basis = transformedFull || sourceImage;

  const fullW = transformedFull ? transformedFull.width : sourceWidth;
  const fullH = transformedFull ? transformedFull.height : sourceHeight;

  const rect = cut ?? contentRect(normalizedCrop, fullW, fullH);
  let canvas = cutRotatedCrop(basis, rect, freeAngle, attrs);
  // The turned copy was only there to cut from.
  releaseCanvasImage(transformedFull);
  trace?.("cut");
  // The LUT grades the photo only: margins, washes and layers go on after.
  if (gradeContent) {
    const graded = await gradeContent(canvas);
    releaseCanvasImage(canvas);
    canvas = graded;
  }
  return { canvas, rect, fullW, fullH };
}

const isIdentity = (m) => m.every((v, i) => v === IDENTITY[i]);
const IDENTITY = affine.identity();

/**
 * A picture of the photo and over it its copy graded by a LUT (as large), mixed at the
 * LUT's `strength` on `ctx`, which is not cleared: added, each by its share. What is part
 * transparent stays so by as much (one drawn over the other would cover more), as in the
 * save's mix. The one mix there is (R4's 丙 10): mixContent's, the stage's, drawView's.
 * Without a graded copy, or at no strength, the picture; at the whole of it, the copy.
 * @param {CanvasRenderingContext2D} ctx  drawn on as it is; its alpha and compositing
 *   are left as the mix leaves them, for the caller to set back
 * @param {number[]} [matrix]  the pictures' px → ctx's, set where it is not the identity;
 *   else ctx's transform is left as it is
 */
export function mixInto(ctx, base, graded, strength = 1, matrix = null) {
  if (matrix && !isIdentity(matrix)) ctx.setTransform(...affine.toCanvas(matrix));
  if (!graded || !(strength > 0)) {
    ctx.drawImage(base, 0, 0);
    return;
  }
  if (strength >= 1) {
    ctx.drawImage(graded, 0, 0);
    return;
  }
  ctx.globalAlpha = 1 - strength;
  ctx.drawImage(base, 0, 0);
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = strength;
  ctx.drawImage(graded, 0, 0);
}

/** Two cuts of one size, the photo's and the photo's graded by a LUT, mixed at the
 *  LUT's `strength` (mixInto) on a canvas of their size. */
export function mixContent(baseCut, gradedCut, strength) {
  const canvas = document.createElement("canvas");
  canvas.width = baseCut.width;
  canvas.height = baseCut.height;
  mixInto(canvas.getContext("2d"), baseCut, gradedCut, strength);
  return canvas;
}

/**
 * The content cut out of a picture of the photo as it is turned and mirrored (its
 * preview), straightened, and graded if there is a graded copy of that picture. The
 * caller owns the canvas.
 *
 * @param {object} o
 * @param {HTMLCanvasElement} o.base
 * @param {HTMLCanvasElement|null} [o.graded]  `base` under the whole of the LUT
 * @param {number} [o.strength]  the LUT's, 0..1
 * @param {object} o.rect  what to cut, px of `base` (previewContentRect)
 * @param {number} [o.freeAngle]
 */
export function previewContent({ base, graded = null, strength = 1, rect, freeAngle = 0 }) {
  if (!graded || strength <= 0) return cutRotatedCrop(base, rect, freeAngle);
  const gradedCut = cutRotatedCrop(graded, rect, freeAngle);
  if (strength >= 1) return gradedCut;
  const baseCut = cutRotatedCrop(base, rect, freeAngle);
  const mixed = mixContent(baseCut, gradedCut, strength);
  releaseCanvasImage(baseCut);
  releaseCanvasImage(gradedCut);
  return mixed;
}
