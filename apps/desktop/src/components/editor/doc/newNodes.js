// New nodes: a text, a picture, a shape or a wash, and where it goes, on the photo or on the
// artboard.
//
// newText, newPicture and newShape give what a node says and looks like, but not where it is: it is a
// whole one, which the document takes, once it is attached to the photo or pinned to the
// artboard. Its sizes are the look's until then, and each way of placing it says which unit it
// takes them in. A wash is whole as it is made: it covers the photo, and has no place on it.
//
// A picture's pixels go into the session's store (pictures.pictureRef) as its node is made, so
// a node is made in the command that puts it in the document. One made before it would lose
// them: a run of edits that waits becomes a step first, and the history lets go of the pixels
// that none of its documents has.

import { createImageLayer, createShapeLayer, createTextLayer, isSoundId, sizeFieldsOf } from "../../../../shared/editDocument.mjs";
import { d4Invert, d4MapNorm, makeFrames } from "../../../../shared/editGeometry.mjs";
import { FRAME_ID } from "../../../../shared/editRecipe.mjs";
import { layerSize } from "../layerSizeFields";
import { normalizeScrim } from "../render/canvasHelpers";
import { lookOfKind } from "../shapes";
import { PICTURE_LOOK, TEXT_LOOK } from "../textState";
import { nodeSize, pinsAt } from "./boxes";
import { addAttached, featherOf, isTaken, patchFeather, photoOf } from "./commands";
import { addPlaced } from "./frameCommands";
import { pictureShapeOf, seenAspect } from "./layout";
import { scaledNodeSizes, sizeWays } from "./nodeSizes";
import { logoRefOfPicture } from "./pictures";

// ── What it is ───────────────────────────────────────────────────────────────

/**
 * A text, in the look of a new one but for what is given.
 * @param {object} look  any of a text's fields (textState.TEXT_LOOK); `text`: its words; `bind`:
 *   what of the photo's data those are of (a template's words, or a bound text's), if any
 */
export function newText({ text = "", bind = null, name = null, ...look }, { id }) {
  return { id, ...TEXT_LOOK, ...look, name, text, bind: bind && boundTo(bind, text), type: "text" };
}

// Whose data they are of and what came of it are said last, wherever `bind` has them: a recipe is
// compared by its text.
const boundTo = ({ from: _from, resolved: _resolved, ...bind }, words) => ({ ...bind, from: "driver", resolved: words });

/**
 * A picture, in the look of a new one but for what is given.
 * @param {object} picture  what it is of: `source`, and what else its kind has (pictures.js:
 *   pictureRef, inkFields, logoPicture and its `pixels`); `natural` { w, h }, `name`
 * @param {object} look  any of a picture's fields (textState.PICTURE_LOOK)
 */
export function newPicture({ name = null, natural, ...picture }, look, { id }) {
  return { id, ...PICTURE_LOOK, ...look, name, ...picture, natural, type: "image" };
}

/**
 * A shape, in the look of a new one of its kind but for what is given.
 * @param {object} look  any of a shape's fields (shapes.js lookOfKind); `shape`: which it is
 * @param {object} options
 *   width: how wide a new one is, where the look says nothing of it, in the unit of its sizes
 */
export function newShape({ shape, name = null, ...look }, { id, width = look.width ?? 0 }) {
  return { id, ...lookOfKind(shape, width), ...look, name, type: "shape", shape };
}

/** A wash over the photo, of what a template or a wash says of one (canvasHelpers.normalizeScrim
 *  fills in the rest: textState.WASH_LOOK). */
export function newWash(scrim, { id, name }) {
  return createShapeLayer({ id, ...normalizeScrim(scrim), name: name || "Overlay", rotation: 0 });
}

const MAKE = { text: createTextLayer, image: createImageLayer, shape: createShapeLayer };

// ── On the photo ─────────────────────────────────────────────────────────────
// Places are in W: fractions of the photo as it is turned, whatever the crop. An angle turns the
// photo about the crop's middle, and no layer with it.

/** Where a place in W is in what the crop keeps of the photo, [x, y] in px of S3. */
export function contentPoint({ x, y }, { s2, s3, crop }) {
  return [x * s2.w - crop.cx + s3.w / 2, y * s2.h - crop.cy + s3.h / 2];
}

/** And back: the place in W of a point [x, y] of what the crop keeps. */
export function placeOfContent([px, py], { s2, s3, crop }) {
  return { x: (px - s3.w / 2 + crop.cx) / s2.w, y: (py - s3.h / 2 + crop.cy) / s2.h };
}

/** The frames to go between places in W and points of the photo itself by. How large the crop
 *  is has no say in either, but in the last digit of it. */
export function anchorFrames(geometry, s1) {
  const { cx, cy } = geometry.crop;
  return makeFrames({ ...geometry, crop: { cx, cy, w: 1, h: 1 } }, { s1 });
}

// The point of the photo itself there. Without an angle the crop has no say in it, and the
// numbers go through no matrix: on a photo that is not turned they are the same to the last bit.
function anchorAt(at, frames) {
  const [u, v] = frames.angle ? frames.P("S3", "S1n")(contentPoint(at, frames)) : d4MapNorm(d4Invert(frames.orient), at.x, at.y);
  return { u, v };
}

/** And back: the place in W of a point { u, v } of the photo. */
export function placeOfAnchor({ u, v }, frames) {
  if (frames.angle) return placeOfContent(frames.P("S1n", "S3")([u, v]), frames);
  const [x, y] = d4MapNorm(frames.orient, u, v);
  return { x, y };
}

