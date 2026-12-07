// The photo of a thumbnail: the plain preview, a few times smaller than it is. The
// Frame tool's template thumbnails (state/useFrameTool.js) and the photo's row in the
// layers panel (layers/PhotoThumb.jsx) start from it. It is drawn from a canvas on the
// GPU onto one of its own, and read back in a worker (inMemoryCopy): a smaller canvas
// is drawn from that copy in memory, never from the GPU on the main thread.

export const THUMB_WIDTH = 260;

export function thumbPhoto(content) {
  const canvas = document.createElement("canvas");
  canvas.width = THUMB_WIDTH;
  canvas.height = Math.max(1, Math.round((content.height * THUMB_WIDTH) / content.width));
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(content, 0, 0, canvas.width, canvas.height);
  return canvas;
}
