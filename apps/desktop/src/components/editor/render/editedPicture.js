// A picture put on the photo or on the artboard, as it is drawn once it is cropped, graded or
// has round corners. Its `src` says all of that (editedSrc): who draws it asks the pictures
// there are for it by that, as for any other, and gets one that is as large as what the crop
// keeps and draws itself (`draw`) of the picture as it was put there. Its outline, its shadow and
// its glow are of what is seen of it, on the stage and in the file alike.
//
// The picture itself is loaded once, whatever is done to it, and its grade is made once for each
// LUT, at full strength: a crop, the corners and the strength are only drawn.

import { affine, makeFrames } from "../../../../shared/editGeometry.mjs";
import { lutOf } from "../doc/canvasCommands";
import { releaseCanvasImage } from "./canvasHelpers";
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

// The stage's are of a copy this long, px: a file's are of the whole picture.
const STAGE_EDGE = 2048;
// So many LUTs are kept of a picture: those the arrow keys go back and forth over.
const KEPT = 3;

let grader = null; // (canvas, id) → Promise of a canvas of its own, graded in full
const grades = new WeakMap(); // the picture → Map: a LUT's id → { stage, file }, each { canvas, made }

/** What grades the pictures (the LUT tool's): (canvas, id, { full }) → Promise of the graded copy. */
export function gradePicturesWith(grade) {
  grader = grade;
}

const sizeOf = (picture) => ({ w: picture.naturalWidth, h: picture.naturalHeight });

async function graded(picture, id, full) {
  if (!grader) throw new Error("No LUT can be applied here");
  const { w, h } = sizeOf(picture);
  const k = full ? 1 : Math.min(1, STAGE_EDGE / Math.max(w, h));
  const copy = document.createElement("canvas");
  copy.width = Math.max(1, Math.round(w * k));
  copy.height = Math.max(1, Math.round(h * k));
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

function gradesOf(picture, id) {
  if (!grades.has(picture)) grades.set(picture, new Map());
  const kept = grades.get(picture);
  const of = kept.get(id) ?? {};
  kept.delete(id);
  kept.set(id, of); // the last asked for, last
  if (kept.size > KEPT) kept.delete(kept.keys().next().value);
  return of;
}

// Made once, for all who wait; one that failed is tried again by the next who asks.
function grade(picture, id, full) {
  const { w, h } = sizeOf(picture);
  const of = gradesOf(picture, id);
  const which = full && Math.max(w, h) > STAGE_EDGE ? "file" : "stage";
  if (!of[which]) {
    const one = { canvas: null };
    one.made = graded(picture, id, which === "file").then((canvas) => { one.canvas = canvas; }, (error) => {
      if (of[which] === one) delete of[which];
      throw error;
    });
    of[which] = one;
  }
  return of[which].made;
}

// All of the picture where a file has asked for that, else the stage's.
const shownGradeOf = (picture, id) => {
  const of = grades.get(picture)?.get(id);
  return of?.file?.canvas ?? of?.stage?.canvas ?? null;
};
// The one that was made last, while another's is on its way: not the picture without any.
function standInOf(picture) {
  const all = [...grades.get(picture)?.values() ?? []].map(({ file, stage }) => file?.canvas ?? stage?.canvas).filter(Boolean);
  return all.at(-1) ?? null;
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
 *   isPending: whether its grade is still on its way. It is drawn with the last one meanwhile
 *   ready({ full }) → Promise of whether it can be drawn. `full`: for a file, its grade of all
 *     its pixels. Rejects for a file whose LUT can't be applied
 * @param {HTMLImageElement} picture  as it was put there, loading or loaded
 * @param {object} look  lookOfPicture's
 * @param {(picture) => Promise<boolean>} load  waits until that can be drawn
 */
export class EditedPicture {
  #failed = false;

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

  get isPending() {
    const { lut } = this.look;
    return !!lut && !this.#failed && this.picture.naturalWidth > 0 && !shownGradeOf(this.picture, lut.id);
  }

  decode() {
    return this.ready();
  }

  async ready({ full = false } = {}) {
    if (!(await this.load(this.picture))) return false;
    const { lut } = this.look;
    if (!lut) return true;
    try {
      await grade(this.picture, lut.id, full);
      this.#failed = false;
    } catch (error) {
      this.#failed = true;
      if (full) throw error;
      console.warn("[editedPicture] its LUT could not be applied:", error?.message || error);
    }
    return true;
  }

  draw(ctx, { x, y, width, height }, { silhouette = false } = {}) {
    const { picture, look: { geometry, lut, radius } } = this;
    const { w, h } = this.#size;
    const s1 = sizeOf(picture);
    const graded = lut && !silhouette && !this.#failed ? shownGradeOf(picture, lut.id) ?? standInOf(picture) : null;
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
    // Mixed on a canvas of its own: what is under it on ctx is not to be mixed in.
    if (strength > 0 && strength < 1) {
      const mixed = document.createElement("canvas");
      mixed.width = Math.max(1, Math.ceil(width));
      mixed.height = Math.max(1, Math.ceil(height));
      const own = mixed.getContext("2d");
      own.imageSmoothingQuality = "high";
      own.setTransform(...affine.toCanvas(affine.mul(affine.scale(mixed.width / width, mixed.height / height), affine.translate(-x, -y), toBox)));
      own.globalAlpha = 1 - strength;
      own.drawImage(picture, 0, 0, s1.w, s1.h);
      own.globalCompositeOperation = "lighter";
      own.globalAlpha = strength;
      own.drawImage(graded, 0, 0, s1.w, s1.h);
      ctx.drawImage(mixed, x, y, width, height);
      releaseCanvasImage(mixed);
    } else {
      ctx.transform(...affine.toCanvas(toBox));
      ctx.drawImage(strength > 0 ? graded : picture, 0, 0, s1.w, s1.h);
    }
    ctx.restore();
  }
}
