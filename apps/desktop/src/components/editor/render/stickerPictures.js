// The pictures of sticker layers, as an HTMLImageElement each: what
// drawLayersOnCanvas draws a sticker with, by the layer's stickerPath, and what a
// document is laid out with, for its shape (state/frameLoaders.js). A picture can be
// tens of megapixels (a subject cut out of the photo): it is loaded once for both, and
// whoever waits for it while it loads waits for the same decode.

import { stickerSrc } from "../../../utils/format";
import { filesReplaced } from "../../../utils/replacedFiles";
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

// The decode of each picture that is waited for: one for all who wait.
const decodes = new WeakMap();

// Whether a picture can be drawn: once it has loaded, could not be read, or has not come in
// time. Who asks late waits as long as who asked first: a save is not to go without a
// picture because the stage has waited for it for a while. After that it is asked for anew.
async function drawable(picture) {
  if (picture.complete) return picture.naturalWidth > 0;
  if (!decodes.has(picture)) decodes.set(picture, picture.decode());
  const decode = decodes.get(picture);
  const came = await decodeWithin({ decode: () => decode }, "sticker", STICKER_DEADLINE_MS);
  decodes.delete(picture);
  return came;
}

/**
 * The pictures of an edit's stickers, loading or loaded: a Map, path → image, that has
 *   ready(path) → Promise of the image once it can be drawn, loaded where it was not; null
 *     where it can't be read, or does not come in time. One that could not be read before
 *     is loaded anew: its file may be there by now
 *   fresh(path) → the same, of the file as it is now: one that was loaded before is read
 *     again, unless a layer shows it. It stays the image it is, so that whoever else has it
 *     (the layout, a copy of this map) has the file as it is now too; what was drawn of it is
 *     theirs to draw again
 * @param {object} options
 *   isShown(path): whether a layer shows it
 */
export function createStickerPictures({ isShown = () => false } = {}) {
  const pictures = new Map();
  return Object.assign(pictures, {
    async ready(path) {
      const held = pictures.get(path);
      if (!held || (held.complete && !held.naturalWidth)) pictures.set(path, loadSticker(path));
      const picture = pictures.get(path);
      return (await drawable(picture)) ? picture : null;
    },
    fresh(path) {
      const held = pictures.get(path);
      if (held?.complete && !isShown(path)) {
        filesReplaced([path]); // by the URL it had, Chromium gives the picture it had
        held.src = stickerSrc(path);
        decodes.delete(held); // one that was still going on is of the file as it was
      }
      return pictures.ready(path);
    },
  });
}

/** Waits until the stickers among `layers` can be drawn from `pictures` (path →
 *  image), where those that are missing are added. One that can't be read is
 *  left out of what is drawn, as it is on screen. */
export async function loadStickers(layers, pictures) {
  const loading = [];
  for (const layer of layers) {
    if (!isStickerLayer(layer) || !layer.stickerPath) continue;
    if (!pictures.has(layer.stickerPath)) pictures.set(layer.stickerPath, loadSticker(layer.stickerPath));
    loading.push(drawable(pictures.get(layer.stickerPath)));
  }
  await Promise.all(loading);
}
