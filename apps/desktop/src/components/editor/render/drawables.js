// What the layer renderer draws (drawLayers.js) of a document's texts, pictures and shapes: the
// drawn nodes. Each has what it is drawn by (DRAWN_FIELDS) and nothing else, so that a name, a
// lock, or where a node is pinned makes no other one of it, and nothing is drawn again for that:
//   what it looks like, with the words, the camera's logo and the colours the layout gives it
//     (doc/seenNodes.js); a picture by its `src`, a path or a data: URL
//   its place on the target, in fractions of it, and its sizes against the target's width
//     (doc/nodeSizes.js sizesOnTarget)
//   `z`, how deep in the photo it is, where it is behind the subject
//
// A node is placed straight from where the document has it on the target, through M(S3 →
// target): not through the turned photo, as the save before the plan went. A wash covers the
// photo's box there.
//
// drawablesOf: what a plan (renderPlan.js) draws, the stage's or a file's, on the plan's own
// px. outputNodes: all that is shown of a document, on its output as it is laid out, without
// a plan.

import { affine, makeFrames, placeDriver } from "../../../../shared/editGeometry.mjs";
import { isWash, valueEquals } from "../../../../shared/editDocument.mjs";
import { sameItems } from "../doc/commands";
import { sizeWays, sizesOnTarget } from "../doc/nodeSizes";
import { drawnPath } from "../doc/pictures";
import { projectAttached } from "../doc/projectLayers";
import { seenLeaves, seenOf } from "../doc/seenNodes";
import { TEXT_STYLE_KEYS } from "../textState";
import { editedSrc, lookOfPicture, seenSizeOf } from "./editedPicture";
import { drawnNodes, imageOf } from "./renderPlan";

const LOOK = {
  // A background's margins by its two axes too: an old text's (textState.getBgPadding).
  text: ["text", "rotation", ...TEXT_STYLE_KEYS, "bgPadV", "bgPadH"],
  image: [
    "scale", "rotation", "opacity", "outlineWidth", "outlineColor", "outlineOpacity",
    "shadow", "shadowX", "shadowY", "shadowBlur", "shadowColor", "shadowOpacity",
    "glow", "glowColor", "glowBlur", "glowOpacity", "glowIntensity",
  ],
  shape: [
    "shape", "width", "height", "rotation", "opacity",
    "fillEnabled", "fillMode", "fillColor", "fillOpacity", "gradientFrom", "gradientFromOpacity", "gradientTo", "gradientToOpacity", "gradientAngle",
    "strokeEnabled", "strokeWidth", "strokeColor", "strokeOpacity", "cornerRadius", "sides", "points", "inner",
    "shadow", "shadowX", "shadowY", "shadowBlur", "shadowColor", "shadowOpacity",
  ],
  // Not its `rotation`: a wash is not turned, whatever its node says. Nor its `shape`: of the drawn
  // nodes it is the one without.
  wash: ["mode", "color", "opacity", "gradient", "edge", "coverage"],
};
const kindOf = (node) => (isWash(node) ? "wash" : node.type);

/** The fields of a drawn node, by its type, a wash's by themselves: all that is read of one to draw it. */
export const DRAWN_FIELDS = Object.freeze({
  text: Object.freeze(["id", "type", "x", "y", ...LOOK.text, "z"]),
  image: Object.freeze(["id", "type", "src", "natural", "x", "y", ...LOOK.image, "z"]),
  shape: Object.freeze(["id", "type", "x", "y", ...LOOK.shape, "z"]),
  wash: Object.freeze(["id", "type", "rect", ...LOOK.wash, "z"]),
});

const widthOf = ([a, , , b]) => Math.hypot(a, b);

// Where the middle of a node on the artboard (with `place`) is on the target, as projectAttached
// has that of one attached to the photo.
function middleOnTarget({ id }, { frames: { s3 }, toTarget, target, layout: { boxes, photo: { box } } }) {
  const fromBoard = affine.mul(toTarget, affine.scale(Math.min(s3.w, s3.h)), affine.translate(-box.x, -box.y));
  const [x, y] = affine.apply(fromBoard, affine.apply(boxes[id].matrix, [0.5, 0.5]));
  return { x: x / target.w, y: y / target.h };
}

const NO_SIZE = Object.freeze({ w: 0, h: 0 });

