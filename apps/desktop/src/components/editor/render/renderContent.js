// The photo as an edit leaves it: its turns and flips, the crop cut out of it
// (straightened), the LUT. Nothing around it and nothing on it: the margins,
// the background and the layers go on after (composeArtboard, saveImage).

import { buildTransformedCanvas, cutRotatedCrop, getSourceDimensions, releaseCanvasImage } from "./canvasHelpers";

/** The crop in the pixels of a W×H photo, or the whole photo without one.
 *  Rounded exactly like the preview basis (getOutputDimensions/getContentDims)
 *  so both pipelines share pixels. */
export function contentRect(crop, W, H) {
  return crop
    ? {
        x: Math.round(crop.x * W),
        y: Math.round(crop.y * H),
        width: Math.max(1, Math.round(crop.width * W)),
        height: Math.max(1, Math.round(crop.height * H)),
      }
    : { x: 0, y: 0, width: W, height: H };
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
 * @param {Function|null} [o.gradeContent]  the LUT: async (canvas) => graded canvas
 * @param {Function} [o.trace]  called with the name of each step done
 * @returns {Promise<{canvas, rect, fullW, fullH}>} the content, its rect in
 *   the turned photo, and the turned photo's size
 */
export async function renderContent({ sourceImage, quarterTurns, flipX, flipY, freeAngle, normalizedCrop, gradeContent = null, trace }) {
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
    : buildTransformedCanvas(sourceImage, sourceWidth, sourceHeight, quarterTurns * 90, flipX, flipY);
  const basis = transformedFull || sourceImage;

  const fullW = transformedFull ? transformedFull.width : sourceWidth;
  const fullH = transformedFull ? transformedFull.height : sourceHeight;

  const rect = contentRect(normalizedCrop, fullW, fullH);
  let canvas = cutRotatedCrop(basis, rect, freeAngle);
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
