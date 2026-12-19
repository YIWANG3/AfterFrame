// A view plan's px on a target it is stretched over (planOnTarget.js, R5's C4b, audit R5D-9).

import { describe, expect, it } from "vitest";
import { affine } from "../../../../shared/editGeometry.mjs";
import { depthOnTarget, placeOnTarget } from "./planOnTarget";

describe("placeOnTarget", () => {
  it("puts the plan's place on a target the plan is stretched over, the target's corner and all", () => {
    expect(placeOnTarget({ x: 10, y: 20, w: 100, h: 50 }, { w: 200, h: 100 }, { x: 5.5, y: 7, width: 400, height: 300 }))
      .toEqual({ x: 25.5, y: 67, width: 200, height: 150 });
  });
});

describe("depthOnTarget", () => {
  it("puts the depth's matrix and clip, of the plan's px, on the target's, each axis by its own", () => {
    const { matrix, clip } = depthOnTarget({ matrix: affine.translate(10, 20), clip: { x: 30, y: 40, width: 150, height: 100 } }, { w: 300, h: 200 }, 1200, 400);
    expect(affine.apply(matrix, [0, 0])).toEqual([40, 40]);
    expect(affine.apply(matrix, [300, 200])).toEqual([1240, 440]);
    expect(clip).toEqual({ x: 120, y: 80, width: 600, height: 200 });
    expect(depthOnTarget({ matrix: affine.identity() }, { w: 1, h: 1 }, 2, 2).clip).toBe(null);
  });
});
