// Encodes a snapshot of a canvas (encodeCanvas.js) off the main thread: one
// message in ({ id, bitmap, type, quality }), the file's bytes out ({ id, ok,
// buffer, type }). The bitmap goes onto an OffscreenCanvas without a copy where
// "bitmaprenderer" exists, else it is drawn onto a 2D one; either way the
// readback from the GPU and the encode happen here. The worker is kept for the
// next (workerPool.js), so each message gets a canvas of its own, as when a
// worker encoded one snapshot, let go of once the bytes are out.

self.onmessage = async (event) => {
  const { id, bitmap, type, quality } = event.data;
  let canvas = null;
  try {
    canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const renderer = canvas.getContext("bitmaprenderer");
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
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
};
