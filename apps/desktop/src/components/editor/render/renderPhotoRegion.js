// A part of the photo as a picture of its own: the crop box, or a `region` in
// its place, turned, mirrored and straightened as it is on screen. No LUT, no
// layers, no border. What the sticker tool hands to the segmentation tool.
//
// A region is another crop box ({ cx, cy, w, h } in S2n: upright on screen, the
// photo turned under it by the straighten angle), so everything here is the
// geometry of shared/editGeometry.mjs with the box exchanged. No React and no
// view in it: only the geometry, the region and the photo.

import { affine, makeFrames, rasterize } from "../../../../shared/editGeometry.mjs";
import { decodeWithin, getSourceDimensions, releaseCanvasImage } from "./canvasHelpers";
import { encodeCanvas } from "./encodeCanvas";

// The long edge is capped: more is not found, only waited for.
export const REGION_MAX_EDGE = 4096;
// A side shorter than this holds nothing to find.
export const MIN_REGION_EDGE = 32;

// What to draw, before anything is:
//   geometry   the one drawn: the region in place of the crop box
//   scale      raster px per photo px, never above 1 (but for what rounding the
//              raster's sides does to it, under half a pixel of each)
//   size       the raster { w, h }, whole pixels
//   matrix     S1 px → raster px
//   tooSmall   a side is under MIN_REGION_EDGE
// s1 is the photo's size { w, h }.
export function planRegion({ geometry, region = null, s1, maxEdge = REGION_MAX_EDGE }) {
  const cut = region ? { ...geometry, crop: region } : geometry;
  const frames = makeFrames(cut, { s1 });
  const scale = Math.min(1, maxEdge / Math.max(frames.s3.w, frames.s3.h));
  const raster = rasterize(frames, scale);
  const { size } = raster;
  return {
    geometry: cut,
    scale,
    size,
    matrix: regionMatrix(frames, raster, scale),
    tooSmall: size.w < MIN_REGION_EDGE || size.h < MIN_REGION_EDGE,
  };
}

function regionMatrix(frames, { size, photoMatrix, sharp }, scale) {
  if (scale === 1) {
    if (frames.angle || !sharp) return photoMatrix;
    // Not straightened, at its own size: whole numbers, so each pixel is copied
    // as it is, where photoMatrix puts the box's centre on half a pixel or less
    // and would resample all of it.
    return affine.mul(affine.translate(-sharp.extract.left, -sharp.extract.top), frames.M("S1", "S2"));
  }
  // Made smaller, the sides are rounded, and a box at the photo's edge that was
  // rounded up would end in a row of half-transparent pixels (8256 × 5504 comes
  // to 4096 × 2730.67). So each side is stretched by its own rounding, half a
  // pixel at most, and the box is the whole raster. Not both by the same: what
  // half a pixel is of a thin box's short side is many pixels of its long one.
  return affine.mul(
    affine.translate(size.w / 2, size.h / 2),
    affine.scale(size.w / (frames.s3.w * scale), size.h / (frames.s3.h * scale)),
    affine.translate(-size.w / 2, -size.h / 2),
    photoMatrix,
  );
}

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
