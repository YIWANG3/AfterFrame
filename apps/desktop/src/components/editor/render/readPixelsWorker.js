// Reads a snapshot of a canvas back from the GPU off the main thread
// (inMemoryCopy.js): one message in ({ id, bitmap }), its RGBA pixels out
// ({ id, ok, buffer }). The worker is kept for the next (workerPool.js), so each
// message gets a canvas of its own, as when a worker read one snapshot, and lets
// go of its memory as soon as the pixels are out. The snapshot is read back a
// strip at a time (drawInStrips.js): read at once, a kept worker's GPU context
// would keep shared memory the size of its largest read for the session.

import { drawInStrips } from "./drawInStrips";

self.onmessage = async (event) => {
  const { id, bitmap } = event.data;
  let canvas = null;
  try {
    canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    await drawInStrips(ctx, bitmap);
    const { buffer } = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    self.postMessage({ id, ok: true, buffer }, [buffer]);
  } catch (error) {
    self.postMessage({ id, ok: false, error: String(error?.message || error) });
  } finally {
    bitmap.close?.();
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
};
