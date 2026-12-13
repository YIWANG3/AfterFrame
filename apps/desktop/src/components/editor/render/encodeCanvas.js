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
// Where a worker, OffscreenCanvas or createImageBitmap is missing, the worker
// cannot start, or it fails the encode (an `ok: false` answer), the canvas is
// encoded on the main thread as before. So it is when the snapshot does not
// come within ENCODE_DEADLINE_MS. A worker that has not answered by then is
// warned of and waited for still: the main thread's encode would read the
// pixels back from the same GPU the worker waits for, and freeze the window
// for as long (PR #610's saves on the macOS CI machine, 2026-12-13: what the
// worker waits for is the window's frames, the same as inMemoryCopy's reads).
//
// A block of the canvas (`rect`, R3's slices: one drawn target cut into panels) is encoded
// as a file of its own: the snapshot is of that block alone, and the main thread's encode
// copies it onto a canvas its size first.

import { canvasToBlob, encodeQuality, releaseCanvasImage, scratchCanvas } from "./canvasHelpers";
import { workerPool } from "./workerPool";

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

// The encode workers, kept and reused, never ended once they have answered
// (workerPool.js says why). This reverses what was here, "one worker per
// encode, ended when it answers: an idle worker would keep its GPU context
// alive": ending a worker waits, on the main thread, for the GPU to finish that
// context's work, and with the GPU taken by the window's frames that held the
// saves on CI for tens of seconds. Two, so another encode is not held behind
// one that waits.
export const ENCODERS = 2;

const encoders = workerPool(
  () => new Worker(new URL("./encodeWorker.js", import.meta.url), { type: "module" }),
  { cap: ENCODERS },
);

function canUseWorker() {
  return encoders.available()
    && typeof Worker !== "undefined"
    && typeof OffscreenCanvas !== "undefined"
    && typeof createImageBitmap === "function";
}

// Resolves to the file's bytes; rejects where the worker could not start or
// could not encode it. One that is slow is warned of once, and waited for.
async function encodeInWorker(bitmap, mimeType, quality) {
  const slow = setTimeout(() => {
    console.warn(`[encodeCanvas] the encode worker has not answered in ${ENCODE_DEADLINE_MS} ms; still waiting for it`);
  }, ENCODE_DEADLINE_MS);
  try {
    const { buffer } = await encoders.run({ bitmap, type: mimeType, quality }, [bitmap]);
    return buffer;
  } finally {
    clearTimeout(slow);
  }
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
// canvas where it is not given.
export async function encodeCanvas(canvas, mimeType, quality = encodeQuality(mimeType), rect = null) {
  if (canUseWorker()) {
    try {
      const bitmap = await snapshotCanvas(canvas, rect);
      const buffer = await encodeInWorker(bitmap, mimeType, quality);
      encodes += 1;
      lastPath = "worker";
      lastFormat = formatOf(mimeType);
      return buffer;
    } catch (error) {
      console.warn("[encodeCanvas] encoding on the main thread instead:", error?.message || error);
    }
  }
  const blob = await encodeOnMainThread(canvas, mimeType, quality, rect);
  encodes += 1;
  lastPath = "main";
  lastFormat = formatOf(mimeType);
  return blob.arrayBuffer();
}