/** The photo's width as it is turned, in widths of the photo: what W's sizes are times, to be
 *  those of something attached. They are only multiplied where it is not 1, as everywhere: a
 *  size a node has none of is the renderers' default, in whichever unit it is in. */
export const turnedWidth = ({ s1, s2 }) => s2.w / s1.w;

/** A node of newText's, newPicture's or newShape's at a point of the photo, whole: its sizes, and a
 *  picture's `scale`, are of the photo's width already. It is as far behind the subject as it
 *  says (`occlusion`), and in front of it where it says nothing. */
export function anchoredAt({ type, occlusion = null, ...node }, anchor) {
  return MAKE[type]({ ...node, anchor, occlusion });
}

/**
 * The same at a place in W, its sizes of the turned photo's width.
 * @param {object} frames  makeFrames() of the photo, at any size
 */
export function attachedAt(node, at, frames) {
  const t = turnedWidth(frames);
  return anchoredAt(t === 1 ? node : { ...node, ...scaledNodeSizes(node, t) }, anchorAt(at, frames));
}

// A picture a document says no `scale` of is as wide against the photo as a new one is.
const withScale = (node) => (node.type === "image" ? { ...node, scale: node.scale ?? PICTURE_LOOK.scale } : node);

/** And back, of a node that has a point of the photo, as a patch for it: its place in W, { x, y },
 *  and its sizes of the turned photo's width where that is another than the photo's. */
export function seenAttached(node, frames) {
  const k = 1 / turnedWidth(frames);
  return { ...(k === 1 ? null : scaledNodeSizes(withScale(node), k)), ...placeOfAnchor(node.anchor, frames) };
}

/** A node whose sizes are as they are shown, with those it is stored with on the photo
 *  (nodeSizes.sizeWays). A size it has none of is the default as shown, unless both are one.
 *  `ctx`: the history's contextOf(doc). */
export function sizedForPhoto(node, ctx) {
  const { stored, isSame } = sizeWays(ctx).attached;
  if (isSame) return node;
  const sizes = sizeFieldsOf(node).map((field) => [field, stored(layerSize(node, field))]);
  return { ...node, ...Object.fromEntries(sizes), ...(node.scale === undefined ? null : { scale: stored(node.scale) }) };
}

/** What a command puts on the photo as it is, over all that is there: a wash, or what has its
 *  own point of the photo. */
export function attachNode(doc, node) {
  const out = addAttached(doc, { layerId: photoOf(doc).id, node });
  return patchFeather(out, featherOf(out));
}

/** A node of newText's, newPicture's or newShape's put on the photo, in the middle of what the crop keeps
 *  of it, its sizes as they are shown. That is not the output's middle where the margins differ. */
export function attachInMiddle(doc, node, ctx) {
  const { geometry } = photoOf(doc);
  const { cx, cy } = geometry.crop;
  return attachNode(doc, anchoredAt(sizedForPhoto(node, ctx), anchorAt({ x: cx, y: cy }, anchorFrames(geometry, ctx.frames.s1))));
}

// ── On the artboard ──────────────────────────────────────────────────────────

/**
 * A node of newText's, newPicture's or newShape's with its centre at `centre` { x, y } of the artboard
 * { w, h }, all in R: pinned to the edges it is nearest, as a saved template pins its layers.
 * Its sizes are of R already.
 * @param {object} options
 *   width: a picture's, in R; its `scale` is none of a picture's on the artboard
 *   measure: a text's width, as resolveArtboard's env has it
 *   pictureSize: that env's; with it a picture is of its shape as decoded, as the layout has it
 *     (pictureShapeOf), and without it of the shape of its `natural` (a logo's always, the
 *     layout's is the logo's; and handwriting's, its ink's)
 */
export function placedAt({ scale: _scale, ...node }, centre, { w, h }, { width, measure, pictureSize } = {}) {
  const shape = node.type === "image" && pictureSize && !logoRefOfPicture(node) ? pictureShapeOf(node, { pictureSize }) : node.natural;
  const aspect = shape?.w && shape.h ? seenAspect(node, shape) : 1;
  const size = nodeSize(node.type === "image" ? { ...node, width } : node, { measure, aspect });
  const place = pinsAt(centre, size, node.rotation, { x: 0, y: 0, w, h });
  return MAKE[node.type]({ ...node, place, ...(node.type === "image" ? { height: size.h } : null) });
}

/** What the frame's panel puts on the artboard, over the others: a node of placedAt's. A text takes its
 *  colour from what is behind it from then on. */
export const placeNew = (doc, node) => addPlaced(doc, node.type === "text" ? { ...node, autoColor: true } : node);

// ── What it is called by ─────────────────────────────────────────────────────

// A template's elements are called by the instance's.
const isOfTemplate = (id) => id === FRAME_ID || id.startsWith(`${FRAME_ID}/`);
const isFree = (doc, id) => isSoundId(id) && !isOfTemplate(id) && !isTaken(doc, id);

/** `id`; or where the document has it already, or could not have it, one like it with another
 *  number. Nothing is put in a document by the id of something else, of what is hidden neither. */
export function freeId(doc, id) {
  if (isFree(doc, id)) return id;
  const stem = isSoundId(id) && !isOfTemplate(id) ? id.replace(/-\d+$/, "") : "layer";
  let n = 2;
  while (!isFree(doc, `${stem}-${n}`)) n += 1;
  return `${stem}-${n}`;
}
