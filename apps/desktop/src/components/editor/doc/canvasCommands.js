// The photo's geometry, its style and its grading, and the artboard's margins, ratio and
// background: what they are in a document, and the commands that set them, from one document
// to the next as commands.js has them.
//
// Each goes by what a value says, not by which object it is. One that says what there is
// already changes nothing. One that says what the history's current step has (`head`, its
// document) is that step's very object again: so there and back is no step.

import { aspectWords } from "../../../../shared/aspectRatios.mjs";
import { valueEquals } from "../../../../shared/editDocument.mjs";
import { d4SwapsAxes } from "../../../../shared/editGeometry.mjs";
import { hasPad, padEquals } from "../imageMath";
import { photoStyleEquals } from "../photoStyle";
import { boardOf, frameOf, patchBoard, patchPhoto, photoOf, setGeometry } from "./commands";
import { sameCrop, sameGradient, sameLut } from "./same";

// ── The photo's grading ──────────────────────────────────────────────────────

const LUT_ID = "lut";
const luts = new WeakMap(); // a photo's adjustments → its LUT, or null

/** The LUT the photo is graded with, { id, name, strength, hash? }, or null: the first of
 *  its adjustments that is one and is on. The same object for the same adjustments. */
export function lutOf(adjustments) {
  if (!luts.has(adjustments)) {
    const found = adjustments.find((item) => item.kind === "lut" && item.enabled && item.lut);
    const { id, name, hash } = found?.lut ?? {};
    luts.set(adjustments, found ? { id, name, strength: found.strength, ...(hash ? { hash } : null) } : null);
  }
  return luts.get(adjustments);
}

// The file's hash is only worked out for a recipe that is saved. One that was opened has it,
// and keeps it as its strength changes: the LUT is found by it where its id is another's.
export function adjustmentsOf(lut) {
  if (!lut) return [];
  const { id, name, strength, hash = null } = lut;
  return [{ id: LUT_ID, kind: "lut", v: 1, enabled: true, mask: null, strength, lut: { id, name, hash, input: "display" } }];
}

/** Grades the photo with this LUT, as lutOf has one, or with none (null). */
export function setLut(doc, lut, head = null) {
  const isIt = (at) => sameLut(lutOf(photoOf(at).adjustments), lut);
  if (isIt(doc)) return doc;
  return patchPhoto(doc, { adjustments: head && isIt(head) ? photoOf(head).adjustments : adjustmentsOf(lut) });
}

// ── The artboard's margins and ratio ─────────────────────────────────────────

const withSize = (doc, patch, head) => {
  const size = { ...boardOf(doc).size, ...patch };
  const own = head && boardOf(head).size;
  return patchBoard(doc, { size: own && valueEquals(own, size) ? own : size });
};

/** Sets the margins the user gives, { top, right, bottom, left } in R. */
export function setMargins(doc, pad, head = null) {
  const isIt = (at) => padEquals(boardOf(at).size.pad, pad);
  if (isIt(doc)) return doc;
  return withSize(doc, { pad: head && isIt(head) ? boardOf(head).size.pad : pad }, head);
}

/** Sets the artboard's ratio, in words ("4:5") or in numbers ({ w, h }), or that it has none
 *  of its own (null). Either way of saying it is the same ratio. */
export function setRatio(doc, aspect, head = null) {
  const isIt = (at) => aspectWords(boardOf(at).size.aspect) === aspectWords(aspect);
  if (isIt(doc)) return doc;
  return withSize(doc, { aspect: head && isIt(head) ? boardOf(head).size.aspect : aspect ?? null }, head);
}

// ── The background ───────────────────────────────────────────────────────────

/** What a background is: "solid", "gradient", or of the photo "palette" (its colours) or
 *  "blur"; null for none. */
export function backgroundMode(fill) {
  if (!fill) return null;
  return fill.kind === "derived" ? fill.mode : fill.kind;
}

/** Is this background made of the photo? */
export const isOfPhoto = (fill) => ["palette", "blur"].includes(backgroundMode(fill));

