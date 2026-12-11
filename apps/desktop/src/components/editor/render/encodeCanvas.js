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
//
// A block of the canvas (`rect`, R3's slices: one drawn target cut into panels) is encoded
// as a file of its own: the snapshot is of that block alone, and the main thread's encode
// copies it onto a canvas its size first.

import { canvasToBlob, encodeQuality, releaseCanvasImage, scratchCanvas } from "./canvasHelpers";

// A worker that could not even start (an origin that refuses it): every later
// save goes straight to the main-thread encode.
let workerUnavailable = false;
// How many canvases were encoded, and how the last one was: "worker" or
// "main", and as what ("jpeg", "png", "webp"). The e2e reads it.
let encodes = 0;
let lastPath = null;
let lastFormat = null;

export function lastEncode() {
  return { count: encodes, path: lastPath, format: lastFormat };
}

const formatOf = (mimeType) => mimeType.replace(/^image\//, "");

// Far longer than an encode takes (a 45 MP JPEG is about a second).
export const ENCODE_DEADLINE_MS = 15_000;

function canUseWorker() {
  return !workerUnavailable
    && typeof Worker !== "undefined"
    && typeof OffscreenCanvas !== "undefined"
    && typeof createImageBitmap === "function";
}

// One worker per encode, ended when it answers: a save is seconds apart from
// the next, and an idle worker would keep its GPU context alive.
function encodeInWorker(bitmap, mimeType, quality) {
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
    const timer = setTimeout(() => {
      worker.terminate();
      reject(new Error(`the encode worker did not answer in ${ENCODE_DEADLINE_MS} ms`));
    }, ENCODE_DEADLINE_MS);
    worker.onmessage = (event) => {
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
    worker.postMessage({ bitmap, type: mimeType, quality }, [bitmap]);
  });
}

// A snapshot of the canvas, or of a block of it, or an error when there is none
// in time. One that comes too late is closed.
function snapshotCanvas(canvas, rect) {
  return new Promise((resolve, reject) => {
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      reject(new Error(`createImageBitmap did not answer in ${ENCODE_DEADLINE_MS} ms`));
    }, ENCODE_DEADLINE_MS);
    (rect ? createImageBitmap(canvas, rect.left, rect.top, rect.width, rect.height) : createImageBitmap(canvas)).then((bitmap) => {
      clearTimeout(timer);
      if (late) bitmap.close?.();
      else resolve(bitmap);
    }, (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

// The block `rect` of a canvas on a canvas of its own, to the pixel. Released by
// the caller.
function blockCanvas(canvas, { left, top, width, height }) {
  const ctx = canvas.getContext?.("2d") ?? null;
  const block = ctx ? scratchCanvas(ctx, width, height) : Object.assign(document.createElement("canvas"), { width, height });
  const out = block.getContext("2d");
  out.imageSmoothingEnabled = false;
  out.drawImage(canvas, left, top, width, height, 0, 0, width, height);
  return block;
}

async function encodeOnMainThread(canvas, mimeType, quality, rect) {
  if (!rect) return canvasToBlob(canvas, mimeType, quality);
  const block = blockCanvas(canvas, rect);
  try {
    return await canvasToBlob(block, mimeType, quality);
  } finally {
    releaseCanvasImage(block);
  }
}

// Resolves to an ArrayBuffer of the encoded file. `canvas` is left as it is:
// the caller releases it. `quality`: 0..1, the editor's where it is not given
// (encodeQuality), as toBlob takes it. `rect`: { left, top, width, height } in
// whole pixels inside the canvas, the block of it the file is of; the whole
// canvas where it is not given. `count`: false for an encode that is not a save (the
// test api's renderPreviewAt), which lastEncode() then does not know of.
export async function encodeCanvas(canvas, mimeType, quality = encodeQuality(mimeType), rect = null, { count = true } = {}) {
  const counted = (path) => {
    if (!count) return;
    encodes += 1;
    lastPath = path;
    lastFormat = formatOf(mimeType);
  };
  if (canUseWorker()) {
    try {
      const bitmap = await snapshotCanvas(canvas, rect);
      const buffer = await encodeInWorker(bitmap, mimeType, quality);
      counted("worker");
      return buffer;
    } catch (error) {
      console.warn("[encodeCanvas] encoding on the main thread instead:", error?.message || error);
    }
  }
  const blob = await encodeOnMainThread(canvas, mimeType, quality, rect);
  counted("main");
  return blob.arrayBuffer();
}
