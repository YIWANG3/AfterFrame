import { fileName, localFileUrl } from "../../../src/utils/format";
import { drawOutlined, outlinePad, outlinePxAt } from "../../../src/components/editor/render/stickerOutline";

/* ─── Bake outline → PNG bytes ───────────────────────────────── */

// The cut-out at its own size with its outline around it (stickerOutline, as a save
// draws it), as a PNG for the sticker library: { bytes, width, height }.
export async function bakeOutline(srcPath, outline) {
  const img = await loadImage(localFileUrl(srcPath));

  // Pad the canvas so the outline isn't clipped at the edges.
  const pad = outlinePad(outline.width);
  const width = img.naturalWidth + pad * 2;
  const height = img.naturalHeight + pad * 2;

  const canvas = newCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  drawOutlined(ctx, img, { x: pad, y: pad }, { px: outline.width, color: outline.color, scratch: newCanvas });

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  return { bytes: await blob.arrayBuffer(), width, height };
}

/** The same, made to fit a square canvas `side` px on screen, at `dpr` pixels a px: the
 *  cut-out panel's preview of what will be saved. */
export function drawOutlinePreview(canvas, image, { width, color, side, dpr = 1 }) {
  const size = Math.max(1, Math.round(side * dpr));
  canvas.width = size;
  canvas.height = size;
  const pad = outlinePad(width);
  const k = Math.min(size / (image.naturalWidth + pad * 2), size / (image.naturalHeight + pad * 2));
  const w = image.naturalWidth * k;
  const h = image.naturalHeight * k;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  drawOutlined(ctx, image, { x: (size - w) / 2, y: (size - h) / 2, width: w, height: h }, {
    px: outlinePxAt(width, w, image.naturalWidth), color, scratch: newCanvas,
  });
}

function newCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`The picture could not be read: ${fileName(src)}`));
    img.src = src;
  });
}
