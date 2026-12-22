// A copy of a canvas on the GPU that is in memory (canvasHelpers IN_MEMORY),
// made without the main thread waiting for the GPU.
//
// Drawing the one on the other reads the pixels back, and the thread that does
// it waits for the GPU process. That process takes its work in turn, the
// window's frames first: while something in the window is animated and the GPU
// is slower than the frames come, a read waits for as long as the animation
// goes on. The macOS CI machine's is: one 260 px read held the main thread for
// 51 s, under an animation that was to end once the read was done (PR #439).
// So the read is done in a worker, from a snapshot that stays on the GPU, and
// only the pixels come back. The workers are kept and reused, up to READERS at
// a time, never ended once they have answered (workerPool.js says why).
//
// Where a worker, OffscreenCanvas or createImageBitmap is missing, the worker
// cannot start, or it fails a read, the copy is drawn here, with the wait.
// There is no deadline: a late copy is late, and drawing it here instead would
// wait for the same thing.

import { testHooks } from "../../../testHooks";
import { IN_MEMORY } from "./canvasHelpers";
import { workerPool } from "./workerPool";

// The most reads in workers at once: the Frame tool's start reads a few canvases
// together (its thumbnails' photo, the layer row's, what is under the frame).
export const READERS = 4;

const readers = workerPool(
  () => new Worker(new URL("./readPixelsWorker.js", import.meta.url), { type: "module" }),
  { cap: READERS },
);

function canUseWorker() {
  return readers.available()
    && typeof Worker !== "undefined"
    && typeof OffscreenCanvas !== "undefined"
    && typeof createImageBitmap === "function";
}

// The snapshot's pixels (RGBA), as an ArrayBuffer.
async function readInWorker(bitmap, by) {
  const { buffer } = await readers.run({ bitmap }, [bitmap]);
  testHooks()?.readInWorker(by);
  return buffer;
}

/** `by`: what `source` is read for, as the tests count the reads. */
export async function inMemoryCopy(source, by = "other") {
  const { width, height } = source;
  const copy = document.createElement("canvas");
  copy.width = width;
  copy.height = height;
  const ctx = copy.getContext("2d", IN_MEMORY);
  if (canUseWorker()) {
    try {
      const buffer = await readInWorker(await createImageBitmap(source), by);
      ctx.putImageData(new ImageData(new Uint8ClampedArray(buffer), width, height), 0, 0);
      return copy;
    } catch (error) {
      console.warn("[inMemoryCopy] reading the canvas on the main thread instead:", error?.message || error);
    }
  }
  ctx.drawImage(source, 0, 0);
  return copy;
}
