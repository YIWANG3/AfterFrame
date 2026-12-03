import { describe, expect, it } from "vitest";
import { affine, geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { lutThumbFrame, lutThumbGeometryKey } from "./lutThumb";

const source = { width: 2200, height: 1467 };
const crop = { x: 0.1, y: 0.2, width: 0.5, height: 0.4 };

describe("the key of a thumbnail's crop and angle", () => {
  const key = (normalizedCrop, freeAngle = 0) => lutThumbGeometryKey({ normalizedCrop, freeAngle });

  it("is the whole photo's without a crop", () => {
    expect(key(null)).toBe(key({ x: 0, y: 0, width: 1, height: 1 }));
    expect(key(null)).toBe(key({ x: -1e-12, y: 0, width: 0.9999999, height: 1 }));
    expect(lutThumbGeometryKey({})).toBe(key(null));
  });

  it("takes every side of the box and the angle", () => {
    const keys = [
      key(null), key(crop), key(crop, 5), key(crop, -5),
      ...["x", "y", "width", "height"].map((side) => key({ ...crop, [side]: crop[side] + 0.002 })),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("goes by 1e-4: a notch of the wheel over a straightened photo is another one, rounding is not", () => {
    expect(key({ ...crop, width: 0.5 * 1.0019 }, 5)).not.toBe(key(crop, 5));
    expect(key({ ...crop, width: 0.5 + 1e-7 }, 5 + 1e-7)).toBe(key(crop, 5));
  });

  it("is not the turn's or the mirror's", () => {
    expect(lutThumbGeometryKey({ normalizedCrop: crop, quarterTurns: 1, flipX: true })).toBe(key(crop));
  });
});

describe("the picture a thumbnail is made from", () => {
  it("is the whole photo, its long edge 280 px", () => {
    const { width, height, matrix } = lutThumbFrame(source, {});
    expect([width, height]).toEqual([280, 187]);
    expect(affine.quad(matrix, { x: 0, y: 0, w: 2200, h: 1467 }).flat().map((v) => Math.round(v * 1e6) / 1e6))
      .toEqual([0, 0, 280, 0, 280, 187, 0, 187]);
  });

  it("never blows a small crop up", () => {
    expect(lutThumbFrame({ width: 600, height: 400 }, { normalizedCrop: { x: 0, y: 0, width: 0.25, height: 0.5 } }))
      .toMatchObject({ width: 150, height: 200 });
  });

  // The crop's corners, taken back to the photo, are the picture's corners.
  for (const quarterTurns of [0, 1, 2, 3]) {
    for (const flipX of [false, true]) {
      for (const freeAngle of [0, 12.5, -30]) {
        it(`holds the crop and nothing else: ${quarterTurns} turns${flipX ? ", mirrored" : ""}, ${freeAngle}°`, () => {
          const geometry = { quarterTurns, flipX, flipY: false, freeAngle, normalizedCrop: crop };
          const frames = makeFrames(geometryFromLegacy(geometry), { s1: { w: source.width, h: source.height } });
          const { width, height, matrix } = lutThumbFrame(source, geometry);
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
