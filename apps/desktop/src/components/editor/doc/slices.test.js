// The slices of the artboard (slices.js): where the panels are, in R and in whole pixels,
// on artboards of every kind, and what becomes of a region the user dragged when the
// artboard changes. The numbers are those of the probes the plan was made with, on a
// 6000 × 4000 photo.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { deepFreeze, validateDoc } from "../../../../shared/editDocument.mjs";
import { boxToPx, constrainCrop, d4Dims, mirrorGeometry, turnGeometry } from "../../../../shared/editGeometry.mjs";
import { windowsTile } from "../../../../shared/splitGeometry.mjs";
import { exportPixelsOf } from "../render/renderPlan";
import { corpusEnv, corpusGroups } from "../render/testing/saveCorpus";
import { setExportScale } from "./artboardCommands";
import { boardOf, patchBoard, photoOf, setGeometry } from "./commands";
import { applyTemplate } from "./frameCommands";
import { resolveArtboard } from "./layout";
import {
  KEEP_WITHIN, defaultRegion, initialSlices, keepSlices, panelAspectOf, reshapeRegion, resetSliceRegion, resolveSlices,
  resolveSlicesOf, setSliceAspect, setSliceCount, setSliceRegion, sliceInputsOf, sliceWindows, slicesAsRead, slicesOf,
} from "./slices";
import { builtin, openBoard } from "./testing/boardEdit";
import { EXIF, envOf, stubbedDocument } from "./testing/todaysFrame";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const CANON = EXIF["Canon R5"];
const ENV = envOf(CANON);
const S1 = { w: 6000, h: 4000 };
const layoutOf = (doc) => resolveArtboard(doc, ENV);
const ratioOf = (doc) => layoutOf(doc).size.w / layoutOf(doc).size.h;

const bare = (s1 = S1) => deepFreeze(openBoard({ s1 }).doc);
const withSize = (doc, patch) => deepFreeze(patchBoard(doc, { size: { ...boardOf(doc).size, ...patch } }));
const margins = (k) => ({ pad: { top: k, right: k, bottom: k, left: k } });
const framed = (id) => deepFreeze(applyTemplate(bare(), builtin(id), { exif: CANON }));
const geometry = (doc) => photoOf(doc).geometry;
const withGeometry = (doc, change) => deepFreeze(setGeometry(doc, change(geometry(doc))));
// The slices a photo opens with, and what else.
const sliced = (doc, patch) => deepFreeze(patchBoard(doc, { slices: { ...initialSlices(null), ...patch } }));
// Two 3:4 panels' worth of a 3:2 artboard: 0.5 × 1.5 / 0.5 = 1.5 = 2 × 0.75.
const DRAGGED = { x: 0.05, y: 0.1, w: 0.5, h: 0.5 };
const dragged = (doc, patch) => sliced(doc, { auto: false, region: DRAGGED, ...patch });
const near = (box, digits = 9) => Object.fromEntries(Object.entries(box).map(([side, value]) => [side, expect.closeTo(value, digits)]));
const widths = (windows) => windows.map(({ width }) => width);
// Where the slices of a document are, in whole pixels of its artboard at the photo's size.
function cut(doc) {
  const layout = layoutOf(doc);
  const board = exportPixelsOf(doc, layout, S1, { native: true });
  const { region, count } = resolveSlices(doc, layout);
  return { board, region, count, px: boxToPx(region, board.w, board.h), windows: sliceWindows(region, count, board) };
}