/** Of two backgrounds, or none: what they are, and what they keep of what they were before.
 *  One made of the photo is of the one photo there is, whichever it says (`from`). */
export function sameFill(a, b) {
  if (!a || !b) return (a ?? null) === (b ?? null);
  return backgroundMode(a) === backgroundMode(b) && a.color === b.color && a.blur === b.blur && a.angle === b.angle &&
    sameGradient(a.gradient, b.gradient);
}

// What it is comes last, whoever made it: a document that is saved is text.
function written({ kind, from, mode, ...rest }, doc) {
  return { ...rest, kind, ...(kind === "derived" ? { from: from ?? photoOf(doc).id, mode } : null) };
}

/** Sets the background, or takes it away (null). What a kind does not use can stay on it, for
 *  when it is that again. */
export function setFill(doc, fill, head = null) {
  const isIt = (at) => sameFill(boardOf(at).fill, fill);
  if (isIt(doc)) return doc;
  return patchBoard(doc, { fill: head && isIt(head) ? boardOf(head).fill : fill ? written(fill, doc) : null });
}

const PHOTO_BG_PAD = 0.08;
const PHOTO_BG_STYLE = Object.freeze({ radius: 15, shadow: 45 });

/**
 * What another background brings with it, as the artboard's panel and apply_frame put it
 * on. One made from the photo needs room to show: with no margin yet (a template's own
 * counts, a ratio does not: it only widens one axis, and picking it before or after the
 * background ends the same) it gets one, and the photo soft corners and a shadow unless it
 * has a style, so it sits on it. Only when the background before was not made from the
 * photo: going from blur to colours keeps what the user had.
 * @param {object} fill    the new background
 * @param {object} before  { pad, fill, style }: what there is
 * @returns {{ pad?, style? }}
 */
function broughtBy(fill, { pad, fill: before, style }) {
  if (!isOfPhoto(fill) || isOfPhoto(before)) return {};
  return {
    ...(hasPad(pad) ? null : { pad: { top: PHOTO_BG_PAD, right: PHOTO_BG_PAD, bottom: PHOTO_BG_PAD, left: PHOTO_BG_PAD } }),
    ...(style ? null : { style: { ...PHOTO_BG_STYLE } }),
  };
}

/** Puts another background on, with what it brings (broughtBy). */
export function setBackground(doc, fill, head = null) {
  const { size, fill: before } = boardOf(doc);
  const { pad, style } = broughtBy(fill, { pad: size.pad, fill: before, style: photoOf(doc).style });
  let out = setFill(doc, fill, head);
  if (pad) out = setMargins(out, pad, head);
  if (style) out = setPhotoStyle(out, style, head);
  return out;
}

// ── The photo's style and its geometry ───────────────────────────────────────

/** Sets the photo's corners, shadow and inner border (photoStyle.js), or none (null). */
export function setPhotoStyle(doc, style, head = null) {
  const isIt = (at) => photoStyleEquals(photoOf(at).style, style);
  if (isIt(doc)) return doc;
  return patchPhoto(doc, { style: head && isIt(head) ? photoOf(head).style : style ?? null });
}

/**
 * Sets the photo's geometry, as a tool has worked it out: the whole of it, but `overflow`,
 * which is not a tool's to say. A crop an agent has out past the photo stays where it is,
 * and may, for as long as it is that box at that angle: the document's, the head's, or that
 * of the one a drag began on. Any other is a tool's, which are all inside the photo.
 * @param {object} options
 *   from: the document a drag of the crop began on. A drag goes by what it began with, so
 *     the margins, the ratio, the background, the style and the LUT are that one's again too,
 *     whatever an undo in the middle of it made of them
 *   carried: the crop carried over to another rendition of the photo, where it is still the
 *     one it was
 */
