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
// The canvas is encoded on the main thread, as before, only where a worker,
// OffscreenCanvas or createImageBitmap is missing, no worker can start, the
// worker refuses the encode (an `ok: false` answer), or there is no snapshot
// to give it (createImageBitmap rejects). Where a worker that had encoded
// before fails (it is replaced), or its answer cannot be read ("failed",
// workerPool.js), the encode goes to a worker once more, from a fresh
// snapshot; only a second failure in a row sends it to the main thread.
//
// Neither the snapshot nor the worker has a deadline any more: one that has not
// answered in ENCODE_DEADLINE_MS is warned of and waited for still. The main
// thread's encode would read the pixels back from the same GPU the worker waits
// for, and freeze the window for as long (PR #610's saves on the macOS CI
// machine, 2026-12-13: what the worker waits for is the window's frames, the
// same as inMemoryCopy's reads). createImageBitmap does not wait for the GPU, so
// a snapshot that late means the main thread itself was held, and its timer
// would have fired late too. (#413 had given both a 15 s deadline that sent the
// save to the main thread, for saves held on CI; the next such hold logged
// neither deadline's warning.)
//
// A block of the canvas (`rect`, R3's slices: one drawn target cut into panels) is encoded
// as a file of its own: the snapshot is of that block alone, and the main thread's encode
// copies it onto a canvas its size first.

import { testHooks } from "../../../testHooks";
import { GraphicsLost, graphicsMark, throwIfLost } from "../../../graphicsLoss";
import { canvasToBlob, encodeQuality, releaseCanvasImage, scratchCanvas } from "./canvasHelpers";
import { workerPool } from "./workerPool";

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

// An encode that "failed" in a worker (workerPool.js) is given to one once more.
const WORKER_TRIES = 2;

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

// The canvas's color space ("srgb", "display-p3"), where it has a 2D context: the
// worker draws the snapshot on a canvas of the same space, so it is not converted
// (encodeWorker.js). The editor's canvases are sRGB.
function colorSpaceOf(canvas) {
  return canvas.getContext?.("2d")?.getContextAttributes?.()?.colorSpace;
}

// Resolves to the file's bytes; rejects where the worker could not start, could
// not encode it, or failed (the error's `kind`, workerPool.js). One that is slow
// is warned of once, and waited for.
async function encodeInWorker(bitmap, mimeType, quality, colorSpace) {
  const slow = setTimeout(() => {
    console.warn(`[encodeCanvas] the encode worker has not answered in ${ENCODE_DEADLINE_MS} ms; still waiting for it`);
  }, ENCODE_DEADLINE_MS);
  try {
    const { buffer } = await encoders.run({ bitmap, type: mimeType, quality, colorSpace }, [bitmap]);
    return buffer;
  } finally {
    clearTimeout(slow);
  }
}

// A snapshot of the canvas, or of a block of it. One that is slow is warned of
// once, and waited for.
async function snapshotCanvas(canvas, rect) {
  const slow = setTimeout(() => {
    console.warn(`[encodeCanvas] createImageBitmap has not answered in ${ENCODE_DEADLINE_MS} ms; still waiting for it`);
  }, ENCODE_DEADLINE_MS);
  try {
    return await (rect ? createImageBitmap(canvas, rect.left, rect.top, rect.width, rect.height) : createImageBitmap(canvas));
  } finally {
    clearTimeout(slow);
  }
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
// the caller releases it. Rejects with GraphicsLost where the canvas was lost, before or
// meanwhile: it is blank then (graphicsLoss.js). `quality`: 0..1, the editor's where it is not given
// (encodeQuality), as toBlob takes it. `rect`: { left, top, width, height } in
// whole pixels inside the canvas, the block of it the file is of; the whole
// canvas where it is not given. `by`: what it is encoded for, as the tests count them.
export async function encodeCanvas(canvas, mimeType, quality = encodeQuality(mimeType), rect = null, { by = "save" } = {}) {
  const mark = graphicsMark();
  if (canvas.getContext?.("2d")?.isContextLost?.()) throw new GraphicsLost();
  const counted = (path) => testHooks()?.encoded({ by, path, format: formatOf(mimeType) });
  for (let tries = 1; tries <= WORKER_TRIES && canUseWorker(); tries += 1) {
    try {
      const bitmap = await snapshotCanvas(canvas, rect);
      const buffer = await encodeInWorker(bitmap, mimeType, quality, colorSpaceOf(canvas));
      await throwIfLost(mark);
      counted("worker");
      return buffer;
    } catch (error) {
      if (error instanceof GraphicsLost) throw error;
      // "failed": a worker that had worked failed (another takes its place), or its
      // answer could not be read (workerPool.js). Anything else (no worker can start,
      // an `ok: false`, no snapshot) is the main thread's.
      const again = error?.kind === "failed" && tries < WORKER_TRIES;
      console.warn(`[encodeCanvas] ${again ? "the encode worker failed; trying a worker again" : "encoding on the main thread instead"}:`, error?.message || error);
      if (!again) break;
    }
  }
  const blob = await encodeOnMainThread(canvas, mimeType, quality, rect);
  await throwIfLost(mark);
  counted("main");
  return blob.arrayBuffer();
}
