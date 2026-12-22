// The photo as an edit leaves it: its turns and flips, the crop cut out of it
// (straightened), the LUT. Nothing around it and nothing on it: the margins,
// the background and the layers go on after (composeArtboard, saveImage).
//
// renderContent makes it at the photo's own resolution, for a file. previewContent
// makes it from pictures that are turned, and graded, already: the preview's. What is cut
// is the render plan's to say (renderPlan.js: latticeOf's cut, pictureCutOf).

import { affine } from "../../../../shared/editGeometry.mjs";
import { IN_MEMORY, buildTransformedCanvas, cutRotatedCrop, getSourceDimensions, releaseCanvasImage } from "./canvasHelpers";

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
 * @param {object} o.cut  what to cut, px of the turned photo { x, y, width, height }, turned
 *   by the angle about its centre
 * @param {Function|null} [o.gradeContent]  the LUT: async (canvas) => graded canvas
 * @param {Function} [o.trace]  called with the name of each step done
 * @param {boolean} [o.inMemory]  the canvases it makes kept in memory (IN_MEMORY), for a
 *   source that is: read without the GPU
 * @returns {Promise<{canvas, fullW, fullH}>} the content, and the turned photo's size
 */
export async function renderContent({ sourceImage, quarterTurns, flipX, flipY, freeAngle, cut, gradeContent = null, trace, inMemory = false }) {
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

  let canvas = cutRotatedCrop(basis, cut, freeAngle, attrs);
  // The turned copy was only there to cut from.
  releaseCanvasImage(transformedFull);
  trace?.("cut");
  // The LUT grades the photo only: margins, washes and layers go on after.
  if (gradeContent) {
    const graded = await gradeContent(canvas);
    releaseCanvasImage(canvas);
    canvas = graded;
  }
  return { canvas, fullW, fullH };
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
 * @param {object} o.rect  what to cut, px of `base` (renderPlan.pictureCutOf)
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
