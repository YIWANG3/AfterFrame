// How a view of the document is drawn (R4's 丙 6): the artboard in a frame (drawFramed: the
// stage, renderPreviewAt), the photo's turned picture 1:1 without one (drawPhotoBacking: the
// stage's backing, the CSS crops and turns it), and the photo through one matrix
// (paintPhoto: the split tool's picture, renderPreviewAt without a frame, a layer alone,
// the canvas executor's photo past the canvas's limit). Every number is a plan's
// (renderPlan.js); the pictures are pickPicture's.

import { affine } from "../../../../shared/editGeometry.mjs";
import { composeArtboard } from "./composeArtboard";
import { mixInto } from "./renderContent";
import { imageOf } from "./renderPlan";

/**
 * The artboard of a view plan in a frame (plan.fill.drawn), on `ctx`, in the backing's px:
 * the plan's size stretched to W × H, the photo's place with it. Not under a transform in
 * the plan's px: a shadow's blur and offset are px of the canvas whatever its transform
 * (frameBackdrop.js), and would be drawn as large as on the file.
 * @param {object} o
 *   plan: the view plan
 *   draft: the photo as it is seen, cut, of whatever density (the stage's plain.get())
 *   draftRect: the part of the draft that is the photo, { x, y, width, height } in its px;
 *     all of it where not given (canvas2d.cutPicture's)
 *   palette: a palette background's colours, given (丙 9): not read off the draft
 *   camera: { asset, spec, image } with its rotation settled, or null
 *   backing: { W, H } the canvas's px, the plan's size where it is not given
 *   content: { x, y, width, height } where the photo goes in the backing's px, where it is
 *     not the plan's place: the stage's, where the layout has it on screen (its hit zone,
 *     the depth map and the layers are there, not on the file's whole px, until R5)
 * @returns {{ x, y, width, height }} where the photo went, in the backing's px
 */
export function drawFramed(ctx, { plan, draft, draftRect = null, palette, camera = null, backing = null, content = null }) {
  const W = backing?.W ?? plan.size.w;
  const H = backing?.H ?? plan.size.h;
  const { place, style } = imageOf(plan);
  const kx = W / plan.size.w;
  const ky = H / plan.size.h;
  const contentRect = content ?? { x: place.x * kx, y: place.y * ky, width: place.w * kx, height: place.h * ky };
  composeArtboard(ctx, {
    W, H, contentRect, short: Math.min(contentRect.width, contentRect.height), photo: draft, ...(draftRect && { photoRect: draftRect }),
    bg: plan.fill.bg, photoStyle: style, mockup: camera, palette,
  });
  return contentRect;
}

/**
 * The photo's turned picture (pickPicture's `turned`) on `canvas`, 1:1: the preview turned
 * and mirrored as it is, or the sharp raster turned (roiPaint), and over it its graded copy
 * at the LUT's `strength` (mixInto). The canvas is made its size, and cleared.
 * @returns {boolean} false, and nothing drawn, where a picture has been let go of
 */
export function drawPhotoBacking(canvas, { turned, strength = 1 }) {
  const { base, graded = null, matrix, size } = turned;
  if (!base?.width || (graded && !graded.width)) return false;
  if (canvas.width !== size.w || canvas.height !== size.h) {
    canvas.width = size.w;
    canvas.height = size.h;
  }
  const ctx = canvas.getContext("2d");
  reset(ctx);
  ctx.clearRect(0, 0, size.w, size.h);
  smooth(ctx);
  mixInto(ctx, base, graded, strength, matrix);
  reset(ctx);
  return true;
}

/**
 * The photo of a plan's image op, drawn from `picture` in one draw through
 * M = at · image.source.matrix · picture.toS1: the picture's px to the photo's own (S1),
 * to the target's, to ctx's. Over it its graded copy at `strength` (mixInto). A matrix
 * within a billionth of whole numbers is drawn as them: a copy, nothing resampled
 * (photoView's on the preview is the turn's D4). The transform is left set, and the alpha
 * and compositing as they were.
 * @param {object} picture  { base, graded, toS1, size }: pickPicture's, or a picture of the
 *   photo's own pixels (toS1 the identity where not given); `size` what it is drawn as, its
 *   natural size where not given
 * @param {object} image  the plan's image op
 * @param {object} [o]  strength: the LUT's, 0..1; at: the target's px → ctx's
 */
export function paintPhoto(ctx, picture, image, { strength = 1, at = null } = {}) {
  const { base, graded = null, toS1 = null } = picture;
  const m = snapped(affine.mul(...[at, image.source.matrix, toS1].filter(Boolean)));
  smooth(ctx);
  ctx.setTransform(...affine.toCanvas(m));
  if (!graded || !(strength > 0)) {
    const { w, h } = picture.size ?? { w: base.naturalWidth || base.width, h: base.naturalHeight || base.height };
    ctx.drawImage(base, 0, 0, w, h);
    return;
  }
  mixInto(ctx, base, graded, strength);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
}

// An entry within a billionth of a whole number is that number.
const snapped = (m) => m.map((v) => (Math.abs(v - Math.round(v)) < 1e-9 ? Math.round(v) + 0 : v));

function smooth(ctx) {
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
}

function reset(ctx) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
}
