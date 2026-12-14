// A block of the photo decoded from its file's bytes off the main thread (R4's C5): the
// split tool's sharp picture of a tight crop, where the decoded photo has not been drawn
// whole yet. Drawing that photo the first time decodes and uploads all of it on the main
// thread (a 100 MP photo holds it some 300 ms); createImageBitmap on the file decodes the
// block in a worker, at the size it is drawn at (P1: cold, 38 to 54 % of that time, and the
// main thread free). Warm it is the other way round, as each block decodes the file again
// (P1: 7 to 41 times slower than a cut of the decoded photo), so it is for the first block
// only (roiRaster.drawnWhole), and the window's raster keeps its own way.
//
// Only where the caller turns it on (EditorOverlay's BLOCK_DECODE_PLATFORMS, by the bridge's
// platform): none yet, as in the app it came later than the photo drawn whole (see there);
// a spec turns it on with the test api's setSplitBlockDecode.
// JPEGs (any EXIF orientation) and PNGs without an EXIF chunk; any other file is the
// caller's to draw as before.

import { affine } from "../../../../shared/editGeometry.mjs";

const HEAD_BYTES = 256 * 1024; // where a JPEG's EXIF and a PNG's chunks before its pixels are
// Far longer than a block takes (a 100 MP JPEG is about 0.4 s).
export const DECODE_DEADLINE_MS = 15_000;

// ── The file's orientation ──────────────────────────────────────────────────

const u16 = (bytes, at, little) => (little ? bytes[at] | (bytes[at + 1] << 8) : (bytes[at] << 8) | bytes[at + 1]);
const u32 = (bytes, at, little) => (little
  ? (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0
  : ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0);

// The orientation an APP1 "Exif" segment's first IFD gives (tag 0x0112), 1 without one.
function exifOrientation(bytes, tiff, end) {
  if (tiff + 8 > end) return 1;
  const order = String.fromCharCode(bytes[tiff], bytes[tiff + 1]);
  if (order !== "II" && order !== "MM") return 1;
  const little = order === "II";
  const ifd = tiff + u32(bytes, tiff + 4, little);
  if (ifd + 2 > end) return 1;
  const count = u16(bytes, ifd, little);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > end) return 1;
    if (u16(bytes, entry, little) === 0x0112) {
      const value = u16(bytes, entry + 8, little);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}

/**
 * How the file says it is turned, from its first bytes: a JPEG's EXIF orientation (1 to 8,
 * 1 where it has none), 1 for a PNG without an EXIF chunk, null for anything else (another
 * format, a PNG with one, a head cut short): not decoded here.
 * @param {Uint8Array} bytes  the file's first bytes (HEAD_BYTES of them, or all)
 */
export function orientationOf(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let at = 2;
    while (at + 4 <= bytes.length) {
      if (bytes[at] !== 0xff) return null;
      const marker = bytes[at + 1];
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
        at += 2;
        continue;
      }
      // The start of the scan: the segments are behind it, and none was EXIF.
      if (marker === 0xda) return 1;
      const length = u16(bytes, at + 2, false);
      const body = at + 4;
      if (marker === 0xe1 && body + 6 <= bytes.length && String.fromCharCode(...bytes.subarray(body, body + 4)) === "Exif") {
        return exifOrientation(bytes, body + 6, Math.min(bytes.length, at + 2 + length));
      }
      at += 2 + length;
    }
    return null;
  }
  const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (PNG.every((v, i) => bytes[i] === v)) {
    let at = 8;
    while (at + 8 <= bytes.length) {
      const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
      if (type === "eXIf") return null;
      if (type === "IDAT" || type === "IEND") return 1;
      at += 12 + u32(bytes, at, false);
    }
    return null;
  }
  return null;
}

// ── The box ────────────────────────────────────────────────────────────────

