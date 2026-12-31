import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { deepFreeze, docEquals, validateDoc } from "../../../../shared/editDocument.mjs";
import { geometryFromLegacy, turnGeometry } from "../../../../shared/editGeometry.mjs";
import { ASPECTS } from "../../../../shared/aspectRatios.mjs";
import { followTurn, orientationOf, setExportScale } from "./artboardCommands";
import { setCrop, setMargins, setRatio } from "./canvasCommands";
import { boardOf, patchBoard, photoOf } from "./commands";
import { applyTemplate, removeFrame } from "./frameCommands";
import { resolveArtboard } from "./layout";
import { builtin, openBoard } from "./testing/boardEdit";
import { geometry, opened } from "./testing/edit";
import { EXIF, envOf, stubbedDocument } from "./testing/todaysFrame";
import { turnedBoard } from "./testing/turnedBoard";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const CANON = EXIF["Canon R5"];
const ENV = envOf(CANON);
const layoutOf = (doc) => resolveArtboard(doc, ENV);
const sizeOf = (doc) => layoutOf(doc).size;
const ratioOf = (doc) => sizeOf(doc).w / sizeOf(doc).h;
const aspectOf = (doc) => boardOf(doc).size.aspect;
const turned = (doc) => deepFreeze(turnedBoard(doc, layoutOf));
const orientation = (doc) => orientationOf(doc, layoutOf(doc));

// A 6000 × 4000 photo, and what else the artboard has.
const bare = () => deepFreeze(openBoard().doc);
const withSize = (doc, patch) => deepFreeze(patchBoard(doc, { size: { ...boardOf(doc).size, ...patch } }));
const margins = (k) => ({ pad: { top: k, right: k, bottom: k, left: k } });
const framed = (id) => deepFreeze(applyTemplate(bare(), builtin(id), { exif: CANON }));

// What the photo's own ratio can be of: the photo, its margins and its camera.
const OWN = {
  "a bare 3:2": () => bare(),
  "margins of 0.1": () => withSize(bare(), margins(0.1)),
  "bar-id": () => framed("bar-id"),
  "camera-screen": () => framed("camera-screen"),
};

