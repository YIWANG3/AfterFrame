// Grading pixels with a library LUT, off the main thread (docs/lut-plan.md §3).
//
// Up to four workers. The preview is graded by the first; thumbnails go to
// the worker a LUT's id hashes to, so each LUT is parsed by one worker and
// the panel fills in parallel; a full-resolution save is cut into bands of
// rows, one per worker, so a 100 MP photo is not a multi-second freeze. A
// LUT's text comes from the main process (api.readLut) and is parsed where
// it is used. Where workers can't start, the same kernel runs here, on the
// main thread.
//
// A LUT is asked for by its id and its revision (which version of its file: the library's,
// lutLibrary.js), and what is kept of one here and in the workers is kept by both. So a file
// replaced in place is read and parsed again, by every worker, and a picture is graded by one
// reading of the file from its first row to its last, however many workers grade it.
//
// Everything cached here is bounded: a library can hold thousands of LUTs
// of up to 7 MB of text each, and the panel touches every one it shows.

import api from "../../../../src/api";
import { parseCube, CubeError } from "../../../../shared/cubeLut.mjs";
import { applyLut, prepareLut } from "../../../../shared/lutKernel.mjs";

const MAX_WORKERS = 4;
const TEXTS_MAX = 6; // LUT texts on their way to workers
const LOADED_MAX = 64; // per worker: what it was sent (its own cache keeps 8)
const INLINE_MAX = 8; // parsed LUTs, main-thread fallback

function lruGet(map, key) {
  const value = map.get(key);
  if (value !== undefined) {
    map.delete(key);
    map.set(key, value);
  }
  return value;
}

function lruSet(map, key, value, max) {
  map.delete(key);
  map.set(key, value);
  while (map.size > max) map.delete(map.keys().next().value);
}

// A failure the UI can name: `code` is a cubeLut.mjs code, or one of
// "missing" / "unreadable" / "failed". Two are not for the UI: "worker_failed"
// (the workers don't start: the main thread does the work) and "released"
// (the editor closed: nobody is waiting for it any more).
export class LutError extends Error {
  constructor(code, detail = {}) {
    super(code);
    this.code = code;
    this.detail = detail;
  }
}

const keyOf = (id, revision) => `${id}@${revision ?? ""}`;

// Told of a LUT whose file is no longer the version it was asked for by: the library, as
// the caller has it, was read before the file was replaced.
const replacedListeners = new Set();
export function onLutReplaced(listener) {
  replacedListeners.add(listener);
  return () => replacedListeners.delete(listener);
}

// Readings of LUT files, most recently used last: key → Promise<{ key, text, hash }>, `key` of
// the version that was read, `hash` of what was in it.
const texts = new Map();
function readingOf(id, revision) {
  const asked = keyOf(id, revision);
  let p = lruGet(texts, asked);
  if (!p) {
    p = api.readLut(id).then((res) => {
      if (typeof res?.text !== "string") throw new LutError(res?.error || "unreadable");
      const reading = { key: keyOf(id, res.revision ?? revision), text: res.text, hash: res.hash ?? null };
      if (reading.key !== asked) {
        // Another version than asked for: kept as what it is.
        if (texts.get(asked) === p) {
          texts.delete(asked);
          lruSet(texts, reading.key, p, TEXTS_MAX);
        }
        if (revision != null) for (const listener of replacedListeners) listener(id);
      }
      return reading;
    });
    p.catch(() => texts.delete(asked)); // a LUT fixed on disk can be tried again
    lruSet(texts, asked, p, TEXTS_MAX);
  }
  return p;
}

// Forget what is known about a LUT, whichever version (it was deleted).
export function forgetLut(id) {
  for (const map of [texts, inline, ...(slots || []).map((slot) => slot.loaded)]) {
    for (const key of [...map.keys()]) if (key.startsWith(`${id}@`)) map.delete(key);
  }
}

// ── workers ─────────────────────────────────────────────────────────────

// [{ worker, loaded: Map<key, Promise>, pending: Map<reqId, {resolve, reject}>,
//    saves: how many saves it is grading for, released: the editor closed }]
let slots = null;
let workersBroken = false;
let nextReq = 1;

