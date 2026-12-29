// Which photos the lightbox draws on the GPU (Mac, Apple silicon) instead of in
// an <img>: the page asks for these, electron/ipc/largeImage.js decodes them,
// and what the decoder turns down (native/large-image.swift: an animation,
// transparency, CMYK, HDR where it can't be shown) is the <img> after all.

import { familyOf } from "./formats.mjs";

// The largest texture of an Apple GPU.
export const LARGE_IMAGE_MAX_EDGE = 16384;

// What ImageIO reads as one still picture. Not GIF, which an <img> animates;
// not PSD, which may have no picture of its own to read.
const FAMILIES = new Set(["jpeg", "heif", "png", "tiff", "webp", "avif", "bmp", "jxl"]);

// width and height as the catalog has them; 0 where it doesn't know, for the
// decoder to find out.
export function drawableOnGpu(filePath, width = 0, height = 0) {
  return FAMILIES.has(familyOf(filePath))
    && Math.max(Number(width) || 0, Number(height) || 0) <= LARGE_IMAGE_MAX_EDGE;
}
