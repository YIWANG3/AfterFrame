// What is on the artboard as today's tools have it, layers ("v1" here): a template's
// elements and what the user put there (docs/edit-document.md, 3.13). What of the nodes is off
// the artboard, and where one attached to the photo is on it. And what a change of a v1 layer
// is in the document: fields of an element's override, or of a node.

import { LAYER_SIZE_FIELDS, valueEquals } from "../../../../shared/editDocument.mjs";
import { affine } from "../../../../shared/editGeometry.mjs";
import { extent } from "../frameUserTemplates";
import { layerSize, scaledSizes } from "../layerSizeFields";
import { applyTextCase } from "../textState";
import { withLaidOutWords } from "./bindings";
import { boxAbout, nodeSize, pinsAt } from "./boxes";
import { boardOf as boardBox, centreOnBoard, legacyFromNode } from "./legacyLayers";
import { pictureShapeOf } from "./layout";
import { scaledNodeSizes } from "./nodeSizes";
import { leavesOn, shownLeaves } from "./nodeTree";
import { logoPicture, logoRefOfPicture, pictureFromLegacy } from "./pictures";
import { samePin } from "./transformNodes";

// ── Reading ──────────────────────────────────────────────────────────────────

/**
 * What is on an artboard, but for its photo and what is attached to that, as v1 layers in
 * the order they are drawn: { onPhoto, onBoard }, what a template has on the photo, which
 * is under what is attached to it, and what is over it. What is in a group is there each by
 * itself, and the group is no layer. One that is not shown (an element by its override, or
 * what is in a group that is not), and a logo this photo's camera has none of, is no layer,
 * and neither is what today's tools have nothing like. Whose a layer is, the template's or
 * the user's, is where its node is: an element's id is its instance's and its key
 * (`frame/model`).
 * @param {object} frames  makeFrames() of the photo, at any size
 * @param {object} layout  resolveArtboard's
 */
export function layersOnBoard(doc, frames, layout, blobs) {
  const onPhoto = [];
  const onBoard = [];
  for (const node of shownLeaves(doc.artboards[0].children)) {
    if (node.type === "instance") {
      for (const part of layout.resolved[node.id]) {
        if (part.visible !== false) (part.place ? onBoard : onPhoto).push(legacyFromNode(part, frames, layout, { blobs }));
      }
    } else if (isLayer(node) && layout.logos[node.id] !== null) {
      onBoard.push(legacyFromNode(node, frames, layout, { blobs }));
    }
  }
  return { onPhoto, onBoard };
}

/** Is this node of an artboard a text or a picture as today's editor has them? */
export const isLayer = ({ type, place, source }) => !!place && (type === "text" || (type === "image" && source?.kind !== "source"));

/** Is nothing of its box on the artboard? The box is of the words as they are typed: what
 *  capitals, a background, an outline, a shadow or a glow draw past it is not counted. */
export function isOffBoard(layout, id) {
  const box = layout.boxes[id];
  return !!box && apart(box.quad, quadOfBox({ x: 0, y: 0, ...layout.size }));
}

/** Is nothing of a text or a picture attached to the photo on the artboard? Where the photo puts
 *  it (quadOfNode), by its words as they are shown and as they are typed: the history lays the
 *  artboard out without what is attached (boardLayout.js layoutOf), so it has no box there to go
 *  by (isOffBoard). A wash covers the photo. */
export function isAttachedOffBoard(node, ctx) {
  const { layout, measure } = ctx;
  if (!layout?.photo || typeof measure !== "function" || (node.type !== "text" && node.type !== "image")) return false;
  const board = quadOfBox({ x: 0, y: 0, ...layout.size });
  const typed = node.type === "text" && node.textCase ? { ...node, textCase: null } : node;
  return apart(quadOfNode(node, ctx), board) && apart(quadOfNode(typed, ctx), board);
}

/** The ids of what the user moved wholly off the artboard: nothing of it is drawn, and a save
 *  leaves it out (R2's question 8). What the artboard holds, by its box there (isOffBoard);
 *  what is attached to the photo, by its box where the layout has one, else where the photo
 *  puts it (isAttachedOffBoard), which `measure` is needed for. What is in a group goes each
 *  by itself: the others in it may be on the artboard. A template's element is the
 *  template's, wherever it is.
 * @param {object} ctx  the history's (boardLayout.js contextOf), or of it
 *   frames: makeFrames() of the photo, at any size; layout: resolveArtboard's of the
 *   document, with what is attached or without it; measure, pictureSize: as resolveArtboard's
 *   env has them, a text's width and a picture's size as decoded */
