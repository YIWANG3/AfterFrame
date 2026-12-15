// Where a layer is hidden behind the photo's nearer parts, on whatever shows
// the photo: the stage's layer canvas (layerCompositor.js), the saved file, the
// debug map.
//
// The depth field belongs to the photo's own pixels (S1 in
// shared/editGeometry.mjs). It is put there by `placement`, then goes with the
// photo: `matrix` is S1 px → the target's px, the photo's turns, mirrors,
// straightening and crop included: the render plan's of the photo
// (image.source.matrix), the one its pixels are drawn with, so that the depth
// is on the same lattice as they are (R4's C7). The model squashes
// the photo into a field of one shape, so a field px is not square on the
// photo: `placement` is the only step that scales the axes differently, and it
// comes before any turn (docs/edit-document.md 4.8).
//
// Only the photo's content hides anything, and all of its rectangle does, the
// part under a camera's body or past a rounded corner too. The margins around
// it, and what is past the photo's edge, are always in front.

import { IN_MEMORY } from "./canvasHelpers";
import { affine, placementForField } from "../../../../shared/editGeometry.mjs";

// How many occlusions of one field are kept: one per zPosition in use, and a
// few to spare while a slider moves.
const KEPT_PER_FIELD = 8;
const occlusions = new WeakMap(); // field → Map("z|feather" → canvas), least recently used first

/** How much of a layer at `zPosition` (0 far .. 1 near) is hidden at each px of
 *  the depth field, as the alpha of a canvas: what is nearer than the layer hides
 *  it, across `feather` of the depth. The field's outermost px are repeated once
 *  around it, so that where the photo ends between two px of the target, the
 *  picture drawn goes on and is not blended with the nothing past it: the canvas
 *  is (fw + 2) × (fh + 2), see depthPlacement. Kept by the field object: a field
 *  loaded again has to be a new one.
 *  @param field { canvas, fw, fh }, R = G = B = depth, 0 far .. 255 near */
export function buildDepthOcclusion(field, zPosition, feather) {
  const z = Math.max(0, Math.min(1, zPosition));
  const f = Math.max(0, Math.min(0.5, feather));
  const key = `${z.toFixed(3)}|${f}`;
  let kept = occlusions.get(field);
  if (!kept) occlusions.set(field, kept = new Map());
  let canvas = kept.get(key);
  if (canvas) kept.delete(key);
  else canvas = drawOcclusion(field, z, f);
  kept.set(key, canvas);
  if (kept.size > KEPT_PER_FIELD) kept.delete(kept.keys().next().value);
  return canvas;
}

function drawOcclusion({ canvas: fieldCanvas, fw, fh }, z, f) {
  // The feather window, kept inside [0, 1]: past the depths there are, pixels
  // at depth 0 (or 1) would land in the middle of the ramp.
  const lo = Math.max(0, z - f / 2);
  const hi = Math.min(1, z + f / 2);
  const hidden = Uint8Array.from({ length: 256 }, (_, depth) => {
    const d = depth / 255;
    if (d <= lo) return 0;
    if (d >= hi) return 255;
    return 255 - Math.round((1 - (d - lo) / (hi - lo)) * 255);
  });

  const depths = fieldCanvas.getContext("2d").getImageData(0, 0, fw, fh).data;
  const width = fw + 2;
  const height = fh + 2;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", IN_MEMORY);
  const image = ctx.createImageData(width, height);
  const out = image.data;
  for (let y = 0; y < height; y += 1) {
    const row = Math.min(Math.max(y - 1, 0), fh - 1) * fw;
    for (let x = 0; x < width; x += 1) {
      const depth = depths[(row + Math.min(Math.max(x - 1, 0), fw - 1)) * 4];
      out[(y * width + x) * 4 + 3] = hidden[depth];
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

/** The occlusion's px → the photo's (S1). One px in, for the repeated edge. */
export function depthPlacement({ fw, fh }, s1) {
  return affine.mul(placementForField({ fw, fh }, s1), affine.translate(-1, -1));
}

/** S1 px → the output's px, the content being its `contentRect`
 *  ({ x, y, width, height }), which is also the clip: by the corner of the
 *  crop, not on the lattice of the photo's pixels the plan draws them on. The
 *  frozen save before the plan's (testing/legacySave.js) masks with it; the
 *  plan and the preview take the plan's matrix since R4's C7. */
export function depthMatrixForOutput({ frames, contentRect: { x, y, width, height } }) {
  const { s3 } = frames;
  return affine.mul(affine.translate(x, y), affine.scale(width / s3.w, height / s3.h), frames.M("S1", "S3"));
}

/** Takes away what is hidden of what is on `ctx`, and leaves all the rest as
 *  it is: outside `clip` ({ x, y, width, height }, ctx px) nothing is hidden. */
export function applyDepthOcclusion(ctx, occlusion, placement, matrix, clip = null, quality = "high") {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (clip) {
    ctx.beginPath();
    ctx.rect(clip.x, clip.y, clip.width, clip.height);
    ctx.clip();
  }
  ctx.globalCompositeOperation = "destination-out";
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = quality;
  ctx.setTransform(...affine.toCanvas(affine.mul(matrix, placement)));
  ctx.drawImage(occlusion, 0, 0);
  ctx.restore();
}

/**
 * Takes away what the depth hides of a layer behind the subject, drawn on `ctx` alone: the one
 * way the save (executors/canvas2d.js paintLayers, on a canvas the target's size) and the
 * layer canvas (layerCompositor.js, on one the node's box's size) do it (R5's C4b, audit
 * R5H-17). `hid`: { field, z, feather, placement, matrix, clip }, the occlusion of the field
 * at depth z (buildDepthOcclusion) put on the target by the field's placement and the plan's
 * depth matrix and clip, in the target's px; (ox, oy): where the target's (0, 0) is on ctx.
 */
export function occludeOn(ctx, { field, z, feather, placement, matrix, clip = null }, ox = 0, oy = 0) {
  const moved = ox !== 0 || oy !== 0;
  applyDepthOcclusion(
    ctx, buildDepthOcclusion(field, z, feather), placement,
    moved ? affine.mul(affine.translate(ox, oy), matrix) : matrix,
    clip && moved ? { ...clip, x: clip.x + ox, y: clip.y + oy } : clip,
  );
}

/** The same as a picture of its own: white, opaque where a layer shows and
 *  transparent where it is hidden, drawn as applyDepthOcclusion draws it on the
 *  layer canvas and in a save (the test api's getLayerMask). Kept in memory,
 *  where its pixels can be read without waiting for the GPU. */
export function projectDepthMask(occlusion, placement, matrix, { width, height }, clip = null) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", IN_MEMORY);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  applyDepthOcclusion(ctx, occlusion, placement, matrix, clip);
  return canvas;
}

/** The field itself, drawn where the masks have it (the debug map). `placement`
 *  is depthPlacement's, which is one px in. */
export function drawDepthField(ctx, field, placement, matrix) {
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.setTransform(...affine.toCanvas(affine.mul(matrix, placement)));
  ctx.drawImage(field.canvas, 1, 1);
  ctx.restore();
}
