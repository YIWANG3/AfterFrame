// A part of the photo as a picture of its own: the crop box, or a `region` in
// its place, turned, mirrored and straightened as it is on screen. No LUT, no
// layers, no border. What the sticker tool hands to the segmentation tool, and what it
// cuts a subject that goes on the photo out of (cutoutLayer.js).
//
// It is the photo's layer at the plan's `geometry` stage (renderPlan.js, R4's 丙 13),
// drawn by the canvas executor's paint() from the photo's own pixels: a document of
// the photo alone with that geometry (photoDoc) is planned, so the plan has nothing
// else to draw. A region is another crop box ({ cx, cy, w, h } in S2n: upright on
// screen, the photo turned under it by the straighten angle).

import { photoDoc } from "../doc/photoDoc";
import { decodeWithin, getSourceDimensions, releaseCanvasImage } from "./canvasHelpers";
import { encodeCanvas } from "./encodeCanvas";
import { paint } from "./executors/canvas2d";
import { MIN_REGION_EDGE, REGION_MAX_EDGE, planDocument, planRegion } from "./renderPlan";

export { MIN_REGION_EDGE, REGION_MAX_EDGE, planRegion };

/**
 * The plan of a part of the photo: the layer of a document of the photo alone, of
 * `geometry`, at its geometry stage, cut to `region` where there is one. `s1` is the
 * photo's size { w, h }, `maxEdge` how long the picture is at most (REGION_MAX_EDGE where
 * it is not given). Its image op says the size and the matrix (planRegion's), and
 * whether a side is too short (`tooSmall`).
 */
export function regionPlanOf({ geometry, region = null, s1, maxEdge }) {
  const doc = photoDoc({ s1, photo: { geometry } });
  return planDocument(doc, null, { kind: "layer", stage: "geometry", region, maxEdge }, { sources: { s1: { w: s1.w, h: s1.h } } });
}

// The plan's picture, on a canvas that keeps the photo's transparency: the photo of its
// own pixels through the plan's matrix, in one draw. The caller releases it.
export function renderPhotoRegion(source, plan) {
  const canvas = document.createElement("canvas");
  canvas.width = plan.size.w;
  canvas.height = plan.size.h;
  paint(plan, {}, canvas.getContext("2d"), { layers: false, picture: { base: source } });
  return canvas;
}

// The same as the bytes of a PNG, and the plan it was drawn by, which says where in the
// photo each of its pixels is: { pngBytes, width, height, plan }, or { tooSmall: true }.
// `source` is the decoded photo: an <img>, or the canvas that stands in for one too large
// to decode (useEditorImage).
export async function photoRegionPng(source, { geometry, region = null }) {
  const { width, height } = getSourceDimensions(source);
  const plan = regionPlanOf({ geometry, region, s1: { w: width, h: height } });
  if (plan.ops[0].tooSmall) return { tooSmall: true };
  // Off the main thread, as a save does it (saveImage).
  if (typeof source.decode === "function") await decodeWithin(source, "sticker");
  const canvas = renderPhotoRegion(source, plan);
  try {
    const pngBytes = await encodeCanvas(canvas, "image/png", undefined, null, { by: "sticker" });
    return { pngBytes, width: plan.size.w, height: plan.size.h, plan };
  } finally {
    releaseCanvasImage(canvas);
  }
}
