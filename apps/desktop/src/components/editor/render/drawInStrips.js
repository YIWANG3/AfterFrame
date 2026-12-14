// A snapshot on the GPU (an ImageBitmap) drawn on a canvas in memory a strip at a time,
// for the kept workers (readPixelsWorker.js, encodeWorker.js; workerPool.js).
//
// Why strips. What a worker reads back from the GPU comes through shared memory the size
// of the read, which its GPU context maps, in this process and in the GPU process. The
// context keeps that memory once the read is done, to reuse, until the context goes, and
// nothing a page can call frees it sooner. A worker ended after each job took its context
// with it; a kept one kept the largest read it had made: after 45 MP saves, the encode
// worker held 174 MB in the renderer and the same 174 MB in the GPU process, for the
// session (memory-infra, 2026-12-13: the renderer's gpu/mapped_memory chunk and the GPU
// process's gpu/transfer_memory buffer, one shared-memory block). Read a strip at a time, a
// context keeps about two strips: a block it has freed is reused once the GPU has passed it.
//
// The pixels are the same: each strip is a crop of the snapshot (createImageBitmap, on the
// GPU, not resampled), drawn at its place, as the whole snapshot was.

/** The most bytes (RGBA) read back from the GPU at a time. */
export const STRIP_BYTES = 8 * 1024 * 1024;

/**
 * Draws `bitmap` at (0, 0) on `ctx` (a canvas in memory, `{ willReadFrequently: true }`), a
 * strip of rows at a time. `bitmap` is left open: the caller closes it.
 */
export async function drawInStrips(ctx, bitmap, stripBytes = STRIP_BYTES) {
  const { width, height } = bitmap;
  const rows = Math.max(1, Math.floor(stripBytes / (width * 4)));
  for (let top = 0; top < height; top += rows) {
    const strip = await createImageBitmap(bitmap, 0, top, width, Math.min(rows, height - top));
    try {
      ctx.drawImage(strip, 0, top);
    } finally {
      strip.close();
    }
  }
}
