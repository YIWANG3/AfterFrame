import { describe, expect, it } from "vitest";
import { isLargeJpeg } from "../../../shared/largeImages.mjs";
import { ORIENTATIONS, reductionFor } from "./gpuPainter";

describe("which photos are drawn on the GPU", () => {
  it("JPEGs of 20 MP and up that fit a texture", () => {
    expect(isLargeJpeg("/a/b.jpg", 6000, 4000)).toBe(true);
    expect(isLargeJpeg("/a/B.JPEG", 4000, 6000)).toBe(true);
    expect(isLargeJpeg("/a/b.jpg", 5000, 3999)).toBe(false);
    expect(isLargeJpeg("/a/b.jpg", 16385, 4000)).toBe(false);
    expect(isLargeJpeg("/a/b.png", 6000, 4000)).toBe(false);
    expect(isLargeJpeg("/a/b.heic", 6000, 4000)).toBe(false);
    expect(isLargeJpeg(null, 6000, 4000)).toBe(false);
    expect(isLargeJpeg("/a/b.jpg", NaN, NaN)).toBe(false);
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
