// Which picture the photo is drawn from: itself, or one that was made of it, a repaint or a
// new version it is edited on (docs/edit-document.md, 8.10).
//
// `sources` has them all. The photo itself is always "s1" there, and every other one has a
// name of its own (editHistory.newSid) and is in the photo's `sourceVersions`, which "s1" is
// not. `photo.source` says which is used. A document that never had another has none of this.

import { SOURCE_ID } from "../../../../shared/editDocument.mjs";
import { cropFits, d4Dims, d4SwapsAxes } from "../../../../shared/editGeometry.mjs";
import { sourceIdOf, versionsOf } from "../../../../shared/editRecipe.mjs";
import { PREVIEW_MAX_EDGE } from "../render/canvasHelpers";
import { settle } from "../state/cropGestures";
import { cropEquals } from "../state/editorStateModel";
import { scaledCrop, scaledOnPhoto, shapeChange } from "./carriedCrop";
import { mapAttached, patchPhoto, photoOf } from "./commands";
import { isWholeCrop } from "./slices";

/** The photo itself, as its file is or as the app renders it. */
export const ORIGINAL = SOURCE_ID;

/** The name of the one the photo is drawn from. */
export { sourceIdOf };

export const isOnOriginal = (doc) => sourceIdOf(doc) === ORIGINAL;

/** What a document says of one of them, of the one in use by default: { assetId, path,
 *  rendition, fingerprint, orientation, s1Aspect }. Undefined for one it does not have. */
export const sourceEntry = (doc, sid = sourceIdOf(doc)) => doc.sources[sid];

// To the second, which is all the library knows of a repaint. Nobody knows of one: before all.
const secondOf = ({ at }) => Math.floor(Date.parse(at) / 1000) || 0;

/** What was made of the photo ([{ at, … }], `at` an ISO string or null) as its versions are
 *  listed, wherever they are: the newest first, by when each was made. Those of one second stay
 *  in the order they are in. */
export const newestFirst = (rows) => [...rows].sort((a, b) => secondOf(b) - secondOf(a));

/**
 * What the photo can be drawn from, the photo itself first, then what was made of it, the newest
 * first: [{ sid, via, number, inUse, path, assetId, job, at }].
 *   via: how it was made, "repaint" or "flatten"; null for the photo itself
 *   number: which of those made that way it is, from 1, in the order the edit got them: it keeps
 *     its name when one that was made before it is used for the first time
 *   at: when it was made, an ISO string; null where nobody knows, and for the photo itself
 */
export function sourceRowsOf(doc) {
  const made = {};
  const inUse = sourceIdOf(doc);
  const [original, ...later] = [{ source: { sid: ORIGINAL }, via: null }, ...versionsOf(doc)].map(({ source: { sid }, via, job = null, at = null }) => {
    const { path, assetId } = sourceEntry(doc, sid);
    made[via] = (made[via] ?? 0) + 1;
    return { sid, via, number: made[via], inUse: sid === inUse, path, assetId, job, at };
  });
  return [original, ...newestFirst(later.reverse())];
}

// ── The same edit on a picture of another shape ──────────────────────────────

/** The size, { w, h }, a picture of this shape (its width over its height) is edited at. */
export const previewSize = (aspect) => (
  aspect >= 1 ? { w: PREVIEW_MAX_EDGE, h: PREVIEW_MAX_EDGE / aspect } : { w: PREVIEW_MAX_EDGE * aspect, h: PREVIEW_MAX_EDGE }
);

// Below, [x, y] is how the fractions of one picture, from its middle, are another's.
const SAME = [1, 1];
const isSame = ([x, y], [u, v]) => x === u && y === v;
const times = ([x, y], [u, v]) => [x * u, y * v];
const over = ([x, y], [u, v]) => [x / u, y / v];

const pxOf = ({ w, h }) => ({ width: w, height: h });
// All of a picture of the one shape in one of the other: as large as it goes, in its middle.
const lyingIn = (from, to) => shapeChange(pxOf(previewSize(from)), pxOf(previewSize(to)), true) ?? SAME;

// A picture that was made of another rendition of the photo than there is by now, by what a
// document says of it: { of, by, now }. `of`: the shape of the one it was made of, all of which
// is in it; `now`: of the one there is; `by`: how the fractions of the one are the other's. No
// document has it: opened again, a picture counts as made of the rendition the photo has then.
const madeOn = new WeakMap();
const madeOnOf = (entry, { s1Aspect }) => {
  const known = madeOn.get(entry);
  return known?.now === s1Aspect ? known : { of: s1Aspect, by: SAME, now: s1Aspect };
};

/**
 * The photo has another rendition: a picture made of it goes on being of the scene it is of.
 * @param {object} entry  what the documents say of the picture
 * @param {object} rendition
 *   from, to: what they say of the photo, before and now
 *   by: how the crops and what is attached were carried over (cropGestures.carryCrop), as
 *     factors; by default as all of the one in the other
 */
