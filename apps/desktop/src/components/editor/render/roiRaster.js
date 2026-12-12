// The ROI raster: the part of the photo the crop keeps, drawn from the decoded
// original. The editor's preview is the whole photo at 2200 px, so a tight crop
// is left with few of its pixels; this is laid over it, sharp, and in a frame the
// photo is cut out of it (plainPreview.js).
//
// It is cut out of the photo as decoded (S1 in shared/editGeometry.mjs): an
// upright rectangle of its pixels, not turned, mirrored, straightened or graded.
// One raster therefore serves every turn, mirror and LUT, and none of them is in
// its key. The screen turns it: roiPaint into a canvas that looks like S2, which
// goes where roiRectInS2n says inside the box the preview canvas is rotated in.
//
// Pure: no React, and the caller decodes the photo (canvasHelpers.decodeWithin).

import { affine, d4Dims, d4Matrix } from "../../../../shared/editGeometry.mjs";
import { releaseCanvasImage } from "./canvasHelpers";

const MB = 1024 * 1024;
const BYTES_PER_PIXEL = 4;
const TARGET_EDGE = 2200; // px of raster along the content's long edge
const MIN_GAIN = 1.1; // times the preview's own sharpness: less is not worth a raster
const OUTSET = 0.05; // of the box, on each side
const STEP = 64; // S1 px
const MAX_EDGE = 8192; // px
const MAX_ENTRY_BYTES = 96 * MB;
const MAX_STORE_BYTES = 256 * MB;

// ── Planning ─────────────────────────────────────────────────────────────────

// Whole steps. The hair of slack is for a length that a turn or a mirror put a
// rounding error past a step.
const stepDown = (length) => Math.floor(length / STEP + 1e-6) * STEP;
const stepUp = (length) => Math.ceil(length / STEP - 1e-6) * STEP;

// A picture is told from another by the object it is: what is on screen changes
// by a new Image, never by a new src.
const sourceIds = new WeakMap();
let lastSourceId = 0;
export function sourceId(source) {
  if (!sourceIds.has(source)) sourceIds.set(source, (lastSourceId += 1));
  return sourceIds.get(source);
}

// A photo too large to decode is a canvas of about the preview's size, marked
// `downsampled` (useEditorImage): it has nothing sharper to give.
function isFullPhoto(source) {
  return typeof HTMLImageElement !== "undefined" && source instanceof HTMLImageElement && !source.downsampled;
}

// What of the photo the content is: the box around it, S1 px. Not cut to the photo.
function contentBox({ M, s3 }) {
  return affine.bbox(affine.quad(M("S3", "S1"), { x: 0, y: 0, w: s3.w, h: s3.h }));
}

// Where in the photo to cut, and how many pixels to make of it. Null when the
// preview is as good, or near enough.
//
//   frames        makeFrames for the photo's own size (frames.s1), with the crop
//                 as it is (not clamped). Frames of another size, the preview's
//                 or another photo's, name another part of it: no plan
//   previewScale  the preview's pixels per S1 px
//
//   key           the source, the box and the scale, and nothing else
//   box           S1 px { x, y, w, h }: what the content covers, and a little more
//   scale         raster px per S1 px, before rounding
//   size          the raster's { w, h }, whole pixels: each axis is size / box
//
// The box's edges and the length the scale is worked out from go in steps, so a
// crop that moves by a few pixels (a drag, the scale slider) keeps its key. The
// scale's step is rounded towards more pixels: never below targetEdge.
export function planRoi({
  source, frames, previewScale,
  targetEdge = TARGET_EDGE, maxEntryBytes = MAX_ENTRY_BYTES, maxEdge = MAX_EDGE,
}) {
  if (!isFullPhoto(source)) return null;
  const { s1, s3 } = frames;
  if (source.naturalWidth !== s1.w || source.naturalHeight !== s1.h) return null;
  const contentEdge = Math.max(s3.w, s3.h);
  const worthIt = (scale) => scale / previewScale > MIN_GAIN;
  if (!worthIt(Math.min(1, targetEdge / contentEdge))) return null;

  const content = contentBox(frames);
  const [left, right] = outsetSpan(content.x, content.w, s1.w);
  const [top, bottom] = outsetSpan(content.y, content.h, s1.h);
  const box = { x: left, y: top, w: right - left, h: bottom - top };
  if (!(box.w > 0 && box.h > 0)) return null; // the crop is off the photo altogether

  let scale = Math.min(1, targetEdge / stepDown(contentEdge));
  const sizeAt = (k) => ({ w: Math.max(1, Math.round(box.w * k)), h: Math.max(1, Math.round(box.h * k)) });
  let size = sizeAt(scale);
  while (Math.max(size.w, size.h) > maxEdge || size.w * size.h * BYTES_PER_PIXEL > maxEntryBytes) {
    scale /= Math.SQRT2; // half the bytes
    if (!worthIt(scale)) return null;
    size = sizeAt(scale);
  }

  return { key: [sourceId(source), [box.x, box.y, box.w, box.h].join(), scale].join("|"), box, scale, size };
}

