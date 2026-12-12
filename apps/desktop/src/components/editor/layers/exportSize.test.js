// The artboard row's size: the file's, the render plan's whole pixels (render/renderPlan.js,
// latticeOf) of the photo's pixels; without them, the artboard in R times the export's px
// to the R, as the layout gives it.

import { describe, expect, it } from "vitest";
import { geometryFromLegacy } from "../../../../shared/editGeometry.mjs";
import { exportScaleOf, resolveArtboard } from "../doc/layout";
import { applyTemplate } from "../doc/frameCommands";
import { componentFromBuiltin } from "../doc/components";
import { photoDoc } from "../doc/photoDoc";
import { EXIF, envOf } from "../doc/testing/todaysFrame";
import { fitFactor } from "../render/canvasLimit";
import { exportPixelsOf, imageOf, planDocument } from "../render/renderPlan";
import { exportLimitOf, exportSizeOf } from "./exportSize";

const S1 = { w: 6000, h: 4000 };
const env = envOf(EXIF["Canon R5"]);
const plain = (state = {}, size = {}, scale = null, s1 = S1) => {
  const doc = photoDoc({ s1, photo: { geometry: geometryFromLegacy(state) }, size });
  if (scale) doc.artboards[0].export = { scale };
  return doc;
};
const withPixels = (doc, s1 = S1) => resolveArtboard(doc, { ...env, renditions: { s1 } });
// The size of the file a plan of it saves.
const savedOf = (doc, s1 = S1) => {
  const { size } = planDocument(doc, withPixels(doc, s1), { kind: "export" }, { sources: { s1: { ...s1, downsampled: false } } });
  return `${size.w} × ${size.h}`;
};
const rounded = (doc, layout, s1) => {
  const pxPerR = exportScaleOf(doc, layout, s1);
  return pxPerR ? `${Math.round(layout.size.w * pxPerR)} × ${Math.round(layout.size.h * pxPerR)}` : null;
};

const CROP = { freeAngle: 4, quarterTurns: 1, normalizedCrop: { x: 0.2, y: 0.2, width: 0.5501, height: 0.5501 } };
const TURNED = { freeAngle: -7, quarterTurns: 3, flipX: true, normalizedCrop: { x: 0.1, y: 0.25, width: 0.6203, height: 0.4111 } };
const CASES = [
  [{}, {}, null],
  [CROP, {}, null],
  [{}, { pad: { top: 0.1, right: 0.2, bottom: 0.3, left: 0.4 } }, null],
  [CROP, {}, { mode: "factor", k: 0.5 }],
  [{}, {}, { mode: "width", px: 2100 }],
  [CROP, { pad: { top: 0.1, right: 0, bottom: 0.1, left: 0 } }, { mode: "long-edge", px: 1800 }],
  [{}, {}, { mode: "native" }],
  [TURNED, { pad: { top: 0.05, right: 0.1, bottom: 0.2, left: 0 } }, { mode: "factor", k: 0.25 }],
  [{}, { aspect: "4:5" }, { mode: "width", px: 1080 }],
  [TURNED, {}, { mode: "long-edge", px: 2048 }],
];

