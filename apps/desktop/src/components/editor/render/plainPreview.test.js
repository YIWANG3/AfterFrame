import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { mixedPalette, photoPalette } from "./frameBackdrop";
import { createPlainCache, pickTier, planPlain } from "./plainPreview";
import { previewContentRect } from "./renderContent";
import { planRoi } from "./roiRaster";
import { recorder } from "./testing/recordingContext";

const S1 = { w: 6000, h: 4000 };
const CROP = { x: 0.55, y: 0.1, width: 0.4, height: 0.6 };

class Photo {
  constructor({ w, h }) {
    this.naturalWidth = w;
    this.naturalHeight = h;
  }
}

// Canvases that draw nothing and log what they are told.
let r;
beforeEach(() => {
  r = recorder();
  vi.stubGlobal("document", r.document);
  vi.stubGlobal("HTMLImageElement", Photo);
});
afterEach(() => vi.unstubAllGlobals());

const picture = (name, width = 2200, height = 1467) => r.picture(name, width, height);
const draws = () => r.log.filter(([, method]) => method === "drawImage");
const drawn = () => draws().map(([, , of]) => of);
const GRADED = { gradedId: "lut", gradedBytes: 1000, lutShown: true };

// The sharp raster of the crop in this orientation, and its copy graded by a LUT.
function sharp(geometry = {}, s1 = S1) {
  const frames = makeFrames(geometryFromLegacy({ normalizedCrop: CROP, ...geometry }), { s1 });
  const plan = planRoi({ source: new Photo(s1), frames, previewScale: 2200 / s1.w });
  const copy = (name) => picture(name, plan.size.w, plan.size.h);
  return { frames, roi: { ...plan, canvas: copy("roi") }, gradedRoi: { id: "lut", canvas: copy("graded roi") } };
}

describe("pickTier", () => {
  it.each([
    // a raster, the LUT shown, the LUT the raster is graded by → seen from
    [false, null, null, "preview"],
    [false, "a", null, "preview"],
    [false, "a", "a", "preview"],
    [true, null, null, "roi"],
    [true, null, "a", "roi"], // comparing: the raster as it is
    [true, "a", null, "preview"], // not graded yet
    [true, "a", "b", "preview"], // by another
    [true, "a", "a", "roi"],
  ])("a raster %s, under %s, graded by %s: from the %s", (there, lutId, gradedBy, tier) => {
    expect(pickTier({ roi: there ? {} : null, lutId, gradedRoi: gradedBy && { id: gradedBy } })).toBe(tier);
  });
});

