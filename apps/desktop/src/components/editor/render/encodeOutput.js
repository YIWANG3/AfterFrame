// A drawn target to the bytes of a file of a format (render plan, encode): JPEG and WebP at
// a quality of 1 to 100, PNG lossless. The page encodes it (encodeCanvas.js); a quality of
// 92 is the 0.92 the editor has always encoded at, to the byte.

import { EXPORT_FORMATS } from "../../../../shared/formats.mjs";
import { encodeCanvas } from "./encodeCanvas";

/**
 * @param {HTMLCanvasElement} canvas  left as it is: the caller releases it
 * @param {object} options
 *   format: "jpeg" | "png" | "webp" (shared/formats.mjs)
 *   quality: 1..100, of JPEG and WebP
 *   mainEncodes: whether the main process encodes the file instead, from lossless
 *     pixels the page hands it; R2's C5 reads it, and until then the page encodes
 * @returns {Promise<ArrayBuffer>}
 */
export function encodeOutput(canvas, { format, quality = 92 }) {
  const { mime } = EXPORT_FORMATS[format];
  return encodeCanvas(canvas, mime, mime === "image/png" ? undefined : quality / 100);
}