describe("the slices a photo opens with", () => {
  it("are 3:4, as many as fit, over the default region, unless a ratio is remembered", () => {
    const slices = { kind: "row", aspectKey: "3:4", custom: { w: 3, h: 4 }, count: null, auto: true, region: null };
    expect(initialSlices(null)).toEqual(slices);
    expect(initialSlices({ aspectKey: "4:5", custom: { width: 2, height: 3 } })).toEqual({ ...slices, aspectKey: "4:5", custom: { w: 2, h: 3 } });
    expect(initialSlices({ aspectKey: "custom", custom: { width: 7, height: 5 } })).toMatchObject({ aspectKey: "custom", custom: { w: 7, h: 5 } });
    // A custom ratio that is none is 3:4's; a ratio that is not one of them is not remembered.
    expect(initialSlices({ aspectKey: "custom", custom: { width: 0, height: 3 } })).toMatchObject({ aspectKey: "custom", custom: { w: 3, h: 4 } });
    expect(initialSlices({ aspectKey: "custom", custom: { width: 101, height: 3 } })).toMatchObject({ custom: { w: 3, h: 4 } });
    for (const odd of [{ aspectKey: "free" }, { aspectKey: "16:9", custom: { width: 2, height: 3 } }, "3:4", 7, []]) {
      expect(initialSlices(odd), JSON.stringify(odd)).toEqual(slices);
    }
  });

  it("are sound, and are an artboard's that has none", () => {
    expect(validateDoc(sliced(bare()))).toEqual([]);
    expect(validateDoc(dragged(bare(), { aspectKey: "custom", custom: { w: 7, h: 5 }, count: 3 }))).toEqual([]);
    expect(slicesOf({ slices: null })).toEqual(initialSlices(null));
    const own = { ...initialSlices(null), count: 4 };
    expect(slicesOf({ slices: own })).toBe(own);
  });

  it("have panels of their ratio, a custom one's own or else 3:4's", () => {
    expect(panelAspectOf(initialSlices(null))).toBe(0.75);
    expect(panelAspectOf({ aspectKey: "9:16", custom: null })).toBe(9 / 16);
    expect(panelAspectOf({ aspectKey: "custom", custom: { w: 2, h: 3 } })).toBe(2 / 3);
    expect(panelAspectOf({ aspectKey: "custom", custom: null })).toBe(0.75);
    expect(panelAspectOf({ aspectKey: "custom", custom: { w: 0, h: 3 } })).toBe(0.75);
  });
});

