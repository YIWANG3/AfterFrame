// An edit for a test that is about something else: a photo opened, and what is on it before
// the test begins, each a step made as the editor's own are. These add, and take nothing away:
// a test of a change makes it by the command it is a test of. Only tests import this.

import { affine, geometryFromLegacy, legacyFromGeometry } from "../../../../../shared/editGeometry.mjs";
import { carriedNodes, carryCrop } from "../../state/cropGestures";
import { setCrop } from "../canvasCommands";
import { shapeChange } from "../carriedCrop";
import { boardOf, isTaken, patchBoard, photoOf, setNodeFields } from "../commands";
import { createEditHistory } from "../editHistory";
import { anchorFrames, attachedAt, placeOfAnchor, turnedWidth } from "../newNodes";
import { scaledNodeSizes } from "../nodeSizes";
import { leavesOn, placeIn } from "../nodeTree";
import { putNodes } from "./givenNodes";
import { EXIF, envOf } from "./todaysFrame";

export const S1 = Object.freeze({ w: 6000, h: 4000 });
/** What it is laid out with: a camera there is a logo of, and the tests' own measure of a text. */
export const ENV = Object.freeze({ ...envOf(EXIF["Canon R5"]), version: 1 });

// The history's, or that of useEditDocument, which has it in a ref.
const docOf = (h) => (h.live ?? h.editRef.current).doc;

/**
 * The history (editHistory.js) of a photo nothing is done to, at its first step.
 * @param {object} options
 *   s1, source, slices: the photo's, as setPhoto takes them
 *   env: what it is laid out with, or a function that gives it
 *   view: the crop tool's, { get, set }; its own by default
 */
export function opened({ s1 = S1, env = ENV, view = viewOf({ zoom: 1 }), ...photo } = {}) {
  const h = createEditHistory(view, { env: typeof env === "function" ? env : () => env });
  const { zoom } = view.get();
  h.seed({ s1, source: { assetId: 1, path: "/a.jpg" }, ...photo });
  // The view is the test's: a photo that is opened is seen whole.
  view.set({ zoom });
  return h;
}

function viewOf(view) {
  let now = view;
  return { get: () => now, set: (next) => { now = next; } };
}

/** `nodes` over what there is on the photo and on the artboard, as one step: the document's
 *  own, as givenNodes.js takes them (`anchor` on the photo, `at` or `place` on the artboard,
 *  a picture's `src`). None is there already: that would be a change. */
export function put(h, nodes) {
  h.command(adding(h, nodes));
}

/** That as the command it is, for a test in which they come another way than as a step: live,
 *  in a run of edits, or before there is a photo. */
export const adding = (h, nodes) => (doc) => {
  const there = nodes.find(({ id }) => isTaken(doc, id));
  if (there) throw new RangeError(`put: ${there.id} is there already, and this only adds`);
  return putNodes(doc, nodes, { ...h.contextOf(doc), add: true });
};

/** All there is of an edit, or of a step of it, but what is on the photo and on the artboard. */
export function settingsOf({ doc }) {
  const { geometry: turnsAndCrop, adjustments, style } = photoOf(doc);
  const { size, fill } = boardOf(doc);
  return { geometry: turnsAndCrop, adjustments, style, size, fill };
}

/** The photo's geometry with this of it otherwise, as what the crop tool gives the history: live
 *  or as a step. `how`: setCrop's, { from, carried }. */
export const withGeometry = (patch, how) => (doc, { head }) => setCrop(doc, { ...photoOf(doc).geometry, ...patch }, { head, ...how });

/** The photo's geometry with this of it otherwise, as a step: a camera's margins go with it. */
export function geometry(h, patch) {
  h.recordGeometry({ ...photoOf(docOf(h)).geometry, ...patch });
}

/** These of the four margins, in R, as a step. */
export function margins(h, pad) {
  h.command((doc) => {
    const { size } = boardOf(doc);
    return patchBoard(doc, { size: { ...size, pad: { ...size.pad, ...pad } } });
  });
}

// ── What is attached to the photo, on the photo as it is turned ──────────────
// A node has a point of the photo as its file has it. The user sees it on the photo turned, and
// that is what stays the same number when the crop or the shape of the photo is another
// (newNodes.js: W).

const framesOf = (h, doc) => anchorFrames(photoOf(doc).geometry, h.contextOf(doc).frames.s1);

/** What is attached to the photo as it is seen there: where, { x, y } in fractions of the photo
 *  as it is turned, and its sizes against the width it has so. `doc`: another of the edit's. */
