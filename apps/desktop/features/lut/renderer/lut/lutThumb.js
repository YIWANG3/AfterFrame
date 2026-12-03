// The picture a LUT's thumbnail is made from: the photo as the LUT will grade
// it, turned, straightened and cut to the crop, small. Pure geometry; useLutTool
// draws it.

import { affine, geometryFromLegacy, makeFrames, rasterize } from "../../../../shared/editGeometry.mjs";

const THUMB_EDGE = 280; // px, long edge: a ~140 px cell (two columns) at 2× density

// The crop and the angle to 1e-4. Two keys that differ are two pictures; a notch
// of the wheel over a straightened photo moves its crop by more than that, a
// rounding error by less.
export function lutThumbGeometryKey({ freeAngle = 0, normalizedCrop = null }) {
  const box = normalizedCrop || { x: 0, y: 0, width: 1, height: 1 };
  return [freeAngle, box.x, box.y, box.width, box.height].map((v) => Math.round(v * 1e4) + 0).join();
}

// `source`: the preview's { width, height }, not turned. `geometry`: the editor's
// { quarterTurns, flipX, flipY, freeAngle, normalizedCrop }.
// → { width, height, matrix }: whole pixels, and the preview's px → theirs. The
// content fills the pixels: rounding the size stretches it by less than one.
export function lutThumbFrame(source, geometry) {
  const frames = makeFrames(geometryFromLegacy(geometry), { s1: { w: source.width, h: source.height } });
  const { s3 } = frames;
  const { size } = rasterize(frames, Math.min(1, THUMB_EDGE / Math.max(s3.w, s3.h)));
  return {
    width: size.w,
    height: size.h,
    matrix: affine.mul(affine.scale(size.w / s3.w, size.h / s3.h), frames.M("S1", "S3")),
  };
}