// The photo's own ratio the other way round, which an older edit can have, is of the photo as it
// is now: the margins, a crop and the photo turned, each a step of the history's, which has the
// ratio follow (followTurn, editHistory.js).
describe("the photo's own ratio the other way round, through what is written after", () => {
  // The edit there is once `change` is made of a photo nothing is done to: its first step.
  const edited = (change = (doc) => doc) => {
    const h = opened();
    const { doc } = h.live;
    h.open(deepFreeze(change(doc)));
    return h;
  };
  const cutTo = (box) => ({ crop: geometryFromLegacy({ normalizedCrop: box }).crop });
  const withMargins = (h, k) => h.record((doc, { head }) => setMargins(doc, margins(k).pad, head));
  // Another geometry of `from`'s photo, live, as a drag of the crop has it: there and back in
  // one step.
  const live = (h, from, geometryOf) => h.apply((doc, { head }) => setCrop(doc, geometryOf(photoOf(from).geometry), { head, from }), { from });
  const aQuarter = (now) => turnGeometry(now, 1);
  const asItWas = (now) => now;

  it("stays the photo's through a margin, and picked is no ratio", () => {
    const h = edited(turned);
    withMargins(h, 0.05);
    expect(h.problems).toEqual([]);
    expect(orientation(h.live.doc)).toEqual({ cell: "photo", inverted: true });
    // The photo (1.5 × 1) and its margins (0.1 each way), the other way round.
    expect(ratioOf(h.live.doc)).toBeCloseTo(1.1 / 1.6, 9);
    h.record((doc, { head }) => setRatio(doc, null, head));
    expect(aspectOf(h.live.doc)).toBe(null);
    expect(sizeOf(h.live.doc).w).toBeCloseTo(1.6, 9);
    expect(sizeOf(h.live.doc).h).toBeCloseTo(1.1, 9);
  });

  it("stays the photo's through a crop and the photo turned", () => {
    const h = edited(turned);
    geometry(h, cutTo({ x: 0, y: 0, width: 0.5, height: 1 }));
    expect(orientation(h.live.doc)).toEqual({ cell: "photo", inverted: true });
    expect(ratioOf(h.live.doc)).toBeCloseTo(4 / 3, 9);
    h.recordGeometry(turnGeometry(photoOf(h.live.doc).geometry, 1));
    expect(orientation(h.live.doc)).toEqual({ cell: "photo", inverted: true });
    expect(ratioOf(h.live.doc)).toBeCloseTo(3 / 4, 9);
  });

  // A square crop of a 6000 × 4000 photo is 4001 × 4000, which the layout lays out the same
  // either way round.
  it.each([[4000, 0], [4001, 0], [4001, 0.05]])("is no ratio once the photo is cropped square to the pixel: %i px wide, margins of %d", (width, k) => {
    const h = edited((doc) => turned(withSize(doc, margins(k))));
    geometry(h, cutTo({ x: 0.2, y: 0, width: width / 6000, height: 1 }));
    expect(aspectOf(h.live.doc)).toBe(null);
    expect(orientation(h.live.doc)).toEqual({ cell: "photo", inverted: false });
  });

  it("is the other way round still where the crop is two pixels from square", () => {
    const h = edited(turned);
    geometry(h, cutTo({ x: 0.2, y: 0, width: 4004 / 6000, height: 1 }));
    expect(ratioOf(h.live.doc)).toBeCloseTo(4000 / 4004, 9);
    expect(orientation(h.live.doc)).toEqual({ cell: "photo", inverted: true });
  });

  // The photo turned there and back is the document it was, not a step of nothing
  // (editHistory.sequences, clearedAndBackTurned).
  it("is the ratio as it was stored, the photo turned there and back", () => {
    const h = edited((doc) => withSize(doc, { aspect: "1:1.5" }));
    const { doc } = h.live;
    expect(orientation(doc)).toEqual({ cell: "photo", inverted: true });
    live(h, doc, aQuarter);
    expect(ratioOf(h.live.doc)).toBeCloseTo(1.5, 9);
    live(h, doc, asItWas);
    expect(boardOf(h.live.doc).size).toEqual(boardOf(doc).size);
  });

  // The photo's own ratio in numbers, not turned (an agent's document can have it): the
  // photo on its side has it as its own turned, but the step has not. It was the other way
  // round after the photo was turned there and back in one step.
  it.each(["1.5:1", { w: 3, h: 2 }])("is not what a ratio of the step's own becomes while the photo is on its side: %j", (aspect) => {
    const h = edited((doc) => withSize(doc, { aspect }));
    const { doc } = h.live;
    expect(orientation(doc)).toEqual({ cell: "photo", inverted: false });
    live(h, doc, aQuarter);
    expect(orientation(h.live.doc)).toEqual({ cell: "photo", inverted: true });
    live(h, doc, asItWas);
    expect(docEquals(h.live.doc, doc)).toBe(true);
  });

  it("leaves a ratio of its own, and one picked, as it is", () => {
    // 2:3 is one to pick, though this photo's own is that the other way round.
    for (const aspect of ["4:5", "2:3", "7:3", { w: 7, h: 3 }]) {
      const h = edited((doc) => withSize(doc, { aspect }));
      const { doc } = h.live;
      withMargins(h, 0.05);
      expect(orientation(h.live.doc)).toEqual(orientation(doc));
      expect(ratioOf(h.live.doc)).toBeCloseTo(ratioOf(doc), 9);
    }
    const h = edited(turned);
    const picked = (make) => {
      h.record(make);
      const aspect = aspectOf(h.live.doc);
      h.undo();
      return aspect;
    };
    expect(picked((doc, { head }) => setMargins(setRatio(doc, "4:5", head), margins(0.05).pad, head))).toBe("4:5");
    expect(picked((doc, { head }) => setRatio(doc, null, head))).toBe(null);
  });

  it("is only of an artboard that hugs its photo: any other is left as it is", () => {
    const doc = turned(bare());
    const fixed = patchBoard(doc, { size: { mode: "fixed", w: 1080, h: 1350 } });
    expect(followTurn(fixed, [doc], layoutOf)).toBe(fixed);
    const wider = withSize(doc, margins(0.05));
    expect(followTurn(wider, [null, doc], (of) => ({ ...layoutOf(of), photo: null }))).toBe(wider);
    expect(aspectOf(followTurn(wider, [null, doc], layoutOf))).toEqual({ w: expect.closeTo(1.1, 9), h: expect.closeTo(1.6, 9) });
  });
});

