import { describe, expect, it } from "vitest";
import { drawableOnGpu } from "../../../shared/largeImages.mjs";
import { ORIENTATIONS, reductionFor } from "./gpuPainter";

describe("which photos are drawn on the GPU", () => {
  it("every still picture ImageIO reads, of any size, that fits a texture", () => {
    expect(drawableOnGpu("/a/b.jpg", 6000, 4000)).toBe(true);
    expect(drawableOnGpu("/a/B.JPEG", 4000, 6000)).toBe(true);
    expect(drawableOnGpu("/a/b.jpg", 1200, 800)).toBe(true);
    for (const name of ["b.heic", "b.HIF", "b.png", "b.tif", "b.tiff", "b.webp", "b.avif", "b.bmp", "b.jxl"]) {
      expect(drawableOnGpu(`/a/${name}`, 6000, 4000), name).toBe(true);
    }
    // The decoder finds out what the catalog doesn't know.
    expect(drawableOnGpu("/a/b.jpg")).toBe(true);
    expect(drawableOnGpu("/a/b.jpg", NaN, NaN)).toBe(true);
    expect(drawableOnGpu("/a/b.jpg", 16385, 4000)).toBe(false);
  });

  it("not an animation, a Photoshop file, a RAW or a video", () => {
    for (const name of ["b.gif", "b.psd", "b.cr3", "b.arw", "b.dng", "b.mov", "b.mp4", "b"]) {
      expect(drawableOnGpu(`/a/${name}`, 6000, 4000), name).toBe(false);
    }
    expect(drawableOnGpu(null, 6000, 4000)).toBe(false);
  });
});

describe("the reduced copy", () => {
  it("is a power of two smaller and at least 2048 long", () => {
    expect(reductionFor(4100)).toBe(2);
    expect(reductionFor(6000)).toBe(2);
    expect(reductionFor(11272)).toBe(4);
    expect(reductionFor(16384)).toBe(8);
  });
});

describe("EXIF orientation", () => {
  // Where in the stored picture the shown picture's corners are, from the
  // meaning EXIF gives each value: which side row 0 and column 0 are on.
  const corner = (o, u, v) => {
    const [a, b, c, d, x, y] = ORIENTATIONS[o];
    return [a * u + b * v + x, c * u + d * v + y];
  };
  it.each([
    [1, [0, 0], [1, 0]], [2, [1, 0], [0, 0]], [3, [1, 1], [0, 1]], [4, [0, 1], [1, 1]],
    [5, [0, 0], [0, 1]], [6, [0, 1], [0, 0]], [7, [1, 1], [1, 0]], [8, [1, 0], [1, 1]],
  ])("%i", (o, topLeft, topRight) => {
    expect(corner(o, 0, 0)).toEqual(topLeft);
    expect(corner(o, 1, 0)).toEqual(topRight);
  });
});