describe("planPlain", () => {
  const base = () => picture("base");

  it("is null without a picture", () => {
    expect(planPlain({ base: null })).toBe(null);
  });

  it("is of the preview without a raster or the geometry to place it by, and of the raster with both", () => {
    const { frames, roi } = sharp();
    const of = (options) => planPlain({ base: base(), crop: CROP, ...options }).tier;
    expect(of({})).toBe("preview");
    expect(of({ roi })).toBe("preview");
    expect(of({ frames })).toBe("preview");
    expect(of({ roi, frames })).toBe("roi");
  });

  it("shows no LUT that is not shown, at no strength, or graded of another picture", () => {
    const picked = { base: base(), graded: picture("graded"), strength: 0.5, ...GRADED };
    const { key: plain, lutId } = planPlain({ base: picked.base });
    expect(lutId).toBe(null);
    expect(planPlain(picked).key).not.toBe(plain);
    expect(planPlain(picked).lutId).toBe("lut");
    const otherSizes = [[1467, 2200], [2200, 1466], [2199, 1467]].map((size) => ({ graded: picture("graded", ...size) }));
    for (const patch of [{ lutShown: false }, { strength: 0 }, { graded: null }, ...otherSizes]) {
      expect(planPlain({ ...picked, ...patch })).toMatchObject({ key: plain, lutId: null });
    }
  });

  it("the key changes with whatever changes the pixels", () => {
    const { frames, roi, gradedRoi } = sharp();
    const was = { base: base(), graded: picture("graded"), strength: 0.5, crop: CROP, freeAngle: 2, ...GRADED };
    const { key } = planPlain(was);
    const changed = {
      "another picture": { base: base() },
      "another crop": { crop: { ...CROP, x: 0.5 } },
      "another angle": { freeAngle: 2.5 },
      "another LUT": { gradedId: "other" },
      "the LUT's file replaced": { gradedBytes: 1001 },
      "another strength": { strength: 0.51 },
      "no LUT": { lutShown: false },
      "the sharp raster": { roi, gradedRoi, frames },
    };
    const keys = Object.entries(changed).map(([label, patch]) => {
      const next = planPlain({ ...was, ...patch }).key;
      expect(next, label).not.toBe(key);
      return next;
    });
    expect(new Set(keys).size).toBe(keys.length);
    expect(planPlain({ ...was }).key).toBe(key);
  });

  it("and not with a rounding error in the crop, which a turn or a drag puts there", () => {
    const { frames, roi } = sharp();
    for (const raster of [{}, { roi, frames }]) {
      const was = { base: base(), crop: CROP, ...raster };
      const { key } = planPlain(was);
      for (const d of [1e-9, -1e-9, 1e-7]) {
        expect(planPlain({ ...was, crop: { x: CROP.x + d, y: CROP.y - d, width: CROP.width - d, height: CROP.height + d } }).key).toBe(key);
      }
    }
  });

  it("not even in one that begins on half a pixel of the preview", () => {
    // A square of a 3:2 photo: the preview's begins at 366.5.
    const square = { x: 366.5 / 2200, y: 0, width: 1467 / 2200, height: 1 };
    const preview = { base: base() };
    const plan = (d) => planPlain({ ...preview, crop: { ...square, x: square.x + d, width: square.width + d } });
    const { key, layoutKey } = plan(0);
    for (const d of [1e-15, -1e-15, 3e-14, -3e-14]) expect([plan(d).key, plan(d).layoutKey]).toEqual([key, layoutKey]);
    expect(plan(0.02 / 2200).key).toBe(key);
    expect(plan(-0.02 / 2200).key).not.toBe(key);
  });

  it("of the raster, changes with its orientation: the same raster serves every turn", () => {
    // A crop and a raster in the middle: every turn cuts at the same place.
    const s1 = { w: 6400, h: 3840 };
    const middle = { x: 0.28, y: 0.28, width: 0.44, height: 0.44 };
    const { roi } = sharp({ normalizedCrop: middle }, s1);
    const of = (geometry) => planPlain({
      base: base(), crop: middle, roi, frames: makeFrames(geometryFromLegacy({ normalizedCrop: middle, ...geometry }), { s1 }),
    }).key;
    const keys = [{}, { quarterTurns: 2 }, { flipX: true }, { flipY: true }].map(of);
    expect(new Set(keys).size).toBe(4);
    expect(new Set(keys.map((key) => key.split("|").slice(4).join())).size).toBe(1); // but for that
  });

  it("the layout key is the preview's, whatever the raster does, and goes by the LUT and the strength", () => {
    const { frames, roi, gradedRoi } = sharp();
    const was = { base: base(), graded: picture("graded"), strength: 0.5, crop: CROP, ...GRADED };
    const without = planPlain(was);
    const withRaster = planPlain({ ...was, roi, gradedRoi, frames });
    expect(without.layoutKey).toBe(without.key);
    expect(withRaster.layoutKey).toBe(without.key);
    expect(withRaster.key).not.toBe(without.key);
    expect(planPlain({ ...was, roi, gradedRoi, frames, strength: 0.6 }).layoutKey).not.toBe(without.key);
    expect(planPlain({ ...was, roi, gradedRoi, frames, lutShown: false }).layoutKey).not.toBe(without.key);
  });
});

