// A drawn target to the bytes of a file of a format (render plan, encode): JPEG and WebP at
// a quality of 1 to 100, PNG lossless. The page encodes it (encodeCanvas.js), which takes
// it as 0 to 1: DEFAULT_QUALITY / 100 is the 0.92 the editor has always encoded at.
//
// A WebP the main process writes (the desktop's saveImage and Overwrite) it encodes itself,
// from lossless pixels: the page hands it a PNG, and the file is one lossy generation, not
// the page's WebP encoded again. But for a large one: the PNG is copied to the main process
// on the page's thread (a structured clone), which held it 98 ms for a 45 MP save, of a PNG
// of 83 to 116 MB, where nothing held it before (R2's M3; none at 24 MP). Past
// MAIN_ENCODES_MAX_PIXELS the page's worker encodes the WebP, as it did before, and the main
// process encodes that again. A JPEG it writes as the page encoded it, its metadata spliced
// in (electron/imageMetadata.js), so the page encodes that one. The web build's download is
// the page's bytes as they are: there the page encodes the WebP.
//
// A block of the target (`rect`, R3's slices) is a file of its own: the WebP's limit is
// of the block's pixels, which is what is copied.

import { EXPORT_FORMATS } from "../../../../shared/formats.mjs";
import { DEFAULT_QUALITY } from "../../../../shared/saveQuality.mjs";
import { encodeCanvas } from "./encodeCanvas";

/** The most pixels of a WebP the page hands the main process as a PNG. */
export const MAIN_ENCODES_MAX_PIXELS = 24e6;

/**
 * @param {HTMLCanvasElement} canvas  left as it is: the caller releases it
 * @param {object} options
 *   format: "jpeg" | "png" | "webp" (shared/formats.mjs)
 *   quality: 1..100, of JPEG and WebP
 *   mainEncodes: whether the main process encodes what it is handed to the file's format
 *     (the desktop): a WebP of up to MAIN_ENCODES_MAX_PIXELS is handed to it as a PNG then
 *   rect: { left, top, width, height }, the block of the canvas the file is of (whole
 *     pixels inside it); the whole canvas where it is not given
 * @returns {Promise<ArrayBuffer>}
 */
export function encodeOutput(canvas, { format, quality = DEFAULT_QUALITY, mainEncodes = false, rect = null }) {
  const { mime } = EXPORT_FORMATS[format];
  const block = rect ? [rect] : [];
  const pixels = rect ? rect.width * rect.height : canvas.width * canvas.height;
  if (mainEncodes && format === "webp" && pixels <= MAIN_ENCODES_MAX_PIXELS) {
    return encodeCanvas(canvas, EXPORT_FORMATS.png.mime, undefined, ...block);
  }
  return encodeCanvas(canvas, mime, mime === "image/png" ? undefined : quality / 100, ...block);
}
