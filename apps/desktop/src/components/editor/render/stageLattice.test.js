// The framed stage on the export's lattice (stageLattice.js, R5's C5b): the width it is
// planned at, where it is drawn, and the corner both stage canvases are put on.

import { describe, expect, it } from "vitest";
import { createBoardLayout } from "../doc/boardLayout";
import { boardOf, patchBoard, photoOf } from "../doc/commands";
import { MAX_CANVAS_EDGE, MAX_CANVAS_PIXELS } from "./canvasHelpers";
import { planDocument, stageOwnWidthOf } from "./renderPlan";
import {
  LAYER_CACHE_BYTES, LAYER_CACHE_PIXELS, LAYER_CANVAS_PIXELS, latticeStretched, latticeWidthOf, layerCacheBytesOf, layerDensityOf, parentCornerOf,
  stageBoxOf, stagePlanOf, stageWidthOf,
} from "./stageLattice";
import { corpusEnv, corpusGroups } from "./testing/saveCorpus";

const plan = (w, h) => ({ size: { w, h } });

describe("the stage's width", () => {
  it("is the output's box on screen in the screen's px, rounded", () => {
    expect(stageWidthOf({ width: 935.5 }, 2)).toBe(1871);
    expect(stageWidthOf({ width: 935.3 }, 2)).toBe(1871);
    expect(stageWidthOf({ width: 600.2 }, 1.5)).toBe(900);
    expect(stageWidthOf({ width: 600.4 }, 1)).toBe(600);
  });
});

describe("the width a stage's plan is made at", () => {
  it("is none without one, and none at or past the photo's own width", () => {
    expect(latticeWidthOf(null, { ownW: 2400 })).toBeNull();
    expect(latticeWidthOf(undefined, { ownW: 2400 })).toBeNull();
    expect(latticeWidthOf(2400, { ownW: 2400 })).toBeNull();
    expect(latticeWidthOf(2401, { ownW: 2400 })).toBeNull();
    expect(latticeWidthOf(2399, { ownW: 2400 })).toBe(2399);
    expect(latticeWidthOf(1871)).toBe(1871);
    expect(latticeWidthOf(0, { ownW: 2400 })).toBeNull();
  });

  // R5's C6b-2: past the canvas's caps the lattice too, what is seen of it drawn one to one
  // (PlanCanvas's window); until C6 none there.
  it("is the width past the canvas's caps too, on either side or in all", () => {
    expect(MAX_CANVAS_EDGE).toBe(4096);
    expect(MAX_CANVAS_PIXELS).toBe(16e6);
    for (const W of [4096, 4097, 5999]) expect(latticeWidthOf(W, { ownW: 6000 })).toBe(W);
    expect(latticeWidthOf(2800, { ownW: 4000 })).toBe(2800);
    expect(latticeWidthOf(4000, { ownW: 6000 })).toBe(4000);
  });
});

describe("whether the lattice's canvas is stretched", () => {
  it("is past the framed canvas's caps: either side past 4096 px, or past 16 MP", () => {
    expect(latticeStretched({ w: 4096, h: 2048 })).toBe(false);
    expect(latticeStretched({ w: 4097, h: 2048 })).toBe(true);
    // A 2x3 portrait: its height the longer side.
    expect(latticeStretched({ w: 2730, h: 4096 })).toBe(false);
    expect(latticeStretched({ w: 2731, h: 4097 })).toBe(true);
    // Square: 3999 × 4000 = 15.996 MP is under, 4000 × 4001 over.
    expect(latticeStretched({ w: 3999, h: 4000 })).toBe(false);
    expect(latticeStretched({ w: 4000, h: 4001 })).toBe(true);
  });
});

