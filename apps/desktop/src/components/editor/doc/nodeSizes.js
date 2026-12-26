// The sizes of a node (LAYER_SIZE_FIELDS and a picture's width), and the units they are in:
//   stored: 1/1920 of the photo's width for what is attached to it, of R (the artboard's unit:
//     the short edge of the photo as cropped) for what is on the artboard. So a size stays
//     what it is whatever the crop, the margins and the turns become
//   shown: 1/1920 of the output's width, which the panels, the tools and the saved file go by
// A picture's own width is a fraction of the same three. A drawing has all of them against the
// width of what it is drawn on (sizesOnTarget).

import { LAYER_SIZE_FIELDS } from "../../../../shared/editDocument.mjs";
import { affine, placeDriver } from "../../../../shared/editGeometry.mjs";
import { DEFAULT_PICTURE_SCALE, layerSize } from "../layerSizeFields";

/** A node's sizes times k, as a patch for it: for moving it to a basis 1/k as
 *  wide, where it looks the same (scaledSizes, for a layer of the document). */
export function scaledNodeSizes(node, k) {
  const patch = {};
  for (const field of LAYER_SIZE_FIELDS[node.type] || []) patch[field] = layerSize(node, field) * k;
  if (node.scale !== undefined) patch.scale = node.scale * k;
  return patch;
}

// The photo's width as it is turned, in the unit the sizes of what is on each side are stored
// in: widths of the photo, and R.
const TURNED_WIDTH = {
  photo: ({ s1, s2 }) => s2.w / s1.w,
  board: ({ s2, s3 }) => s2.w / Math.min(s3.w, s3.h),
};

/**
 * A node's sizes on a target, each with its default where the node has none, as a patch for it:
 * 1/1920 of the target's width, and of a picture its own width too, a fraction of it. The factors
 * are multiplied one by one, in this order: together, or in another, they would give another last
 * digit, and a canvas rounds some of these up (layerRaster: what a text or a picture is drawn on),
 * where a size a bit over a whole number of px is a px more.
 * @param {object} of
 *   side: "photo" | "board", what the node is on
 *   frames: makeFrames() of the photo
 *   k: the photo's width as it is turned, in widths of the target
 */
export function sizesOnTarget(node, { side, frames, k }) {
  const by = 1 / TURNED_WIDTH[side](frames);
  const patch = {};
  for (const field of LAYER_SIZE_FIELDS[node.type] || []) patch[field] = layerSize(node, field) * by * k;
  if (node.type === "image") patch.scale = (node.scale ?? DEFAULT_PICTURE_SCALE) * by * k;
  return patch;
}

// Whether the output is the photo, whole and as it is turned: its corners are the artboard's.
// Then nothing is worked out, and a size does not lose its last digit to it.
function isPhotoAlone({ frames, layout }) {
  const { box } = layout.photo;
  const place = placeDriver({ s3: frames.s3, padTopLeft: { left: box.x, top: box.y } });
  const toArtboard = affine.mul(place, frames.M("W", "S3"));
  return [0, 1].every((corner) => {
    const [x, y] = affine.apply(toArtboard, [corner * frames.s2.w, corner * frames.s2.h]);
    return [x / layout.size.w, y / layout.size.h].every((at) => Math.abs(at - corner) < 1e-9);
  });
}

/**
 * The ways between a size as it is stored and as it is shown, on one document as it is laid
 * out: `attached` for what is attached to the photo, `placed` for what is on the artboard.
 * The factors are multiplied one by one, in this order: together, or in another, they would
 * give another last digit.
 * @param {object} ctx  a history's contextOf(doc): its `frames` and its `layout`
 * @returns {{ attached: Way, placed: Way, k: number }}  k: the photo's width as it is turned, in
 *   widths of the output (sizesOnTarget's). Each Way
 *   shown: (stored) => the size as it is shown
 *   stored: (shown) => the size as it is stored
 *   isSame: whether the two are one number. Then a size a node has none of stays so; where
 *     it is another it is the default (layerSize), which is one in the unit it is shown in
 */
export function sizeWays({ frames, layout }) {
  const [turned, inR] = [TURNED_WIDTH.photo(frames), TURNED_WIDTH.board(frames)];
  const k = !layout.photo || isPhotoAlone({ frames, layout }) ? 1 : inR / layout.size.w;
  const wayOf = (width) => ({
    shown: (size) => size * (1 / width) * k,
    stored: (size) => size * (1 / k) * width,
    isSame: width === 1 && k === 1,
  });
  // On the artboard a size is always multiplied, if by 1, and a default always written out.
  return { attached: wayOf(turned), placed: { ...wayOf(inR), isSame: false }, k };
}
