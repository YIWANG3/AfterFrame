// The three forms of the photo's geometry, against what the editor's state said of it (the
// words of legacyFromGeometry) and the geometries made of that: to the last digit, as every
// key of a picture of the photo goes by them.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { d4Dims, geometryFromLegacy, legacyFromGeometry, makeFrames } from "../../../../shared/editGeometry.mjs";
import { lutThumbKey } from "../../../../features/lut/renderer/lut/lutThumb";
import { photoDoc } from "../doc/photoDoc";
import { getNormalizedCrop } from "../imageMath";
import { lookOf } from "../state/photoLook";
import { contentKey0 } from "./contentKeys";
import { clampedGeometry, editOf, freedGeometry } from "./editOf";
import { plainPartsKey } from "./plainLayer";
import { imageOf, pictureCutOf, planDocument } from "./renderPlan";
import { planRoi, sourceId } from "./roiRaster";

const S1 = { w: 6007, h: 4001 };

class Photo {
  naturalWidth = S1.w;
  naturalHeight = S1.h;
}
beforeEach(() => vi.stubGlobal("HTMLImageElement", Photo));
afterEach(() => vi.unstubAllGlobals());

// The same geometries in every run: of each kind of crop 200, turned, mirrored and
// straightened every way.
function geometries(kind) {
  let seed = 20261224;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const pick = (list) => list[Math.floor(random() * list.length)];
  return Array.from({ length: 200 }, () => {
    const orient = { q: pick([0, 1, 2, 3]), flop: random() < 0.5 };
    const size = d4Dims(orient, S1.w, S1.h);
    const [w, h] = [0.05 + 0.7 * random(), 0.05 + 0.7 * random()];
    const box = {
      inside: () => ({ cx: w / 2 + (1 - w) * random(), cy: h / 2 + (1 - h) * random(), w, h }),
      // Out past the photo: an agent's (`overflow`).
      past: () => ({ cx: random() * 1.4 - 0.2, cy: random() * 1.4 - 0.2, w: w * 2, h: h * 2 }),
      // A digit off the photo's edge: what a turn or a drag leaves.
      atTheEdge: () => ({ cx: w / 2 - 1e-16 * pick([0, 1, 3]), cy: 1 - h / 2 + 2e-16 * pick([0, 1, 2]), w: pick([w, 1 + 2e-16]), h }),
      // Whole pixels of the photo from half a pixel on.
      halfAPixel: () => {
        const [across, down] = [Math.round(w * size.w), Math.round(h * size.h)];
        const at = (length, whole) => (Math.floor(random() * (whole - length - 1)) + 0.5 + length / 2) / whole;
        return { cx: at(across, size.w), cy: at(down, size.h), w: across / size.w, h: down / size.h };
      },
    }[kind]();
    const ratio = pick([{ aspect: "free", customAspect: null }, { aspect: "3:2", customAspect: null }, { aspect: "custom", customAspect: { w: 7, h: 3 } }]);
    return { orient, angle: pick([0, 0, 12.5, -7.25, 44.9]), crop: box, ...ratio, overflow: kind === "past", warp: null };
  });
}

// What the editor's state had of a geometry, what was drawn and saved of it (getNormalizedCrop),
// and what the tools made of the two.
function stateOf(geometry) {
  const { normalizedCrop: _box, aspectKey: _key, customAspect: _custom, ...turns } = legacyFromGeometry(geometry);
  const state = { ...turns, crop: geometry.crop };
  const { quarterTurns, flipX, flipY, freeAngle } = turns;
  return { state, edit: { quarterTurns, flipX, flipY, freeAngle, normalizedCrop: getNormalizedCrop(state) } };
}

const text = (value) => JSON.stringify(value);

