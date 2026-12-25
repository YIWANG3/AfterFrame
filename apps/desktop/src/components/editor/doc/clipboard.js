// What is copied of a document, and what is pasted of it.
//
// A copy goes where what it is a copy of was: onto the photo, or onto the artboard as one of the
// user's own (a template's line too: it is no line of the template's any more). A wash is the
// photo's, wherever it is.
//
// What was at a point of the photo stays at it for as long as that is the photo there is,
// whatever is done to the photo meanwhile, and is read again where it is by then. All else, and
// once another photo is there this too, goes by what was seen when it was copied: its place, and
// its sizes against the photo's width.

import { affine, makeFrames, placeDriver } from "../../../../shared/editGeometry.mjs";
import { PICTURE_LOOK } from "../textState";
import { withLaidOutWords } from "./bindings";
import { DEPTH_MASK_ID, addAttached, boardOf, featherOf, patchFeather, photoOf } from "./commands";
import { regroupOf, regrouped, treesOf } from "./copiedTrees";
import { addPlaced, frameOf } from "./frameCommands";
import {
  anchorFrames, attachedAt, contentPoint, freeId, newPicture, newText, newWash, placeOfAnchor, placeOfContent, placedAt, turnedWidth,
} from "./newNodes";
import { scaledNodeSizes } from "./nodeSizes";
import { isShownIn, leafIdsOf, leavesOf, placeIn } from "./nodeTree";
import { drawnPath, pictureLike, pictureRef } from "./pictures";
import { seenNode } from "./seenNodes";

const idsOf = (nodes) => nodes.map(({ id }) => id);

// ── What is copied ───────────────────────────────────────────────────────────

/** The ids of what is drawn on the artboard, hidden ones too, the lowest first: a template's
 *  elements on the photo, what is attached to it, what is over it. Of a group, what is in it. */
export function drawnIds(doc, layout) {
  const photo = photoOf(doc);
  const frame = frameOf(doc);
  const parts = frame ? layout.resolved[frame.id] ?? [] : [];
  return [
    ...idsOf(parts.filter(({ place }) => !place)),
    ...idsOf(leavesOf(photo.children)),
    ...leavesOf(boardOf(doc).children).filter((node) => node !== photo).flatMap((node) => (node === frame ? idsOf(parts.filter(({ place }) => place)) : [node.id])),
  ];
}

// Of these of the document's nodes what a copy is made of, as it is seen, in the order it is
// drawn: what is attached to the photo and what the user put on the artboard, hidden or not, all
// that is in a group for the group, and a template's elements that are shown. Not the template,
// the photo or the artboard, nor a logo with no picture.
function copiedOf(doc, ids, layout) {
  const chosen = new Set(leafIdsOf(doc, ids));
  return drawnIds(doc, layout).filter((id) => chosen.has(id)).flatMap((id) => {
    const node = seenNode(doc, id, layout);
    return node && (!node.element || (node.visible !== false && isShownIn(doc, id))) ? [node] : [];
  });
}

/** Whether there is something to copy of these. */
export const canCopy = (doc, ids, layout) => copiedOf(doc, ids, layout).length > 0;

// What a copy has nothing of: which element it was, whether it was shown and locked, whose its
// colour was, and what only a photo has.
const LEFT_BEHIND = new Set([
  "element", "visible", "locked", "blend", "autoColor", "adjustments", "masks", "geometry", "sourceVersions", "style", "fit", "process", "matte",
]);
const takenAlong = (node) => Object.fromEntries(Object.entries(node).filter(([field]) => !LEFT_BEHIND.has(field)));

// Whether the colour of something on the artboard is one the user picked, which it keeps
// wherever it is pasted: its own, or one its template's line was given.
function isPicked(doc, { id, type, element }) {
  if (!element) return placeIn(doc, id).node.autoColor === false;
  const override = frameOf(doc).overrides[element];
  return type === "text" && (override?.autoColor === false || override?.fillColor != null);
}

// A text on the artboard goes by what is behind it until a colour is picked for it, and a
// camera's logo does where nothing is said of it.
function colouredAs(doc, node) {
  if (node.type === "text") return { autoColor: !isPicked(doc, node) };
  return node.source?.kind === "brand-logo" && isPicked(doc, node) ? { autoColor: false } : null;
}

// What was on the artboard, or a template's, as one of the user's own on the artboard. Where it
// was and how large is what was seen of it, so an element on the photo has no point of that any
// more: it is not carried with what is attached there.
function ownOf(doc, node) {
  const { anchor: _anchor, occlusion: _depth, place: _place, width: _width, height: _height, children: _children, src: _src, ...own } = takenAlong(node);
  return { ...own, ...colouredAs(doc, node) };
}