// One axis of the box: out by OUTSET on both sides, to whole steps, not past the
// photo.
function outsetSpan(start, length, limit) {
  const outset = length * OUTSET;
  return [Math.max(0, stepDown(start - outset)), Math.min(limit, stepUp(start + length + outset))];
}

// Is all the photo there is in the content in this raster's box? Then it may be
// shown, whichever crop it was made for: it is put where its box is on the photo.
export function roiCovers({ box }, frames) {
  const content = contentBox(frames);
  const { s1 } = frames;
  const inside = (start, length, low, high, limit) => (
    Math.max(0, start) >= low - 1e-3 && Math.min(limit, start + length) <= high + 1e-3
  );
  return inside(content.x, content.w, box.x, box.x + box.w, s1.w)
    && inside(content.y, content.h, box.y, box.y + box.h, s1.h);
}

// And is it near enough as sharp as the one planned, so that this is not worth
// making? A crop drifts by a few pixels with every move of a drag: without this each
// would be a raster of its own.
export function roiServes(roi, plan) {
  return plan.scale / roi.scale <= MIN_GAIN;
}

// Is it as dense as a picture drawn at `scale` (target px per S1 px) wants, near enough:
// as many of its pixels as the photo's own would give there, less MIN_GAIN. The split
// tool's picture of a tight crop on a large stage wants more than the window's 2200 px
// along the content (R4's C5).
export function roiDense(roi, scale) {
  return roi.scale * MIN_GAIN >= Math.min(1, scale);
}

// The key of a raster's copy graded by a LUT, { id, bytes }. `bytes` is the LUT
// file's size, as a file replaced in place keeps its id. Both are what the grade
// the preview shows was made from, not what the library has now: the raster
// stands in for the preview and must not be graded by another file.
export function roiGradeKey(roiKey, lut) {
  return `${roiKey}|${lut.id}:${lut.bytes}`;
}

// ── Drawing ──────────────────────────────────────────────────────────────────

// The photos a part of which has been drawn at their own pixels on the main thread: the
// browser has them decoded whole since, and a block of one is cut in a few ms (R4's P1).
// Until then a block of it decodes and uploads all of it first (blockDecode.js).
const drawnWholeSet = new WeakSet();
export const drawnWhole = (source) => !!source && drawnWholeSet.has(source);
export function noteDrawnWhole(source) {
  if (source && typeof source === "object") drawnWholeSet.add(source);
}

// `source` is the photo the plan was made for, decoded already.
export function renderRoi(source, { box, size }) {
  const canvas = document.createElement("canvas");
  canvas.width = size.w;
  canvas.height = size.h;
  const context = canvas.getContext("2d");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(source, box.x, box.y, box.w, box.h, 0, 0, size.w, size.h);
  noteDrawnWhole(source);
  return canvas;
}

// The canvas the raster is shown on, turned and mirrored as the photo is: its
// size, and the raster's px → its px. Whole numbers, so no pixel is resampled.
export function roiPaint(frames, { size }) {
  return { size: d4Dims(frames.orient, size.w, size.h), matrix: d4Matrix(frames.orient, size.w, size.h) };
}

// Where that canvas goes, as fractions of the turned photo: times the preview's
// rect on screen, its CSS box.
export function roiRectInS2n(frames, box) {
  return affine.bbox(affine.quad(frames.M("S1", "S2n"), box));
}

