import { describe, expect, it } from "vitest";
import { geometryFromLegacy } from "../../../../shared/editGeometry.mjs";
import { contentKey0 } from "./contentKeys";

const CROP = { x: 0.1, y: 0.2, width: 0.5, height: 0.4 };
const S1 = { w: 2200, h: 1467 };
const key = (legacy = {}, { rendition = "preview|1", s1 = S1 } = {}) => contentKey0({
  geometry: geometryFromLegacy({ quarterTurns: 0, flipX: false, flipY: false, freeAngle: 0, normalizedCrop: CROP, ...legacy }), rendition, s1,
});

describe("contentKey0", () => {
  it("is the same for the same picture, and for a crop or an angle off by a rounding error", () => {
    expect(key()).toBe(key());
    expect(key({ normalizedCrop: { ...CROP, x: CROP.x + 1e-9, width: CROP.width - 1e-12 }, freeAngle: 1e-10 })).toBe(key());
  });

  it("is another for whatever changes the pixels: the crop, the angle, a turn, a mirror, the picture, its size", () => {
    const keys = [
      key(),
      ...["x", "y", "width", "height"].map((side) => key({ normalizedCrop: { ...CROP, [side]: CROP[side] + 0.002 } })),
      key({ freeAngle: 5 }), key({ freeAngle: -5 }),
      key({ quarterTurns: 1 }), key({ flipX: true }), key({ flipY: true }),
      key({}, { rendition: "preview|2" }), key({}, { s1: { w: 2200, h: 1466 } }),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("of no crop is the whole photo's", () => {
    expect(key({ normalizedCrop: null })).toBe(key({ normalizedCrop: { x: 0, y: 0, width: 1, height: 1 } }));
  });
});