export function setCrop(doc, geometry, { head = null, from = null, carried = false } = {}) {
  const { geometry: live } = photoOf(doc);
  const own = head && photoOf(head).geometry;
  const mayLeave = (known) => !!known?.overflow && known.angle === geometry.angle && sameCrop(known.crop, geometry.crop);
  const overflow = carried ? live.overflow : [live, own, from && photoOf(from).geometry].some(mayLeave);
  const crop = sameCrop(live.crop, geometry.crop) ? live.crop : geometry.crop;
  const next = { ...geometry, crop, overflow };
  const out = setGeometry(doc, own && valueEquals(own, next) ? own : next);
  return from ? asBegun(out, from, head) : out;
}

function asBegun(doc, from, head) {
  const { size, fill } = boardOf(from);
  const { style, adjustments } = photoOf(from);
  let out = setMargins(doc, size.pad, head);
  out = setRatio(out, size.aspect, head);
  out = setFill(out, fill, head);
  out = setPhotoStyle(out, style, head);
  return setLut(out, lutOf(adjustments), head);
}

// ── Whether two edits are alike ──────────────────────────────────────────────

/** Whether two geometries say the same, but for `overflow`: that is an agent's say, and
 *  nothing a tool changes by itself. */
export const sameGeometryAs = (a, b) => a === b || valueEquals({ ...a, overflow: false }, { ...b, overflow: false });

// The camera around the photo, as it is laid out: a hidden template has none.
function shownCameraOf(doc) {
  const frame = frameOf(doc);
  return frame && frame.visible !== false ? frame.params.mockup ?? null : null;
}

const partsOf = (doc) => {
  const { size, fill } = boardOf(doc);
  const { geometry, style, adjustments } = photoOf(doc);
  return [geometry, size, fill, style, lutOf(adjustments), shownCameraOf(doc)];
};

/** Whether two documents have the very same photo and artboard, whatever is on them: the
 *  geometry, the grading and the style, the margins, the ratio, the background, the camera. */
export function sameEditState(a, b) {
  if (a === b) return true;
  const others = partsOf(b);
  return partsOf(a).every((part, i) => part === others[i]);
}

/** Whether two documents say the same of the photo and the artboard, whatever is on them and
 *  whichever objects say it: whether a drag, or the ruler, has changed anything. */
export function sameEditAs(a, b) {
  if (sameEditState(a, b)) return true;
  const [{ size: one, fill }, { size: other, fill: otherFill }] = [a, b].map(boardOf);
  const [from, to] = [a, b].map(photoOf);
  return sameGeometryAs(from.geometry, to.geometry) && padEquals(one.pad, other.pad) && aspectWords(one.aspect) === aspectWords(other.aspect) &&
    sameFill(fill, otherFill) && photoStyleEquals(from.style, to.style) && sameLut(lutOf(from.adjustments), lutOf(to.adjustments)) &&
    valueEquals(shownCameraOf(a), shownCameraOf(b));
}

const cameraShape = (camera) => camera && [camera.id, camera.fit, camera.rotation, camera.layout].join("|");

/**
 * Whether the output of two documents has the same shape: the margins, the ratio, the camera,
 * whether the photo is on its side, and how much of it the crop takes, not where on it: the
 * output is always fitted to the middle of the stage. To half a percent: a fit that is off
 * by that is not seen, and not worth the place the view was moved to (3:2 picked on a 3:2
 * camera's photo is off by less).
 */
export function sameOutputShape(a, b) {
  const [{ size: one }, { size: other }] = [a, b].map(boardOf);
  if (!padEquals(one.pad, other.pad) || aspectWords(one.aspect) !== aspectWords(other.aspect)) return false;
  if (cameraShape(shownCameraOf(a)) !== cameraShape(shownCameraOf(b))) return false;
  const [from, to] = [a, b].map((doc) => photoOf(doc).geometry);
  if (d4SwapsAxes(from.orient) !== d4SwapsAxes(to.orient)) return false;
  return ["w", "h"].every((side) => Math.abs(from.crop[side] - to.crop[side]) <= 0.005 * Math.max(from.crop[side], to.crop[side]));
}
