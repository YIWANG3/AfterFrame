// Encodes a snapshot of a canvas (encodeCanvas.js) off the main thread: one
// message in ({ id, bitmap, type, quality }), the file's bytes out ({ id, ok,
// buffer, type }). The bitmap goes onto an OffscreenCanvas without a copy where
// "bitmaprenderer" exists, else it is drawn onto a 2D one; either way the
// readback from the GPU and the encode happen here. The worker is kept for the
// next (workerPool.js), so each message gets a canvas of its own, as when a
// worker encoded one snapshot.
//
// Once the bytes are out the canvas lets go of the snapshot. Zeroing a
// "bitmaprenderer" canvas does not: the context holds the bitmap it was given
// until it is given another, so it is given none (transferFromImageBitmap(null)).
// Without that a kept worker held its last snapshot until the next encode: after
// 45 MP saves, about one full-size copy (182 MB) more in the GPU process, and its
// readback in the renderer, still there 35 s after the editor closed.

self.onmessage = async (event) => {
  const { id, bitmap, type, quality } = event.data;
  let canvas = null;
  let renderer = null;
  try {
    canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    renderer = canvas.getContext("bitmaprenderer");
    if (renderer) {
      renderer.transferFromImageBitmap(bitmap);
    } else {
      canvas.getContext("2d").drawImage(bitmap, 0, 0);
      bitmap.close();
    }
    const blob = await canvas.convertToBlob(quality == null ? { type } : { type, quality });
    const buffer = await blob.arrayBuffer();
    self.postMessage({ id, ok: true, buffer, type: blob.type }, [buffer]);
  } catch (error) {
    bitmap.close?.();
    self.postMessage({ id, ok: false, error: String(error?.message || error) });
  } finally {
    try {
      renderer?.transferFromImageBitmap(null);
    } catch {
      // It held none.
    }
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
};
