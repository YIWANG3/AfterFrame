// A canvas to the bytes of an image file, for the editor's canvas save.
//
// HTMLCanvasElement.toBlob encodes on another thread, but first it reads the
// pixels back from the GPU on the main thread, and that is where the window
// froze: 90 to 330 ms for a 45 MP save, and on the first save after opening
// a photo it also waits there for the photo's upload to the GPU (2026-11-28
// editor review, B1). Here the main thread only takes a snapshot of the canvas
// (createImageBitmap, which stays on the GPU), and a worker puts it on an
// OffscreenCanvas and encodes it, so the readback waits in the worker. The
// encoder and quality are toBlob's, and the bytes come out the same.
//
// Where a worker, OffscreenCanvas or createImageBitmap is missing, or the
// worker fails, the canvas is encoded on the main thread as before.

import { canvasToBlob, encodeQuality } from "./canvasHelpers";

// A worker that could not even start (an origin that refuses it): every later
// save goes straight to the main-thread encode.
let workerUnavailable = false;
// How many canvases were encoded, and how the last one was: "worker" or
// "main" (the e2e reads it).
let encodes = 0;
let lastPath = null;

export function lastEncode() {
  return { count: encodes, path: lastPath };
}

function canUseWorker() {
  return !workerUnavailable
    && typeof Worker !== "undefined"
    && typeof OffscreenCanvas !== "undefined"
    && typeof createImageBitmap === "function";
}

// One worker per encode, ended when it answers: a save is seconds apart from
// the next, and an idle worker would keep its GPU context alive.
function encodeInWorker(bitmap, mimeType) {
  return new Promise((resolve, reject) => {
    let worker;
    try {
      worker = new Worker(new URL("./encodeWorker.js", import.meta.url), { type: "module" });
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
      else reject(new Error(error || "worker encode failed"));
    };
    worker.onerror = (event) => {
      event.preventDefault?.();
      worker.terminate();
      workerUnavailable = true;
      reject(new Error(event.message || "encode worker failed to start"));
    };
    worker.postMessage({ bitmap, type: mimeType, quality: encodeQuality(mimeType) }, [bitmap]);
  });
}

// Resolves to an ArrayBuffer of the encoded file. `canvas` is left as it is:
// the caller releases it.
export async function encodeCanvas(canvas, mimeType) {
  if (canUseWorker()) {
    try {
      const bitmap = await createImageBitmap(canvas);
      const buffer = await encodeInWorker(bitmap, mimeType);
      encodes += 1;
      lastPath = "worker";
      return buffer;
    } catch (error) {
      console.warn("[encodeCanvas] encoding on the main thread instead:", error?.message || error);
    }
  }
  const blob = await canvasToBlob(canvas, mimeType);
  encodes += 1;
  lastPath = "main";
  return blob.arrayBuffer();
}