export function onNextRendition(entry, { from, to, by = lyingIn(from.s1Aspect, to.s1Aspect) }) {
  const { of, by: before } = madeOnOf(entry, from);
  const now = to.s1Aspect;
  madeOn.set(entry, { of, now, by: now === of ? SAME : times(before, by) });
}

// A number that is off in its last digits is the one it was: 96.99999999999999 is 97.
function settled(value) {
  const short = Math.round(value * 1e6) / 1e6;
  return Math.abs(value - short) <= 1e-9 * Math.max(1, Math.abs(value)) ? short : value;
}
const allSettled = (part) => Object.fromEntries(Object.entries(part).map(([key, value]) => (
  [key, typeof value === "number" ? settled(value) : allSettled(value)]
)));
const cropBy = (crop, by) => allSettled(scaledCrop(crop, by));
const nodeBy = (node, by) => ({ ...node, ...allSettled(scaledOnPhoto(node, by)) });

// What was carried, the photo's geometry or a node → { from, at, on }: what it was before it
// was carried at all, and how the photo lies in the picture that was on, and in the one this
// is on. Carried on it is worked out from that again, and where it comes back it is that very
// thing: from picture to picture and home again, by whatever way, no digit is lost, and a crop
// that had to be held inside a picture is as large as it was. Whatever is done to either makes
// another object of it, of which nothing is known: it was made where it is.
const carriedFrom = new WeakMap();

function carriedNode(node, was, is) {
  // A wash has no point: it covers the photo, whatever its shape.
  if (!node.anchor || isSame(was, is)) return node;
  const known = carriedFrom.get(node);
  const { from, at } = known && isSame(known.on, was) ? known : { from: node, at: was };
  if (isSame(is, at)) return from;
  const made = nodeBy(from, over(is, at));
  carriedFrom.set(made, { from, at, on: is });
  return made;
}

// The geometry with its crop inside the photo, `px` large. One that is inside is left alone,
// to the edge itself; one that is not is held in as the crop tool holds one. A crop that may
// leave the photo (an agent's) may leave this one.
function heldInside(geometry, px) {
  const { w, h } = d4Dims(geometry.orient, px.w, px.h);
  if (geometry.overflow || cropFits(geometry, { w, h }, 1e-9 * Math.min(w, h))) return geometry;
  const { crop } = settle({ crop: geometry.crop, zoom: 1, angle: geometry.angle }, { width: w, height: h });
  return { ...geometry, crop };
}

/**
 * The photo's geometry and what is attached to it, on another of the photo's pictures.
 *   The whole photo, no ratio chosen, or the ratio "original": the same fractions, so all of
 *     the new picture is seen, and what is attached stays at its fractions of it.
 *   Another ratio, one of the presets or of the user's own: over the same of the scene, with
 *     what is attached, so it keeps its ratio: 1:1 stays 1:1. That the box was all of the
 *     photo makes no difference, as 4:3 is of a 4:3 photo: 4:3 was asked for.
 *   A free crop: over the same of the scene too, straightened or not. A straightened one is
 *     turned about its middle by as much.
 *   On its side or mirrored: likewise, by the picture as it is turned.
 *   Then it is held inside the picture, but one that may leave it (`overflow`). On a picture
 *     of the same shape, to half a percent, nothing else is done, and where it is inside that
 *     too it is the same geometry.
 * Every picture is held against the photo, middle on middle, and every way goes by it: from
 * one that was made of it to another as over the photo itself, so no way round adds up. All
 * of the photo is in a picture made of it, as the photo was then: where it has another
 * rendition by now, that is held against the one there was (onNextRendition), and "whole" is
 * all of that one, or of the one there is. A crop comes back to the picture it was made on to
 * the bit, and one that is changed on another, if only its ratio is, was made on that; one of
 * what only that picture has is moved into the photo, smaller where it is too large.
 * @param {string} sid  the picture it goes to, and by default what the document says of it
 * @returns {{ geometry, mapNode, mapBack }}  mapNode: for mapAttached, of one attached node;
 *   mapBack: of one that is on the other picture, where it is on this one
 */
