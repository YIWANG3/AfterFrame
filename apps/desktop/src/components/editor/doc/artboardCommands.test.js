import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { deepFreeze, docEquals, validateDoc } from "../../../../shared/editDocument.mjs";
import { orientationOf, rotateArtboard, setExportScale } from "./artboardCommands";
import { boardOf, patchBoard, photoOf } from "./commands";
import { applyTemplate, frameOf, patchOverride, removeFrame } from "./frameCommands";
import { resolveArtboard } from "./layout";
import { builtin, openBoard } from "./testing/boardEdit";
import { EXIF, envOf, stubbedDocument } from "./testing/todaysFrame";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const CANON = EXIF["Canon R5"];
const ENV = envOf(CANON);
const layoutOf = (doc) => resolveArtboard(doc, ENV);
const sizeOf = (doc) => layoutOf(doc).size;
const ratioOf = (doc) => sizeOf(doc).w / sizeOf(doc).h;
const aspectOf = (doc) => boardOf(doc).size.aspect;
const rotate = (doc) => deepFreeze(rotateArtboard(doc, layoutOf(doc)));
const orientation = (doc) => orientationOf(doc, layoutOf(doc));

// A 6000 × 4000 photo, and what else the artboard has.
const bare = () => deepFreeze(openBoard().doc);
const withSize = (doc, patch) => deepFreeze(patchBoard(doc, { size: { ...boardOf(doc).size, ...patch } }));
const margins = (k) => ({ pad: { top: k, right: k, bottom: k, left: k } });
const framed = (id) => deepFreeze(applyTemplate(bare(), builtin(id), { exif: CANON }));

// 16.8 M1: the eight.
const CASES = {
  "a bare 3:2": () => bare(),
  "margins of 0.1": () => withSize(bare(), margins(0.1)),
  "4:5 and margins of 0.05": () => withSize(bare(), { aspect: "4:5", ...margins(0.05) }),
  "1:1": () => withSize(bare(), { aspect: "1:1" }),
  "9:16": () => withSize(bare(), { aspect: "9:16" }),
  "bar-id": () => framed("bar-id"),
  "blur-story": () => framed("blur-story"),
  "camera-screen": () => framed("camera-screen"),
};
const EACH = Object.entries(CASES);