/**
 * What is copied of these of the document's nodes, an array of ids (the layers panel's rows):
 * null where that is nothing.
 * @param {object} ctx  the history's contextOf(doc)
 * @returns {{ items: object[], trees: object[] }}
 *   items: one for each leaf, in the order they are drawn:
 *     node: what it says and looks like
 *     attached: the document's own node, of what is at a point of the photo, for as long as that
 *       is the photo there is (leftPhoto). It is that very one: photoSources.js knows by it what
 *       it was before it was carried from picture to picture, and gives that back at home
 *     side: where a copy goes, "photo" or "board"
 *     seen: how it was seen: { x, y } and its sizes in W (newNodes.js), a text's words (`text`),
 *       and what a picture was drawn of (`src`, a path or a data: URL: the store lets go of the
 *       pixels of what was on the artboard). A wash has no place, and no sizes
 *   trees: how they are grouped (copiedTrees.treesOf)
 */
export function copyOf(doc, ids, ctx) {
  const nodes = copiedOf(doc, ids, ctx.layout);
  if (!nodes.length) return null;
  const frames = anchorFrames(photoOf(doc).geometry, ctx.frames.s1);
  const items = nodes.map((node) => {
    const { side, node: stored } = placeIn(doc, node.id) ?? {};
    if (side === "photo") return { node: takenAlong(stored), ...(stored.anchor ? { attached: stored } : null), side, seen: seenOnPhoto(stored, frames, ctx) };
    const seen = node.place ? seenOnBoard(node, ctx) : seenOnPhoto(node, ctx.frames, ctx);
    return { node: ownOf(doc, node), side: node.type === "shape" ? "photo" : "board", seen };
  });
  return { items, trees: treesOf(doc, ids, items) };
}

// ── How it is seen ───────────────────────────────────────────────────────────

const drawnOf = (node, blobs) => (node.type === "text" ? { text: node.text } : { src: node.src || drawnPath(node, blobs) });

// A picture a document says no `scale` of is as wide against the photo as a new one is.
const withScale = (node) => (node.type === "image" ? { ...node, scale: node.scale ?? PICTURE_LOOK.scale } : node);

// `frames`: those its point of the photo is a place in W by.
function seenOnPhoto(node, frames, { layout, blobs }) {
  if (!node.anchor) return {}; // a wash
  const k = 1 / turnedWidth(frames);
  return { ...(k === 1 ? null : scaledNodeSizes(withScale(node), k)), ...placeOfAnchor(node.anchor, frames), ...drawnOf(withLaidOutWords(node, layout.texts), blobs) };
}

// The turned photo's width, in R: what W's sizes are times, on the artboard.
const widthInR = ({ s2, s3 }) => s2.w / Math.min(s3.w, s3.h);

function seenOnBoard(node, { frames, layout, blobs }) {
  const { s3 } = frames;
  const { box } = layout.photo;
  const { matrix } = layout.boxes[node.id];
  const R = Math.min(s3.w, s3.h);
  const [x, y] = affine.apply(matrix, [0.5, 0.5]);
  const k = 1 / widthInR(frames);
  const [a, , , b] = matrix;
  return {
    ...scaledNodeSizes(node, k), ...(node.type === "image" ? { scale: Math.hypot(a, b) * k } : null),
    ...placeOfContent([(x - box.x) * R, (y - box.y) * R], frames), ...drawnOf(node, blobs),
  };
}

// ── While it is copied ───────────────────────────────────────────────────────

/** The same with what is of the photo there is carried over to another rendition or picture of
 *  it, as what is attached to that is (`mapNode`). */
export const carriedBy = (clip, mapNode) => ({
  ...clip, items: clip.items.map((item) => (item.attached ? { ...item, attached: mapNode(item.attached) } : item)),
});

/** The same once that photo is there no more: all of it goes by how it was seen. */
export const leftPhoto = (clip) => ({ ...clip, items: clip.items.map(({ attached: _attached, ...item }) => item) });

/** The nodes of it that have pixels in the history's store: those that are read again. */
export const nodesOf = (clip) => clip.items.flatMap(({ attached }) => (attached ? [attached] : []));

// ── What is pasted ───────────────────────────────────────────────────────────

// Where copies land: a little off the ones they are of, or in the middle of the output where one
// of them would not be on it (copied in another crop). All of them by the same distance: what
// was copied together keeps its layout.
const PASTE_OFFSET = 0.02;
const isInOutput = ({ x, y }) => [x, y].every((v) => v >= 0 && v <= 1);
const middle = (values) => (Math.min(...values) + Math.max(...values)) / 2;
function landing(places) {
  const beside = places.map(({ x, y }) => ({ x: x + PASTE_OFFSET, y: y + PASTE_OFFSET }));
  if (beside.every(isInOutput)) return beside;
  const dx = 0.5 - middle(places.map(({ x }) => x));
  const dy = 0.5 - middle(places.map(({ y }) => y));
  return places.map(({ x, y }) => ({ x: x + dx, y: y + dy }));
}

