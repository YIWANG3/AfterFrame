// Which photos the lightbox draws on the GPU (Mac, Apple silicon) instead of in
// an <img>: the page asks for these, electron/ipc/largeImage.js decodes them.

// Below this an <img> is as quick: a 24 MP JPEG is sharp in 0.2 s there, a
// 95 MP one in 0.7 s, and blurred for as long again at every new zoom.
export const LARGE_IMAGE_MIN_PIXELS = 20_000_000;
// The largest texture of an Apple GPU.
export const LARGE_IMAGE_MAX_EDGE = 16384;

export function isLargeJpeg(filePath, width, height) {
  return /\.jpe?g$/i.test(filePath || "")
    && width * height >= LARGE_IMAGE_MIN_PIXELS
    && Math.max(width, height) <= LARGE_IMAGE_MAX_EDGE;
}