describe("orientationOf", () => {
  it.each(ASPECTS)("%s is what is lit, in words and in numbers", (aspect) => {
    const [w, h] = aspect.split(":").map(Number);
    expect(orientation(withSize(bare(), { aspect }))).toEqual({ cell: aspect, inverted: false });
    // In numbers the photo's own is meant first: 3:2 here, and that the other way round.
    const own = { "3:2": { cell: "photo", inverted: false }, "2:3": { cell: "photo", inverted: true } };
    expect(orientation(withSize(bare(), { aspect: { w, h } }))).toEqual(own[aspect] ?? { cell: aspect, inverted: false });
  });

  it.each([
    ["no ratio", (doc) => doc, { cell: "photo", inverted: false }],
    ["the photo's the other way round", turned, { cell: "photo", inverted: true }],
    ["one of none there are", (doc) => withSize(doc, { aspect: "7:3" }), { cell: null, inverted: false }],
    ["one of none there are, in numbers", (doc) => withSize(doc, { aspect: { w: 3, h: 7 } }), { cell: null, inverted: false }],
  ])("%s", (_name, make, expected) => {
    expect(orientation(make(bare()))).toEqual(expected);
  });

  it.each(Object.entries(OWN))("%s: the photo's own is the ratio with all that is around it", (_name, make) => {
    const doc = make();
    expect(orientation(doc)).toEqual({ cell: "photo", inverted: false });
    const once = turned(doc);
    expect(ratioOf(once)).toBeCloseTo(1 / ratioOf(doc), 9);
    expect(orientation(once)).toEqual({ cell: "photo", inverted: true });
  });

  it("is only of an artboard that hugs its photo", () => {
    const doc = withSize(bare(), { aspect: "4:5" });
    expect(() => orientationOf(doc, { ...layoutOf(doc), photo: null })).toThrow(RangeError);
    expect(() => orientationOf(doc, null)).toThrow(RangeError);
  });
});

describe("setExportScale", () => {
  it("is the artboard's own size, or a long edge in whole px", () => {
    const doc = bare();
    const out = deepFreeze(setExportScale(doc, { mode: "long-edge", px: 2048 }));
    expect(boardOf(out).export.scale).toEqual({ mode: "long-edge", px: 2048 });
    expect(validateDoc(out)).toEqual([]);
    expect(docEquals(setExportScale(out, { mode: "native" }), doc)).toBe(true);
  });

  it("is the document itself where that is the scale there is", () => {
    const doc = deepFreeze(setExportScale(bare(), { mode: "long-edge", px: 4096 }));
    expect(setExportScale(doc, { mode: "long-edge", px: 4096 })).toBe(doc);
    expect(setExportScale(bare(), { mode: "native" })).toEqual(bare());
  });

  it.each([
    [null], [{}], [{ mode: "width", px: 2048 }], [{ mode: "factor", k: 2 }], [{ mode: "long-edge" }], [{ mode: "long-edge", px: 0 }],
    [{ mode: "long-edge", px: 2048.5 }], [{ mode: "long-edge", px: "2048" }], [{ mode: "long-edge", px: Infinity }], [{ mode: "native", px: 2048 }],
  ])("is not %j", (scale) => {
    expect(() => setExportScale(bare(), scale)).toThrow(RangeError);
  });

  it("is kept over a template put on and taken away", () => {
    const doc = deepFreeze(setExportScale(bare(), { mode: "long-edge", px: 2048 }));
    const framed = deepFreeze(applyTemplate(doc, builtin("bar-id"), { exif: CANON }));
    expect(boardOf(framed).export.scale).toEqual({ mode: "long-edge", px: 2048 });
    // Clear, with and without what was put on the artboard.
    for (const keepPlaced of [true, false]) {
      expect(boardOf(removeFrame(framed, { keepPlaced })).export.scale, String(keepPlaced)).toEqual({ mode: "long-edge", px: 2048 });
    }
  });
});