// The largest p × k in the middle of the whole artboard (D8): what a frame, margins or a
// ratio add is in it, and cut where the panels are another shape.
describe("the default region", () => {
  const DEFAULTS = [
    // board (px), count, region (normalized), region (px), panel widths
    ["no frame", () => bare(), [6000, 4000], 2, { x: 0, y: 0, w: 1, h: 1 }, { x: 0, y: 0, w: 6000, h: 4000 }, [3000, 3000]],
    ["a 1:1 ratio", () => withSize(bare(), { aspect: "1:1" }), [6000, 6000], 2, { x: 0, y: 0.16667, w: 1, h: 0.66667 }, { x: 0, y: 1000, w: 6000, h: 4000 }, [3000, 3000]],
    ["a 9:16 ratio", () => withSize(bare(), { aspect: "9:16" }), [6000, 10667], 2, { x: 0, y: 0.3125, w: 1, h: 0.375 }, { x: 0, y: 3333, w: 6000, h: 4000 }, [3000, 3000]],
    ["margins of 0.1", () => withSize(bare(), margins(0.1)), [6800, 4800], 2, { x: 0, y: 0.02778, w: 1, h: 0.94444 }, { x: 0, y: 133, w: 6800, h: 4533 }, [3400, 3400]],
    ["bar-id", () => framed("bar-id"), [6000, 4732], 2, { x: 0, y: 0.07735, w: 1, h: 0.84531 }, { x: 0, y: 366, w: 6000, h: 4000 }, [3000, 3000]],
    ["blur-story", () => framed("blur-story"), [6540, 11627], 2, { x: 0, y: 0.3125, w: 1, h: 0.375 }, { x: 0, y: 3633, w: 6540, h: 4360 }, [3270, 3270]],
    ["camera-screen", () => framed("camera-screen"), [2545, 2156], 2, { x: 0, y: 0.1065, w: 1, h: 0.78701 }, { x: 0, y: 230, w: 2545, h: 1697 }, [1273, 1272]],
  ];

  it.each(DEFAULTS)("on %s", (_name, make, [w, h], count, region, px, panels) => {
    const doc = sliced(make());
    const at = cut(doc);
    expect(at.board).toEqual({ w, h });
    expect(at.count).toBe(count);
    expect(at.region).toEqual(near(region, 4));
    expect(at.px).toEqual(px);
    expect(widths(at.windows)).toEqual(panels);
    expect(windowsTile(at.windows, at.board)).toBe(true);
    // Exactly the panels' shape in R; not written into the document.
    expect((at.region.w * ratioOf(doc)) / at.region.h).toBeCloseTo(0.75 * count, 12);
    expect(boardOf(doc).slices.region).toBe(null);
  });

  it("is the whole width, or the whole height, in the middle", () => {
    expect(defaultRegion(1.5, 1.5)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    expect(defaultRegion(1.5, 2)).toEqual(near({ x: 0, y: 0.125, w: 1, h: 0.75 }));
    expect(defaultRegion(3, 2.25)).toEqual(near({ x: 0.125, y: 0, w: 0.75, h: 1 }));
  });

  // 2400 × 800 at 3:4 is four panels to the pixel, the whole of it (as e2e/33-split.spec.js has it).
  it("of a photo four panels wide to the pixel is all of it", () => {
    const at = cut(sliced(bare({ w: 2400, h: 800 })));
    expect(at.count).toBe(4);
    expect(at.region).toEqual(near({ x: 0, y: 0, w: 1, h: 1 }));
  });
});

describe("the count", () => {
  const auto = (aspect, aspectKey, cropped = false) => resolveSlicesOf({ ...initialSlices(null), aspectKey }, { aspect, cropped }).count;

  it("is as many panels as fit the artboard, two at least and ten at most", () => {
    expect(auto(3, "1:1")).toBe(3);
    expect(auto(3, "3:4")).toBe(4);
    expect(auto(999 / 666, "3:4")).toBe(2);
    expect(auto(1, "3:4")).toBe(2);
    expect(auto(20, "1:1")).toBe(10);
  });

  // In R a 3:1 artboard can be a float short of it (0.009 R by 0.003 R is 2.9999999999999996):
  // it is still four panels. A photo's own pixels are not taken to be more than they are.
  it("of an artboard a float short of so many is that many; of one a pixel short, one less", () => {
    const aspect = (3 * 0.75 * 4) / 1000 / (3 / 1000);
    expect(aspect).toBe(2.9999999999999996);
    expect(auto(aspect, "3:4")).toBe(4);
    expect(auto(3999 / 1000, "1:1")).toBe(3);
  });

  it("of a crop is given some slack (CROP_COUNT_SLACK)", () => {
    expect(auto(1799 / 800, "3:4", true)).toBe(3);
    expect(auto(1799 / 800, "3:4", false)).toBe(2);
  });

  it("asked for is that many, clamped", () => {
    for (const [count, is] of [[3, 3], [1, 2], [12, 10]]) {
      expect(resolveSlicesOf({ ...initialSlices(null), count }, { aspect: 1.5, cropped: false }).count).toBe(is);
    }
  });

  it("of a dragged region is the one it has", () => {
    // 0.5 × 3 / 0.5 = 3 = 4 × 0.75: four panels on a 3:1 artboard, whatever fits it.
    expect(resolveSlicesOf({ ...initialSlices(null), auto: false, region: DRAGGED }, { aspect: 3, cropped: false }).count).toBe(4);
    expect(resolveSlicesOf({ ...initialSlices(null), auto: false, region: DRAGGED }, { aspect: 1.5, cropped: false }).count).toBe(2);
  });

  it("goes by the artboard's shape and whether the photo is cropped, the same for everyone", () => {
    const doc = sliced(bare());
    expect(sliceInputsOf(doc, layoutOf(doc))).toEqual({ aspect: 1.5, cropped: false });
    const cropped = withGeometry(doc, (g) => ({ ...g, crop: { cx: 0.25, cy: 0.5, w: 0.5, h: 1 } }));
    expect(sliceInputsOf(cropped, layoutOf(cropped))).toEqual({ aspect: 0.75, cropped: true });
    const turned = withGeometry(doc, (g) => turnGeometry(g, 1));
    expect(sliceInputsOf(turned, layoutOf(turned))).toEqual({ aspect: expect.closeTo(2 / 3, 12), cropped: false });
    expect(sliceInputsOf(doc, null)).toEqual({ aspect: null, cropped: false });
  });
});

describe("the panels in whole pixels", () => {
  it("tile the region left to right, and are a pixel apart in width at most", () => {
    expect(sliceWindows({ x: 0, y: 0, w: 1, h: 1 }, 2, { w: 1001, h: 600 })).toEqual([
      { left: 0, top: 0, width: 501, height: 600 },
      { left: 501, top: 0, width: 500, height: 600 },
    ]);
    expect(widths(sliceWindows({ x: 0, y: 0, w: 1, h: 1 }, 3, { w: 1001, h: 600 }))).toEqual([334, 333, 334]);
    const board = { w: 4001, h: 2999 };
    const region = { x: 0.1013, y: 0.0721, w: 0.7777, h: 0.8123 };
    const R = boxToPx(region, board.w, board.h);
    for (let count = 2; count <= 10; count++) {
      const windows = sliceWindows(region, count, board);
      expect(windows).toHaveLength(count);
      expect(windowsTile(windows, board)).toBe(true);
      expect(windows[0].left).toBe(R.x);
      expect(widths(windows).reduce((sum, width) => sum + width, 0)).toBe(R.w);
      expect(Math.max(...widths(windows)) - Math.min(...widths(windows))).toBeLessThanOrEqual(1);
    }
  });

  it("are none under a pixel wide, or without a region or an artboard", () => {
    expect(sliceWindows({ x: 0.5, y: 0, w: 0.0005, h: 1 }, 10, { w: 6000, h: 4000 })).toBe(null);
    expect(widths(sliceWindows({ x: 0.5, y: 0, w: 0.0005, h: 1 }, 3, { w: 6000, h: 4000 }))).toEqual([1, 1, 1]);
    expect(sliceWindows(null, 2, { w: 6000, h: 4000 })).toBe(null);
    expect(sliceWindows({ x: 0, y: 0, w: 1, h: 1 }, 2, null)).toBe(null);
  });
});

// Read on the artboard there is now: exactly p × k about its centre (3.3).
describe("a dragged region, as it is read", () => {
  const slices = { ...initialSlices(null), auto: false, region: DRAGGED };

  it("on an artboard 0.3% wider is its panels' shape exactly, and the same read again", () => {
    const aspect = 1.5 * 1.003;
    const { region, count } = resolveSlicesOf(slices, { aspect, cropped: false });
    expect(count).toBe(2);
    expect((region.w * aspect) / region.h).toBeCloseTo(1.5, 12);
    // About its centre, the long side cut short.
    expect(region).toEqual(near({ x: 0.3 - region.w / 2, y: 0.1, w: (0.5 * 1.5) / aspect, h: 0.5 }));
    const again = { ...slices, region };
    expect(resolveSlicesOf(again, { aspect, cropped: false }).region).toBe(region);
  });

  it("on one a float from its shape is the one stored", () => {
    // Two 1:1 panels on a 9:16 artboard: 0.8 × 0.5625 / 0.225 = 2.
    const square = { ...initialSlices(null), aspectKey: "1:1", auto: false, region: { x: 0.1, y: 0.4, w: 0.8, h: 0.225 } };
    for (const aspect of [0.5625, 0.5625000000000001]) expect(resolveSlicesOf(square, { aspect, cropped: false }).region).toBe(square.region);
  });

  it("stays on the artboard where it is cut short at an edge", () => {
    const edge = { ...slices, region: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 } };
    const { region } = resolveSlicesOf(edge, { aspect: 1.5 * 0.99, cropped: false });
    expect(region.x + region.w).toBeLessThanOrEqual(1 + 1e-12);
    expect(region.y + region.h).toBeLessThanOrEqual(1 + 1e-12);
    expect(region.y).toBeGreaterThanOrEqual(0.5);
  });

  it("of slices that say they were dragged and have no region is the default one", () => {
    const { region } = resolveSlicesOf({ ...initialSlices(null), auto: false, region: null }, { aspect: 1.5, cropped: false });
    expect(region).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });

  it("is nowhere without an artboard to be on", () => {
    expect(resolveSlicesOf(slices, { aspect: null, cropped: false })).toEqual({ region: null, count: 2 });
  });

  // What another rendition of another shape keeps of them (editHistory.setPhoto).
  it("is what slicesAsRead stores: the same slices where that is what they hold, or are not dragged", () => {
    const aspect = 1.5 * 1.003;
    expect(slicesAsRead(slices, { aspect, cropped: false })).toEqual({ ...slices, region: resolveSlicesOf(slices, { aspect, cropped: false }).region });
    expect(slicesAsRead(slices, { aspect: 1.5, cropped: false })).toBe(slices);
    const auto = initialSlices(null);
    expect(slicesAsRead(auto, { aspect, cropped: false })).toBe(auto);
    expect(slicesAsRead(slices, { aspect: null, cropped: false })).toBe(slices);
  });
});

