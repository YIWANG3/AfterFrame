// Which picture the photo is drawn from: itself, or one that was made of it, a repaint or a
// new version it is edited on (docs/edit-document.md, 8.10).
//
// `sources` has them all. The photo itself is always "s1" there, and every other one has a
// name of its own (editHistory.newSid) and is in the photo's `sourceVersions`, which "s1" is
// not. `photo.source` says which is used. A document that never had another has none of this.

import { SOURCE_ID } from "../../../../shared/editDocument.mjs";
import { cropFits, d4Dims, d4SwapsAxes } from "../../../../shared/editGeometry.mjs";
import { settle } from "../state/cropGestures";
import { scaledCrop, scaledOnPhoto, shapeChange } from "./carriedCrop";
import { mapAttached, patchPhoto, photoOf } from "./commands";
import { isWholeCrop } from "./slices";

/** The photo itself, as its file is or as the app renders it. */
export const ORIGINAL = SOURCE_ID;

/** The name of the one the photo is drawn from. */
export const sourceIdOf = (doc) => photoOf(doc).source.sid;

export const isOnOriginal = (doc) => sourceIdOf(doc) === ORIGINAL;

/** What a document says of one of them, of the one in use by default: { assetId, path,
 *  rendition, fingerprint, orientation, s1Aspect }. Undefined for one it does not have. */
export const sourceEntry = (doc, sid = sourceIdOf(doc)) => doc.sources[sid];

const madeOf = (doc) => photoOf(doc).sourceVersions.filter(({ source }) => source.kind === "source");

/**
 * What the photo can be drawn from, the photo itself first, then what was made of it in the
 * order it was: [{ sid, via, number, inUse, path, assetId, job }].
 *   via: how it was made, "repaint" or "flatten"; null for the photo itself
 *   number: which of those made that way it is, from 1
 */
export function sourceRowsOf(doc) {
  const made = {};
  const inUse = sourceIdOf(doc);
  return [{ source: { sid: ORIGINAL }, via: null, job: null }, ...madeOf(doc)].map(({ source: { sid }, via, job = null }) => {
    const { path, assetId } = sourceEntry(doc, sid);
    made[via] = (made[via] ?? 0) + 1;
    return { sid, via, number: made[via], inUse: sid === inUse, path, assetId, job };
  });
}

// ── The same edit on a picture of another shape ──────────────────────────────

const pxOf = ({ w, h }) => ({ width: w, height: h });

// A number that is off in its last digits is the one it was: 96.99999999999999 is 97.
function settled(value) {
  const short = Math.round(value * 1e6) / 1e6;
  return Math.abs(value - short) <= 1e-9 * Math.max(1, Math.abs(value)) ? short : value;
}
const allSettled = (part) => Object.fromEntries(Object.entries(part).map(([key, value]) => (
  [key, typeof value === "number" ? settled(value) : allSettled(value)]
)));

// What was carried → { from, at, on }: what it was before it was carried at all, and how the
// original lies in the picture that was on, and in the one this is on. Carried on it is
// worked out from that again, and where it comes back it is that very thing: from picture to
// picture and home again, by whatever way, no digit is lost.
const carriedFrom = new WeakMap();
const sameFactors = ([x, y], [u, v]) => x === u && y === v;
function carried(item, was, is, make) {
  const known = carriedFrom.get(item);
  const { from, at } = known && sameFactors(known.on, was) ? known : { from: item, at: was };
  if (sameFactors(is, at)) return from;
  const made = make(from, [is[0] / at[0], is[1] / at[1]]);
  carriedFrom.set(made, { from, at, on: is });
  return made;
}

const carriedCrop = (crop, was, is) => carried(crop, was, is, (from, by) => allSettled(scaledCrop(from, by)));
const carriedNode = (node, was, is) => carried(node, was, is, (from, by) => ({ ...from, ...allSettled(scaledOnPhoto(from, by)) }));

// The geometry with its crop inside the photo, `px` large. One that is inside is left alone,
// to the edge itself; one that is not is held in as the crop tool holds one. A crop that may
// leave the photo (an agent's) may leave this one.
function heldInside(geometry, px) {
  const { w, h } = d4Dims(geometry.orient, px.w, px.h);
  if (geometry.overflow || cropFits(geometry, { w, h }, 1e-9 * Math.min(w, h))) return geometry;
  const { crop } = settle({ crop: geometry.crop, zoom: 1, angle: geometry.angle }, { width: w, height: h });
  return { ...geometry, crop };
}

// The same of a geometry whose crop is of any picture, where one had to be held in: from a
// picture it does not fit into to one that it does, it is as large as it was.
const heldFrom = new WeakMap();
function heldAnew(geometry, was, is, px) {
  const known = heldFrom.get(geometry);
  const from = known && sameFactors(known.on, was) ? known.from : geometry;
  const held = heldInside(from, px);
  if (held !== from) heldFrom.set(held, { from, on: is });
  return held;
}

// Whether the crop is a part of whatever picture there is, not of what is in it: nothing was
// cut off, or the picture's own ratio was asked for.
const isOfAnyPicture = ({ aspect, crop }) => aspect === "original" || (aspect === "free" && isWholeCrop(crop));

