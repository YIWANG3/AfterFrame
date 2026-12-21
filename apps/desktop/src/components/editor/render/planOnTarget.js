// A view plan's px on a target the plan's whole size is stretched over (R5's C4b, audit
// R5D-9): where the stage, its layer canvas and the test api's drawing of the layers put the
// photo's place and the depth's matrix and clip.

import { affine } from "../../../../shared/editGeometry.mjs";

/**
 * The plan's `place` ({ x, y, w, h }, its px) on `rect` ({ x, y, width, height }), the plan's
 * size (`size`, { w, h }) stretched over it.
 */
export function placeOnTarget(place, size, rect) {
  const kx = rect.width / size.w;
  const ky = rect.height / size.h;
  return { x: rect.x + place.x * kx, y: rect.y + place.y * ky, width: place.w * kx, height: place.h * ky };
}

/**
 * The plan's depth (masks.depth's `matrix` and `clip`, in its px; the plan `size` px) on a
 * target `width` × `height` px it is stretched over, whose (0, 0) is the plan's:
 * { matrix, clip }, clip null for none.
 */
export function depthOnTarget({ matrix, clip = null }, size, width, height) {
  const kx = width / size.w;
  const ky = height / size.h;
  return {
    matrix: affine.mul(affine.scale(kx, ky), matrix),
    clip: clip && { x: clip.x * kx, y: clip.y * ky, width: clip.width * kx, height: clip.height * ky },
  };
}