export function onTurned(h, id, doc = docOf(h)) {
  const { node } = placeIn(doc, id);
  const frames = framesOf(h, doc);
  return { ...node, ...scaledNodeSizes(node, 1 / turnedWidth(frames)), ...placeOfAnchor(node.anchor, frames) };
}

/** The command that puts it there, { x, y } or one of them, as a drag of it leaves it. */
export const movedTo = (h, id, place) => (doc) => {
  const { node } = placeIn(doc, id);
  const frames = framesOf(h, doc);
  const { anchor } = attachedAt(node, { ...placeOfAnchor(node.anchor, frames), ...place }, frames);
  return setNodeFields(doc, id, { anchor });
};

// ── What was copied ──────────────────────────────────────────────────────────

/** Where the middle of what is drawn of this id is on the output, in fractions of it: of
 *  something on the artboard, or of a template's element by its id. */
export function onOutput(h, id, doc = docOf(h)) {
  const { size, boxes } = h.layoutOf(doc);
  const [x, y] = affine.apply(boxes[id].matrix, [0.5, 0.5]);
  return { x: x / size.w, y: y / size.h };
}

/** Something the user put there by its numbers, whatever the photo is turned: what is on the
 *  photo as onTurned has it, without its anchor, and what is on the artboard with where that is
 *  on the output (onOutput), without its place. `side`: which of the two it is on. */
export function numbersOf(h, id, { doc = docOf(h), aside = {} } = {}) {
  const { side, node } = placeIn(doc, id);
  const { anchor: _anchor, place: _place, ...own } = side === "photo" ? onTurned(h, id, doc) : { ...node, ...onOutput(h, id, doc) };
  const { x: dx, y: dy } = aside[side] ?? { x: 0, y: 0 };
  const to12 = (value) => Number(value.toFixed(12)); // its last digits go on the way there and back
  return { ...own, side, x: to12(own.x - dx), y: to12(own.y - dy) };
}

/** What was copied, by its numbers on the photo there is (numbersOf): each called as what it is
 *  a copy of, and where that is seen. It is what a paste makes, which puts it 0.02 of the output
 *  beside that (clipboard.js); the paste is undone, and an edit on its way is on its way still.
 *  What had been undone can't be done again. */
export function copiedOf(h) {
  if (!h.hasCopied) return [];
  const was = docOf(h);
  const names = new Map(); // the copy's id → whose it is
  h.paste({
    idOf: ({ id }) => {
      const name = `${id}+`.replace("/", "-");
      names.set(name, id);
      return name;
    },
    groupIdOf: () => `group+${names.size}`,
  });
  const doc = docOf(h);
  const { size, photo: { box } } = h.layoutOf(doc);
  const { crop } = photoOf(doc).geometry;
  const aside = { board: { x: 0.02, y: 0.02 }, photo: { x: (0.02 * size.w * crop.w) / box.w, y: (0.02 * size.h * crop.h) / box.h } };
  const copies = [...leavesOn(doc, "photo"), ...leavesOn(doc, "board")].filter(({ id }) => names.has(id));
  const made = copies.map(({ id }) => ({ ...numbersOf(h, id, { doc, aside }), id: names.get(id) }));
  h.undo();
  h.applyDoc(() => was, { ifChanged: true });
  return made;
}

// ── Another rendition of the photo ───────────────────────────────────────────

/** The edit carried over from a rendition of the photo of size `from` to one of size `to`, both
 *  { w, h }, as the editor does it (useCarriedCrop): every step's crop is over the same of the
 *  picture, and what is on it is on the same of it. setPhoto, before this or after it, says that
 *  the photo is the other one. `isFirst`: it is the first since the photo was opened. */
export function carryOver(h, from, to, { isFirst = true } = {}) {
  const [was, is] = [from, to].map(({ w, h: height }) => ({ width: w / 4, height: height / 4 }));
  const mapGeometry = (geometry) => {
    const { normalizedCrop: _box, ...turns } = legacyFromGeometry(geometry);
    return geometryFromLegacy(carryCrop({ ...turns, crop: geometry.crop }, was, is, isFirst));
  };
  const live = mapGeometry(photoOf(docOf(h)).geometry);
  h.mapHistory({ mapGeometry, mapNode: carriedNodes(was, is, isFirst), by: shapeChange(was, is, isFirst) ?? [1, 1] });
  h.apply((doc, { head }) => setCrop(doc, live, { head, carried: true }), { stash: false, carried: true });
}