// 3.3's 0.5% rule, in the step that changes the artboard (probe `rule`).
describe("a dragged region over a step that changes the artboard", () => {
  const keep = (before, after) => keepSlices(before, after, layoutOf);
  const straightened = (g) => constrainCrop({ ...g, angle: 7 }, d4Dims(g.orient, S1.w, S1.h));
  const CHANGES = [
    ["margins of 0.004 (0.265%)", (doc) => withSize(doc, margins(0.004)), true],
    ["margins of 0.02 (1.30%)", (doc) => withSize(doc, margins(0.02)), false],
    ["a quarter turn (125%)", (doc) => withGeometry(doc, (g) => turnGeometry(g, 1)), false],
    ["bar-id (18.3%)", (doc) => deepFreeze(applyTemplate(doc, builtin("bar-id"), { exif: CANON })), false],
    ["a half turn", (doc) => withGeometry(doc, (g) => turnGeometry(turnGeometry(g, 1), 1)), true],
    ["a mirror", (doc) => withGeometry(doc, (g) => mirrorGeometry(g, "h")), true],
    ["straightening by 7°", (doc) => withGeometry(doc, straightened), true],
    ["another export size", (doc) => deepFreeze(setExportScale(doc, { mode: "long-edge", px: 2048 })), true],
  ];

  it.each(CHANGES)("%s", (_name, change, kept) => {
    const before = dragged(bare());
    const after = change(before);
    expect(after).not.toEqual(before);
    const out = keep(before, after);
    if (kept) {
      expect(out).toBe(after);
      return;
    }
    // The default region, of the ratio and the count there were.
    expect(boardOf(out).slices).toEqual({ ...boardOf(before).slices, auto: true, region: null });
    expect(validateDoc(out)).toEqual([]);
    // Nothing else of the step.
    expect({ ...boardOf(out), slices: null }).toEqual({ ...boardOf(after), slices: null });
  });

  // Each step under 0.5%, more than that together: the step it is more in (probe sk/drift).
  it.each([[0.0047, 3, 2], [0.004, 5, 2], [0.002, 5, 3]])("over steps of %f each, %i of them, is the default from step %i", (by, steps, from) => {
    let doc = dragged(bare());
    const slices = boardOf(doc).slices;
    for (let n = 1; n <= steps; n++) {
      const after = withGeometry(doc, (g) => ({ ...g, crop: { ...g.crop, w: (1 - by) ** n } }));
      doc = keep(doc, after);
      expect(Math.abs((DRAGGED.w * ratioOf(doc)) / DRAGGED.h / 1.5 - 1) > KEEP_WITHIN).toBe(n >= from);
      expect(boardOf(doc).slices.auto, `step ${n}`).toBe(n >= from);
      if (n < from) expect(boardOf(doc).slices).toBe(slices);
    }
  });

  // Two 3:4 panels' region of a square artboard is three panels' once it is 3:2: which its
  // shape alone does not tell.
  it("of an automatic count is the default where the artboard takes another count", () => {
    const before = dragged(withSize(bare(), { aspect: "1:1" }), { region: { x: 0.05, y: 0.2, w: 0.9, h: 0.6 } });
    const after = withSize(before, { aspect: null });
    expect(resolveSlices(after, layoutOf(after)).count).toBe(3);
    expect(boardOf(keep(before, after)).slices).toMatchObject({ count: null, auto: true, region: null });
  });

  it("of a count asked for keeps that count", () => {
    const before = dragged(bare(), { count: 3, region: { x: 0, y: 0.1, w: 1, h: 2 / 3 } });
    expect(boardOf(keep(before, withSize(before, margins(0.02)))).slices).toMatchObject({ count: 3, auto: true, region: null });
    const little = withSize(before, margins(0.004));
    expect(keep(before, little)).toBe(little);
  });

  it("is left alone by a step that set the slices, and so is a default one", () => {
    const before = dragged(bare());
    const after = setSliceRegion(withSize(before, margins(0.02)), { x: 0.1, y: 0.1, w: 0.4, h: 0.4 });
    expect(keep(before, after)).toBe(after);
    const auto = sliced(bare());
    const turned = withGeometry(auto, (g) => turnGeometry(g, 1));
    expect(keep(auto, turned)).toBe(turned);
    const none = deepFreeze(patchBoard(bare(), { slices: null }));
    const wider = withSize(none, margins(0.02));
    expect(keep(none, wider)).toBe(wider);
  });
});

