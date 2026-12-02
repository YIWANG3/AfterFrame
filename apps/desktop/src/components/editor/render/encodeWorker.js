// Encodes a snapshot of a canvas (encodeCanvas.js) off the main thread: one
// message in ({ bitmap, type, quality }), the file's bytes out. The bitmap
// goes onto an OffscreenCanvas without a copy where "bitmaprenderer" exists,
// else it is drawn onto a 2D one; either way the readback from the GPU and the
// encode happen here.

self.onmessage = async (event) => {
  const { bitmap, type, quality, probeUrl } = event.data;
  const probe = (m) => { try { if (probeUrl) fetch(probeUrl + encodeURIComponent(m), { mode: "no-cors" }).catch(() => {}); } catch { /* */ } };
  probe("worker: got the bitmap");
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
    probe(`worker: on the canvas (${renderer ? "bitmaprenderer" : "2d"})`);
    const blob = await canvas.convertToBlob(quality == null ? { type } : { type, quality });
    probe("worker: blob");
    const buffer = await blob.arrayBuffer();
    self.postMessage({ ok: true, buffer, type: blob.type }, [buffer]);
  } catch (error) {
    bitmap.close?.();
    self.postMessage({ ok: false, error: String(error?.message || error) });
  } finally {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
};