describe("rotateArtboard", () => {
  it.each(EACH)("%s: turned twice is as it was, and sound", (_name, make) => {
    const doc = make();
    const once = rotate(doc);
    expect(validateDoc(once, { transition: true })).toEqual([]);
    expect(docEquals(rotate(once), doc)).toBe(true);
  });

  it.each(EACH)("%s: is the ratio the other way, and the photo as it was", (_name, make) => {
    const doc = make();
    const once = rotate(doc);
    expect(ratioOf(once)).toBeCloseTo(1 / ratioOf(doc), 9);
    expect(photoOf(once).geometry).toBe(photoOf(doc).geometry);
    expect(boardOf(once).size.pad).toBe(boardOf(doc).size.pad);
    // The photo keeps an edge, and the margins make the rest: it is not turned.
    expect(layoutOf(once).photo.box.w).toBeCloseTo(layoutOf(doc).photo.box.w, 12);
    expect(layoutOf(once).photo.box.h).toBeCloseTo(layoutOf(doc).photo.box.h, 12);
  });

  it("is a preset the other way: 4:5 is 5:4, and back", () => {
    const doc = withSize(bare(), { aspect: "4:5" });
    expect(aspectOf(rotate(doc))).toBe("5:4");
    expect(aspectOf(rotate(rotate(doc)))).toBe("4:5");
    expect(aspectOf(rotate(withSize(bare(), { aspect: "16:9" })))).toBe("9:16");
  });

  it("is no ratio where the other way is the photo's own", () => {
    expect(aspectOf(rotate(withSize(bare(), { aspect: "2:3" })))).toBe(null);
    expect(aspectOf(rotate(withSize(bare(), { aspect: { w: 4, h: 6 } })))).toBe(null);
  });

  it("is the photo's own the other way, in numbers, where it had none, and none again", () => {
    const once = rotate(bare());
    expect(aspectOf(once)).toEqual({ w: 1, h: 1.5 });
    expect(aspectOf(rotate(once))).toBe(null);
  });

  it("is the one there is the other way where it is no preset", () => {
    expect(aspectOf(rotate(withSize(bare(), { aspect: "7:3" })))).toBe("3:7");
    expect(aspectOf(rotate(withSize(bare(), { aspect: { w: 7, h: 3 } })))).toEqual({ w: 3, h: 7 });
  });

  it("is the document itself on a square", () => {
    const doc = withSize(bare(), { aspect: "1:1" });
    expect(rotateArtboard(doc, layoutOf(doc))).toBe(doc);
    const square = withSize(bare(), { aspect: { w: 2, h: 2 } });
    expect(rotateArtboard(square, layoutOf(square))).toBe(square);
  });

  it("takes the margins a template's band has to the other edges (bar-full)", () => {
    const doc = framed("bar-full");
    const before = layoutOf(doc).bands;
    expect(before.top).toBe(0);
    expect(before.bottom).toBeGreaterThan(0);
    const after = layoutOf(rotate(doc)).bands;
    expect(after.top).toBeGreaterThan(0);
    expect(after.bottom).toBeGreaterThan(before.bottom);
    expect([after.left, after.right]).toEqual([before.left, before.right]);
    expect(sizeOf(rotate(doc)).h).toBeGreaterThan(sizeOf(rotate(doc)).w);
  });

  it("leaves what was changed of the template as it is", () => {
    const doc = deepFreeze(patchOverride(framed("bar-full"), "model", { fontSize: 90 }));
    expect(frameOf(rotate(doc))).toBe(frameOf(doc));
  });

  it("is only of an artboard that hugs its photo", () => {
    const doc = withSize(bare(), { aspect: "4:5" });
    expect(() => rotateArtboard(doc, { ...layoutOf(doc), photo: null })).toThrow(RangeError);
    expect(() => rotateArtboard(doc, null)).toThrow(RangeError);
  });
});

describe("orientationOf", () => {
  it.each([
    ["no ratio", (doc) => doc, { cell: "photo", inverted: false }],
    ["a preset", (doc) => withSize(doc, { aspect: "4:5" }), { cell: "4:5", inverted: false }],
    ["a preset the other way", (doc) => withSize(doc, { aspect: "5:4" }), { cell: "4:5", inverted: true }],
    ["the square", (doc) => withSize(doc, { aspect: "1:1" }), { cell: "1:1", inverted: false }],
    ["the photo's the other way", rotate, { cell: "photo", inverted: true }],
    ["the photo's own in numbers", (doc) => withSize(doc, { aspect: { w: 3, h: 2 } }), { cell: "photo", inverted: false }],
    ["a preset in numbers", (doc) => withSize(doc, { aspect: { w: 9, h: 16 } }), { cell: "9:16", inverted: false }],
    ["one of no cell", (doc) => withSize(doc, { aspect: "7:3" }), { cell: null, inverted: false }],
  ])("%s", (_name, make, expected) => {
    expect(orientation(make(bare()))).toEqual(expected);
  });

  it.each(EACH)("%s: is the other way once turned, and as it was turned back", (_name, make) => {
    const doc = make();
    const before = orientation(doc);
    const once = orientation(rotate(doc));
    expect(once.cell).toBe(before.cell);
    expect(once.inverted).toBe(before.cell === "1:1" ? false : !before.inverted);
    expect(orientation(rotate(rotate(doc)))).toEqual(before);
  });

  it("is of the camera's body too (camera-screen)", () => {
    const doc = framed("camera-screen");
    expect(orientation(doc)).toEqual({ cell: "photo", inverted: false });
    expect(aspectOf(rotate(rotate(doc)))).toBe(null);
  });
});

describe("setExportScale", () => {
  it("is the artboard's own size, or a long edge in whole px", () => {
    const doc = bare();
    const out = deepFreeze(setExportScale(doc, { mode: "long-edge", px: 2048 }));
    expect(boardOf(out).export.scale).toEqual({ mode: "long-edge", px: 2048 });
    expect(validateDoc(out, { transition: true })).toEqual([]);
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
