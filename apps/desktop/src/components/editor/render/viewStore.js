// What a view keeps of what it was drawn with (R4's 丙 12): the stage's drafts, what the
// executor's prepare() loaded, the split tool's graded picture. By key, the least recently
// used let go of past a size, each canvas of it released as it goes (roiRaster's
// createRoiStore, of which this is the shape; derived/derivedStore.js keeps its canvases).
//
// A value is a canvas, or an object whose canvases are its own fields (one level, and the
// items of a field that is an array): those are counted and released, nothing else of it.

import { releaseCanvasImage } from "./canvasHelpers";

export const VIEW_STORE_BYTES = 64 * 1024 * 1024; // as much as the plain preview's cuts
const BYTES_PER_PIXEL = 4;

const isCanvas = (value) => !!value && typeof value.getContext === "function" && typeof value.width === "number";

/** The canvases of a value, as the store counts and releases them. */
export function canvasesOf(value) {
  if (isCanvas(value)) return [value];
  if (!value || typeof value !== "object") return [];
  return Object.values(value).flatMap((field) => (Array.isArray(field) ? field.filter(isCanvas) : isCanvas(field) ? [field] : []));
}

/**
 * @param {object} [o]  maxBytes: what it keeps at most, 64 MB; release(canvas): how a canvas
 *   is let go of (releaseCanvasImage)
 * @returns {object}
 *   get(key) → the value, or null; it is now the most recently used
 *   put(key, value, since) → what is kept for the key: `value`, or what was there already
 *     (then `value`'s canvases are released, unless they are its). `since`: the generation
 *     it was asked for in; one that is not the store's now (cleared since) is released and
 *     not kept
 *   pin(...keys): those are not let go of until the next pin; evict(limit), clear()
 *   bytes, generation
 */
export function createViewStore({ maxBytes = VIEW_STORE_BYTES, release = releaseCanvasImage } = {}) {
  const entries = new Map(); // key → { value, bytes }, least recently used first
  let pinned = new Set();
  let bytes = 0;
  let generation = 0;

  const letGo = (value, keep = null) => {
    const kept = new Set(keep ? canvasesOf(keep) : []);
    for (const canvas of canvasesOf(value)) if (!kept.has(canvas)) release(canvas);
  };

  function evict(limit = maxBytes, justPut = null) {
    for (const [key, entry] of entries) {
      if (bytes <= limit) return;
      if (key === justPut || pinned.has(key)) continue;
      entries.delete(key);
      bytes -= entry.bytes;
      letGo(entry.value);
    }
  }

  function get(key) {
    const entry = entries.get(key);
    if (!entry) return null;
    entries.delete(key);
    entries.set(key, entry);
    return entry.value;
  }

  return {
    get,
    put(key, value, since = generation) {
      if (since !== generation) {
        letGo(value);
        return null;
      }
      const kept = get(key);
      if (kept) {
        if (kept !== value) letGo(value, kept);
        return kept;
      }
      // Counted now: a released canvas has no size left to count.
      const entry = { value, bytes: canvasesOf(value).reduce((sum, canvas) => sum + canvas.width * canvas.height * BYTES_PER_PIXEL, 0) };
      entries.set(key, entry);
      bytes += entry.bytes;
      evict(maxBytes, key);
      return value;
    },
    pin(...keys) {
      pinned = new Set(keys);
      evict();
    },
    evict: (limit) => evict(limit),
    clear() {
      const values = [...entries.values()].map((entry) => entry.value);
      entries.clear();
      pinned = new Set();
      bytes = 0;
      generation += 1;
      values.forEach((value) => letGo(value));
    },
    get bytes() { return bytes; },
    get generation() { return generation; },
  };
}