function spawn() {
  const worker = new Worker(new URL("./lutWorker.js", import.meta.url), { type: "module" });
  const slot = { worker, loaded: new Map(), pending: new Map(), saves: 0, released: false };
  worker.onmessage = (event) => {
    const msg = event.data;
    const waiter = slot.pending.get(msg.reqId);
    if (!waiter) return;
    slot.pending.delete(msg.reqId);
    if (msg.ok) waiter.resolve(msg);
    else waiter.reject(Object.assign(new LutError(msg.error, msg.detail), { buffer: msg.buffer }));
  };
  worker.onerror = (event) => {
    // A worker that can't even load (a file:// origin that refuses it):
    // every caller falls back to the main thread from now on.
    event.preventDefault?.();
    workersBroken = true;
    for (const waiter of slot.pending.values()) waiter.reject(new LutError("worker_failed"));
    slot.pending.clear();
  };
  return slot;
}

function workerSlots(count) {
  if (workersBroken || typeof Worker === "undefined") return null;
  try {
    if (!slots) slots = [spawn()];
    const want = Math.min(count, MAX_WORKERS);
    while (slots.length < want) slots.push(spawn());
    return slots.slice(0, want);
  } catch {
    workersBroken = true;
    return null;
  }
}

// Let go of by the editor, and no save left in it: a worker to be stopped.
const isDone = (slot) => slot.released && slot.saves === 0;

function stopIfDone(slot) {
  if (!isDone(slot)) return;
  for (const waiter of slot.pending.values()) waiter.reject(new LutError("released"));
  slot.pending.clear();
  slot.worker.terminate();
}

function send(slot, message, transfer = []) {
  // A stopped worker would never answer.
  if (isDone(slot)) return Promise.reject(new LutError("released"));
  const reqId = nextReq++;
  return new Promise((resolve, reject) => {
    slot.pending.set(reqId, { resolve, reject });
    slot.worker.postMessage({ ...message, reqId }, transfer);
  });
}

// The worker has the table of this reading of a LUT.
function load(slot, { key, text }) {
  let p = lruGet(slot.loaded, key);
  if (!p) {
    p = send(slot, { type: "load", key, text });
    p.catch(() => slot.loaded.delete(key));
    lruSet(slot.loaded, key, p, LOADED_MAX);
  }
  return p;
}

// Grades by the version of a LUT `key` names, or, where the worker hasn't its table, by the
// one `read` gives.
async function applyInWorker(slot, key, read, pixels, strength) {
  const loadRead = async () => {
    const reading = await read();
    await load(slot, reading);
    return reading.key;
  };
  const apply = async (by, buffer) => {
    const res = await send(slot, { type: "apply", key: by, buffer, strength }, [buffer]);
    return new Uint8ClampedArray(res.buffer);
  };
  const loaded = lruGet(slot.loaded, key);
  if (loaded) await loaded;
  const by = loaded ? key : await loadRead();
  try {
    return await apply(by, pixels.buffer.byteLength === pixels.byteLength ? pixels.buffer : pixels.slice().buffer);
  } catch (error) {
    if (error.code !== "not_loaded") throw error;
    // The worker's cache let it go: load again and retry once.
    slot.loaded.delete(by);
    return await apply(await loadRead(), error.buffer);
  }
}

// ── main-thread fallback ────────────────────────────────────────────────

const inline = new Map(); // key → prepared LUT
async function inlineLut(key, read) {
  const parsed = lruGet(inline, key);
  if (parsed) return parsed;
  const reading = await read();
  let lut = inline.get(reading.key);
  if (!lut) {
    try {
      lut = prepareLut(parseCube(reading.text));
    } catch (error) {
      throw error instanceof CubeError ? new LutError(error.code, error.detail) : error;
    }
  }
  lruSet(inline, reading.key, lut, INLINE_MAX);
  return lut;
}

function hashId(id) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return Math.abs(h);
}

// ── API ─────────────────────────────────────────────────────────────────

/**
 * Grades RGBA pixels with LUT `id` and resolves to the graded copy (the
 * array passed in may be detached: its buffer travels to a worker). For
 * small images: the thumbnails, spread over the workers by LUT. `revision`:
 * the library's, of the LUT's file; without one, the file as it is now.
 */
