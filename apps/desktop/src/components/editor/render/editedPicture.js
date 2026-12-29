// A picture put on the photo or on the artboard, as it is drawn once it is cropped, graded or
// has round corners. Its `src` says all of that (editedSrc): who draws it asks the pictures
// there are for it by that, as for any other, and gets one that is as large as what the crop
// keeps and draws itself (`draw`) of the picture as it was put there. Its outline, its shadow and
// its glow are of what is seen of it, on the stage and in the file alike.
//
// The picture itself is loaded once, whatever is done to it, and its grade is made once for each
// LUT, at full strength: a crop, the corners and the strength are only drawn. A LUT whose file is
// replaced makes another: on the stage the one there was is shown until that has come.

import { affine, makeFrames } from "../../../../shared/editGeometry.mjs";
import { onGraphicsBack } from "../../../graphicsLoss";
import { lutOf } from "../doc/canvasCommands";
import { areaOf, isEmpty, meet, wholePx } from "./areas";
import { releaseCanvasImage } from "./canvasHelpers";
import { CANVAS_LIMIT, fitFactor } from "./canvasLimit";
import { photoRadiusPx } from "./frameBackdrop";

const PREFIX = "edited:";

/** Is this `src` one that is made anew with every change of what it is of (pixels, or a picture's
 *  edits)? Nothing that is kept by it is kept once nobody has it. */
export const isMinted = (src) => src.startsWith("data:") || src.startsWith(PREFIX);

const isWhole = ({ orient, angle, crop }) => !orient.q && !orient.flop && !angle && crop.cx === 0.5 && crop.cy === 0.5 && crop.w === 1 && crop.h === 1;

/** What is done to a node's picture, { geometry, lut, radius }, or null: nothing. */
export function lookOfPicture({ geometry, adjustments, style }) {
  const cropped = geometry && !isWhole(geometry) ? geometry : null;
  const lut = adjustments?.length ? lutOf(adjustments) : null;
  const graded = lut?.strength > 0 ? lut : null;
  const radius = style?.radius ?? 0;
  return cropped || graded || radius > 0 ? { geometry: cropped, lut: graded, radius } : null;
}

/** The picture at `src` with that look (lookOfPicture's), as what it is drawn by. */
export function editedSrc(src, look) {
  if (!src || !look) return src;
  const { geometry, lut, radius } = look;
  const { orient, angle, crop } = geometry ?? {};
  return `${PREFIX}${JSON.stringify([geometry && { orient, angle, crop }, lut && [lut.id, lut.strength], radius])}\n${src}`;
}

/** And back: { base, look } of one that is edited, else null. */
export function readEditedSrc(src) {
  if (!src?.startsWith(PREFIX)) return null;
  const end = src.indexOf("\n");
  const [geometry, lut, radius] = JSON.parse(src.slice(PREFIX.length, end));
  return { base: src.slice(end + 1), look: { geometry, lut: lut && { id: lut[0], strength: lut[1] }, radius } };
}

/** The same picture without its LUT: what it is compared with. */
export function ungradedSrc(src) {
  const read = readEditedSrc(src);
  if (!read) return src;
  const { geometry, radius } = read.look;
  return editedSrc(read.base, geometry || radius > 0 ? { geometry, lut: null, radius } : null);
}

/** How large it is seen, { w, h }, of a picture `size` large. */
export const seenSizeOf = (look, size) => (look?.geometry && size?.w > 0 && size?.h > 0 ? makeFrames(look.geometry, { s1: size }).s3 : size);

// ── Grades ───────────────────────────────────────────────────────────────────

// The stage's are of a copy this long, px: a file's are of the whole picture, or of as much of it as
// a canvas holds (canvasLimit.js).
const STAGE_EDGE = 2048;
// So many LUTs are kept of a picture: those the arrow keys go back and forth over. And beside
// them the stage's of every LUT that a copy of it on the edit has (EditedPicture.hold).
const KEPT = 3;

let grader = null; // (canvas, id, { full }) → Promise of a canvas of its own, graded in full
let fileVersionOf = () => null;
// A grade made before the canvases were lost (graphicsLoss.js) is blank: of another version.
let losses = 0;
const versionOf = (id) => (losses ? `${fileVersionOf(id)}#${losses}` : fileVersionOf(id));
// The picture → { luts, holders }. luts: a Map, a LUT's id → { version, stage, file, last }, the
// last asked for last: its grades by that version of the LUT's file, each { version, canvas, made },
// and the canvas of the version before until one of them is there. holders: the EditedPictures of it
// that are held.
const grades = new WeakMap();

/** What grades the pictures (the LUT tool's): (canvas, id, { full }) → Promise of the graded copy,
 *  by the LUT's file as it is. `versionOf(id)`: which version of it that is, whatever says so: a
 *  grade by another is made again. */
export function gradePicturesWith(grade, { versionOf: version = () => null } = {}) {
  grader = grade;
  fileVersionOf = version;
}

/** Which version of its file a picture is graded by with this LUT. */
export const lutVersionOf = (id) => versionOf(id);

