// A subject found in the photo as a layer on it, exactly over itself: what is between the
// two (a text, say) goes behind the subject, without scene depth.
//
// What was looked at is a picture of a part of the photo (renderPhotoRegion.js), at most
// 4096 px long, and what was found is a PNG of it with the subject alone. The layer is not
// that PNG: on a larger photo it would be less sharp than what is around it. The subject is
// cut again out of the photo's own pixels, the PNG saying only its shape, on the very pixels
// a save of the photo at its own size has, so that over itself nothing of it is resampled
// and none of it can be told from the photo.

import { affine, makeFrames } from "../../../shared/editGeometry.mjs";
import { photoDoc } from "../../../src/components/editor/doc/photoDoc";
import { attachedFromLegacy } from "../../../src/components/editor/doc/legacyLayers";
import { storedFramesOf } from "../../../src/components/editor/doc/shownBasis";
import { CANVAS_LIMIT, fitFactor, fitsCanvas } from "../../../src/components/editor/render/canvasLimit";
import { decodeWithin, releaseCanvasImage } from "../../../src/components/editor/render/canvasHelpers";
import { encodeCanvas } from "../../../src/components/editor/render/encodeCanvas";
import { gradingInMemory } from "../../../src/components/editor/render/executors/canvas2d";
import { planDocument } from "../../../src/components/editor/render/renderPlan";
import { regionPlanOf, renderPhotoRegion } from "../../../src/components/editor/render/renderPhotoRegion";
import { createStickerLayer } from "../../../src/components/editor/textState";
import { localFileUrl } from "../../../src/utils/format";
import { loadImage } from "./bakeOutline";

// How far off a whole pixel an edge is that is on it, but for the rounding on the way.
const ON_PIXEL = 1e-6;

// The photo's px → those of a save of it at its own size, held as `geometry` has it: its
// plain layer, cut of the whole photo turned.
function savedMatrix(geometry, s1, s2) {
  const plan = planDocument(
    photoDoc({ s1, photo: { geometry } }), null,
    { kind: "layer", stage: "plain", tier: { w: s2.w, h: s2.h } }, { sources: { s1: { w: s1.w, h: s1.h } } },
  );
  return plan.ops[0].source.matrix;
}

/**
 * Where a found subject goes on the photo, and what is drawn there.
 * @param {object} of
 *   plan: the one the picture that was looked at was drawn by (photoRegionPng); geometry: how
 *     the photo was turned, mirrored, straightened and cropped then
 *   instance: what the detection says of the subject: { bbox, width, height }, the box of
 *     what is seen of it in that picture's px, and the size of its PNG, which has a pixel of
 *     room around the box where the picture goes on (native/extract-sticker.swift)
 * @returns {object}
 *   plan: the part of the photo the PNG covers, in whole px of a save, at the photo's own
 *     size (smaller only where no canvas is that large)
 *   mask: the PNG's px → that part's
 *   anchor, scale: the layer's, its middle in fractions of the photo as its file has it and
 *     its width in the photo's; natural: its picture's size { w, h }
 */
export function placementOf({ plan, geometry, instance: { bbox, width, height } }) {
  const [{ s1, source }] = plan.ops;
  const { M, s2 } = makeFrames(geometry, { s1 });
  const fromFound = affine.mul(
    affine.invert(source.matrix),
    affine.translate(Math.max(0, bbox.x - 1), Math.max(0, bbox.y - 1)),
  );
  const saved = savedMatrix(geometry, s1, s2);
  const box = affine.bbox(affine.quad(affine.mul(saved, fromFound), { x: 0, y: 0, w: width, h: height }));
  const left = Math.floor(box.x + ON_PIXEL);
  const top = Math.floor(box.y + ON_PIXEL);
  const size = { w: Math.ceil(box.x + box.w - ON_PIXEL) - left, h: Math.ceil(box.y + box.h - ON_PIXEL) - top };

  const [cx, cy] = affine.apply(affine.mul(M("S1", "S2n"), affine.invert(saved)), [left + size.w / 2, top + size.h / 2]);
  const region = { cx, cy, w: size.w / s2.w, h: size.h / s2.h };
  const planOf = (maxEdge) => regionPlanOf({ geometry, region, s1, maxEdge });
  let again = planOf(Infinity);
  // Past what a canvas draws, so much smaller, and a little more where its whole px round up
  // past it.
  for (let k = fitFactor(size, CANVAS_LIMIT); !fitsCanvas(again.size, CANVAS_LIMIT); k *= 0.999) {
    again = planOf(Math.max(size.w, size.h) * k);
  }

  const toPhoto = affine.invert(again.ops[0].source.matrix);
  const [x, y] = affine.apply(toPhoto, [again.size.w / 2, again.size.h / 2]);
  return {
    plan: again,
    mask: affine.mul(again.ops[0].source.matrix, fromFound),
    anchor: { u: x / s1.w, v: y / s1.h },
    scale: (again.size.w * Math.hypot(toPhoto[0], toPhoto[3])) / s1.w,
    natural: again.size,
  };
}

/**
 * The subject cut out of the photo's own pixels, and where it goes.
 * @param {object} of  plan, geometry, instance: placementOf's, the instance with the
 *     `absolutePath` of its PNG
 *   source: the photo decoded, the picture the plan was made for
 *   grade: the step of the photo's LUT, async (canvas) => graded canvas (useLutTool's
 *     grader), or null. The whole of it is graded before it is cut, as a save does
 * @returns {Promise<object>} { dataUrl, natural, anchor, scale }
 */
export async function cutoutPixels({ source, grade = null, ...found }) {
  const { plan, mask, ...at } = placementOf(found);
  const shape = await loadImage(localFileUrl(found.instance.absolutePath));
  // Both off the main thread, as a save does it (saveDocument).
  await Promise.all([source, shape].map((picture) => typeof picture.decode === "function" && decodeWithin(picture, "sticker")));
  const canvas = renderPhotoRegion(source, plan);
  try {
    const ctx = canvas.getContext("2d");
    if (grade) {
      const graded = await gradingInMemory(grade)(canvas);
      ctx.globalCompositeOperation = "copy";
      ctx.drawImage(graded, 0, 0);
      releaseCanvasImage(graded);
    }
    ctx.globalCompositeOperation = "destination-in";
    ctx.setTransform(...affine.toCanvas(mask));
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(shape, 0, 0);
    const bytes = await encodeCanvas(canvas, "image/png", undefined, null, { by: "cutout" });
    return { dataUrl: await dataUrlOf(bytes), ...at };
  } finally {
    releaseCanvasImage(canvas);
  }
}

function dataUrlOf(bytes) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([bytes], { type: "image/png" }));
  });
}

/**
 * The node of a subject that goes on the photo (commands.addAttached): a new sticker's, with
 * its look and an id of its own, of these pixels at this place.
 * @param {object} cut  cutoutPixels's, and its `name`
 * @param {object} ctx
 *   blobs: the document's pixels; geometry, s1: how the photo is held now, and its size
 *   view: the way the editor shows the layers' numbers (doc/shownBasis.js): a new sticker's
 *     sizes, its shadow's and glow's, are of what is on screen
 */
export function cutoutNode({ dataUrl, natural, anchor, scale, name }, { blobs, geometry, s1, view }) {
  const shown = createStickerLayer({ stickerPath: dataUrl, naturalWidth: natural.w, naturalHeight: natural.h, sourceLabel: name });
  const [layer] = view.fromDisplay([shown]);
  return { ...attachedFromLegacy(layer, storedFramesOf(geometry, s1), { blobs }), anchor, scale };
}
