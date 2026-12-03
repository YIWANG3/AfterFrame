// Reads a snapshot of a canvas back from the GPU off the main thread
// (inMemoryCopy.js): one message in ({ bitmap }), its RGBA pixels out.

self.onmessage = (event) => {
  const { bitmap } = event.data;
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    const { buffer } = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    self.postMessage({ ok: true, buffer }, [buffer]);
  } catch (error) {
    self.postMessage({ ok: false, error: String(error?.message || error) });
  } finally {
    bitmap.close?.();
  }
};