export function carriedOver(doc, sid, entry = sourceEntry(doc, sid)) {
  const { geometry } = photoOf(doc);
  const original = sourceEntry(doc, ORIGINAL);
  // The crop is of the picture as it is turned.
  const turned = ([x, y]) => (d4SwapsAxes(geometry.orient) ? [y, x] : [x, y]);
  // Whether a crop, by such factors, is a part of whatever picture there is, not of what is in it.
  const isOriginal = geometry.aspect === "original";
  const isAll = (crop, by = SAME) => (isOriginal || geometry.aspect === "free") && isWholeCrop(cropBy(crop, turned(by)));
  // The two ways the photo there is can lie in a picture: with all of the rendition that was made
  // of seen as all of it, or everything over the same of the scene.
  const waysIn = (picture) => {
    const { of, by } = madeOnOf(picture, original);
    return { whole: over(SAME, by), part: over(lyingIn(of, picture.s1Aspect), by) };
  };

  // Which it is goes by what the crop was made as (carriedFrom): one of a part of a picture is
  // that part, though it is all the photo has of it, or all of the next picture.
  const isWholeBy = ({ from, at }, way) => (isAll(from.crop) || isSame(at, SAME)) && isAll(from.crop, over(way, at));
  const isAllThereIs = (made) => isWholeBy(made, SAME);
  const wayOf = (made, picture) => {
    const { whole, part } = waysIn(picture);
    return isOriginal || isAllThereIs(made) || isWholeBy(made, whole) ? whole : part;
  };
  // What one that is on a picture was made as: what is known of it, as long as the photo lies in
  // that as it did, or else as it is, on that.
  const madeAs = (one, picture) => {
    const known = carriedFrom.get(one);
    if (known && isSame(known.on, wayOf(known, picture))) return known;
    const { whole, part } = waysIn(picture);
    const on = isOriginal || isAll(one.crop) ? whole : part;
    return { from: one, at: on, on };
  };

  const made = madeAs(geometry, sourceEntry(doc));
  const { from, at, on: was } = made;
  const is = wayOf(made, entry);
  // All of the photo there is is seen as all of any picture.
  const seen = (way) => (isAllThereIs(made) ? SAME : way);

  const crop = isSame(is, at) ? from.crop : cropBy(from.crop, turned(over(seen(is), seen(at))));
  const held = heldInside({ ...from, crop }, previewSize(entry.s1Aspect));
  // The very object it was made as, or it is, where that is read on the picture as this one is.
  const same = [from, geometry].find((one) => {
    const known = madeAs(one, entry);
    return cropEquals(one.crop, held.crop) && isSame(known.at, at) && isSame(known.on, is);
  });
  if (!same) carriedFrom.set(held, { from, at, on: is });
  return {
    geometry: same ?? held,
    mapNode: (node) => carriedNode(node, seen(was), seen(is)),
    mapBack: (node) => carriedNode(node, seen(is), seen(was)),
  };
}

// ── Commands ─────────────────────────────────────────────────────────────────
// For editHistory.changeSource, which works out the rest of what goes by the photo's shape.

const nameOf = (sid) => ({ kind: "source", sid });

/**
 * A picture made of the photo, among those it can be drawn from. Whoever adds one has the photo
 * drawn from it in the same step (takeSource, flattened.js): a document has none it never was.
 * @param {object} picture
 *   sid: its name, one no picture of this opening had (editHistory.newSid)
 *   source: { assetId, path, s1Aspect }: the file, and its width over its height
 *   via: "repaint" or "flatten"
 *   at: when it was made, as an ISO string, or null where nobody knows
 *   job: the job that made it, or null
 */
export function addSource(doc, { sid, source, via, at, job = null }) {
  if (sourceEntry(doc, sid)) throw new RangeError(`Not a name of its own: ${sid}`);
  const entry = { assetId: null, path: null, rendition: "original", fingerprint: null, orientation: 1, ...source };
  // An object of its own, not the one the photo has as its `source`: what is stored is read
  // by where each is.
  const version = { source: nameOf(sid), via, at, job };
  return patchPhoto({ ...doc, sources: { ...doc.sources, [sid]: entry } }, { sourceVersions: [...photoOf(doc).sourceVersions, version] });
}

/** A picture made of the photo, and the photo drawn from it: addSource's `picture`. */
export const takeSource = (doc, picture) => switchSource(addSource(doc, picture), picture.sid);

/** What a document says of one of the pictures, whose file is `size`, { w, h }, by now: of
 *  another shape it was replaced by another file, and what is known of the one that was there
 *  is not known of this one. */
export function entryOfSize(entry, size) {
  const isReplaced = !!shapeChange(pxOf(previewSize(entry.s1Aspect)), pxOf(size), true);
  return isReplaced ? { ...entry, fingerprint: null, s1Aspect: size.w / size.h } : entry;
}

/**
 * The photo drawn from another of its pictures, with its edit carried over to it
 * (carriedOver). The document itself where that is the one it is drawn from.
 * @param {object} options
 *   size: { w, h } of that picture as it is by now, where that is known (entryOfSize). Not of
 *     the photo itself, whose shape every step has from the history (setPhoto)
 */
export function switchSource(doc, sid, { size = null } = {}) {
  const known = sourceEntry(doc, sid);
  if (!known) throw new RangeError(`No such source: ${sid}`);
  if (sid === sourceIdOf(doc)) return doc;
  const entry = size && sid !== ORIGINAL ? entryOfSize(known, size) : known;
  const { geometry, mapNode } = carriedOver(doc, sid, entry);
  const next = patchPhoto(mapAttached(doc, mapNode), { source: nameOf(sid), geometry });
  return entry === known ? next : { ...next, sources: { ...next.sources, [sid]: entry } };
}

/** A document of the photo as it is on the picture that another, `other`, is drawn from. */
export const onPictureOf = (doc, other) => (
  sourceIdOf(doc) === sourceIdOf(other) ? doc : switchSource({ ...doc, sources: other.sources }, sourceIdOf(other))
);