describe("the plain preview", () => {
  it("without a LUT is one cut of the preview, made once", () => {
    const cache = createPlainCache();
    const plan = () => planPlain({ base, crop: CROP });
    const base = picture("base");
    const canvas = cache.content(plan());
    expect(cache.content(plan())).toBe(canvas);
    const rect = previewContentRect(CROP, 2200, 1467);
    expect(draws()).toEqual([["c0.ctx", "drawImage", "base", rect.x, rect.y, rect.width, rect.height, 0, 0, rect.width, rect.height]]);
    expect([canvas.width, canvas.height]).toEqual([rect.width, rect.height]);
  });

  it("under a LUT is the two cuts mixed: another strength is one mix, and cuts nothing again", () => {
    const cache = createPlainCache();
    const base = picture("base"), graded = picture("graded");
    const at = (strength) => cache.content(planPlain({ base, graded, strength, crop: CROP, ...GRADED }));
    at(0.5);
    expect(drawn()).toEqual(["base", "graded", "c0", "c1"]);
    expect(r.log).toContainEqual(["c2.ctx", "globalCompositeOperation", "lighter"]);
    at(0.5);
    expect(draws()).toHaveLength(4);
    for (const [k, strength] of [0.6, 0.7, 0.8].entries()) {
      at(strength);
      expect(drawn().slice(-2)).toEqual(["c0", "c1"]);
      expect(draws()).toHaveLength(6 + 2 * k);
    }
  });

  it("keeps one mix: the last is let go of when the next is there, and the cuts are not", () => {
    const cache = createPlainCache();
    const base = picture("base"), graded = picture("graded");
    const at = (strength) => cache.content(planPlain({ base, graded, strength, crop: CROP, ...GRADED }));
    const first = at(0.5);
    const second = at(0.6);
    expect([first.width, second.width > 0]).toEqual([0, true]);
    const whole = at(1);
    expect(r.nameOf(whole)).toBe("c1"); // the graded cut itself
    expect(drawn()).toEqual(["base", "graded", "c0", "c1", "c0", "c1"]);
  });

  it("at full strength cuts the graded picture only", () => {
    const cache = createPlainCache();
    cache.content(planPlain({ base: picture("base"), graded: picture("graded"), strength: 1, crop: CROP, ...GRADED }));
    expect(drawn()).toEqual(["graded"]);
  });

  it("a crop gone back to is not cut again; what is seen stays, however full the cache", () => {
    const MB8 = Math.round(0.4 * 2200) * Math.round(0.6 * 1467) * 4;
    const cache = createPlainCache({ maxBytes: 3 * MB8 });
    const base = picture("base"), graded = picture("graded");
    const at = (x, lut = false) => cache.content(planPlain({
      base, crop: { ...CROP, x }, ...(lut ? { graded, strength: 0.5, ...GRADED } : {}),
    }));
    const first = at(0.1);
    at(0.2);
    expect(at(0.1)).toBe(first);
    expect(drawn()).toEqual(["base", "base"]);
    at(0.3);
    at(0.4); // over: the least recently seen goes
    expect(cache.bytes).toBeLessThanOrEqual(3 * MB8);
    expect(at(0.1)).toBe(first);
    const small = createPlainCache({ maxBytes: 1 });
    const mixed = small.content(planPlain({ base, graded, strength: 0.5, crop: CROP, ...GRADED }));
    expect(mixed.width).toBeGreaterThan(0);
    const [baseCut, gradedCut] = draws().slice(-2).map(([, , name]) => name);
    expect(r.log.filter(([on, key, v]) => [baseCut, gradedCut].includes(on) && key === "width" && v === 0)).toEqual([]);
  });

  it("clears all of it, and works on afterwards", () => {
    const cache = createPlainCache();
    const plan = planPlain({ base: picture("base"), graded: picture("graded"), strength: 0.5, crop: CROP, ...GRADED });
    const mixed = cache.content(plan);
    cache.clear();
    expect(mixed.width).toBe(0);
    expect(r.log.filter(([, key, v]) => key === "width" && v === 0).map(([name]) => name).sort()).toEqual(["c0", "c1", "c2"]);
    expect(cache.bytes).toBe(0);
    expect(cache.content(plan).width).toBeGreaterThan(0);
  });

  it("straightens as the save does", () => {
    const cache = createPlainCache();
    cache.content(planPlain({ base: picture("base"), crop: CROP, freeAngle: 7 }));
    expect(r.log).toContainEqual(["c0.ctx", "rotate", (7 * Math.PI) / 180]);
  });
});

