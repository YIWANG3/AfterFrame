// A v1 sticker's picture is one path or data: URL, which is the pixels as drawn,
// tint and all, whatever they were made from. In the document it is what it was
// made from; what was drawn stays beside it as `pixels`, for as long as today's
// renderers draw from that (the way back reads it).

import { isPersonalLogoRef } from "../render/personalLogos";

// What matteHandwriting (render/handwritingMatte.js) has always been called with.
const HANDWRITING_MATTE = { kind: "luminance", noiseCut: 18, gain: 1.1, alphaFloor: 8 };

export function pictureFromLegacy({ stickerPath, logoRef, handwriting }, blobs) {
  const pixels = pixelsRef(stickerPath, blobs);
  if (handwriting) {
    const { fill, refImagePath, ...made } = handwriting;
    return {
      source: { kind: "file", path: made.rawPath },
      pixels,
      matte: { ...HANDWRITING_MATTE },
      ...(fill ? { tint: { fill } } : null),
      generation: { kind: "handwriting", ...made, ...(refImagePath === undefined ? null : { refImage: refImagePath }) },
    };
  }
  if (logoRef) return { ...logoPicture(logoRef), pixels };
  return { source: pixels };
}

/** A logo's source and tint. */
export function logoPicture({ color, ...ref }) {
  return {
    source: isPersonalLogoRef(ref) ? { kind: "personal-logo", key: ref.id } : { kind: "brand-logo", logoRef: ref, bind: "driver" },
    ...(color ? { tint: { color } } : null),
  };
}

/** And back: the logoRef of an image that is one, else null. */
export function logoRefOfPicture({ source, tint }) {
  const color = tint?.color ?? null;
  if (source?.kind === "personal-logo") return { source: "personal", id: source.key, color };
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

// A sticker of the library is kept under its hash (features/sticker/electron/
// stickers.js); any other path is a file. The path stays with it: there is
// nothing to look an id up in yet.
function pixelsRef(stickerPath, blobs) {
  if (typeof stickerPath === "string" && stickerPath.startsWith("data:")) return { kind: "blob", sha1: blobs.put(stickerPath) };
  const inLibrary = /(?:^|[\\/])([0-9a-f]{40})\.png$/.exec(stickerPath || "");
  return inLibrary ? { kind: "library", id: inLibrary[1], path: stickerPath } : { kind: "file", path: stickerPath };
}
