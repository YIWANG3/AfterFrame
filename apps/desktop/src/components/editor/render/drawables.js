// What of a plan (renderPlan.js) the layer renderer draws (drawLayers.js): each node over
// the photo in the form it takes (`type` text, sticker or overlay, a sticker's picture at
// `stickerPath`, `zPosition` for what is behind the subject), its words, logo and colours
// those the layout gives it (doc/legacyLayers.js, legacyFromNode), and its place and sizes
// on the target: fractions of the target, sizes against its width.
//
// A node is placed straight from where the document has it on the target, through the
// plan's M(S3 → target) (projectAttached, projectPlaced): not through the turned photo, as
// the save before the plan went. A wash covers the photo's box on the target. The stage
// still shows text and stickers in the DOM, in v1 display units read of the document
// (doc/shownBasis.js, R4); R5 draws them from the plan, and maps a node the same way.

import { affine, makeFrames } from "../../../../shared/editGeometry.mjs";
import { withLaidOutWords } from "../doc/bindings";
import { legacyFromAttached, legacyFromNode } from "../doc/legacyLayers";
import { scaledNodeSizes } from "../doc/nodeSizes";
import { projectAttached } from "../doc/projectLayers";
import { scaledSizes } from "../layerSizeFields";
import { drawnNodes, imageOf } from "./renderPlan";

/**
 * A node on the artboard (with `place`), where it is drawn on the target, as
 * projectAttached has one attached to the photo: its centre and sizes, and the scale of a
 * picture, which is its box's width.
 * @param {object} node
 * @param {object} options
 *   frames: makeFrames() of the photo; toTarget: M(S3 → target px); target { w, h }
 *   layout: doc/layout.js's, which has its box
 */
export function projectPlaced(node, { frames, toTarget, target, layout }) {
  const { matrix } = layout.boxes[node.id];
  const { box } = layout.photo;
  const R = Math.min(frames.s3.w, frames.s3.h);
  const fromBoard = affine.mul(toTarget, affine.scale(R), affine.translate(-box.x, -box.y));
  const [x, y] = affine.apply(fromBoard, affine.apply(matrix, [0.5, 0.5]));
  const [a, , , b] = fromBoard;
  const k = Math.hypot(a, b) / target.w;
  return {
    ...node,
    rotation: (node.rotation ?? 0) + affine.turnOf(fromBoard),
    x: x / target.w,
    y: y / target.h,
    ...scaledNodeSizes(node, k),
    ...(node.type === "image" ? { scale: Math.hypot(matrix[0], matrix[3]) * k } : null),
  };
}

// The layer's fields, at the place it is projected to, turned by as much as the target is
// turned against the photo (today it is not). Its sizes are the layer's (against the turned
// photo's width) times the target's width against that, worked out in the order the save
// before the plan did (its mapLayer): the same numbers to the last bit. A canvas
// rounds some of them up (drawLayers: the scratch canvas a text or a sticker is drawn on),
// and a size a bit over a whole number of pixels is a pixel more.
function onTarget(layer, { x, y }, { place, target, turn, k }) {
  if (layer.type === "overlay") {
    return { ...layer, overlayRect: { x: place.x / target.w, y: place.y / target.h, width: place.w / target.w, height: place.h / target.h } };
  }
  return { ...layer, x, y, ...(turn ? { rotation: (layer.rotation ?? 0) + turn } : null), ...scaledSizes(layer, k) };
}

/**
 * What a plan draws over its photo, in the order it is drawn: { id, layer }, the layer as
 * drawLayersOnCanvas takes it on a canvas of the target's size, and `within` as the plan has
 * it, where it is in a group that is seen through (drawInGroups.js).
 * @param {object} plan  planDocument's, of a photo whose picture is known
 * @param {object} options
 *   layout: the one the plan was made with, which it has; blobs: the document's pixels
 *     (blobStore)
 */
export function drawablesOf(plan, { layout = plan.layout, blobs }) {
  const image = imageOf(plan);
  const frames = makeFrames(image.geometry, { s1: image.s1 });
  const ctx = {
    frames, toTarget: image.toTarget, target: plan.size, layout, place: image.place,
    turn: affine.turnOf(image.toTarget), k: (frames.s2.w * image.k) / plan.size.w,
  };
  const layerOf = ({ from, node }) => {
    if (from === "attached") return onTarget(legacyFromAttached(withLaidOutWords(node, layout?.texts), frames, { blobs }), projectAttached(node, ctx), ctx);
    const projected = node.place ? projectPlaced(node, ctx) : projectAttached(node, ctx);
    return onTarget(legacyFromNode(node, frames, layout, { blobs }), projected, ctx);
  };
  return drawnNodes(plan).map((item) => ({ id: item.id, layer: layerOf(item), ...(item.within && { within: item.within }) }));
}