describe("the slices' commands", () => {
  const at = (doc) => boardOf(doc).slices;
  // A small region of two 3:4 panels, about (0.4, 0.45).
  const SMALL = { x: 0.3, y: 0.35, w: 0.2, h: 0.2 };

  it("leave the document as it is where nothing changes", () => {
    const doc = sliced(bare());
    const layout = layoutOf(doc);
    expect(setSliceAspect(doc, "3:4", undefined, layout)).toBe(doc);
    expect(setSliceAspect(doc, "3:4", { w: 3, h: 4 }, layout)).toBe(doc);
    expect(setSliceCount(doc, null, layout)).toBe(doc);
    expect(resetSliceRegion(doc)).toBe(doc);
    const moved = setSliceRegion(doc, DRAGGED);
    expect(setSliceRegion(moved, { ...DRAGGED })).toBe(moved);
    const threes = setSliceCount(doc, 3, layout);
    expect(setSliceCount(threes, 3, layout)).toBe(threes);
    // An artboard of none has those a photo opens with.
    const none = deepFreeze(patchBoard(bare(), { slices: null }));
    expect(resetSliceRegion(none)).toBe(none);
    expect(setSliceAspect(none, "3:4", undefined, layout)).toBe(none);
  });

  it("set the ratio, the count and the region, and back to the default one", () => {
    const doc = sliced(bare());
    const layout = layoutOf(doc);
    expect(at(setSliceAspect(doc, "4:5", undefined, layout))).toEqual({ ...at(doc), aspectKey: "4:5" });
    expect(at(setSliceAspect(doc, "custom", { w: 7, h: 5 }, layout))).toEqual({ ...at(doc), aspectKey: "custom", custom: { w: 7, h: 5 } });
    expect(at(setSliceCount(doc, 4, layout))).toEqual({ ...at(doc), count: 4 });
    expect(at(setSliceCount(doc, 12, layout)).count).toBe(10);
    const moved = setSliceRegion(doc, DRAGGED);
    expect(at(moved)).toEqual({ ...at(doc), auto: false, region: DRAGGED });
    expect(at(resetSliceRegion(moved))).toEqual(at(doc));
    for (const made of [moved, setSliceCount(moved, 3, layout), setSliceAspect(moved, "custom", { w: 2, h: 3 }, layout)]) {
      expect(validateDoc(made)).toEqual([]);
    }
  });

  it("refuse what is no ratio or count", () => {
    const doc = sliced(bare());
    expect(() => setSliceAspect(doc, "free", undefined, layoutOf(doc))).toThrow(RangeError);
    expect(() => setSliceAspect(doc, "custom", { w: 0, h: 3 }, layoutOf(doc))).toThrow(RangeError);
    expect(() => setSliceCount(doc, 2.5, layoutOf(doc))).toThrow(RangeError);
  });

  // useSplitTool.test.js: a corner dragged in, then 1:1 clicked, is the largest 1:1 box
  // about where it was; clicked again, the same.
  it("give a dragged region another shape about its centre, as large as the artboard has", () => {
    const doc = dragged(bare(), { region: SMALL });
    const layout = layoutOf(doc);
    // As many 1:1 panels as fit 3:2, at least two: 2 wide, so the whole width.
    const square = setSliceAspect(doc, "1:1", undefined, layout);
    expect(at(square)).toMatchObject({ aspectKey: "1:1", auto: false, count: null });
    expect(at(square).region).toEqual(near({ x: 0, y: 0.075, w: 1, h: 0.75 }));
    expect(setSliceAspect(square, "1:1", undefined, layout)).toBe(square);
    // Three 3:4 panels about the same centre; then as many as fit, two: the whole of it.
    const three = setSliceCount(doc, 3, layout);
    expect(at(three).region).toEqual(near({ x: 0, y: 0.45 - 1 / 3, w: 1, h: 2 / 3 }));
    expect(at(setSliceCount(three, null, layout))).toMatchObject({ count: null, auto: false, region: near({ x: 0, y: 0, w: 1, h: 1 }) });
    // Read back, it is what it was made.
    expect(resolveSlices(three, layout)).toEqual({ region: at(three).region, count: 3 });
  });

  it("make a region at an edge larger and keep it on the artboard", () => {
    const region = reshapeRegion({ x: 0.8, y: 0.8, w: 0.2, h: 0.2 }, 2, 1.5);
    expect(region).toEqual(near({ x: 0, y: 0.25, w: 1, h: 0.75 }));
    const tall = reshapeRegion({ x: 0.9, y: 0, w: 0.1, h: 0.3 }, 0.75, 1.5);
    expect(tall).toEqual(near({ x: 0.5, y: 0, w: 0.5, h: 1 }));
  });
});