describe("where the framed stage is drawn", () => {
  const rect = { x: 120.3, y: 40.71, width: 935.5, height: 691.6 };

  it("is exact where the plan is as wide as the box: its corner on the px grid, the plan's size", () => {
    const box = stageBoxOf(rect, plan(1871, 1383), 2, { on: true });
    expect(box).toEqual({ x: 120.5, y: 40.5, width: 935.5, height: 691.5, W: 1871, H: 1383, exact: true });
    // round(691.6 × 2) is 1383 here; the height is the plan's, whatever the box's is.
    expect(stageBoxOf(rect, plan(1871, 1385), 2, { on: true }).height).toBe(692.5);
  });

  it("is the box itself where it is not: off, another width (a zoom)", () => {
    for (const [p, on, why] of [
      [plan(1871, 1383), false, "off"],
      [plan(1870, 1383), true, "another width"],
      [null, true, "no plan"],
      [{ size: null }, true, "no size"],
    ]) {
      expect(stageBoxOf(rect, p, 2, { on }), why).toBe(rect);
    }
    expect(stageBoxOf(null, plan(1, 1), 2, { on: true })).toBeNull();
  });

  // R5's C6b-2: until C6 the box itself there.
  it("is exact past the caps too, and windowed: the longer side, a portrait plan's height, the pixels", () => {
    const wide = { x: 0.3, y: 0, width: 2100, height: 1000 };
    expect(stageBoxOf(wide, plan(4200, 2000), 2, { on: true })).toEqual({ x: 0.5, y: 0, width: 2100, height: 1000, W: 4200, H: 2000, exact: true, windowed: true });
    const tall = { x: 0, y: 0, width: 1400, height: 2100 };
    expect(stageBoxOf(tall, plan(2800, 4200), 2, { on: true })).toMatchObject({ exact: true, windowed: true, H: 4200 });
    const square = { x: 0, y: 0, width: 2000.25, height: 2000.25 };
    expect(stageBoxOf(square, plan(4001, 4001), 2, { on: true })).toMatchObject({ exact: true, windowed: true });
    // Within them, not windowed.
    expect(stageBoxOf(square, plan(4001, 3999), 2, { on: true })).not.toHaveProperty("windowed");
    expect(stageBoxOf({ x: 0, y: 0, width: 2048, height: 1000 }, plan(4096, 2000), 2, { on: true })).not.toHaveProperty("windowed");
  });

  // The box on screen has the preview's shape (a 3000 × 2000 photo's preview is 2200 × 1467),
  // not the layout's: the height is the plan's, never the box's.
  it("is exact over a preview's rounded shape, the height the plan's", () => {
    const shaped = { x: 0, y: 0, width: 935.5, height: (935.5 * 1467) / 2200 };
    expect(Math.round(shaped.height * 2)).toBe(1248);
    expect(stageBoxOf(shaped, plan(1871, 1247), 2, { on: true })).toMatchObject({ exact: true, H: 1247, height: 623.5 });
  });
});

describe("the layer canvas's density", () => {
  // 24 MP of viewport since R5's C6c (16 MP before): the editor full screen on a 6K XDR or a
  // Studio Display at "More Space", at DPR 2, is at the screen's density; an 8K's is not.
  it("is the screen's up to its budget, 24 MP of the viewport, lower past it", () => {
    expect(LAYER_CANVAS_PIXELS).toBe(24e6);
    expect(layerDensityOf({ width: 1440, height: 889 }, 2)).toBe(2);
    expect(layerDensityOf({ width: 2560, height: 1440 }, 2)).toBe(2); // 14.75 MP
    expect(layerDensityOf({ width: 1024, height: 681 }, 1)).toBe(1);
    // 3008 × 1692 at 2 (the XDR's whole screen): (6017 × 3385) px, 20.37 MP. At 16 MP it was
    // 2 × √(16 / 20.37) = 1.7726.
    expect(layerDensityOf({ width: 3008, height: 1692 }, 2)).toBe(2);
    // 3200 × 1800 at 2 (More Space's whole screen): (6401 × 3601) px, 23.05 MP; 1.6663 at 16 MP.
    expect(layerDensityOf({ width: 3200, height: 1800 }, 2)).toBe(2);
    // Up to 24 MP and past it by a row: (6401 × 3749) px is 23.997 MP, (6401 × 3751) 24.010.
    expect(layerDensityOf({ width: 3200, height: 1874 }, 2)).toBe(2);
    expect(layerDensityOf({ width: 3200, height: 1875 }, 2)).toBeCloseTo(2 * Math.sqrt(24e6 / (6401 * 3751)), 12);
    expect(layerDensityOf({ width: 3200, height: 1875 }, 2)).toBeLessThan(2);
    // 3600 × 2200 at 2: (7201 × 4401) px, 31.69 MP, so 2 × √(24 / 31.69).
    expect(layerDensityOf({ width: 3600, height: 2200 }, 2)).toBeCloseTo(2 * Math.sqrt(24e6 / (7201 * 4401)), 12);
    expect(layerDensityOf({ width: 3600, height: 2200 }, 2)).toBeCloseTo(1.7405, 3);
  });
});