export function offBoardIds(doc, ctx) {
  const { layout } = ctx;
  const placed = leavesOn(doc, "board").filter((node) => isLayer(node) && isOffBoard(layout, node.id));
  const attached = leavesOn(doc, "photo").filter((node) => (layout.boxes[node.id] ? isOffBoard(layout, node.id) : isAttachedOffBoard(node, ctx)));
  return [...placed, ...attached].map(({ id }) => id);
}

// How wide a picture is drawn that says nothing of it, of the photo's width.
const NO_SCALE = 0.4;

function timesAsLarge(node, k) {
  const sized = { ...node, ...scaledNodeSizes(node, k) };
  return node.type === "image" ? { ...sized, scale: (node.scale ?? NO_SCALE) * k } : sized;
}

/** What is attached to the photo with its sizes against the photo's width as it is turned, and
 *  not as it is stored: how far something is drawn past its box is rounded in px of that. */
export function sizedAsTurned(node, { s1, s2 }) {
  const k = 1 / (s2.w / s1.w);
  return k === 1 ? node : timesAsLarge(node, k);
}

/** The corners of what a text or a picture attached to the photo is drawn in on the artboard, in
 *  R, turned as it is, and not what a background, an outline or a shadow draws past them. The
 *  words are those it is laid out with, as they are shown, in capitals where they are (the layout
 *  measures them as they are typed, 4.7). A picture is as wide as its `scale`, which is what it is
 *  drawn at there, and of the shape of what is drawn, its own pixels where it has them, as the
 *  layout has it (pictureShapeOf): an old library entry's file, its outline baked around it, and
 *  of handwriting the ink. A logo is of the logo's, which its `natural` is.
 * @param {object} ctx  as offBoardIds has it */
export function quadOfNode(node, { frames, layout, measure, pictureSize }) {
  const inR = timesAsLarge(sizedAsTurned(node, frames), widthInR(frames));
  const shown = node.type === "text"
    ? { ...inR, text: applyTextCase(withLaidOutWords(node, layout.texts).text, node.textCase) }
    : { ...inR, width: inR.scale };
  const shape = node.type === "image" && !logoRefOfPicture(node)
    ? pictureShapeOf({ ...node, source: node.pixels ?? node.source }, { pictureSize }) : node.natural;
  const size = nodeSize(shown, { measure, aspect: shape?.w > 0 && shape.h > 0 ? shape.w / shape.h : 1 });
  return boxAbout(attachedCentre(node, frames, layout), size, node.rotation).quad;
}

// Its point of the photo, on the artboard. By `frames`, as its sizes, and not by the layout's
// photo.toS1n: that can be of the photo at another size, and as sides are whole pixels the two
// are not quite of one shape.
function attachedCentre({ anchor }, frames, { photo: { box } }) {
  const { s3 } = frames;
  const [x, y] = frames.P("S1n", "S3")([anchor.u, anchor.v]).map((px) => px / Math.min(s3.w, s3.h));
  return { x: box.x + x, y: box.y + y };
}

/** Whether two rectangles, each by its corners in order and turned as it may be, have no
 *  point in common; a touch is none. */
export function apart(a, b) {
  return [...axesOf(a), ...axesOf(b)].some((axis) => {
    const [one, other] = [spanAlong(a, axis), spanAlong(b, axis)];
    const slack = 1e-9 * Math.hypot(...axis);
    return one.end <= other.start + slack || other.end <= one.start + slack;
  });
}

/** Whether a rectangle, by its corners, is all in the box { x, y, w, h }; its edge is in it. */
export function within(quad, { x, y, w, h }) {
  const slack = 1e-9 * Math.max(1, w, h);
  return quad.every(([px, py]) => px >= x - slack && px <= x + w + slack && py >= y - slack && py <= y + h + slack);
}

/** The corners of the box { x, y, w, h }, in order. */
export const quadOfBox = (box) => affine.quad(affine.identity(), box);

/** The corners of what a v1 text or picture is drawn in on the artboard, in R, turned as it
 *  is: the words as they are shown, in capitals where they are (the layout measures them as
 *  they are typed, 4.7), a sticker in the shape it is drawn in, and not what a background,
 *  an outline or a shadow draws past them. A sticker is drawn of its stickerPath, on the
 *  stage and in the save, which the layout has the shape of (pictureShapeOf): an old
 *  library entry's file, its outline baked around it, and of handwriting the ink. */
