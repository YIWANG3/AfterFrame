// Where a layer is hidden behind the photo's nearer parts, on whatever shows
// the photo: the preview's CSS mask, the saved file, the debug map.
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

// The preview mask's longest edge. It is encoded into a data URL each time the
// geometry changes.
const MASK_MAX_EDGE = 1024;
// Mask px per field px: finer than that shows nothing more of the field (what
// is not the field, the edge of a margin, does need more).
const MASK_PER_FIELD_PX = 2;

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

// For a key: the same for the same picture, whatever float noise it came with.
// Rounded twice, so that noise does not decide an exact half either.
const rounded = (value) => Math.round(Math.round(value * 1e6) / 100) / 1e4;
// A size in px, in the same way.
const pixels = (value) => Math.max(1, Math.round(Math.round(value * 1e6) / 1e6));
// Whether `outer` is longer than `inner`, by more than float noise.
const longer = (outer, inner) => outer - inner > outer * 1e-6;

// M(the plan's px → a target's px), the photo's `place` on the plan being `rect`
// ({ x, y, width, height }) on the target.
function onto(place, rect) {
  return affine.mul(
    affine.translate(rect.x, rect.y),
    affine.scale(rect.width / place.w, rect.height / place.h),
    affine.translate(-place.x, -place.y),
  );
}

/**
 * The mask over `view.rect` (what is stretched over a layer's wrapper), as
 * projectDepthMask's arguments and a key for what it would draw. The depth is
 * where the document's own plan draws the photo (R4's C7): on the lattice of
 * its pixels in the file, as the save masks it, put on the view by the photo's
 * box there.
 * @param matrix  the plan's M(S1 → its px) of the photo (image.source.matrix),
 *   of the document itself: a view at scale 1, which is the export at its own
 *   size; not the stage's plan, which may be another document's
 * @param place  the photo's box on that plan, { x, y, w, h } (image.place)
 * @param s1  the size of the photo's pixels it was planned for, { w, h }
 * @param view  an output view (imageMath.getOutputView): `rect` is all of it,
 *   `contentRect` where the content is, which `place` is put on. Not the one
 *   the view's own pan and zoom went through: those move and stretch the mask
 *   with its layer.
 * @param field { fw, fh }: no more px than show all of the field, so a tight
 *   crop makes a small mask, unless there is a margin: its edge is in the mask
 *   too, and has to be sharp.
 * @returns {{ width, height, matrix, clip, placement, key }} clip: the content
 *   in the mask's px, null when it is all of the mask
 */
export function depthMaskForView({ matrix: planned, place, s1, view, field, maxEdge = MASK_MAX_EDGE }) {
  const { rect, contentRect } = view;
  // The photo's px in one of the plan's, along each of its axes: the content's
  // (S3) px are the photo's own, which the plan draws place.w × place.h.
  const back = affine.invert(planned);
  const photoPx = [Math.hypot(back[0], back[3]), Math.hypot(back[1], back[4])];
  // The whole rect in the photo's px, and how many field px one of those holds
  // along the axis that has more of them.
  const w = (rect.width * place.w * photoPx[0]) / contentRect.width;
  const h = (rect.height * place.h * photoPx[1]) / contentRect.height;
  const density = Math.max(field.fw / s1.w, field.fh / s1.h);
  const margin = longer(rect.width, contentRect.width) || longer(rect.height, contentRect.height);
  const scale = Math.min(maxEdge / Math.max(w, h), margin ? Infinity : MASK_PER_FIELD_PX * density);
  const width = pixels(w * scale);
  const height = pixels(h * scale);

  // Stretched over rect, so that is what a mask px is a fraction of.
  const kx = width / rect.width;
  const ky = height / rect.height;
  const content = {
    x: (contentRect.x - rect.x) * kx,
    y: (contentRect.y - rect.y) * ky,
    width: contentRect.width * kx,
    height: contentRect.height * ky,
  };
  const matrix = affine.mul(onto(place, content), planned);
  const clip = margin ? content : null;
  // From the photo's fractions, not its px: 1e-4 of a factor is most of a px
  // at the far end of a big photo.
  const norm = affine.mul(matrix, affine.scale(s1.w, s1.h));
  const key = [
    width, height, ...norm.slice(0, 6).map(rounded),
    ...(clip ? [clip.x, clip.y, clip.width, clip.height].map(rounded) : []),
  ].join();
  return { width, height, matrix, clip, placement: depthPlacement(field, s1), key };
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

/** The same as a picture of its own, for a CSS mask: white, opaque where a
 *  layer shows and transparent where it is hidden. Kept in memory, where its
 *  pixels can be read without waiting for the GPU. */
export function projectDepthMask(occlusion, placement, matrix, { width, height }, clip = null) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", IN_MEMORY);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  // One is made at each step of a margin's slider, and drawing it, on the CPU,
  // takes twice as long with "high".
  applyDepthOcclusion(ctx, occlusion, placement, matrix, clip, "medium");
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
