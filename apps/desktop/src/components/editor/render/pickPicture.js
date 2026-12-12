// Which picture of the photo a view is drawn from, and how its px are the photo's own (R4's
// 丙 3). The plan does not pick: whoever draws does, with what it has. The sharp raster of
// the crop (roiRaster.js) where it covers what is seen and, under a LUT, its graded copy has
// come; the preview otherwise. One frame shows one or the other whole: never a picture
// ungraded where the LUT is on, nor a raster that leaves part of the content out.

import { affine } from "../../../../shared/editGeometry.mjs";
import { roiCovers, roiPaint, sourceId } from "./roiRaster";

/** The tier a picture is drawn from, of what there is: the raster as long as it is graded as
 *  the preview is, the preview wherever there is none (the rule usePlainPreview had).
 *    roi       the raster, or null
 *    lutId     the LUT the preview is shown under, or null
 *    gradedRoi the raster's copy graded by a LUT, { id }, or null */
export function pickTier({ roi, lutId = null, gradedRoi = null }) {
  if (!roi) return "preview";
  return lutId === null || gradedRoi?.id === lutId ? "roi" : "preview";
}

const there = (canvas) => !!canvas?.width;

/**
 * The pictures of the photo there are to draw a view from.
 * @param {object} o
 *   preview: the photo's preview, not turned (previewSource); gradedPreview: it under the
 *     whole of the LUT (useLutTool), gradedId: which LUT
 *   transformedPreview, gradedTransformed: the two turned and mirrored as the photo is
 *   roi: the sharp raster { key, box, size, canvas } (useRoiRaster); gradedRoi: its copy
 *     under the LUT { key, id, canvas }
 *   lutShown: whether the LUT is seen (useLutTool's `shown`: not while comparing, nor at 0)
 *   frames: makeFrames of the photo at its own pixels (S1): the raster's box is of them
 *   s1: the photo's own size { w, h }, frames.s1 where it is not given
 * @returns {{ preview, roi, lutId }} each { base, graded, toS1, turned, tier, key } or null:
 *   base, graded the picture and its graded copy as they lie (not turned), graded null
 *   where the LUT is not seen; toS1 their px → S1 px; turned the same turned and mirrored
 *   as the photo is ({ base, graded, matrix, size }: drawn through `matrix` on a canvas of
 *   `size`, 1:1); key what tells it from another picture of the photo. The raster is null
 *   where it does not cover what is seen, or its graded copy has not come
 */
export function picturesOf({
  preview, gradedPreview = null, gradedId = null, transformedPreview, gradedTransformed = null,
  roi = null, gradedRoi = null, lutShown = false, frames = null, s1 = frames?.s1 ?? null,
}) {
  if (!there(preview) || !there(transformedPreview) || !(s1?.w > 0 && s1?.h > 0)) return { preview: null, roi: null, lutId: null };
  const sameSize = (a, b) => there(a) && a.width === b.width && a.height === b.height;
  const lut = !!lutShown && sameSize(gradedTransformed, transformedPreview) && sameSize(gradedPreview, preview);
  const lutId = lut ? gradedId : null;
  const previewPicture = {
    base: preview,
    graded: lut ? gradedPreview : null,
    toS1: affine.scale(s1.w / preview.width, s1.h / preview.height),
    turned: {
      base: transformedPreview,
      graded: lut ? gradedTransformed : null,
      matrix: affine.identity(),
      size: { w: transformedPreview.width, h: transformedPreview.height },
    },
    tier: "preview",
    key: `preview|${sourceId(transformedPreview)}`,
  };
  const covers = !!(frames && roi && there(roi.canvas) && roiCovers(roi, frames));
  const graded = lut ? gradedRoi?.canvas ?? null : null;
  const serves = covers && pickTier({ roi, lutId, gradedRoi }) === "roi" && (!lut || there(graded));
  if (!serves) return { preview: previewPicture, roi: null, lutId };
  const { box, size } = roi;
  const turnedRoi = roiPaint(frames, roi);
  return {
    preview: previewPicture,
    roi: {
      base: roi.canvas,
      graded,
      toS1: affine.mul(affine.translate(box.x, box.y), affine.scale(box.w / size.w, box.h / size.h)),
      turned: { base: roi.canvas, graded, matrix: turnedRoi.matrix, size: turnedRoi.size },
      tier: "roi",
      key: roi.key,
    },
    lutId,
  };
}

/**
 * The picture to draw a view from (picturesOf), and the one under it: { ...picture, lutId,
 * lower }, `lower` the preview where the raster is drawn (what a draw falls back to where
 * the raster has been let go of since). `tier` "auto" the raster where it serves, else the
 * preview; "preview" or "roi" that one, null where there is none.
 */
export function pickPicture(input, { tier = "auto" } = {}) {
  const { preview, roi, lutId } = picturesOf(input);
  const chosen = tier === "preview" ? preview : tier === "roi" ? roi : roi ?? preview;
  return chosen && { ...chosen, lutId, lower: chosen === roi ? preview : null };
}
