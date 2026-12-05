// The artboard row's size: the one the layout gives with the photo's pixels, also where the
// layout was made without them (nothing but the photo on the artboard).

import { describe, expect, it } from "vitest";
import { geometryFromLegacy } from "../../../../shared/editGeometry.mjs";
import { boardOf } from "../doc/commands";
import { exportPxPerR, exportScaleOf, photoScale, resolveArtboard } from "../doc/layout";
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

  // exportSizeOf as it was before its px to the R moved to doc/layout.js (exportScaleOf).
  function before(doc, layout, s1) {
    if (!layout?.size) return null;
    let pxPerR = layout.pxPerR ?? null;
    if (!pxPerR && s1?.w > 0 && s1?.h > 0) {
      const board = boardOf(doc);
      const driver = board.children.find(({ id }) => id === board.driver);
      if (driver?.geometry) pxPerR = exportPxPerR(board.export.scale, layout.size, photoScale(driver.geometry, s1).pxPerR);
    }
    if (!pxPerR) return null;
    return `${Math.round(layout.size.w * pxPerR)} × ${Math.round(layout.size.h * pxPerR)}`;
  }

  it("is the artboard times the export's px to the R, as it was before that moved to the layout", () => {
    const crop = { freeAngle: -7, quarterTurns: 3, flipX: true, normalizedCrop: { x: 0.1, y: 0.25, width: 0.6203, height: 0.4111 } };
    for (const [state, size, scale] of [
      [{}, {}, null],
      [crop, {}, null],
      [crop, { pad: { top: 0.05, right: 0.1, bottom: 0.2, left: 0 } }, { mode: "factor", k: 0.25 }],
      [{}, { aspect: "4:5" }, { mode: "width", px: 1080 }],
      [crop, {}, { mode: "long-edge", px: 2048 }],
    ]) {
      const doc = plain(state, size, scale);
      for (const [layout, s1] of [[resolveArtboard(doc, { ...env, renditions: { s1: S1 } }), null], [resolveArtboard(doc, env), S1], [resolveArtboard(doc, env), null]]) {
        expect(exportSizeOf(doc, layout, s1)).toBe(before(doc, layout, s1));
        const pxPerR = exportScaleOf(doc, layout, s1);
        if (pxPerR) expect(exportSizeOf(doc, layout, s1)).toBe(`${Math.round(layout.size.w * pxPerR)} × ${Math.round(layout.size.h * pxPerR)}`);
        else expect(exportSizeOf(doc, layout, s1)).toBeNull();
      }
    }
  });

  it("is not known without the photo's pixels or a layout", () => {
    const doc = plain();
    expect(exportSizeOf(doc, resolveArtboard(doc, env), null)).toBeNull();
    expect(exportSizeOf(doc, resolveArtboard(doc, env), { w: 0, h: 0 })).toBeNull();
    expect(exportSizeOf(doc, null, S1)).toBeNull();
  });
});
