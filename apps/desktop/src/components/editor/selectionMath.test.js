import { describe, expect, it } from "vitest";

import { boundsOf, boxDrag, boxScale, commonLimit, endDrag, resizeRatio, snapAngle, snapAxis } from "./selectionMath";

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

const near = (by) => Object.fromEntries(Object.entries(by).map(([key, v]) => [key, expect.closeTo(v, 9)]));

describe("a handle of a box taken along (boxDrag)", () => {
  const box = { w: 100, h: 50 };

  it("a corner has both sides go, freely, the one across from it staying", () => {
    expect(boxDrag(box, [1, 1], [20, 10])).toEqual(near({ kw: 1.2, kh: 1.2, dx: 10, dy: 5 }));
    expect(boxDrag(box, [1, 1], [50, -10])).toEqual(near({ kw: 1.5, kh: 0.8, dx: 25, dy: -5 }));
    expect(boxDrag(box, [-1, -1], [-50, 10])).toEqual(near({ kw: 1.5, kh: 0.8, dx: -25, dy: 5 }));
  });

  it("the middle of a side has that one go", () => {
    expect(boxDrag(box, [1, 0], [50, 99])).toEqual(near({ kw: 1.5, kh: 1, dx: 25, dy: 0 }));
    expect(boxDrag(box, [0, -1], [99, -25])).toEqual(near({ kw: 1, kh: 1.5, dx: 0, dy: -12.5 }));
  });

  it("goes by the box's own axes where it is turned", () => {
    // A quarter turn: its right side is the bottom one.
    expect(boxDrag({ ...box, rotation: 90 }, [1, 0], [99, 50])).toEqual(near({ kw: 1.5, kh: 1, dx: 0, dy: 25 }));
  });

  it("keeps its shape where that is asked for, by either", () => {
    const corner = boxDrag(box, [1, 1], [100, 50], { keepsShape: true });
    expect(corner).toEqual(near({ kw: 2, kh: 2, dx: 50, dy: 25 }));
    expect(boxDrag(box, [1, 0], [50, 0], { keepsShape: true })).toEqual(near({ kw: 1.5, kh: 1.5, dx: 25, dy: 0 }));
  });

  it("goes both ways about its middle, which stays", () => {
    expect(boxDrag(box, [1, 1], [10, 5], { aboutMiddle: true })).toEqual(near({ kw: 1.2, kh: 1.2, dx: 0, dy: 0 }));
  });

  it("is never less than the least there is, nor turned inside out", () => {
    const { kw, kh } = boxDrag(box, [1, 1], [-500, -500], { least: 5 });
    expect([kw * 100, kh * 50]).toEqual([5, 5]);
    const kept = boxDrag(box, [1, 1], [-500, -500], { least: 5, keepsShape: true });
    expect([kept.kw * 100, kept.kh * 50]).toEqual([expect.closeTo(10, 9), expect.closeTo(5, 9)]);
    // One that is less already is not made larger by it.
    expect(boxDrag({ w: 2, h: 50 }, [1, 0], [-1, 0], { least: 5 }).kw).toBe(1);
  });
});

describe("an end of a line taken along (endDrag)", () => {
  const line = { w: 100 };

  it("has the line go from the other end to where it is", () => {
    expect(endDrag(line, 1, [50, 0])).toEqual(near({ kw: 1.5, turn: 0, dx: 25, dy: 0 }));
    // Its end 100 to the right and 100 down of the one that stays.
    expect(endDrag(line, 1, [0, 100])).toEqual(near({ kw: Math.SQRT2, turn: 45, dx: 0, dy: 50 }));
    expect(endDrag(line, -1, [0, 100])).toEqual(near({ kw: Math.SQRT2, turn: -45, dx: 0, dy: 50 }));
  });

  it("turns it the shorter way round, from what it is turned by", () => {
    expect(endDrag({ w: 100, rotation: 170 }, 1, [0, -2 * 100 * Math.sin((170 * Math.PI) / 180)]).turn).toBeCloseTo(20, 9);
  });

  it("lies at a whole 45° where that is asked for, as long as it reaches along that", () => {
    const { kw, turn } = endDrag(line, 1, [0, 90], { snaps: true });
    expect([kw * 100, turn]).toEqual([expect.closeTo(190 * Math.SQRT1_2, 9), 45]);
    expect(endDrag(line, 1, [0, 30], { snaps: true })).toEqual(near({ kw: 1, turn: 0, dx: 0, dy: 0 }));
  });

  it("is held level within a degree", () => {
    expect(endDrag(line, 1, [0, 1]).turn).toBe(0);
    expect(endDrag(line, 1, [0, 3]).turn).toBeGreaterThan(1);
  });

  it("is never less than the least there is", () => {
    expect(endDrag(line, 1, [-100, 0], { least: 4 }).kw).toBeCloseTo(0.04, 9);
  });
});
