// A v1 sticker's picture is one path or data: URL, which is the pixels as drawn,
// tint and all, whatever they were made from. In the document it is what it was
// made from; what was drawn stays beside it as `pixels`, for as long as today's
// renderers draw from that (the way back reads it).

import { HANDWRITING_MATTE } from "../../../../shared/editDocument.mjs";
import { refOfText } from "../../../../shared/editRecipe.mjs";
import { isPersonalLogoRef } from "../render/personalLogos";

export function pictureFromLegacy(layer, blobs) {
  const { stickerPath } = layer;
  const isPixels = typeof stickerPath === "string" && stickerPath.startsWith("data:");
  return pictureOf(layer, isPixels ? { kind: "blob", sha1: blobs.put(stickerPath) } : fileRef(stickerPath));
}

/** A template's. What it has as a data: URL (the app saves none, but the file can be
 *  edited) is in the document with the template, and no blob of it: it stays a URL. */
export function pictureFromTemplate(saved) {
  return pictureOf(saved, fileRef(saved.stickerPath));
}

function pictureOf({ logoRef, handwriting }, pixels) {
  if (handwriting) {
    const { fill, refImagePath, ...made } = handwriting;
    return {
      source: refOfText(made.rawPath),
      pixels,
      matte: { kind: "luminance", ...HANDWRITING_MATTE },
      ...(fill ? { tint: { fill } } : null),
      generation: { kind: "handwriting", ...made, ...(refImagePath === undefined ? null : { refImage: refImagePath }) },
    };
  }
  if (logoRef) return { ...logoPicture(logoRef), pixels };
  return { source: pixels };
}

/** A logo's source and tint. One of the user's comes with the picture a recipe kept of it,
 *  if any: another computer has no logo of that key. */
export function logoPicture({ color, ...ref }) {
  return {
    source: isPersonalLogoRef(ref) ? { kind: "personal-logo", key: ref.id, ...keptOf(ref) } : { kind: "brand-logo", logoRef: ref, bind: "driver" },
    ...(color ? { tint: { color } } : null),
  };
}

const keptOf = ({ asset, tintable }) => ({ ...(asset ? { asset } : null), ...(tintable === undefined ? null : { tintable }) });

/** Is this picture handwriting: drawn of the ink cut out of its source, not of that? */
export const isHandwriting = ({ generation }) => generation?.kind === "handwriting";

/** And back: the logoRef of an image that is one, else null. */
export function logoRefOfPicture({ source, tint }) {
  const color = tint?.color ?? null;
  if (source?.kind === "personal-logo") return { source: "personal", id: source.key, color, ...keptOf(source) };
  return source?.kind === "brand-logo" ? { ...source.logoRef, color } : null;
}

/** And back: the fields of a v1 sticker an image stands for. */
export function pictureToLegacy({ source, pixels = source, tint, generation }, blobs) {
  const picture = { stickerPath: pixels.kind === "blob" ? blobs.get(pixels.sha1) : pixels.path };
  if (generation) {
    const { kind: _kind, refImage, ...made } = generation;
    picture.handwriting = { ...made, ...(refImage === undefined ? null : { refImagePath: refImage }), ...(tint?.fill ? { fill: tint.fill } : null) };
  }
  const logoRef = logoRefOfPicture({ source, tint });
  if (logoRef) picture.logoRef = logoRef;
  return picture;
}

// A picture a recipe kept is an asset, though its name is a hash as a library sticker's
// is. A sticker of the library is kept under its hash (features/sticker/electron/
// stickers.js); any other path is a file. The path stays with it: there is nothing to
// look an id up in yet.
function fileRef(stickerPath) {
  const ref = refOfText(stickerPath);
  if (ref.kind === "asset") return ref;
  const inLibrary = /(?:^|[\\/])([0-9a-f]{40})\.png$/.exec(stickerPath || "");
  return inLibrary ? { kind: "library", id: inLibrary[1], path: stickerPath } : ref;
}
