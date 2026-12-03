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
// worker fails, the canvas is encoded on the main thread as before. So it is
// when the snapshot or the worker does not answer within ENCODE_DEADLINE_MS,
// as a save must end; the warning says which of the two did not answer. (The
// saves that waited until the test gave up on CI, from 2026-11-30, were not
// that: the main thread itself was held, where no deadline runs either, by the
// Frame tool's thumbnails. See useFrameTool and inMemoryCopy.)

import { canvasToBlob, encodeQuality } from "./canvasHelpers";

// A worker that could not even start (an origin that refuses it): every later
// save goes straight to the main-thread encode.
const probe = (m) => { try { if (globalThis.__probeUrl) fetch(globalThis.__probeUrl + encodeURIComponent(m), { mode: "no-cors" }).catch(() => {}); } catch { /* */ } };
let workerUnavailable = false;
// How many canvases were encoded, and how the last one was: "worker" or
// "main" (the e2e reads it).
let encodes = 0;
let lastPath = null;

export function lastEncode() {
  return { count: encodes, path: lastPath };
}

// Far longer than an encode takes (a 45 MP JPEG is about a second).
export const ENCODE_DEADLINE_MS = 15_000;

function canUseWorker() {
  if (globalThis.__probeMain) return false;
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
    probe("main: Worker constructed");
    const timer = setTimeout(() => {
      worker.terminate();
      reject(new Error(`the encode worker did not answer in ${ENCODE_DEADLINE_MS} ms`));
    }, ENCODE_DEADLINE_MS);
    worker.onmessage = (event) => {
      probe("main: worker answered");
      clearTimeout(timer);
      worker.terminate();
      const { ok, buffer, error } = event.data || {};
      if (ok) resolve(buffer);
      else reject(new Error(error || "worker encode failed"));
    };
    worker.onerror = (event) => {
      clearTimeout(timer);
      event.preventDefault?.();
      worker.terminate();
      workerUnavailable = true;
      reject(new Error(event.message || "encode worker failed to start"));
    };
    worker.postMessage({ bitmap, type: mimeType, quality: encodeQuality(mimeType), probeUrl: globalThis.__probeUrl }, [bitmap]);
    probe("main: posted");
  });
}

// A snapshot of the canvas, or an error when there is none in time. One that
// comes too late is closed.
function snapshotCanvas(canvas) {
  return new Promise((resolve, reject) => {
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      reject(new Error(`createImageBitmap did not answer in ${ENCODE_DEADLINE_MS} ms`));
    }, ENCODE_DEADLINE_MS);
    probe(`main: createImageBitmap ${canvas.width}x${canvas.height}`);
    const promise = createImageBitmap(canvas);
    probe("main: createImageBitmap returned");
    promise.then((bitmap) => {
      probe("main: createImageBitmap resolved");
      clearTimeout(timer);
      if (late) bitmap.close?.();
      else resolve(bitmap);
    }, (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

// Resolves to an ArrayBuffer of the encoded file. `canvas` is left as it is:
// the caller releases it.
export async function encodeCanvas(canvas, mimeType) {
  if (canUseWorker()) {
    try {
      const bitmap = await snapshotCanvas(canvas);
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
