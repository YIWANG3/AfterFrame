// The photo's previews under its LUTs, each graded once at the whole of the LUT and kept with
// the preview it is of: one that comes back (an undo, another version of the photo) is under
// its LUT in the render that shows it.
//
// A preview keeps the last two LUTs asked for on it, each by the version of its file, and
// each of those the last two ways it was turned. What goes then is left to the garbage
// collector, as something may still be drawing it; all of a preview is released with it.

import { buildTransformedCanvas, releaseCanvasImage } from "../../../../src/components/editor/render/canvasHelpers";

const KEPT = 2;

// What `map` has under `key`, now the last one asked for.
function recent(map, key) {
  const value = map.get(key);
  if (value === undefined) return undefined;
  map.delete(key);
  map.set(key, value);
  return value;
}

/**
 * A LUT is { id, revision } here, `revision` the version of its file (lutLibrary.js).
 * @param {(preview, lut) => Promise<HTMLCanvasElement>} grade  a graded copy of a preview
 * @returns {object}
 *   get(preview, lut): { key: the LUT's id, revision, source: the preview, canvas }, the same
 *     object each time; null where it is not made
 *   make(preview, lut): Promise, over once it is there. Once for all who ask meanwhile, and
 *     whether anybody still waits or not. Rejects where it can't be made; asked again, it is
 *     tried again
 *   standIn(preview, id): the grade by another version of that LUT's file last asked for,
 *     as get gives one, to show until the one by this version is made; null without one
 *   isSettled(preview, lut): it is there, or the last try failed
 *   turned(grade, { discreteRotationDeg, flipX, flipY }): its canvas turned and mirrored as the
 *     photo is, the same one each time
 *   forget(preview): its grades go with it, and what is still being made for it
 *   forgetLut(id): nothing graded by that LUT is there any more (it was deleted)
 *   clear(): all of them, let go of
 */
export function createGradedPreviews(grade) {
  let pictures = new WeakMap(); // preview → Map, key → { grade, making, failed }, the last asked for at the end
  const deleted = new Map(); // id → how many times a LUT of it was: part of the keys, as the previews can't be gone through
  const keysOf = (id) => `${id}@${deleted.get(id) ?? 0}@`;
  const keyOf = ({ id, revision }) => `${keysOf(id)}${revision ?? ""}`;

  // One that failed holds nothing: only that it was tried.
  function trim(slots) {
    const graded = [...slots].filter(([, slot]) => slot.grade);
    for (const [key] of graded.slice(0, -KEPT)) slots.delete(key);
  }

  async function made(preview, lut, slots, slot) {
    try {
      const canvas = await grade(preview, lut);
      if (pictures.get(preview) !== slots) releaseCanvasImage(canvas); // forgotten meanwhile
      else slot.grade = { key: lut.id, revision: lut.revision, source: preview, canvas, turns: new Map() };
    } catch (error) {
      slot.failed = true;
      throw error;
    } finally {
      slot.making = null;
      trim(slots);
    }
  }

  return {
    get: (preview, lut) => recent(pictures.get(preview) ?? new Map(), keyOf(lut))?.grade ?? null,
    make(preview, lut) {
      if (!pictures.has(preview)) pictures.set(preview, new Map());
      const slots = pictures.get(preview);
      const key = keyOf(lut);
      if (!slots.has(key)) slots.set(key, { grade: null, making: null, failed: false });
      const slot = recent(slots, key);
      if (slot.grade) return Promise.resolve();
      slot.failed = false;
      slot.making ??= made(preview, lut, slots, slot);
      return slot.making;
    },
    standIn(preview, id) {
      const slots = [...(pictures.get(preview) ?? [])];
      return slots.findLast(([key, slot]) => slot.grade && key.startsWith(keysOf(id)))?.[1].grade ?? null;
    },
    isSettled(preview, lut) {
      const slot = pictures.get(preview)?.get(keyOf(lut));
      return !!slot && (!!slot.grade || slot.failed);
    },
    turned({ canvas, turns }, { discreteRotationDeg, flipX, flipY }) {
      const turn = `${discreteRotationDeg}|${flipX}|${flipY}`;
      if (!turns.has(turn)) {
        turns.set(turn, buildTransformedCanvas(canvas, canvas.width, canvas.height, discreteRotationDeg, flipX, flipY));
        for (const key of [...turns.keys()].slice(0, -KEPT)) turns.delete(key);
      }
      return recent(turns, turn);
    },
    forget(preview) {
      for (const { grade: had } of pictures.get(preview)?.values() ?? []) {
        if (!had) continue;
        releaseCanvasImage(had.canvas);
        had.turns.forEach(releaseCanvasImage);
      }
      pictures.delete(preview);
    },
    forgetLut(id) { deleted.set(id, (deleted.get(id) ?? 0) + 1); },
    clear() { pictures = new WeakMap(); },
  };
}