// What the crop keeps, on that canvas: px of it, not rounded. `crop` is in fractions
// of the turned photo (null: all of it), and the photo turns under it about its
// middle, here as in the preview.
export function roiContentRect(frames, plan, crop) {
  const { size } = roiPaint(frames, plan);
  const rect = roiRectInS2n(frames, plan.box);
  const { x, y, width, height } = crop || { x: 0, y: 0, width: 1, height: 1 };
  const kx = size.w / rect.w;
  const ky = size.h / rect.h;
  return { x: (x - rect.x) * kx, y: (y - rect.y) * ky, width: width * kx, height: height * ky };
}

// The two together, the raster's px → S2n: where on the turned photo a pixel of
// the raster is shown.
export function roiDisplayMatrix(frames, plan) {
  const { size, matrix } = roiPaint(frames, plan);
  const rect = roiRectInS2n(frames, plan.box);
  return affine.mul(affine.translate(rect.x, rect.y), affine.scale(rect.w / size.w, rect.h / size.h), matrix);
}

// Draws the raster on the canvas it is shown on; over it, at `strength`, the copy
// of it graded by a LUT (the mix the preview shows and the save computes). False,
// and nothing drawn, when one of them has been released.
export function paintRoi(canvas, frames, roi, graded = null, strength = 1) {
  if (!roi.canvas.width || (graded && !graded.width)) return false;
  const { size, matrix } = roiPaint(frames, roi);
  if (canvas.width !== size.w || canvas.height !== size.h) {
    canvas.width = size.w;
    canvas.height = size.h;
  }
  const context = canvas.getContext("2d");
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalAlpha = 1;
  context.clearRect(0, 0, size.w, size.h);
  context.setTransform(...affine.toCanvas(matrix));
  context.drawImage(roi.canvas, 0, 0);
  if (graded) {
    context.globalAlpha = strength;
    context.drawImage(graded, 0, 0);
    context.globalAlpha = 1;
  }
  return true;
}

// ── Keeping ──────────────────────────────────────────────────────────────────

// The rasters made so far, plain and graded, by key: least recently used out
// first, by bytes. Whatever leaves goes through `release`, once. A key says what
// the pixels are, so two canvases under one key are the same picture.
//
//   get(key)          its canvas, or null
//   put(key, canvas, since)
//                     the canvas to use for the key from now on: the one already
//                     there if there is one, and this one is released. Null, and
//                     released, when the store was cleared after `since`, a
//                     `generation` the caller took before it started: a raster
//                     that was still being made has nobody left to show it.
//   pin(...keys)      what is on screen, and the plain raster a graded copy is
//                     being made from (lutPool.gradeCanvas may draw it a second
//                     time): these stay until the next call, which names all of
//                     them anew (none: pin()). May come before put.
//   evict(limit)      down to `limit` bytes (the store's own when left out)
//   clear()           everything, pinned or not. The store goes on working.
//
// A raster just put stays even if it alone is over the limit; planRoi's cap on
// one keeps that from happening.
export function createRoiStore({ maxBytes = MAX_STORE_BYTES, release = releaseCanvasImage } = {}) {
  const entries = new Map(); // key → { canvas, bytes }, least recently used first
  let pinned = new Set();
  let bytes = 0;
  let generation = 0;

  function evict(limit = maxBytes, justPut = null) {
    for (const [key, entry] of entries) {
      if (bytes <= limit) return;
      if (key === justPut || pinned.has(key)) continue;
      entries.delete(key);
      bytes -= entry.bytes;
      release(entry.canvas);
    }
  }

  function get(key) {
    const entry = entries.get(key);
    if (!entry) return null;
    entries.delete(key);
    entries.set(key, entry);
    return entry.canvas;
  }

  return {
    get,
    put(key, canvas, since = generation) {
      const kept = since === generation ? get(key) : null;
      if (kept || since !== generation) {
        if (canvas !== kept) release(canvas);
        return kept;
      }
      // Counted now: a released canvas has no size left to count.
      const entry = { canvas, bytes: canvas.width * canvas.height * BYTES_PER_PIXEL };
      entries.set(key, entry);
      bytes += entry.bytes;
      evict(maxBytes, key);
      return canvas;
    },
    pin(...keys) {
      pinned = new Set(keys);
      evict();
    },
    evict: (limit) => evict(limit),
    clear() {
      const canvases = [...entries.values()].map((entry) => entry.canvas);
      entries.clear();
      pinned = new Set();
      bytes = 0;
      generation += 1;
      canvases.forEach((canvas) => release(canvas));
    },
    get bytes() { return bytes; },
    get generation() { return generation; },
  };
}