/**
 * The box to ask createImageBitmap for, of a block of the photo upright (its EXIF
 * orientation applied: S1, the <img>'s natural size). Chromium crops a file turned a
 * quarter (orientations 6 and 8) by the box turned the other way round its middle, so it
 * is asked for the box reflected through the middle; the other six it crops by the box as
 * it is (Electron 43, Chromium 150: every orientation measured, r4/c5 probe).
 * blockDecode.test.js holds the arithmetic; 164 holds it to the file, in its eight
 * orientations decoded this way (turned on for the test, on macOS: no platform has it on).
 * @param {{ x, y, w, h }} box  S1 px, whole
 * @param {number} orientation  1 to 8
 * @param {{ w, h }} s1  the photo upright
 */
export function decodeBoxOf(box, orientation, s1) {
  if (orientation === 6 || orientation === 8) return { x: s1.w - box.x - box.w, y: s1.h - box.y - box.h, w: box.w, h: box.h };
  return { ...box };
}

/** A block's px → S1 px: as a picture of the photo (pickPicture's toS1). */
export const blockToS1 = ({ box, size }) => affine.mul(affine.translate(box.x, box.y), affine.scale(box.w / size.w, box.h / size.h));

// ── Decoding ───────────────────────────────────────────────────────────────

// The file of each photo, fetched once and kept while the photo is (a new Image a photo):
// { blob, orientation }.
const files = new WeakMap();

async function fetchBlob(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.blob();
}

/**
 * The photo's file, its bytes fetched once a photo (`source`, the decoded <img>, by the URL
 * it was loaded from) and what its head says of its orientation.
 * @returns {Promise<{ blob: Blob, orientation: number | null }>}
 */
export function fileOf(source, { fetch: get = fetchBlob } = {}) {
  let file = files.get(source);
  if (!file) {
    file = (async () => {
      const blob = await get(source.currentSrc || source.src);
      const head = new Uint8Array(await blob.slice(0, HEAD_BYTES).arrayBuffer());
      return { blob, orientation: orientationOf(head) };
    })();
    files.set(source, file);
    // A fetch that failed is tried again by the next block.
    file.catch(() => { if (files.get(source) === file) files.delete(source); });
  }
  return file;
}

// One worker for every block, made at the first and kept: never ended once it has
// answered. A turned file's block is drawn on a canvas there (blockDecodeWorker.js), and
// that gives the worker a context on the GPU (Electron 43: an in-memory canvas too, measured
// 2026-12-13). Ending a worker that has one waits, on the thread that ends it, until the GPU
// process has finished the context's work; with the GPU taken by the window's frames that
// held the main thread for tens of seconds (the saves stalled on the macOS CI machine,
// 2026-12-13: workers ended as they answered). A block answered after its deadline is
// closed. A worker that never answered (it did not start) holds no context, and is ended.
// One that has let a block pass its deadline is not ended either. If it has sent nothing
// since that block was posted (no answer of another block, no message it could not read),
// it is taken to be stuck: until it answers (anything), for a deadline's length a block
// asked for is refused at once, not after a deadline of its own, and the caller draws the
// photo decoded whole. Then one block is posted to it, and tells; while it waits the others
// are refused too. Answered, the worker goes on; let pass its deadline, the next deadline's
// length is refused again. A worker stuck for good then costs one wait for a deadline in
// every two deadlines' length (the probe waits one, then one is refused), not one for
// every block, and one that was only slow is asked again.
let blockWorker = null;
let lastBlock = 0;
// When the worker last let a block pass its deadline, having sent nothing since the block
// was posted (performance.now()), or null: answered since.
let overdueAt = null;
// A block posted to it a deadline's length after that, not answered nor past its own
// deadline yet: the one that tells.
let probing = false;
// When the worker last sent anything (performance.now()).
let heardAt = -Infinity;
// Blocks asked for and not answered yet: id → { worker, resolve, reject, timer }.
const waiting = new Map();