export async function gradePixels(id, pixels, strength = 1, { revision = null } = {}) {
  const key = keyOf(id, revision);
  const read = () => readingOf(id, revision);
  const pool = workerSlots(fullSizeParallelism());
  if (pool) {
    try {
      return await applyInWorker(pool[hashId(id) % pool.length], key, read, pixels, strength);
    } catch (error) {
      if (error.code !== "worker_failed") throw error;
    }
  }
  return applyLut(pixels, await inlineLut(key, read), strength);
}

// Can thumbnails be made side by side (one per worker)?
export function thumbnailConcurrency() {
  return workersBroken || typeof Worker === "undefined" ? 1 : fullSizeParallelism();
}

// A failure that says something about the LUT itself (unreadable, malformed)
// rather than about this attempt.
export function isLutFault(error) {
  return error instanceof LutError && !["worker_failed", "released", "not_loaded", "failed"].includes(error.code);
}

/**
 * A graded copy of `source` (a canvas or anything drawable with width/height)
 * as a new canvas of the same size. Works band by band — one band of rows per
 * worker, read and written back in place — so a 100 MP photo holds the canvas
 * plus one copy of it, not three. A save (`save`) goes on when the editor
 * closes, and keeps its workers until it is done. `revision` as gradePixels's:
 * where the file is another version by now, all of the canvas is graded by that
 * one (and the listeners of onLutReplaced are told), never some of its bands.
 */
export async function gradeCanvas(source, id, strength = 1, { parallel = 1, save = false, revision = null } = {}) {
  let key = keyOf(id, revision);
  let read = () => readingOf(id, revision);
  const width = source.width;
  const height = source.height;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(source, 0, 0);
  const pool = workerSlots(parallel);
  if (pool) {
    const per = Math.ceil(height / pool.length);
    if (save) for (const slot of pool) slot.saves += 1;
    try {
      if (pool.length > 1) {
        // One reading for all the bands, held until they are done: a worker that has the
        // table of the version asked for would grade by it, and one that reads the file now
        // by what is there now.
        const reading = await read();
        key = reading.key;
        read = () => reading;
      }
      await Promise.all(pool.map(async (slot, i) => {
        const y = i * per;
        const rows = Math.min(per, height - y);
        if (rows <= 0) return;
        const band = ctx.getImageData(0, y, width, rows);
        const graded = await applyInWorker(slot, key, read, band.data, strength);
        ctx.putImageData(new ImageData(graded, width, rows), 0, y);
      }));
      return canvas;
    } catch (error) {
      if (error.code !== "worker_failed") throw error;
      // Some bands may be graded already: start over from the source.
      ctx.drawImage(source, 0, 0);
    } finally {
      if (save) {
        for (const slot of pool) {
          slot.saves -= 1;
          stopIfDone(slot);
        }
      }
    }
  }
  const lut = await inlineLut(key, read);
  const BAND = 512;
  for (let y = 0; y < height; y += BAND) {
    const rows = Math.min(BAND, height - y);
    const band = ctx.getImageData(0, y, width, rows);
    applyLut(band.data, lut, strength);
    ctx.putImageData(band, 0, y);
  }
  return canvas;
}

/**
 * The hash of the LUT a save is graded by that starts now (gradeCanvas): of the reading of its
 * file it takes, kept from before the file was replaced or not. `revision` as gradePixels's.
 */
export const hashOfGrade = (id, revision = null) => readingOf(id, revision).then(({ hash }) => hash);

// The editor closed: stop the workers and drop every cache (their parsed
// tables are megabytes each). The next use starts them again. Work under way
// ends as "released", not redone on the main thread for nobody; one a save is
// grading in stops when the save is done.
export function releaseLutWorkers() {
  for (const slot of slots || []) {
    slot.released = true;
    stopIfDone(slot);
  }
  slots = null;
  texts.clear();
  inline.clear();
}

// For the e2e backdoor: whether the work really runs in workers.
export function lutPoolInfo() {
  return { workers: slots?.length || 0, broken: workersBroken };
}

export function fullSizeParallelism() {
  const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 2 : 2;
  return Math.max(1, Math.min(MAX_WORKERS, cores - 1));
}