// M5, the half of it there is before the export cuts by these: on every document of the
// save corpus, its photo's pixels known to the layout, at any export size, the panels tile
// the region at the photo's own size, and that size is the same whatever is exported.
describe("the panels of the save corpus", () => {
  const VARIANTS = [
    {},
    { aspectKey: "1:1", count: 4 },
    { aspectKey: "custom", custom: { w: 7, h: 5 } },
    { aspectKey: "9:16", auto: false, region: { x: 0.1, y: 0.2, w: 0.3, h: 0.5 } },
  ];

  it.each(Object.entries(corpusGroups()))("%s", (_name, make) => {
    let cuts = 0;
    for (const { doc, s1, exif } of make()) {
      const env = { ...corpusEnv(exif), renditions: { [photoOf(doc).source.sid]: s1 } };
      const layout = resolveArtboard(doc, env);
      const board = exportPixelsOf(doc, layout, s1, { native: true });
      if (!board) continue;
      const smaller = setExportScale(doc, { mode: "long-edge", px: 640 });
      expect(exportPixelsOf(smaller, resolveArtboard(smaller, env), s1, { native: true })).toEqual(board);
      for (const variant of VARIANTS) {
        const { region, count } = resolveSlices(sliced(doc, variant), layout);
        const R = boxToPx(region, board.w, board.h);
        const windows = sliceWindows(region, count, board);
        if (R.w < count) {
          expect(windows).toBe(null);
          continue;
        }
        expect(windowsTile(windows, board)).toBe(true);
        expect(widths(windows).reduce((sum, width) => sum + width, 0)).toBe(R.w);
        cuts += 1;
      }
    }
    expect(cuts).toBeGreaterThan(0);
  });
});
