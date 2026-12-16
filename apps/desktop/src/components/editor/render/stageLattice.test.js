// The framed stage on the export's lattice (stageLattice.js, R5's C5b): the width it is
// planned at, where it is drawn, and the corner both stage canvases are put on.

import { describe, expect, it } from "vitest";
import { boardOf, patchBoard, photoOf } from "../doc/commands";
import { createTransition } from "../doc/transition";
import { MAX_CANVAS_EDGE, MAX_CANVAS_PIXELS } from "./canvasHelpers";
import { planDocument, stageOwnWidthOf } from "./renderPlan";
import { LAYER_CANVAS_PIXELS, latticeWidthOf, layerDensityOf, parentCornerOf, stageBoxOf, stagePlanOf, stageWidthOf } from "./stageLattice";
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
    expect(latticeWidthOf(null, { ownW: 2400, aL: 0.74 })).toBeNull();
    expect(latticeWidthOf(undefined, { ownW: 2400, aL: 0.74 })).toBeNull();
    expect(latticeWidthOf(2400, { ownW: 2400, aL: 0.74 })).toBeNull();
    expect(latticeWidthOf(2401, { ownW: 2400, aL: 0.74 })).toBeNull();
    expect(latticeWidthOf(2399, { ownW: 2400, aL: 0.74 })).toBe(2399);
    expect(latticeWidthOf(1871, { aL: 0.74 })).toBe(1871);
    // Nothing to plan without a layout's shape, nor at no width.
    expect(latticeWidthOf(1871, { ownW: 2400 })).toBeNull();
    expect(latticeWidthOf(0, { ownW: 2400, aL: 0.74 })).toBeNull();
  });

  it("is none where the lattice would be past the canvas's caps, on either side or in all", () => {
    expect(MAX_CANVAS_EDGE).toBe(4096);
    expect(MAX_CANVAS_PIXELS).toBe(16e6);
    // Landscape: the width is the longer side.
    expect(latticeWidthOf(4096, { ownW: 6000, aL: 0.5 })).toBe(4096);
    expect(latticeWidthOf(4097, { ownW: 6000, aL: 0.5 })).toBeNull();
    // A 2x3 portrait at 2800: up to 4201 high, past 4096 though the width is not.
    expect(latticeWidthOf(2800, { ownW: 4000, aL: 1.5 })).toBeNull();
    expect(latticeWidthOf(2730, { ownW: 4000, aL: 1.5 })).toBe(2730); // 4096 high at most
    expect(latticeWidthOf(2731, { ownW: 4000, aL: 1.5 })).toBeNull(); // 4097
    // Square: 3999 × 4000 = 15.996 MP is under, 4000 × 4001 over.
    expect(latticeWidthOf(3999, { ownW: 6000, aL: 1 })).toBe(3999);
    expect(latticeWidthOf(4000, { ownW: 6000, aL: 1 })).toBeNull();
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

  it("is the box itself where it is not: off, another width (a zoom), past the caps", () => {
    for (const [p, on, why] of [
      [plan(1871, 1383), false, "off"],
      [plan(1870, 1383), true, "another width"],
      [null, true, "no plan"],
      [{ size: null }, true, "no size"],
    ]) {
      expect(stageBoxOf(rect, p, 2, { on }), why).toBe(rect);
    }
    // Past the caps: the longer side, a portrait plan's height, the pixels.
    const wide = { x: 0, y: 0, width: 2100, height: 1000 };
    expect(stageBoxOf(wide, plan(4200, 2000), 2, { on: true })).toBe(wide);
    const tall = { x: 0, y: 0, width: 1400, height: 2100 };
    expect(stageBoxOf(tall, plan(2800, 4200), 2, { on: true })).toBe(tall);
    const square = { x: 0, y: 0, width: 2000.25, height: 2000.25 };
    expect(stageBoxOf(square, plan(4001, 4001), 2, { on: true })).toBe(square);
    expect(stageBoxOf(null, plan(1, 1), 2, { on: true })).toBeNull();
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
  it("is the screen's up to its budget, lower past it", () => {
    expect(LAYER_CANVAS_PIXELS).toBe(16e6);
    expect(layerDensityOf({ width: 1440, height: 889 }, 2)).toBe(2);
    expect(layerDensityOf({ width: 2560, height: 1440 }, 2)).toBe(2); // 14.75 MP
    expect(layerDensityOf({ width: 1024, height: 681 }, 1)).toBe(1);
    // 3008 × 1692 at 2: (6017 × 3385) px, 20.37 MP, so 2 × √(16 / 20.37).
    expect(layerDensityOf({ width: 3008, height: 1692 }, 2)).toBeCloseTo(2 * Math.sqrt(16e6 / (6017 * 3385)), 12);
    expect(layerDensityOf({ width: 3008, height: 1692 }, 2)).toBeCloseTo(1.7726, 3);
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
  const layout = createTransition({ s1: entry.s1, blobs: entry.blobs, env: () => corpusEnv(entry.exif) }).layoutOf(entry.doc);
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
