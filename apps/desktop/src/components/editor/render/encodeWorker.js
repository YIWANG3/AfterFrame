// Encodes a snapshot of a canvas (encodeCanvas.js) off the main thread: one
// message in ({ id, bitmap, type, quality, colorSpace }), the file's bytes out
// ({ id, ok, buffer, type }). The snapshot is drawn on an OffscreenCanvas in
// memory, of the canvas's color space so that nothing is converted, read back
// from the GPU a strip at a time (drawInStrips.js), and that canvas is encoded;
// the readback and the encode happen here. The worker is kept for the next
// (workerPool.js), so each message gets a canvas of its own, as when a worker
// encoded one snapshot, and the canvas lets go of its pixels once the bytes are
// out.
//
// Not the snapshot on a "bitmaprenderer" canvas, encoded as it is, as before:
// encoding that reads the whole snapshot back at once, and the worker's GPU
// context keeps shared memory that size, in this process and in the GPU
// process, for as long as the worker lives (drawInStrips.js says why): 174 MB in
// each after a 45 MP save. The bytes are the same either way (compared for
// JPEG, PNG and WebP, with and without alpha, of blocks, and of a Display P3
// canvas, which the editor doesn't make).

import { drawInStrips } from "./drawInStrips";

self.onmessage = async (event) => {
  const { id, bitmap, type, quality, colorSpace } = event.data;
  let canvas = null;
  try {
    canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d", colorSpace ? { willReadFrequently: true, colorSpace } : { willReadFrequently: true });
    await drawInStrips(ctx, bitmap);
    bitmap.close();
    const blob = await canvas.convertToBlob(quality == null ? { type } : { type, quality });
    const buffer = await blob.arrayBuffer();
    self.postMessage({ id, ok: true, buffer, type: blob.type }, [buffer]);
  } catch (error) {
    bitmap.close?.();
    self.postMessage({ id, ok: false, error: String(error?.message || error) });
  } finally {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
};