function workerForBlocks() {
  if (blockWorker) return blockWorker;
  const worker = new Worker(new URL("./blockDecodeWorker.js", import.meta.url), { type: "module" });
  overdueAt = null;
  probing = false;
  let answered = false;
  const heard = () => {
    answered = true;
    if (blockWorker !== worker) return;
    overdueAt = null;
    probing = false;
    heardAt = performance.now();
  };
  // An answer of the block's it could not read: an answer still, the block's deadline is its.
  worker.onmessageerror = heard;
  worker.onmessage = (event) => {
    heard();
    const { id, ok, bitmap, error } = event.data || {};
    const block = waiting.get(id);
    if (!block) {
      bitmap?.close?.();
      return;
    }
    waiting.delete(id);
    clearTimeout(block.timer);
    if (ok) block.resolve(bitmap);
    else block.reject(new Error(error || "the block was not decoded"));
  };
  worker.onerror = (event) => {
    event.preventDefault?.();
    // An error in a block it took: the worker goes on, and the block's deadline answers it.
    if (answered) return;
    if (blockWorker === worker) blockWorker = null;
    worker.terminate();
    for (const [id, block] of waiting) {
      if (block.worker !== worker) continue;
      waiting.delete(id);
      clearTimeout(block.timer);
      block.reject(new Error(event.message || "the block's worker did not start"));
    }
  };
  blockWorker = worker;
  return worker;
}

export function decodeInWorker(blob, box, size, { bake = false } = {}) {
  return new Promise((resolve, reject) => {
    if (blockWorker && overdueAt != null && (probing || performance.now() - overdueAt < DECODE_DEADLINE_MS)) {
      reject(new Error("the block worker is not answering"));
      return;
    }
    let worker;
    try {
      worker = workerForBlocks();
    } catch (error) {
      reject(error);
      return;
    }
    lastBlock += 1;
    const id = lastBlock;
    const probe = overdueAt != null;
    if (probe) probing = true;
    const postedAt = performance.now();
    const timer = setTimeout(() => {
      waiting.delete(id);
      if (blockWorker === worker) {
        if (probe) probing = false;
        // Strictly after: an answer at the instant this block was posted is not one since.
        if (!(heardAt > postedAt)) overdueAt = performance.now();
      }
      reject(new Error(`the block's decode did not answer in ${DECODE_DEADLINE_MS} ms`));
    }, DECODE_DEADLINE_MS);
    waiting.set(id, { worker, resolve, reject, timer });
    worker.postMessage({ id, blob, box, size, bake });
  });
}

// A bitmap on a canvas of its own, without a copy where the context for it exists.
function canvasOfBitmap(bitmap) {
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const renderer = canvas.getContext("bitmaprenderer");
  if (renderer) {
    renderer.transferFromImageBitmap(bitmap);
    return canvas;
  }
  canvas.getContext("2d").drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas;
}

/**
 * Whether blocks can be decoded here at all: a worker and createImageBitmap.
 */
export const canDecodeBlocks = () => typeof Worker !== "undefined" && typeof createImageBitmap === "function";

/**
 * A block of the photo, `size` px of its `box`, decoded from its file off the main thread,
 * on a canvas (the caller's to release). Rejects where the file is not one decoded here
 * (orientationOf) or the decode fails: the caller draws the decoded photo instead.
 * @param {HTMLImageElement} source  the photo, decoded whole (its natural size is S1)
 * @param {{ box, size }} block  roiRaster.planRoi's: S1 px and the canvas's
 * @param {object} [o]  fetch(url) → Promise<Blob>; decode(blob, box, size, { bake }) → Promise<ImageBitmap>
 *   (`bake`: the file is turned, see blockDecodeWorker.js); toCanvas(bitmap): for the tests
 */
export async function decodeBlock(source, { box, size }, { fetch: get, decode = decodeInWorker, toCanvas = canvasOfBitmap } = {}) {
  const { blob, orientation } = await fileOf(source, { fetch: get });
  if (orientation == null) throw new Error("the file is not one a block is decoded of");
  const s1 = { w: source.naturalWidth, h: source.naturalHeight };
  const bitmap = await decode(blob, decodeBoxOf(box, orientation, s1), size, { bake: orientation !== 1 });
  if (bitmap.width !== size.w || bitmap.height !== size.h) {
    bitmap.close?.();
    throw new Error(`the block came ${bitmap.width}×${bitmap.height}, not ${size.w}×${size.h}`);
  }
  return toCanvas(bitmap);
}
