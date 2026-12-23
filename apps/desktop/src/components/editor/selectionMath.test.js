import { describe, expect, it } from "vitest";

import { boundsOf, boxScale, commonLimit, resizeRatio, snapAngle, snapAxis } from "./selectionMath";

describe("selectionMath", () => {
  it("snaps rotations only inside the threshold", () => {
    expect(snapAngle(2.9)).toBe(0);
    expect(snapAngle(3)).toBe(3);
    expect(snapAngle(88)).toBe(90);
  });

  it("computes symmetric resize ratios", () => {
    expect(resizeRatio({ x: 0, y: 0 }, { x: 3, y: 4 }, { x: 6, y: 8 })).toBe(2);
    expect(resizeRatio({ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 6, y: 8 })).toBe(1);
  });

  it("has the upright box about points", () => {
    expect(boundsOf([[4, 9], [-2, 3], [1, 5]])).toEqual({ x: -2, y: 3, width: 6, height: 6 });
  });

  it("scales a box by how far its corner is taken along its diagonal", () => {
    const [corner, across] = [[30, 40], [0, 0]];
    expect(boxScale([60, 80], corner, across)).toBe(2);
    // Off to a side of it, by where that is nearest to: (40, -30) is square to it.
    expect(boxScale([60 + 40, 80 - 30], corner, across)).toBe(2);
    expect(boxScale(across, corner, across)).toBe(0);
    expect(boxScale([-30, -40], corner, across)).toBe(-1);
    // Any corner, about any point.
    expect(boxScale([70, 10], [90, 10], [100, 10])).toBe(3);
  });

  it("scales several no further than the first of them can be", () => {
    const text = { size: 40, min: 8, max: 2000 };
    const sticker = { size: 0.5, min: 0.02, max: 2 };
    expect([3, 5, 0.3, 0.1, -2].map((k) => commonLimit([text, sticker], k))).toEqual([3, 4, 0.3, 0.2, 0.2]);
    // One past a limit already: no further that way, and the other way as far as the rest.
    expect([1.5, 0.5].map((k) => commonLimit([{ ...sticker, size: 3 }, text], k))).toEqual([1, 0.5]);
    expect([1.5, 0.5].map((k) => commonLimit([{ ...text, size: 5 }], k))).toEqual([1.5, 1]);
    // An agent's of no size says nothing.
    expect(commonLimit([{ size: 0, min: 8, max: 2000 }, sticker], 3)).toBe(3);
  });

  it("selects the nearest alignment candidate", () => {
    expect(snapAxis(50, 10, [39, 80], 3)).toEqual({
      dist: 1,
      center: 49,
      line: 39,
    });
    expect(snapAxis(50, 10, [20], 3)).toBeNull();
  });
});
