// One picture of the photo, read from its file for the editor: all of it (`image`, what a
// save is made of), and a copy no longer than PREVIEW_MAX_EDGE (`preview`, what is edited);
// and what the main process says of that file (rendition). Which pictures there are, and for
// how long, is photoPictures.js's.

import api from "../../../api";
import { d4Dims, d4FromExif } from "../../../../shared/editGeometry.mjs";
import { testHooks } from "../../../testHooks";
import { localFileUrl } from "../../../utils/format";
import { whenOverwritten } from "../../../utils/replacedFiles";
import { PREVIEW_MAX_EDGE, buildPreviewSource, getSourceDimensions } from "../render/canvasHelpers";

/** What is thrown for a picture nobody wants any more. */
export class NotWanted extends Error {}

async function decoded(url) {
  const image = new Image();
  // CORS-mode load, like the sticker/depth caches: a no-cors media://
  // image taints every canvas it's drawn into on Chromium ≥ Electron 43,
  // which silently breaks the frame/pad compose save (toDataURL throws).
  image.crossOrigin = "anonymous";
  image.decoding = "async";
  image.src = url;
  if (testHooks()?.takeDecodeFailure()) throw new Error("failNextDecode");
  await image.decode();
  return image;
}

// Where Image.decode() failed, likely as it is too large for a full decode: by
// createImageBitmap, which can decode and resize in one pass.
async function decodedSmaller(url, checkWanted) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const blob = await response.blob();

  let bitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    // Full-size bitmap also fails — force a capped decode
    bitmap = await createImageBitmap(blob, {
      resizeWidth: PREVIEW_MAX_EDGE,
      resizeQuality: "high",
    });
  }

  // Downscale if still larger than preview max
  const maxEdge = Math.max(bitmap.width, bitmap.height);
  if (maxEdge > PREVIEW_MAX_EDGE) {
    const scale = PREVIEW_MAX_EDGE / maxEdge;
    const small = await createImageBitmap(blob, {
      resizeWidth: Math.round(bitmap.width * scale),
      resizeHeight: Math.round(bitmap.height * scale),
      resizeQuality: "high",
    });
    bitmap.close();
    bitmap = small;
  }

  try {
    checkWanted();
    // Transfer bitmap → canvas (canvas is a valid CanvasImageSource everywhere)
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.naturalWidth = bitmap.width;
    canvas.naturalHeight = bitmap.height;
    // Not the photo's own size: what saves from this picture must not
    // pass it off as the full photo (useSplitExport).
    canvas.downsampled = true;
    canvas.getContext("2d").drawImage(bitmap, 0, 0);
    return canvas;
  } finally {
    bitmap.close();
  }
}

/**
 * @param {string} path
 * @param {object} options
 *   isWanted(): false once nobody waits for it any more; it goes on no further then, and
 *     throws NotWanted
 *   copyOf(path): { path, version } of a copy of the file as the editor knows it, where the
 *     file has been written over since (useHeldOriginal): its pixels are that one's. Else null
 * @returns {Promise<{ path, image, preview, size, version, downsampled }>}
 *   size: { w, h } of `image`, upright; version: of the file it was read from, null where
 *   that can't be told; downsampled: `image` is smaller than the file's picture, and is the
 *   preview too. Rejects where it can't be read, with `isGone` on the error where there is no
 *   such file
 */
export async function loadPicture(path, { isWanted, copyOf = () => null }) {
  const checkWanted = () => { if (!isWanted()) throw new NotWanted(path); };
  // Which version of the file the picture is of, for an overwrite to go by: asked for
  // first, so that a file written from here on is another. The version is in the URL, or
  // Chromium answers with the picture it loaded of an earlier one.
  await whenOverwritten(path);
  const copy = copyOf(path);
  const tells = api.has("fileVersion");
  const version = copy ? copy.version : tells ? await api.fileVersion(path).catch(() => undefined) : undefined;
  checkWanted();
  const url = localFileUrl(copy?.path ?? path, version ?? null);
  try {
    const image = await decoded(url).catch(() => decodedSmaller(url, checkWanted));
    checkWanted();
    const { width, height } = getSourceDimensions(image);
    const downsampled = !!image.downsampled;
    return { path, image, preview: downsampled ? image : buildPreviewSource(image), size: { w: width, h: height }, version: version ?? null, downsampled };
  } catch (error) {
    if (error && typeof error === "object") error.isGone = version === null;
    throw error;
  }
}

/** What workspace:rendition-info answered (electron/ipc/renditionInfo.js), as the renderer
 *  uses it: { renditionKey, s1 }, a key that changes with the picture's pixels, for what is
 *  worked out from them, and its upright size, null when that is not known. Of a picture it
 *  could not describe (the web build, a file that is gone) the path has to do. */
export function renditionOf(info, path) {
  if (!info?.renditionKey) return { renditionKey: `path:${path}`, s1: null };
  const { renditionKey, orientation, W0, H0 } = info;
  return { renditionKey, s1: W0 > 0 && H0 > 0 ? d4Dims(d4FromExif(orientation), W0, H0) : null };
}

/** `path`'s, or that of the copy its pixels are read from (loadPicture), which is the same of
 *  what was worked out from them. */
export async function askRendition(path, { copyOf = () => null } = {}) {
  const info = api.has("renditionInfo") ? await api.renditionInfo({ path: copyOf(path)?.path ?? path }).catch(() => null) : null;
  return renditionOf(info, path);
}
