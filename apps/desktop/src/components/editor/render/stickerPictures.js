// The pictures of drawn nodes, as an HTMLImageElement each: what
// drawLayersOnCanvas draws a sticker with, by the node's `src`, and what a
// document is laid out with, for its shape (state/frameLoaders.js). A picture can be
// tens of megapixels (a subject cut out of the photo): it is loaded once for both, and
// whoever waits for it while it loads waits for the same decode.

import { stickerSrc } from "../../../utils/format";
import { decodeWithin } from "./canvasHelpers";
import { EditedPicture, readEditedSrc } from "./editedPicture";

// Longer than a photo's: the draw decodes a photo itself if it has to, and leaves
// a sticker that has not loaded out of the file.
export const STICKER_DEADLINE_MS = 10_000;

// The pictures as they were put there, of those that are edited: one for all of its edits.
const originals = new Map(); // path → WeakRef of its image
export function originalAt(path) {
  const held = originals.get(path)?.deref();
  if (held && !(held.complete && !held.naturalWidth)) return held;
  for (const [key, ref] of originals) if (!ref.deref()) originals.delete(key);
  const picture = loadSticker(path);
  originals.set(path, new WeakRef(picture));
  return picture;
}

/** A sticker's picture, loading; an edited one's (editedPicture.js) where that is its path. */
export function loadSticker(path) {
  const edited = readEditedSrc(path);
  if (edited) return new EditedPicture(originalAt(edited.base), edited.look, drawable);
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = stickerSrc(path);
  return img;
}

/** The picture as a file draws it: an edited one is the file's own (EditedPicture.forFile). */
export const asForFile = (picture) => picture?.forFile?.() ?? picture;

// The decode of each picture that is waited for: one for all who wait.
const decodes = new WeakMap();

// Whether a picture can be drawn: once it has loaded, could not be read, or has not come in
// time. Who asks late waits as long as who asked first: a save is not to go without a
// picture because the stage has waited for it for a while. After that it is asked for anew.
async function drawable(picture, options) {
  if (picture.ready) return picture.ready(options);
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
 */
export function createStickerPictures() {
  const pictures = new Map();
  return Object.assign(pictures, {
    async ready(path) {
      const held = pictures.get(path);
      if (!held || (held.complete && !held.naturalWidth)) pictures.set(path, loadSticker(path));
      const picture = pictures.get(path);
      return (await drawable(picture)) ? picture : null;
    },
  });
}

/** Waits until the pictures among `layers` can be drawn from `pictures` (path →
 *  image), where those that are missing are added. One that can't be read is
 *  left out of what is drawn, as it is on screen. `full`: for a file, which has an
 *  edited one's LUT on all its pixels, or is not made: those that are added are its own
 *  (asForFile). */
export async function loadStickers(layers, pictures, { full = false } = {}) {
  const loading = [];
  for (const { type, src } of layers) {
    if (type !== "image" || !src) continue;
    if (!pictures.has(src)) pictures.set(src, full ? asForFile(loadSticker(src)) : loadSticker(src));
    loading.push(drawable(pictures.get(src), { full }));
  }
  await Promise.all(loading);
}
