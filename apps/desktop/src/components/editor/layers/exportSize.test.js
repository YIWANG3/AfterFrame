// The artboard row's size: the one the layout gives with the photo's pixels, also where the
// layout was made without them (nothing but the photo on the artboard).

import { describe, expect, it } from "vitest";
import { geometryFromLegacy } from "../../../../shared/editGeometry.mjs";
import { resolveArtboard } from "../doc/layout";
import { photoDoc } from "../doc/photoDoc";
import { EXIF, envOf } from "../doc/testing/todaysFrame";
import { exportSizeOf } from "./exportSize";

const S1 = { w: 6000, h: 4000 };
const env = envOf(EXIF["Canon R5"]);
const plain = (state = {}, size = {}, scale = null) => {
  const doc = photoDoc({ s1: S1, photo: { geometry: geometryFromLegacy(state) }, size });
  if (scale) doc.artboards[0].export = { scale };
  return doc;
};
// With the photo's pixels, as the layout env gives them, and without.
const sizes = (doc) => [
  exportSizeOf(doc, resolveArtboard(doc, { ...env, renditions: { s1: S1 } }), null),
  exportSizeOf(doc, resolveArtboard(doc, env), S1),
];

describe("the export's size", () => {
  it("is the layout's, worked out the same way where the layout has no pixels", () => {
    const crop = { freeAngle: 4, quarterTurns: 1, normalizedCrop: { x: 0.2, y: 0.2, width: 0.5501, height: 0.5501 } };
    for (const [state, size, scale] of [
      [{}, {}, null],
      [crop, {}, null],
      [{}, { pad: { top: 0.1, right: 0.2, bottom: 0.3, left: 0.4 } }, null],
      [crop, {}, { mode: "factor", k: 0.5 }],
      [{}, {}, { mode: "width", px: 2100 }],
      [crop, { pad: { top: 0.1, right: 0, bottom: 0.1, left: 0 } }, { mode: "long-edge", px: 1800 }],
      [{}, {}, { mode: "native" }],
    ]) {
      const [known, worked] = sizes(plain(state, size, scale));
      expect(known).toMatch(/^\d+ × \d+$/);
      expect(worked).toBe(known);
    }
    expect(sizes(plain())[0]).toBe("6000 × 4000");
  });

  it("is not known without the photo's pixels or a layout", () => {
    const doc = plain();
    expect(exportSizeOf(doc, resolveArtboard(doc, env), null)).toBeNull();
    expect(exportSizeOf(doc, resolveArtboard(doc, env), { w: 0, h: 0 })).toBeNull();
    expect(exportSizeOf(doc, null, S1)).toBeNull();
  });
});