const listeners = new Set();
let replacedCount = 0;
/** A LUT's file is another version by now, or one that was gone is back: who shows a picture with
 *  it asks for its grade again, also where it could not be made. */
export function lutsReplaced() {
  replacedCount += 1;
  for (const listener of [...listeners]) listener();
}
onGraphicsBack(() => {
  losses += 1;
  lutsReplaced();
});
const stateOf = (id) => `${versionOf(id)}|${replacedCount}`;
export function onLutsReplaced(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const sizeOf = (picture) => ({ w: picture.naturalWidth, h: picture.naturalHeight });

async function graded(picture, id, full) {
  if (!grader) throw new Error("No LUT can be applied here");
  const { w, h } = sizeOf(picture);
  const k = full ? fitFactor({ w, h }, CANVAS_LIMIT) : Math.min(1, STAGE_EDGE / Math.max(w, h));
  const px = full ? Math.floor : Math.round;
  const copy = document.createElement("canvas");
  copy.width = Math.max(1, px(w * k));
  copy.height = Math.max(1, px(h * k));
  const ctx = copy.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(picture, 0, 0, copy.width, copy.height);
  try {
    const made = await grader(copy, id, { full });
    // What was worked on in memory is slow to draw of: a copy that is not.
    ctx.globalCompositeOperation = "copy";
    ctx.drawImage(made, 0, 0);
    releaseCanvasImage(made);
    return copy;
  } catch (error) {
    releaseCanvasImage(copy);
    throw error;
  }
}

function gradesOf(picture) {
  if (!grades.has(picture)) grades.set(picture, { luts: new Map(), holders: new Set() });
  return grades.get(picture);
}

// Those past the last KEPT are let go of: all of them, or a file's where one that is held has the
// LUT. A file has its own for as long as it is being made (forFile).
function letGoOfOld({ luts, holders }) {
  const held = new Set([...holders].map(({ look }) => look.lut.id));
  for (const id of [...luts.keys()].slice(0, -KEPT)) {
    if (held.has(id)) luts.get(id).file = null;
    else luts.delete(id);
  }
}

const canvasOf = (of) => of?.file?.canvas ?? of?.stage?.canvas ?? null;

// Made once, for all who wait → Promise of { version, canvas }. One that failed is tried again by
// the next who asks.
function grade(picture, id, full) {
  const version = versionOf(id);
  const all = gradesOf(picture);
  let of = all.luts.get(id);
  if (!of || of.version !== version) of = { version, stage: null, file: null, last: of?.stage?.canvas ?? of?.file?.canvas ?? of?.last ?? null };
  all.luts.delete(id);
  all.luts.set(id, of); // the last asked for, last
  letGoOfOld(all);
  const { w, h } = sizeOf(picture);
  const which = full && Math.max(w, h) > STAGE_EDGE ? "file" : "stage";
  if (!of[which]) {
    const one = { version, canvas: null };
    one.made = graded(picture, id, which === "file").then((canvas) => {
      one.canvas = canvas;
      of.last = null;
      return one;
    }, (error) => {
      if (of[which] === one) of[which] = null;
      of.last = null;
      throw error;
    });
    of[which] = one;
  }
  return of[which].made;
}

// What there is of this LUT: of its file as it is, all of the picture where a file has asked for
// that, else the stage's.
function gradeThereIs(picture, id) {
  const of = grades.get(picture)?.luts.get(id);
  return of && of.version === versionOf(id) ? canvasOf(of) : null;
}
// While that is on its way: the one by its file as it was, else the one that was made last, by
// another LUT. Not the picture without any.
function standInOf(picture, id) {
  const luts = grades.get(picture)?.luts ?? new Map();
  const there = (of) => canvasOf(of) ?? of?.last ?? null;
  return there(luts.get(id)) ?? [...luts.values()].map(there).filter(Boolean).at(-1) ?? null;
}

// ── The picture ──────────────────────────────────────────────────────────────

function roundedRect(ctx, x, y, w, h, radius) {
  ctx.beginPath();
  if (radius > 0) ctx.roundRect(x, y, w, h, Math.min(radius, w / 2, h / 2));
  else ctx.rect(x, y, w, h);
}

/**
 * A picture with its edits, as an image is to who draws it: `complete`, `naturalWidth`,
 * `naturalHeight`, `decode()`; and
 *   draw(ctx, box, { silhouette }): it in the box { x, y, width, height }; silhouette: only its
 *     shape is wanted
 *   isPending: whether its grade, by its LUT's file as it is, is still on its way. It is drawn
 *     with the last one meanwhile
 *   ready({ full }) → Promise of whether it can be drawn. `full`: for a file, its grade of all
 *     its pixels. Rejects for a file whose LUT can't be applied
 *   hold(), letGo(): it is on the edit, or no longer: its LUT's grade is kept for as long,
 *     however many others there are of the picture
 *   forFile(): the same for a file, which has what is made for it for itself, for as long as the
 *     file has this. It is drawn by its own LUT, or not at all: draw throws
 * @param {HTMLImageElement} picture  as it was put there, loading or loaded
 * @param {object} look  lookOfPicture's
 * @param {(picture) => Promise<boolean>} load  waits until that can be drawn
 */
export class EditedPicture {
  // The grade that was made for it, { version, canvas }: there for as long as this is, whoever
  // else asks for others of the picture.
  #own = null;
  // What there was of its LUT (stateOf) when it could not be applied: it is not tried again before
  // that is another. null: it could be.
  #failedAt = null;
  #isForFile = false;

  constructor(picture, look, load) {
    Object.assign(this, { picture, look, load });
  }

  get complete() {
    return this.picture.complete;
  }

  get #size() {
    return this.picture.naturalWidth > 0 ? seenSizeOf(this.look, sizeOf(this.picture)) : { w: 0, h: 0 };
  }

  get naturalWidth() {
    return this.#size.w;
  }

  get naturalHeight() {
    return this.#size.h;
  }

  // Its grade, or null: it is still to be made.
  get #grade() {
    const { id } = this.look.lut;
    if (this.#isForFile) return this.#own?.canvas ?? null;
    return gradeThereIs(this.picture, id) ?? (this.#own?.version === versionOf(id) ? this.#own.canvas : null);
  }

  get isPending() {
    const { lut } = this.look;
    if (!lut || !(this.picture.naturalWidth > 0) || this.#grade) return false;
    return this.#isForFile || this.#failedAt !== stateOf(lut.id);
  }

  // What it is drawn with; null: without its LUT, which can't be applied.
  #drawnWith() {
    const { picture, look: { lut } } = this;
    const own = this.#grade;
    if (own) return own;
    if (this.#isForFile) throw new Error("A picture's LUT has not been applied");
    return this.isPending ? this.#own?.canvas ?? standInOf(picture, lut.id) : null;
  }

  decode() {
    return this.ready();
  }

  async ready({ full = false } = {}) {
    if (!(await this.load(this.picture))) return false;
    const { lut } = this.look;
    // All of a file is by one version of it.
    if (!lut || (this.#isForFile && this.#own)) return true;
    const asOf = stateOf(lut.id);
    const hasIt = () => this.#own?.version === versionOf(lut.id); // asked for twice, the later one is here
    try {
      const made = await grade(this.picture, lut.id, full || this.#isForFile);
      if (!hasIt()) this.#own = made;
      this.#failedAt = null;
    } catch (error) {
      this.#failedAt = asOf;
      if (!hasIt()) this.#own = null;
      if (full || this.#isForFile) throw error;
      console.warn("[editedPicture] its LUT could not be applied:", error?.message || error);
    }
    return true;
  }

  hold() {
    if (this.look.lut) gradesOf(this.picture).holders.add(this);
  }

  letGo() {
    const all = grades.get(this.picture);
    if (all?.holders.delete(this)) letGoOfOld(all);
  }

  forFile() {
    const same = new EditedPicture(this.picture, this.look, this.load);
    same.#isForFile = true;
    return same;
  }

  draw(ctx, { x, y, width, height }, { silhouette = false } = {}) {
    const { picture, look: { geometry, lut, radius } } = this;
    const { w, h } = this.#size;
    const s1 = sizeOf(picture);
    const graded = lut && !silhouette ? this.#drawnWith() : null;
    const strength = graded ? lut.strength : 0;
    ctx.save();
    ctx.imageSmoothingQuality = "high";
    if (geometry || radius > 0) {
      roundedRect(ctx, x, y, width, height, photoRadiusPx({ radius }, Math.min(width, height)));
      ctx.clip();
    }
    const toBox = affine.mul(
      affine.translate(x, y), affine.scale(width / w, height / h),
      geometry ? makeFrames(geometry, { s1 }).M("S1", "S3") : affine.identity(),
    );
    // Mixed on a canvas of its own: what is under it on ctx is not to be mixed in. Of what of it is
    // on ctx's canvas: all of it can be larger than a canvas can be (layerCut.js).
    if (strength > 0 && strength < 1) {
      const part = meet(wholePx([x, y, x + width, y + height]), wholePx(areaOf(ctx)));
      if (isEmpty(part)) {
        ctx.restore();
        return;
      }
      const mixed = document.createElement("canvas");
      mixed.width = part[2] - part[0];
      mixed.height = part[3] - part[1];
      const own = mixed.getContext("2d");
      own.imageSmoothingQuality = "high";
      own.setTransform(...affine.toCanvas(affine.mul(affine.translate(-part[0], -part[1]), toBox)));
      own.globalAlpha = 1 - strength;
      own.drawImage(picture, 0, 0, s1.w, s1.h);
      own.globalCompositeOperation = "lighter";
      own.globalAlpha = strength;
      own.drawImage(graded, 0, 0, s1.w, s1.h);
      ctx.drawImage(mixed, part[0], part[1]);
      releaseCanvasImage(mixed);
    } else {
      ctx.transform(...affine.toCanvas(toBox));
      ctx.drawImage(strength > 0 ? graded : picture, 0, 0, s1.w, s1.h);
    }
    ctx.restore();
  }
}