describe("the plain preview, from the sharp raster", () => {
  it("is cut straight out of it when the photo is not turned", () => {
    const cache = createPlainCache();
    const { frames, roi, gradedRoi } = sharp();
    const plan = planPlain({
      base: picture("base"), graded: picture("graded"), strength: 0.5, crop: CROP, roi, gradedRoi, frames, ...GRADED,
    });
    const canvas = cache.content(plan);
    expect(drawn()).toEqual(["roi", "graded roi", "c0", "c1"]);
    // As sharp as the raster: the crop in its pixels, not the preview's.
    expect(Math.abs(canvas.width - CROP.width * S1.w * roi.scale)).toBeLessThanOrEqual(1);
    expect(canvas.width).toBeGreaterThan(2 * CROP.width * 2200);
  });

  it.each([[{ quarterTurns: 1 }], [{ quarterTurns: 3, flipX: true }], [{ flipX: true }], [{ flipY: true }]])("is turned first for %j, and that copy let go of", (geometry) => {
    const cache = createPlainCache();
    const { frames, roi } = sharp(geometry);
    const canvas = cache.content(planPlain({ base: picture("base"), crop: CROP, roi, frames }));
    expect(drawn()).toEqual(["roi", "c0"]);
    expect(r.nameOf(canvas)).toBe("c1");
    expect(r.log.filter(([, key, v]) => key === "width" && v === 0).map(([name]) => name)).toEqual(["c0"]);
    expect(Math.abs(canvas.width - CROP.width * frames.s2.w * roi.scale)).toBeLessThanOrEqual(1);
    expect(Math.abs(canvas.height - CROP.height * frames.s2.h * roi.scale)).toBeLessThanOrEqual(1);
  });

  it("falls back on the preview when the raster has been released since", () => {
    const { frames, roi, gradedRoi } = sharp();
    const options = { base: picture("base"), graded: picture("graded"), strength: 0.5, crop: CROP, roi, gradedRoi, frames, ...GRADED };
    const plan = planPlain(options);
    gradedRoi.canvas.width = 0;
    expect(plan.tier).toBe("roi");
    expect(createPlainCache().content(plan).width).toBe(Math.round(CROP.width * 2200));
    expect(drawn().slice(0, 2)).toEqual(["base", "graded"]);
    createPlainCache().palette(plan);
    expect(drawn()).not.toContain("roi");
  });
});

describe("its colours", () => {
  const reads = () => r.log.filter(([, method]) => method === "getImageData").length;

  it("are read once from each cut, whatever the strength, and mixed", () => {
    const cache = createPlainCache();
    const base = picture("base"), graded = picture("graded");
    const at = (strength) => cache.palette(planPlain({ base, graded, strength, crop: CROP, ...GRADED }));
    for (const strength of [0.2, 0.5, 0.8]) expect(at(strength)).toMatchObject({ top: expect.any(String), bottom: expect.any(String) });
    expect(reads()).toBe(2);
    at(1);
    expect(reads()).toBe(2);
  });

  it("are the graded cut's alone at full strength, and the photo's without a LUT", () => {
    const base = picture("base"), graded = picture("graded");
    const cache = createPlainCache();
    const whole = cache.palette(planPlain({ base, graded, strength: 1, crop: CROP, ...GRADED }));
    expect(reads()).toBe(1);
    expect(whole).toEqual(mixedPalette(cache.content(planPlain({ base, graded, strength: 1, crop: CROP, ...GRADED })), null, 1));
    const plain = cache.palette(planPlain({ base, crop: CROP }));
    expect(plain).toEqual(photoPalette(cache.content(planPlain({ base, crop: CROP }))));
  });

  // R4's 乙 1: the background's colours do not change when the raster comes, nor with it.
  it("are the preview's, graded as it is, while the sharp raster is drawn", () => {
    const { frames, roi, gradedRoi } = sharp();
    const base = picture("base"), graded = picture("graded");
    const options = { base, graded, strength: 0.5, crop: CROP, ...GRADED };
    const cache = createPlainCache();
    const sharpPlan = planPlain({ ...options, roi, gradedRoi, frames });
    expect(sharpPlan.tier).toBe("roi");
    const colours = cache.palette(sharpPlan);
    expect(drawn().filter((of) => !/^c\d+$/.test(of))).toEqual(["base", "graded"]); // cut, then read
    expect(colours).toEqual(createPlainCache().palette(planPlain(options)));
    expect(planPlain({ ...options, roi, gradedRoi, frames }).layoutKey).toBe(planPlain(options).layoutKey);
  });

  it("use the cuts the picture is made of", () => {
    const cache = createPlainCache();
    const base = picture("base"), graded = picture("graded");
    const plan = planPlain({ base, graded, strength: 0.5, crop: CROP, ...GRADED });
    cache.palette(plan);
    const cut = drawn().filter((of) => of === "base" || of === "graded");
    cache.content(plan);
    expect(drawn().filter((of) => of === "base" || of === "graded")).toEqual(cut);
  });
});
