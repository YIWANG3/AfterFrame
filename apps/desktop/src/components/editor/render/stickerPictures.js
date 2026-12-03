// The pictures of sticker layers, as an HTMLImageElement each: what
// drawLayersOnCanvas draws a sticker with, by the layer's stickerPath.

import { stickerSrc } from "../../../utils/format";
import { isStickerLayer } from "../layerStack";
import { decodeWithin } from "./canvasHelpers";

// Longer than a photo's: the draw decodes a photo itself if it has to, and leaves
// a sticker that has not loaded out of the file.
export const STICKER_DEADLINE_MS = 10_000;

/** A sticker's picture, loading. */
export function loadSticker(path) {
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = stickerSrc(path);
  return img;
}

/** Waits until the stickers among `layers` can be drawn from `pictures` (path →
 *  image), where those that are missing are added. One that can't be read is
 *  left out of what is drawn, as it is on screen. */
export async function loadStickers(layers, pictures) {
  const loading = new Set();
  for (const layer of layers) {
    if (!isStickerLayer(layer) || !layer.stickerPath) continue;
    if (!pictures.has(layer.stickerPath)) pictures.set(layer.stickerPath, loadSticker(layer.stickerPath));
    const picture = pictures.get(layer.stickerPath);
    if (!picture.complete) loading.add(picture);
  }
  await Promise.all([...loading].map((picture) => decodeWithin(picture, "sticker", STICKER_DEADLINE_MS)));
}
