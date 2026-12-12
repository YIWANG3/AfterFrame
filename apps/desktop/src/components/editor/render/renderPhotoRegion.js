// A part of the photo as a picture of its own: the crop box, or a `region` in
// its place, turned, mirrored and straightened as it is on screen. No LUT, no
// layers, no border. What the sticker tool hands to the segmentation tool.
//
// A region is another crop box ({ cx, cy, w, h } in S2n: upright on screen, the
// photo turned under it by the straighten angle), so everything here is the
// geometry of shared/editGeometry.mjs with the box exchanged. No React and no
// view in it: only the geometry, the region and the photo.

import { affine } from "../../../../shared/editGeometry.mjs";
import { decodeWithin, getSourceDimensions, releaseCanvasImage } from "./canvasHelpers";
import { encodeCanvas } from "./encodeCanvas";
import { MIN_REGION_EDGE, REGION_MAX_EDGE, planRegion } from "./renderPlan";

// What to draw is the render plan's: a layer's `geometry` (renderPlan.js, planRegion).
// The sticker tool draws it from here until R4's C6 draws the layer's plan.
export { MIN_REGION_EDGE, REGION_MAX_EDGE, planRegion };

// The plan's picture, on a canvas that keeps the photo's transparency. The
// caller releases it.
export function renderPhotoRegion(source, { size, matrix }) {
  const canvas = document.createElement("canvas");
  canvas.width = size.w;
  canvas.height = size.h;
  const context = canvas.getContext("2d");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.setTransform(...affine.toCanvas(matrix));
  context.drawImage(source, 0, 0);
  return canvas;
}

// The same as the bytes of a PNG: { pngBytes, width, height }, or
// { tooSmall: true }. `source` is the decoded photo: an <img>, or the canvas
// that stands in for one too large to decode (useEditorImage).
export async function photoRegionPng(source, { geometry, region = null }) {
  const { width, height } = getSourceDimensions(source);
  const plan = planRegion({ geometry, region, s1: { w: width, h: height } });
  if (plan.tooSmall) return { tooSmall: true };
  // Off the main thread, as a save does it (saveImage).
  if (typeof source.decode === "function") await decodeWithin(source, "sticker");
  const canvas = renderPhotoRegion(source, plan);
  try {
    const pngBytes = await encodeCanvas(canvas, "image/png");
    return { pngBytes, width: plan.size.w, height: plan.size.h };
  } finally {
    releaseCanvasImage(canvas);
  }
}
