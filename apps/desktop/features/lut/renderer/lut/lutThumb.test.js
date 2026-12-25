import { describe, expect, it } from "vitest";
import { affine, makeFrames } from "../../../../shared/editGeometry.mjs";
import { UPRIGHT } from "../../../../src/components/editor/doc/photoDoc";
import { cropOfBox } from "../../../../src/testing/cropOfBox";
import { lutThumbKey, lutThumbPlan } from "./lutThumb";

const source = { width: 2200, height: 1467 };
const crop = { x: 0.1, y: 0.2, width: 0.5, height: 0.4 };
const cropped = (box, more) => ({ ...UPRIGHT, crop: cropOfBox(box), ...more });

describe("what a thumbnail's picture is", () => {
  const key = (box, angle = 0, more = {}, of = source) => lutThumbKey(of, cropped(box, { angle, ...more }));
  const whole = lutThumbKey(source, UPRIGHT);

  it("is the whole photo's without a crop", () => {
    expect(whole).toBe(key({ x: 0, y: 0, width: 1, height: 1 }));
    expect(whole).toBe(key({ x: -1e-12, y: 0, width: 0.9999999999, height: 1 }));
  });

  it("goes by every side of the box, the angle, a turn, a mirror and the picture", () => {
    const keys = [
      whole, key(crop), key(crop, 5), key(crop, -5),
      ...["x", "y", "width", "height"].map((side) => key({ ...crop, [side]: crop[side] + 0.002 })),
      key(crop, 0, { orient: { q: 1, flop: false } }), key(crop, 0, { orient: { q: 0, flop: true } }), key(crop, 0, {}, { width: 2200, height: 1467 }),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("is not another for a rounding error", () => {
    expect(key({ ...crop, width: 0.5 * 1.0019 }, 5)).not.toBe(key(crop, 5));
    expect(key({ ...crop, width: 0.5 + 1e-9 }, 5 + 1e-9)).toBe(key(crop, 5));
  });
});

describe("the picture a thumbnail is made from", () => {
  const of = (plan) => ({ width: plan.size.w, height: plan.size.h, matrix: plan.ops[0].source.matrix });

  it("is the photo's layer before its LUT, of the preview's own pixels, not graded", () => {
    const plan = lutThumbPlan(source, cropped(crop));
    expect(plan.target).toMatchObject({ kind: "layer", stage: "before-lut", maxEdge: 280 });
    expect(plan.ops).toHaveLength(1);
    expect(plan.ops[0].adjust).toEqual([]);
  });

  it("is the whole photo, its long edge 280 px", () => {
    const { width, height, matrix } = of(lutThumbPlan(source, UPRIGHT));
    expect([width, height]).toEqual([280, 187]);
    expect(affine.quad(matrix, { x: 0, y: 0, w: 2200, h: 1467 }).flat().map((v) => Math.round(v * 1e6) / 1e6 + 0))
      .toEqual([0, 0, 280, 0, 280, 187, 0, 187]);
  });

  it("never blows a small crop up", () => {
    expect(of(lutThumbPlan({ width: 600, height: 400 }, cropped({ x: 0, y: 0, width: 0.25, height: 0.5 }))))
      .toMatchObject({ width: 150, height: 200 });
  });

  // The crop's corners, taken back to the photo, are the picture's corners.
  for (const q of [0, 1, 2, 3]) {
    for (const flop of [false, true]) {
      for (const angle of [0, 12.5, -30]) {
        it(`holds the crop and nothing else: ${q} turns${flop ? ", mirrored" : ""}, ${angle}°`, () => {
          const geometry = cropped(crop, { orient: { q, flop }, angle });
          const frames = makeFrames(geometry, { s1: { w: source.width, h: source.height } });
          const { width, height, matrix } = of(lutThumbPlan(source, geometry));
          expect(Math.max(width, height)).toBe(280);
          expect(width / height).toBeCloseTo(frames.s3.w / frames.s3.h, 1);
          const corners = affine.quad(frames.M("S3", "S1"), { x: 0, y: 0, w: frames.s3.w, h: frames.s3.h });
          const landed = corners.map((corner) => affine.apply(matrix, corner));
          [[0, 0], [width, 0], [width, height], [0, height]].forEach(([x, y], i) => {
            expect(landed[i][0]).toBeCloseTo(x, 6);
            expect(landed[i][1]).toBeCloseTo(y, 6);
          });
        });
      }
    }
  }
});