describe("the export's size", () => {
  it("is the file's: the plan's whole pixels, where the layout has the photo's pixels or not", () => {
    for (const [state, size, scale] of CASES) {
      const doc = plain(state, size, scale);
      const saved = savedOf(doc);
      expect(saved).toMatch(/^\d+ × \d+$/);
      expect(exportSizeOf(doc, withPixels(doc), S1)).toBe(saved);
      expect(exportSizeOf(doc, resolveArtboard(doc, env), S1)).toBe(saved);
      expect(exportPixelsOf(doc, resolveArtboard(doc, env), S1)).toEqual(planDocument(doc, withPixels(doc), { kind: "export" }, { sources: { s1: S1 } }).size);
    }
    expect(exportSizeOf(plain(), withPixels(plain()), S1)).toBe("6000 × 4000");
  });

  // R2's plan, section 8: a fractional crop is saved 3136 wide; the size the row gave before
  // the plan, rounding the artboard's R, was 3135.
  it("is the file's where rounding the artboard is a pixel off", () => {
    const s1 = { w: 4032, h: 3024 };
    const doc = plain({ normalizedCrop: { x: 0.1013, y: 0.0721, width: 0.7777, height: 0.8123 } }, {}, null, s1);
    const layout = withPixels(doc, s1);
    expect(exportSizeOf(doc, layout, s1)).toBe("3136 × 2456");
    expect(savedOf(doc, s1)).toBe("3136 × 2456");
    expect(rounded(doc, layout, s1)).toBe("3135 × 2456");
  });

  it("is the artboard times the export's px to the R without the photo's pixels", () => {
    for (const [state, size, scale] of CASES) {
      const doc = plain(state, size, scale);
      for (const layout of [withPixels(doc), resolveArtboard(doc, env)]) expect(exportSizeOf(doc, layout, null)).toBe(rounded(doc, layout, null));
    }
  });

  // R2's plan, section 8, the first of two exceptions: a photo the editor can only decode
  // smaller (state/useEditorImage.js) is labelled by the picture it decoded, though a save of
  // its geometry alone is the main process's, of the whole file. Electron 43 decodes every
  // size the app opens, so it is not met; the row says what it would give.
  it("is of the picture decoded, where that is smaller than the file", () => {
    const doc = plain(CROP);
    const small = { w: 1500, h: 1000 };
    const label = exportSizeOf(doc, resolveArtboard(doc, env), small);
    expect(label).toBe(savedOf(doc, small));
    expect(label).not.toBe(savedOf(doc));
    const plan = planDocument(doc, resolveArtboard(doc, env), { kind: "export" }, { sources: { s1: { ...small, downsampled: true } } });
    expect(imageOf(plan).source.lattice).toEqual({ expected: null });
  });

  // The second (R2's question 4): an edit drawn on a canvas that is not that large is saved
  // smaller (render/saveDocument.js). The row says the photo's size, and the notice after
  // the save the file's.
  it("is the whole photo's where a canvas cannot draw it that large", () => {
    const doc = plain(CROP, { pad: { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 } });
    const layout = withPixels(doc);
    const label = exportSizeOf(doc, layout, S1);
    expect(label).toBe(savedOf(doc));
    const sources = { s1: { ...S1, downsampled: false } };
    const full = planDocument(doc, layout, { kind: "export" }, { sources }).size;
    const { size } = planDocument(doc, layout, { kind: "export" }, { sources, shrink: fitFactor(full, { area: 1_000_000, edge: 65535 }) });
    expect(size.w * size.h).toBeLessThan(full.w * full.h);
    expect(label).not.toBe(`${size.w} × ${size.h}`);
  });

  it("is not known without the photo's pixels or a layout", () => {
    const doc = plain();
    expect(exportSizeOf(doc, resolveArtboard(doc, env), null)).toBeNull();
    expect(exportSizeOf(doc, resolveArtboard(doc, env), { w: 0, h: 0 })).toBeNull();
    expect(exportSizeOf(doc, null, S1)).toBeNull();
  });
});

// U2: the export size's chips go no further than the photo's own size.
describe("the long edge the export is never larger than", () => {
  const LONG = (px) => ({ mode: "long-edge", px });
  const longEdgeOf = (doc) => Math.max(...savedOf(doc).split(" × ").map(Number));

  it("is the artboard's at the photo's own size, whatever size is asked", () => {
    for (const [state, size, scale] of CASES) {
      const doc = plain(state, size, scale);
      const own = longEdgeOf(plain(state, size, null));
      for (const layout of [withPixels(doc), resolveArtboard(doc, env)]) expect(exportLimitOf(doc, layout, S1)).toBe(own);
    }
  });

  it("has the margins in it: 7600 for a 6000 × 4000 photo with margins of 0.2, which a long edge of 7000 is short of", () => {
    const margins = { pad: { top: 0.2, right: 0.2, bottom: 0.2, left: 0.2 } };
    const doc = plain({}, margins, LONG(7000));
    expect(exportLimitOf(doc, withPixels(doc), S1)).toBe(7600);
    expect(savedOf(doc)).toBe("7000 × 5158");
  });

  it("is the camera's: 2545 for a 6000 px photo on camera-screen, past which 4096 would go", () => {
    const doc = applyTemplate(plain({}, {}, LONG(4096)), componentFromBuiltin({ id: "camera-screen" }), { exif: EXIF["Canon R5"] });
    const layout = withPixels(doc);
    expect(exportLimitOf(doc, layout, S1)).toBe(2545);
    expect(exportSizeOf(doc, layout, S1)).toBe("2545 × 2156");
  });

  it("is not known without the photo's pixels or a layout", () => {
    const doc = plain();
    expect(exportLimitOf(doc, resolveArtboard(doc, env), null)).toBeNull();
    expect(exportLimitOf(doc, null, S1)).toBeNull();
  });
});