describe("what the stage's compositor keeps", () => {
  // R5's C6d (the lead's decision of 2026-12-18 on C6c's review, S2 #1): 96 MiB up to 16 MP of
  // layer canvas, as much more past that as it is larger, 144 MiB at 24 MP and no more.
  const MiB = 2 ** 20;
  it("is 96 MiB at and under 16 MP of layer canvas", () => {
    expect(LAYER_CACHE_BYTES).toBe(96 * MiB);
    expect(LAYER_CACHE_PIXELS).toBe(16e6);
    // None; CI's window, 1024 × 681 at 1; the default's, 1440 × 889 at 2; 2560 × 1440 at 2; 16 MP.
    for (const px of [0, 1025 * 682, 2881 * 1779, 5121 * 2881, 16e6]) expect(layerCacheBytesOf(px)).toBe(96 * MiB);
  });
  it("is 144 MiB at 24 MP", () => {
    expect(layerCacheBytesOf(24e6)).toBe(144 * MiB);
  });
  it("grows in between in proportion to the px past 16 MP", () => {
    expect(layerCacheBytesOf(20e6)).toBe(120 * MiB);
    expect(layerCacheBytesOf(16e6 + 1)).toBeGreaterThan(96 * MiB);
    // 3200 × 1800 css at 2 (More Space's whole screen), its viewport 3200 × 1756: 6401 × 3513
    // px, 22.49 MP (184 #13d's); 3008 × 1692 (the XDR's), 6017 × 3297, 19.84 MP.
    expect(layerCacheBytesOf(6401 * 3513)).toBeCloseTo((96 * MiB * 6401 * 3513) / 16e6, 3);
    expect(layerCacheBytesOf(6401 * 3513) / MiB).toBeCloseTo(134.92, 2);
    expect(layerCacheBytesOf(6017 * 3297) / MiB).toBeCloseTo(119.03, 2);
  });
  it("is never past 144 MiB, past 24 MP", () => {
    // 3600 × 2200 css at 2, its viewport 3600 × 2156: the layer canvas 6331 × 3792 at 1.758,
    // 24.007 MP (layerDensityOf's, its sides rounded up); 3600 × 2200 whole at 2; and more.
    for (const px of [24e6 + 1, 6331 * 3792, 7201 * 4401, 1e9, Infinity]) expect(layerCacheBytesOf(px)).toBe(144 * MiB);
  });
  it("grows a compositor's own budget the same way, an unbounded one unbounded", () => {
    expect(layerCacheBytesOf(8e6, 1000)).toBe(1000);
    expect(layerCacheBytesOf(20e6, 1000)).toBe(1250);
    expect(layerCacheBytesOf(30e6, 1000)).toBe(1500);
    expect(layerCacheBytesOf(30e6, Infinity)).toBe(Infinity);
  });
});

describe("the corner both stage canvases are put at", () => {
  it("is what takes the parent's page corner to the screen's px", () => {
    // 37.3 × 1.25 = 46.625, the screen's px at 47: 0.3 css px on.
    const c = parentCornerOf({ left: 37.3, top: 12 }, 1.25);
    expect(c.x).toBeCloseTo(0.3, 12);
    expect(c.y).toBe(0);
    expect((37.3 + c.x) * 1.25).toBeCloseTo(47, 12);
    expect(parentCornerOf({ left: 0, top: 52 }, 2)).toEqual({ x: 0, y: 0 });
    // Back to the px before it where that is nearer.
    expect(parentCornerOf({ left: 10.1, top: 0 }, 2).x).toBeCloseTo(-0.1, 12);
  });
});

describe("the stage's plan", () => {
  const entry = Object.values(corpusGroups()).flatMap((make) => make()).find(({ name }) => name === "frame/bar-id/3x2");
  const layout = createBoardLayout({ s1: entry.s1, blobs: entry.blobs, env: () => corpusEnv(entry.exif) }).layoutOf(entry.doc);
  const sources = { [photoOf(entry.doc).source.sid]: entry.s1 };
  const ownW = stageOwnWidthOf(entry.doc, layout, entry.s1);

  it("is the view at the photo's own size without a width, and at or past its own width", () => {
    const own = planDocument(entry.doc, layout, { kind: "view", scale: 1 }, { sources });
    expect(stagePlanOf(entry.doc, layout, { sources })).toEqual(own);
    expect(stagePlanOf(entry.doc, layout, { sources, W: ownW, ownW })).toEqual(own);
    expect(stagePlanOf(entry.doc, layout, { sources, W: ownW + 40, ownW })).toEqual(own);
    expect(own.size.w).toBe(ownW);
  });

  it("is the save's at a width short of it", () => {
    const W = Math.round(ownW * 0.61);
    const { target, encode: _none, ...drawn } = stagePlanOf(entry.doc, layout, { sources, W, ownW });
    const doc = patchBoard(entry.doc, { export: { ...boardOf(entry.doc).export, scale: { mode: "width", px: W } } });
    const { target: _export, encode: _file, ...saved } = planDocument(doc, layout, { kind: "export" }, { sources });
    expect(target).toEqual({ kind: "view", width: W });
    expect(drawn).toEqual(saved);
    expect(drawn.size.w).toBe(W);
  });
});