export function quadOfLayer(layer, { frames, layout, measure, pictureSize, blobs }) {
  const shown = layer.type === "text" ? { ...layer, text: applyTextCase(layer.text, layer.textCase) } : layer;
  const size = sizeOf(shown, { frames, measure, pictureSize, blobs });
  return boxAbout(centreOnBoard(layer, frames, boardBox(layout)), size, layer.rotation).quad;
}

// The directions of its sides, by the longer one: words that were deleted have no width.
function axesOf([[x0, y0], [x1, y1], , [x3, y3]]) {
  const sides = [[x1 - x0, y1 - y0], [x3 - x0, y3 - y0]];
  const [dx, dy] = Math.hypot(...sides[0]) > Math.hypot(...sides[1]) ? sides[0] : sides[1];
  return dx || dy ? [[dx, dy], [-dy, dx]] : [];
}

function spanAlong(quad, [dx, dy]) {
  const along = quad.map(([x, y]) => x * dx + y * dy);
  return { start: Math.min(...along), end: Math.max(...along) };
}

// ── What is changed of a layer ───────────────────────────────────────────────
//
// Below, `was` and `now` are the layer before and after, and `ctx` is
//   frames: makeFrames() of the photo, at any size
//   layout: resolveArtboard's, that `was` was read from
//   measure: a text's width, as resolveArtboard's env has it
//   blobs: as in attachedFromLegacy
//   pictureSize: resolveArtboard's env's, a sticker's picture's size as decoded; without
//     it a sticker is the shape its naturalWidth and naturalHeight say
//   keepsPins: whether a text given another size grows from the edges it is pinned to, as it
//     does when its words get longer, and not about its middle

const PICTURE = ["stickerPath", "logoRef", "handwriting", "naturalWidth", "naturalHeight"];
// What is not a field of the node under the same name. A layer on the artboard is in
// front of the subject, and no write makes it otherwise.
const NOT_A_FIELD = new Set([
  "id", "type", "x", "y", "scale", "zPosition", "sourceLabel", "text", "tokenSource", ...PICTURE,
]);

/** Of a template's element: what its override has otherwise, undefined for what it has no
 *  more. The place is only of the axes that changed (3.9). */
export function elementFields(part, was, now, ctx) {
  const changed = changedIn(was, now);
  const fields = styleFields(part.type, changed, now, ctx);
  if (part.type === "shape") return fields;
  // Words of its own are in place of any it is bound to, so it has the one or the other.
  if (isReworded(changed)) {
    const { text, bind } = wordsOf(now, changed);
    Object.assign(fields, bind ? { text: undefined, bind } : { text, bind: undefined });
  }
  // Which picture a sticker of it has is the template's to say, and which logo the user's.
  if (now.logoRef && changed.has("logoRef")) Object.assign(fields, { tint: undefined, ...logoPicture(now.logoRef) });
  if (changed.has("scale")) fields.height = sizeOf(now, ctx).h;
  const place = changedPlace(part.place, changed, now, ctx);
  return place ? { ...fields, place } : fields;
}

/** Of what the user put on the artboard: what its node has otherwise. */
export function placedFields(node, was, now, ctx) {
  const changed = changedIn(was, now);
  const fields = styleFields(node.type, changed, now, ctx);
  if (isReworded(changed)) Object.assign(fields, wordsOf(now, changed));
  if (changed.has("fillColor")) fields.autoColor = false;
  const isMoved = changed.has("x") || changed.has("y");
  let isResized = isGrown(changed, ctx);
  if (node.type === "image") {
    const hasOther = PICTURE.some((key) => changed.has(key));
    // A camera's logo that is another than it was put there as is stored as it is seen,
    // once anything is done to it: its size is said of that one from here on. But not its
    // colour, which may be the layout's.
    const isAnother = !!ctx.layout.logos[node.id]?.src && !valueEquals(ctx.layout.logos[node.id].natural, node.natural);
    const isRestored = isAnother && (isMoved || isResized || hasOther);
    // Ink of another shape (a new colour of a page that is another by now) is as wide as
    // the ink before it, about the same centre, as on the photo.
    const isReshaped = !!now.handwriting && (changed.has("naturalWidth") || changed.has("naturalHeight"));
    const picture = (hasOther || isRestored) && pictureFieldsOf(now, ctx.blobs);
    if (hasOther) Object.assign(fields, picture);
    else if (isRestored) Object.assign(fields, { pixels: picture.pixels, natural: picture.natural });
    if (changed.has("scale") || isRestored || isReshaped) Object.assign(fields, { height: sizeOf(now, ctx).h, width: undefined });
    isResized ||= isRestored || isReshaped;
  }
  const place = changedPlace(node.place, changed, now, { ...ctx, isResized });
  return place ? { ...fields, place: { ...node.place, ...place } } : fields;
}