// The ways between a place in W and the same on the output, a fraction of the artboard. One is
// the other scaled and moved, never turned. Where the output is the photo, whole and as it is
// turned, nothing is worked out, and a place does not lose its last digit to it.
function outputWays(geometry, { frames: { s1, s2, s3 }, layout: { size, photo } }) {
  const same = (at) => at;
  if (!photo) return { shown: same, stored: same };
  const { P } = makeFrames(geometry, { s1, place: placeDriver({ s3, padTopLeft: { left: photo.box.x, top: photo.box.y } }) });
  const [toArtboard, toPhoto] = [P("W", "A"), P("A", "W")];
  const shown = ({ x, y }) => {
    const [ax, ay] = toArtboard([x * s2.w, y * s2.h]);
    return { x: ax / size.w, y: ay / size.h };
  };
  const stored = ({ x, y }) => {
    const [px, py] = toPhoto([x * size.w, y * size.h]);
    return { x: px / s2.w, y: py / s2.h };
  };
  const isPhotoAlone = [0, 1].every((corner) => {
    const at = shown({ x: corner, y: corner });
    return Math.abs(at.x - corner) < 1e-9 && Math.abs(at.y - corner) < 1e-9;
  });
  return isPhotoAlone ? { shown: same, stored: same } : { shown, stored };
}

// Where each of them goes, in W; undefined for a wash, which has no place.
function placesFor(copies, { shown, stored }) {
  const placed = copies.filter(({ seen }) => seen.x !== undefined);
  const at = landing(placed.map(({ seen }) => shown(seen))).map(stored);
  return copies.map((copy) => at[placed.indexOf(copy)]);
}

// A new node of a copy, its sizes in W, by the maker of its kind.
function madeOf({ node, seen }, id, blobs) {
  const { id: _id, type, name, anchor: _anchor, occlusion: _depth, autoColor: _auto, source, pixels: _pixels, tint, generation, natural, ...look } = node;
  if (type === "shape") return newWash(node, { id, name });
  const { x: _x, y: _y, src, ...asSeen } = seen;
  if (type === "text") return newText({ ...look, ...asSeen, name }, { id });
  const picture = pictureLike({ source, tint, generation }, pictureRef(src, blobs));
  return newPicture({ ...picture, natural: { w: natural?.w ?? 0, h: natural?.h ?? 0 }, name }, { ...look, ...asSeen }, { id });
}

const depthOf = ({ occlusion }) => (occlusion?.z != null && occlusion.z < 1 ? { mask: DEPTH_MASK_ID, invert: false, z: occlusion.z } : null);

// `at` in W, `made` with its sizes in W, on the artboard.
function onBoardAt(made, at, { frames, layout, measure, pictureSize }) {
  const { s3 } = frames;
  const { box } = layout.photo;
  const [x, y] = contentPoint(at, frames).map((px) => px / Math.min(s3.w, s3.h));
  const sized = { ...made, ...scaledNodeSizes(made, widthInR(frames)) };
  return placedAt(sized, { x: box.x + x, y: box.y + y }, layout.size, { width: sized.scale, measure, pictureSize });
}

/**
 * The document with all that was copied once more, over what each side has: shown and not
 * locked, but for what is in a group that was copied with it (copiedTrees.regroupOf).
 * @param {object} options
 *   ctx: the history's contextOf(doc)
 *   idOf: (node) => the id of a copy of this one: another where something there has it (freeId)
 *   groupIdOf: () => the id of another group
 * @returns {{ doc: object, top: string[] }}  top: the ids of what to select, what is in no
 *   other of them
 */
export function pasted(doc, clip, { ctx, idOf, groupIdOf }) {
  const { geometry, id: layerId } = photoOf(doc);
  const frames = anchorFrames(geometry, ctx.frames.s1);
  const copies = clip.items.map(({ attached, ...item }) => (attached ? { ...item, node: takenAlong(attached), seen: seenOnPhoto(attached, frames, ctx) } : item));
  const at = placesFor(copies, outputWays(geometry, ctx));
  const ids = [];
  let out = doc;
  for (const [i, copy] of copies.entries()) {
    const id = freeId(out, idOf(copy.node));
    const made = madeOf(copy, id, ctx.blobs);
    ids.push(id);
    if (made.type === "shape") out = addAttached(out, { layerId, node: made });
    else if (copy.side === "photo") out = addAttached(out, { layerId, node: attachedAt({ ...made, occlusion: depthOf(copy.node) }, at[i], frames) });
    else {
      const { autoColor } = copy.node;
      out = addPlaced(out, { ...onBoardAt(made, at[i], ctx), ...(autoColor === undefined ? null : { autoColor }) });
    }
  }
  const { regroup, top } = regroupOf(clip.trees, ids, groupIdOf);
  return { doc: regrouped(patchFeather(out, featherOf(out)), regroup), top };
}
