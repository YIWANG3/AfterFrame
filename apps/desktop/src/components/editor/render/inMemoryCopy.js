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
// only the pixels come back.
//
// Where a worker, OffscreenCanvas or createImageBitmap is missing, or the
// worker fails, the copy is drawn here, with the wait. There is no deadline: a
// late copy is late, and drawing it here instead would wait for the same thing.

import { IN_MEMORY } from "./canvasHelpers";

// A worker that could not even start: every later copy is drawn here.
let workerUnavailable = false;

function canUseWorker() {
  return !workerUnavailable
    && typeof Worker !== "undefined"
    && typeof OffscreenCanvas !== "undefined"
    && typeof createImageBitmap === "function";
}

// The snapshot's pixels (RGBA), as an ArrayBuffer.
function readInWorker(bitmap) {
  return new Promise((resolve, reject) => {
    let worker;
    try {
      worker = new Worker(new URL("./readPixelsWorker.js", import.meta.url), { type: "module" });
    } catch (error) {
      workerUnavailable = true;
      bitmap.close?.();
      reject(error);
      return;
    }
    worker.onmessage = (event) => {
      worker.terminate();
      const { ok, buffer, error } = event.data || {};
      if (ok) resolve(buffer);
      else reject(new Error(error || "the pixels could not be read"));
    };
    worker.onerror = (event) => {
      event.preventDefault?.();
      worker.terminate();
      workerUnavailable = true;
      reject(new Error(event.message || "the pixel worker failed to start"));
    };
    worker.postMessage({ bitmap }, [bitmap]);
  });
}

export async function inMemoryCopy(source) {
  const { width, height } = source;
  const copy = document.createElement("canvas");
  copy.width = width;
  copy.height = height;
  const ctx = copy.getContext("2d", IN_MEMORY);
  if (canUseWorker()) {
    try {
      const buffer = await readInWorker(await createImageBitmap(source));
      ctx.putImageData(new ImageData(new Uint8ClampedArray(buffer), width, height), 0, 0);
      return copy;
    } catch (error) {
      console.warn("[inMemoryCopy] reading the canvas on the main thread instead:", error?.message || error);
    }
  }
  ctx.drawImage(source, 0, 0);
  return copy;
}