/**
 * A node, as it is seen (doc/seenNodes.js), drawn on a target. Its sizes are worked out in the
 * order the save before the plan did (sizesOnTarget), the same numbers to the last bit, and
 * not as projectAttached does. On the artboard nothing is behind the subject: that is the
 * photo's.
 * @param {object} node
 * @param {object} options
 *   frames: makeFrames() of the photo; toTarget: M(S3 → target px); target { w, h }
 *   layout: doc/layout.js's, which has the boxes; blobs: the document's pixels
 *   rect: the photo's box on the target, in fractions of it: a wash's
 *   turn: by how much the target is turned against the photo (today it is not)
 *   k: the photo's width as it is turned, in widths of the target (sizesOnTarget's)
 *   asStored: whether what is attached to the photo has the sizes it is stored with
 */
export function drawnNode(node, { rect, turn = 0, k, asStored = false, blobs, ...ctx }) {
  const drawn = { id: node.id, type: node.type };
  for (const field of LOOK[kindOf(node)]) if (node[field] !== undefined) drawn[field] = node[field];
  if (!node.place && node.occlusion?.z != null) drawn.z = node.occlusion.z;
  if (isWash(node)) return { ...drawn, rect };

  const { x, y } = node.place ? middleOnTarget(node, ctx) : projectAttached(node, ctx);
  Object.assign(drawn, { x, y });
  if (turn) drawn.rotation = (node.rotation ?? 0) + turn;
  if (node.type === "image") {
    // A path or a data: URL, with what is done to it (editedPicture.js): what the pictures loaded
    // are kept by.
    const look = lookOfPicture(node);
    drawn.src = editedSrc(node.src ?? drawnPath(node, blobs), look);
    drawn.natural = seenSizeOf(look, node.natural ?? NO_SIZE);
    if (node.place) drawn.scale = widthOf(ctx.layout.boxes[node.id].matrix);
  }
  if (asStored && !node.place) return drawn;
  return Object.assign(drawn, sizesOnTarget(drawn, { side: node.place ? "board" : "photo", frames: ctx.frames, k }));
}

const boxOn = ({ x, y, w, h }, target) => ({ x: x / target.w, y: y / target.h, width: w / target.w, height: h / target.h });

/**
 * What a plan draws over its photo, in the order it is drawn: { id, layer }, the drawn node as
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
    frames, toTarget: image.toTarget, target: plan.size, layout, blobs, rect: boxOn(image.place, plan.size),
    turn: affine.turnOf(image.toTarget), k: (frames.s2.w * image.k) / plan.size.w,
  };
  return drawnNodes(plan).map(({ id, node, within }) => ({ id, layer: drawnNode(seenOf(node, layout), ctx), ...(within && { within }) }));
}

const shownLast = new WeakMap(); // an edit's pixels → { doc, layout, nodes }, asked of it last

/**
 * All that is shown of a document but its photo, as drawn nodes on its output, the lowest first
 * (seenLeaves): what is wholly off the artboard too, which no plan draws. The same array for the
 * same document and layout, and for another one where it says the same; and in another array the
 * same object for a node that does: the stage draws nothing again for either.
 *
 * Where the output is the photo, whole and as it is turned, the sizes of what is attached to it
 * are the stored ones, and nothing is said of one it has not (sizeWays): a picture that says
 * nothing of its size has none to be made larger from.
 * @param {object} ctx  the history's contextOf(doc): its layout, frames and blobs
 */
export function outputNodes(doc, { layout, frames, blobs }) {
  const last = shownLast.get(blobs);
  if (last?.doc === doc && last.layout === layout) return last.nodes;
  const { size, photo: { box } } = layout;
  const { k, attached } = sizeWays({ frames, layout });
  const ctx = {
    frames, toTarget: placeDriver({ s3: frames.s3, padTopLeft: { left: box.x, top: box.y } }), target: size, layout, blobs,
    rect: boxOn(box, size), k, asStored: attached.isSame,
  };
  const was = new Map(last?.nodes.map((node) => [node.id, node]));
  const nodes = seenLeaves(doc, layout).map((leaf) => {
    const node = drawnNode(leaf, ctx);
    return valueEquals(was.get(node.id), node) ? was.get(node.id) : node;
  });
  const shown = { doc, layout, nodes: last ? sameItems(last.nodes, nodes) : nodes };
  shownLast.set(blobs, shown);
  return shown.nodes;
}