describe.each(["inside", "past", "atTheEdge", "halfAPixel"])("a crop %s", (kind) => {
  const cases = geometries(kind).map((geometry) => ({ geometry, ...stateOf(geometry) }));

  it("is the state's in every form, field by field in its order", () => {
    for (const { geometry, state, edit } of cases) {
      expect(text(editOf(geometry))).toBe(text(edit));
      expect(text(freedGeometry(geometry))).toBe(text(geometryFromLegacy(state)));
      expect(text(clampedGeometry(geometry))).toBe(text(geometryFromLegacy(edit)));
    }
  });

  it("leaves every key as it was", () => {
    const preview = { width: 2200, height: 1465 };
    const photo = new Photo();
    for (const { geometry, state, edit } of cases) {
      const { w, h } = d4Dims(geometry.orient, preview.width, preview.height);
      const base = { width: w, height: h };
      const doc = photoDoc({ s1: S1, photo: { geometry } });

      // The photo's plain layer (its row, a palette background's colours), asked for by a
      // document that is about to be shown.
      const look = lookOf(doc, { picture: null, pixelPath: null, wantsColors: false });
      const parts = [sourceId(base), Object.values(pictureCutOf(geometryFromLegacy(state), { s1: S1, size: { w, h } })).join(), state.freeAngle || 0, "warm:1"].join("|");
      expect(plainPartsKey(look.geometry, { s1: S1, base, grade: "warm:1" })).toBe(parts);

      // The picture the split tool cuts and grades: of the plan's edit.
      const plan = planDocument(doc, null, { kind: "layer", stage: "plain", tier: { w, h } }, { sources: { s1: S1 } });
      expect(text(imageOf(plan).source.edit)).toBe(text(edit));

      // The stage's draft, of the preview and of the raster.
      expect(pictureCutOf(freedGeometry(geometry), { s1: S1, size: { w, h } })).toEqual(pictureCutOf(geometryFromLegacy(state), { s1: S1, size: { w, h } }));

      // The sharp raster, and a LUT's thumbnail.
      const rasterOf = (of) => planRoi({ source: photo, frames: makeFrames(of, { s1: S1 }), previewScale: preview.width / S1.w })?.key;
      expect(rasterOf(clampedGeometry(geometry))).toBe(rasterOf(geometryFromLegacy(edit)));
      const thumb = { rendition: `preview|${sourceId(preview)}`, s1: { w: preview.width, h: preview.height } };
      expect(contentKey0({ geometry: clampedGeometry(geometry), ...thumb })).toBe(contentKey0({ geometry: geometryFromLegacy(edit), ...thumb }));
      expect(lutThumbKey(preview, clampedGeometry(geometry))).toBe(contentKey0({ geometry: geometryFromLegacy(edit), ...thumb }));
    }
  });
});

it("is worked out once for a geometry", () => {
  const [geometry, other] = geometries("inside");
  for (const form of [editOf, freedGeometry, clampedGeometry]) {
    expect(form(geometry)).toBe(form(geometry));
    expect(form(other)).not.toBe(form(geometry));
    expect(form({ ...geometry })).toEqual(form(geometry));
  }
});

// Why the photo as it is seen is not cut by the box the main process is told.
it("keeps the centre a crop has, which its corner can lose", () => {
  const cutBy = (geometry) => text(pictureCutOf(geometry, { s1: S1, size: d4Dims(geometry.orient, S1.w, S1.h) }));
  const half = geometries("halfAPixel").filter(({ angle }) => !angle);
  expect(half.every((geometry) => cutBy(freedGeometry(geometry)) === cutBy(geometry))).toBe(true);
  expect(half.some((geometry) => cutBy(clampedGeometry(geometry)) !== cutBy(geometry))).toBe(true);
});

it("leaves a crop out past the photo where it is, and says that it may be there only of the photo's own", () => {
  const [geometry] = geometries("past").filter(({ angle }) => !angle);
  expect(freedGeometry(geometry)).toMatchObject({ crop: geometry.crop, overflow: true });
  expect(clampedGeometry(geometry).overflow).toBe(false);
  const { x, y, width, height } = editOf(geometry).normalizedCrop;
  expect([x, y, width, height]).toEqual([geometry.crop.cx - geometry.crop.w / 2, geometry.crop.cy - geometry.crop.h / 2, geometry.crop.w, geometry.crop.h]);
});