/**
 * The photo's geometry and what is attached to it, from one of its pictures to another.
 *   Of the same shape, to half a percent: as they are.
 *   The whole photo, no ratio chosen, or the ratio "original": the same fractions, so all of
 *     the new picture is seen, and what is attached stays at its fractions of it.
 *   Another ratio, one of the presets or of the user's own: over the same of the scene, with
 *     what is attached, so it keeps its ratio: 1:1 stays 1:1. That the box was all of the
 *     photo makes no difference, as 4:3 is of a 4:3 photo: 4:3 was asked for.
 *   A free crop: over the same of the scene too, straightened or not. A straightened one is
 *     turned about its middle by as much.
 *   On its side or mirrored: likewise, by the picture as it is turned.
 *   Then it is held inside the picture, but one that may leave it (`overflow`).
 * Every picture is held against the original, middle on middle, all of the original in it:
 * between two that were made of it goes the quotient, so no way round adds up. What was made
 * on the original comes back to the bit; a crop of what only the other picture has is moved
 * into the original, smaller where it is too large, and an undo is the way back from that.
 * @param {object} photo  the photo's node
 * @param {object} sizes  from, to and original: { w, h } of each, upright, in px of the
 *   preview: a straightened crop is held as many of them clear of the edge as the crop tool
 *   leaves (cropGestures.edgeOf)
 * @returns {{ geometry, mapNode }}  mapNode: for mapAttached, of one attached node
 */
export function carriedOver({ geometry }, { from, to, original }) {
  // How all of the original lies in each: as large as it goes, in its middle.
  const [was, is] = [from, to].map((size) => shapeChange(pxOf(original), pxOf(size), true) ?? [1, 1]);
  const isSame = sameFactors(was, is);
  if (isSame || isOfAnyPicture(geometry)) {
    return { geometry: isSame ? heldInside(geometry, to) : heldAnew(geometry, was, is, to), mapNode: (node) => node };
  }
  // The crop is of the picture as it is turned.
  const turned = ([x, y]) => (d4SwapsAxes(geometry.orient) ? [y, x] : [x, y]);
  const crop = carriedCrop(geometry.crop, turned(was), turned(is));
  return {
    geometry: heldInside({ ...geometry, crop }, to),
    // A wash has no point: it covers the photo, whatever its shape.
    mapNode: (node) => (node.anchor ? carriedNode(node, was, is) : node),
  };
}

// As long as the editor's previews are (render/canvasHelpers.js).
const PREVIEW_EDGE = 2200;

/** The size, { w, h }, a picture of this shape (its width over its height) is edited at. */
export const previewSize = (aspect) => (aspect >= 1 ? { w: PREVIEW_EDGE, h: PREVIEW_EDGE / aspect } : { w: PREVIEW_EDGE * aspect, h: PREVIEW_EDGE });

// ── Commands ─────────────────────────────────────────────────────────────────
// For editHistory.changeSource, which works out the rest of what goes by the photo's shape.

const nameOf = (sid) => ({ kind: "source", sid });

/**
 * A picture made of the photo, among those it can be drawn from; it goes on being drawn from
 * the one it is.
 * @param {object} picture
 *   sid: its name, one no picture of this opening had (editHistory.newSid)
 *   source: { assetId, path, s1Aspect }: the file, and its width over its height
 *   via: "repaint" or "flatten"
 *   at: when, as an ISO string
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

/** The same, and the photo drawn from it. */
export const takeSource = (doc, picture) => switchSource(addSource(doc, picture), picture.sid);

/**
 * The photo drawn from another of its pictures, with its edit carried over to it
 * (carriedOver). The document itself where that is the one it is drawn from.
 * @param {object} options
 *   size: { w, h } of that picture as it is by now, where that is known. Its file can have
 *     been replaced since by one of another shape, and then the document says the new one.
 *     Not of the original, whose shape every step has from the history (setPhoto)
 */
export function switchSource(doc, sid, { size = null } = {}) {
  const photo = photoOf(doc);
  const known = sourceEntry(doc, sid);
  if (!known) throw new RangeError(`No such source: ${sid}`);
  if (sid === photo.source.sid) return doc;
  const isReplaced = !!size && sid !== ORIGINAL && !!shapeChange(pxOf(previewSize(known.s1Aspect)), pxOf(size), true);
  // What is known of the file that was there is not known of this one.
  const entry = isReplaced ? { ...known, fingerprint: null, s1Aspect: size.w / size.h } : known;
  const { geometry, mapNode } = carriedOver(photo, {
    from: previewSize(sourceEntry(doc).s1Aspect), to: previewSize(entry.s1Aspect), original: previewSize(sourceEntry(doc, ORIGINAL).s1Aspect),
  });
  const next = patchPhoto(mapAttached(doc, mapNode), { source: nameOf(sid), geometry });
  return isReplaced ? { ...next, sources: { ...next.sources, [sid]: entry } } : next;
}

/** A document of the photo as it is on the picture that another, `other`, is drawn from. */
export const onPictureOf = (doc, other) => (
  sourceIdOf(doc) === sourceIdOf(other) ? doc : switchSource({ ...doc, sources: other.sources }, sourceIdOf(other))
);