const changedIn = (was, now) => new Set(Object.keys({ ...was, ...now }).filter((key) => !valueEquals(was[key], now[key])));
const isReworded = (changed) => changed.has("text") || changed.has("tokenSource");
// What is about its centre as it was. Where the pins are kept a text's size is not: it is laid
// out from them.
const isGrown = (changed, { keepsPins = false }) => changed.has("scale") || changed.has("rotation") || (changed.has("fontSize") && !keepsPins);

// A v1 size is against the turned photo's width, and one on the artboard is in R.
const widthInR = ({ s2, s3 }) => s2.w / Math.min(s3.w, s3.h);

function styleFields(type, changed, now, { frames }) {
  const sizes = LAYER_SIZE_FIELDS[type] ?? [];
  const fields = {};
  for (const key of changed) {
    if (NOT_A_FIELD.has(key)) continue;
    fields[key] = sizes.includes(key) ? layerSize(now, key) * widthInR(frames) : now[key];
  }
  if (changed.has("sourceLabel")) fields.name = now.sourceLabel ?? null;
  return fields;
}

// Words that were typed are the user's, and bound to nothing any more.
function wordsOf({ text = "", tokenSource }, changed) {
  const isBound = tokenSource && (changed.has("tokenSource") || !changed.has("text"));
  return { text, bind: isBound ? { ...tokenSource, from: "driver", resolved: text } : null };
}

const NO_PICTURE = { tint: undefined, matte: undefined, generation: undefined, pixels: undefined };

function pictureFieldsOf(layer, blobs) {
  return { ...NO_PICTURE, ...pictureFromLegacy(layer, blobs), natural: { w: layer.naturalWidth ?? 0, h: layer.naturalHeight ?? 0 } };
}

// ── Where it is ──────────────────────────────────────────────────────────────

// A layer's own size on the artboard, before it is turned.
function sizeOf(layer, { frames, measure, pictureSize, blobs }) {
  const sizes = scaledSizes(layer, widthInR(frames));
  if (layer.type !== "sticker") return nodeSize({ ...layer, ...sizes, type: "text" }, { measure });
  const { w, h } = stickerShape(layer, { pictureSize, blobs });
  return { w: sizes.scale, h: sizes.scale / (w > 0 && h > 0 ? w / h : 1) };
}

// A sticker's shape, as the layout has it (pictureShapeOf): its picture's, decoded, where
// `pictureSize` is given and has it, else the size it was put there with. A logo's is
// the logo's, which that is, and so is handwriting's the ink's. Pixels of its own are known
// by the store they are in: without it, the size it was put there with.
function stickerShape(layer, { pictureSize, blobs }) {
  const natural = { w: layer.naturalWidth, h: layer.naturalHeight };
  if (!pictureSize || layer.logoRef || (!blobs && String(layer.stickerPath).startsWith("data:"))) return natural;
  const { source, generation } = pictureFromLegacy(layer, blobs);
  return pictureShapeOf({ source, generation, natural }, { pictureSize });
}

// The pins that change. Along an axis it was moved along it is pinned to what it is
// nearest to there now. What was only made bigger, or turned, stays about its centre and
// keeps the edge it is pinned to, at another distance. A distance from the middle (of the
// artboard, or for a template's line of its band) is the same one: written down as it is
// now, the line would no longer follow its template to a margin of another size. A text whose
// size keeps its pins (`keepsPins`) has none that change by it.
// Null for none; all of them for what had no place, an element on the photo.
function changedPlace(before, changed, now, ctx) {
  const { frames, layout, isResized = isGrown(changed, ctx) } = ctx;
  const moved = { h: changed.has("x"), v: changed.has("y") };
  if (!moved.h && !moved.v && !isResized) return null;
  const board = boardBox(layout);
  const { x, y } = centreOnBoard(now, frames, board);
  const size = sizeOf(now, ctx);
  const made = pinsAt({ x, y }, size, now.rotation, { x: 0, y: 0, w: board.w, h: board.h });
  if (!before) return made;
  const { ew, eh } = extent(size.w, size.h, now.rotation);
  const pins = {
    h: moved.h ? made.h : isResized && samePin(before.h, x - ew / 2, board.w - x - ew / 2),
    v: moved.v ? made.v : isResized && samePin(before.v, y - eh / 2, board.h - y - eh / 2),
  };
  const axes = ["h", "v"].filter((axis) => pins[axis]);
  return axes.length ? { ...Object.fromEntries(axes.map((axis) => [axis, pins[axis]])), of: "parent" } : null;
}
