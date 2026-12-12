// Decodes a block of a photo's file (blockDecode.js) off the main thread: one message in
// ({ blob, box, size, bake }: the file, the box to crop as createImageBitmap takes it, the
// px to make of it, whether to draw it again), the bitmap out, transferred.
//
// A bitmap of a file with an EXIF orientation other than 1 is drawn on a canvas here first:
// Chromium keeps the turn apart from its pixels and a bitmaprenderer canvas (canvasOfBitmap)
// shows one of a file turned a quarter (5 to 8) stretched (Electron 43: 448 × 512 of
// 448 × 448, r4/c5 probe). Drawn, it is the picture as the turn says; a few ms of this
// thread for a block.

self.onmessage = async (event) => {
  const { blob, box, size, bake } = event.data;
  try {
    let bitmap = await createImageBitmap(blob, box.x, box.y, box.w, box.h, {
      imageOrientation: "from-image", resizeWidth: size.w, resizeHeight: size.h, resizeQuality: "high",
    });
    if (bake) {
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      canvas.getContext("2d").drawImage(bitmap, 0, 0);
      bitmap.close();
      bitmap = canvas.transferToImageBitmap();
    }
    self.postMessage({ ok: true, bitmap }, [bitmap]);
  } catch (error) {
    self.postMessage({ ok: false, error: String(error?.message || error) });
  }
};
