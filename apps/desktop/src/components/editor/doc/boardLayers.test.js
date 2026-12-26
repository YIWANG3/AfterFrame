import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createGroup, createImageLayer, createTextLayer } from "../../../../shared/editDocument.mjs";
import { affine, makeFrames } from "../../../../shared/editGeometry.mjs";
import { apart, isLayer, isOffBoard, offBoardIds } from "./boardLayers";
import { photoOf, setNodeFields } from "./commands";
import { resolveArtboard } from "./layout";
import { newWash } from "./newNodes";
import { gathered } from "./nodeTree";
import { framed, openBoard, ownSticker, ownText, pictureAt } from "./testing/boardEdit";
import { EXIF, envOf, measure, stubbedDocument } from "./testing/todaysFrame";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const S1 = { w: 6000, h: 4000 };
const place = { h: { edge: "left", d: 0.1 }, v: { edge: "top", d: 0.1 }, of: "parent" };

describe("isLayer", () => {
  it.each([
    ["a text", createTextLayer({ place }), true],
    ["a picture", createImageLayer({ source: { kind: "file", path: "/a.png" }, place }), true],
    ["a photo", createImageLayer({ source: { kind: "source", sid: "s1" }, place }), false],
    ["what is pinned nowhere", createTextLayer(), false],
    ["a group", createGroup({ place }), false],
  ])("%s", (_what, node, expected) => expect(isLayer(node)).toBe(expected));
});

describe("isOffBoard", () => {
  const at = (y, more) => {
    const edit = openBoard().margins({ bottom: 0.3 }).add(ownText({ y, ...more }));
    return isOffBoard(edit.board.layoutOf(edit.doc), "mine");
  };

  it("is not what is all on it", () => expect(at(1.12)).toBe(false));
  it("is not what is partly on it", () => expect(at(1.3)).toBe(false));
  it("is what is all off it", () => expect(at(3)).toBe(true));
  it("is not what is nowhere", () => {
    const edit = framed("bar-id");
    expect(isOffBoard(edit.board.layoutOf(edit.doc), "other")).toBe(false);
  });
});

// What a save leaves out (R2's question 8): of the artboard's, by its box; of what is
// attached to the photo, which the history lays out without, where the photo puts it.
describe("offBoardIds", () => {
  const ctxOf = (edit, layout = edit.board.layoutOf(edit.doc)) => ({
    frames: makeFrames(photoOf(edit.doc).geometry, { s1: S1 }), layout, measure, blobs: edit.blobs,
  });
  const attachedAt = (x, more) => openBoard().attach(ownText({ x, y: 0.5, ...more }));

  it("is what the user put on the artboard and moved all off it", () => {
    const edit = openBoard().margins({ bottom: 0.3 }).add(ownText({ y: 3 }));
    expect(offBoardIds(edit.doc, ctxOf(edit))).toEqual(["mine"]);
  });

  it("is what is attached to the photo and all past its edge, where there is no margin", () => {
    const edit = attachedAt(1.9);
    expect(edit.board.layoutOf(edit.doc).boxes.mine).toBeUndefined();
    expect(offBoardIds(edit.doc, ctxOf(edit))).toEqual(["mine"]);
    expect(edit.board.offBoardOf(edit.doc)).toEqual(["mine"]);
    // Laid out with what is attached, by its box there: the same.
    expect(offBoardIds(edit.doc, ctxOf(edit, resolveArtboard(edit.doc, { ...envOf(EXIF["Canon R5"]), version: 1 })))).toEqual(["mine"]);
  });

  it("is what is in a group and all off it, and not what is in it with that", () => {
    const edit = openBoard().margins({ bottom: 0.3 }).add(ownText({ y: 3 }), ownText({ id: "near", y: 1.1 }))
      .attach(ownText({ id: "far", x: 3, y: 0.5 })).attach(ownText({ id: "on", x: 0.5, y: 0.5 }));
    const { doc } = edit;
    edit.set(gathered(gathered(doc, ["mine", "near"], createGroup({ id: "g" })), ["far", "on"], createGroup({ id: "h" })));
    expect(offBoardIds(edit.doc, ctxOf(edit))).toEqual(["mine", "far"]);
    expect(offBoardIds(edit.doc, ctxOf(edit, resolveArtboard(edit.doc, { ...envOf(EXIF["Canon R5"]), version: 1 })))).toEqual(["mine", "far"]);
  });

  it("is not what is attached and still partly on the artboard, nor what is on the photo", () => {
    for (const x of [1.0, 0.5]) {
      const edit = attachedAt(x);
      expect(offBoardIds(edit.doc, ctxOf(edit)), `x ${x}`).toEqual([]);
    }
  });

  // A layer's place is of the whole photo, and a crop takes the artboard to a part of it:
  // what the crop leaves out is off the artboard as much as what was dragged past it (e2e
  // 159's odd width: the right half kept, a text at 0.15 not in it, at 0.6 in it).
  it("is what is attached where a crop leaves it off the artboard", () => {
    for (const [x, off] of [[0.15, ["mine"]], [0.6, []]]) {
      const edit = attachedAt(x, { text: "x", y: 0.15, fontSize: 40 }).crop({ cx: 0.75, cy: 0.5, w: 0.5, h: 1 }).commit();
      expect(offBoardIds(edit.doc, ctxOf(edit)), `x ${x}`).toEqual(off);
      expect(edit.board.offBoardOf(edit.doc), `x ${x}`).toEqual(off);
    }
  });

  // What is on the photo has its place and its sizes by the photo's own sides, as they are
  // before it is turned; here it is past an edge of the photo as it is seen by a hair, or not.
  const CUT = { angle: 6, crop: { cx: 0.5, cy: 0.45, w: 0.5, h: 0.6 } }; // to 0.75 of it, right and down
  const TURNED = S1.h / S1.w;
  it.each([
    ["upright", {}, { edge: 1, aspect: 1.5 }],
    ["turned a quarter", { orient: { q: 1, flop: false } }, { edge: 1, aspect: TURNED }],
    ["turned round and mirrored", { orient: { q: 2, flop: true } }, { edge: 1, aspect: 1.5 }],
    ["cropped at an angle", CUT, { edge: 0.75, aspect: 1.5 }],
    ["turned a quarter, mirrored and cropped at an angle", { ...CUT, orient: { q: 3, flop: true } }, { edge: 0.75, aspect: TURNED }],
  ])("is what is attached to a photo that is %s, where that puts it and as large as it is there", (_how, geometry, { edge, aspect }) => {
    const isOff = (layer) => {
      const edit = openBoard();
      edit.geometry({ ...photoOf(edit.doc).geometry, ...geometry }).attach(layer);
      return edit.board.offBoardOf(edit.doc).length > 0;
    };
    const words = { text: "wide words", fontSize: 60 };
    const wide = measure(words.text, { fontPx: words.fontSize, weight: 400 }) / 1920;
    const cat = { scale: 0.09, x: 0.5, y: 0.45 }; // three times as wide as high
    const things = [
      [wide / 2, (from) => ownText({ ...words, x: edge + from, y: 0.45 })],
      [0.045, (from) => ownSticker({ ...cat, x: edge + from })],
      [0.015 * aspect, (from) => ownSticker({ ...cat, y: edge + from })],
    ];
    for (const [half, at] of things) expect([half + 1e-4, half - 1e-4].map((from) => isOff(at(from)))).toEqual([true, false]);
  });

  // The shape it is drawn in: its file's as decoded, where that is another than it says; of
  // handwriting the ink's, whatever the file is that was cut out of; of a logo the logo's.
  it("is a picture attached to the photo by the shape it is drawn in", () => {
    const LONG = { w: 300, h: 100 };
    const offAt = (y, picture) => {
      const edit = openBoard({ env: { pictureSize: () => LONG } }).attach(pictureAt("mine", picture, { y, scale: 0.1 }));
      return edit.board.offBoardOf(edit.doc);
    };
    const square = { src: "/library/old.png", natural: { w: 100, h: 100 } };
    const HIGH = 0.1 * 1.5; // the photo is 1.5 as wide as high
    const between = 1 + HIGH / 4; // off by the long one, on by the square one
    expect(offAt(between, square)).toEqual(["mine"]);
    expect(offAt(1 + HIGH / 6 - 1e-4, square)).toEqual([]);
    const ink = { ...square, src: "data:image/png;base64,AAAA", handwriting: { rawPath: "/gen/raw.png", text: "a" } };
    const logo = { ...square, src: "data:canon", logo: { variant: "symbol", kind: null, strict: false, color: null, scope: "brand" } };
    for (const own of [ink, logo]) {
      expect(offAt(between, own)).toEqual([]);
      expect(offAt(1 + HIGH / 2 + 1e-4, own)).toEqual(["mine"]);
    }
  });

  // What a document may say of a picture besides, and the app writes of none on a photo: a
  // width of its own, which it is not drawn by, and pixels cut out of another picture, which
  // it is drawn of. One that says nothing of how wide it is, is drawn two fifths of the photo's.
  it("is a picture attached to the photo by what it is drawn at and of, whatever else is said of it", () => {
    const SHAPES = { "/cut.png": { w: 300, h: 100 }, "/whole.png": { w: 100, h: 100 } };
    const offAt = (at, fields) => {
      const edit = openBoard({ env: { pictureSize: ({ path }) => SHAPES[path] ?? null } })
        .attach(pictureAt("mine", { src: "/whole.png", natural: { w: 100, h: 100 } }, { scale: 0.1, ...at }));
      edit.set(setNodeFields(edit.doc, "mine", fields));
      return edit.board.offBoardOf(edit.doc);
    };
    for (const width of [0.01, 0.9]) {
      expect([1.05 + 1e-4, 1.05 - 1e-4].map((x) => offAt({ x }, { width })), `a width of ${width}`).toEqual([["mine"], []]);
    }
    expect([1.2 + 1e-4, 1.2 - 1e-4].map((x) => offAt({ x }, { scale: undefined }))).toEqual([["mine"], []]);
    const HIGH = 0.1 * 1.5; // the photo is 1.5 as wide as high
    const cut = { pixels: { kind: "file", path: "/cut.png" } };
    expect([1 + HIGH / 6 + 1e-4, 1 + HIGH / 6 - 1e-4].map((y) => offAt({ y }, cut))).toEqual([["mine"], []]);
  });

  it("is never a wash, nor anything attached on an artboard that goes round no photo", () => {
    const edit = openBoard().attach(newWash({ edge: "top", coverage: 0.2 }, { id: "wash" })).attach(ownText({ x: 1.9, y: 0.5 }));
    expect(offBoardIds(edit.doc, ctxOf(edit))).toEqual(["mine"]);
    expect(offBoardIds(edit.doc, ctxOf(edit, { ...edit.board.layoutOf(edit.doc), photo: null }))).toEqual([]);
  });

  // The env's measure is one function for as long as the editor is open; a font that comes
  // makes it answer otherwise, and the env another version, laid out anew.
  it("is told again of the same document when it is laid out again", () => {
    let wider = 1;
    const widths = (text, font) => measure(text, font) * wider;
    const edit = openBoard({ env: { measure: widths } }).margins({ bottom: 0.3 }).add(ownText({ id: "beside" }))
      .attach(ownText({ text: "Mine", x: 1.9, y: 0.5 }));
    const layout = edit.board.layoutOf(edit.doc);
    expect(edit.board.offBoardOf(edit.doc)).toEqual(["mine"]);
    wider = 400;
    expect(edit.board.offBoardOf(edit.surroundings({}).doc)).toEqual([]);
    expect(edit.board.layoutOf(edit.doc)).not.toBe(layout);
  });

  // With the photo alone on the artboard nothing is laid out by a text's width, and the layout
  // stays the same once fonts have loaded: the env's version alone says that they have.
  it("is told again of the same document, the same measure and layout, once fonts have loaded", () => {
    let wider = 1;
    const widths = (text, font) => measure(text, font) * wider;
    const edit = openBoard({ env: { measure: widths } }).attach(ownText({ text: "Mine", x: 1.9, y: 0.5 }));
    const layout = edit.board.layoutOf(edit.doc);
    expect(edit.board.offBoardOf(edit.doc)).toEqual(["mine"]);
    wider = 400;
    expect(edit.board.offBoardOf(edit.surroundings({}).doc)).toEqual([]);
    expect(edit.board.layoutOf(edit.doc)).toBe(layout);
    wider = 1;
    expect(edit.board.offBoardOf(edit.surroundings({}).doc)).toEqual(["mine"]);
  });

  // Review N43: a text attached to the photo and bound to its data is drawn with the words
  // it is laid out with, the photo's EXIF's, and is on the artboard or off it by those, not
  // by those it stored. Stored short and all past the edge, laid out long enough to reach
  // back onto it: kept. Stored long and on it, laid out all past it: left out.
  it("is what is attached and bound to the photo's data, by the words it is laid out with", () => {
    const boundAt = (x, text) => openBoard().attach(ownText({ text, bind: { content: "{camera_model}" }, x, y: 0.5, fontSize: 60 }));
    const short = boundAt(1.05, "i");
    const layout = short.board.layoutOf(short.doc);
    expect(layout.texts.mine).toBe("Canon EOS R5");
    expect(offBoardIds(short.doc, ctxOf(short))).toEqual([]);
    expect(short.board.offBoardOf(short.doc)).toEqual([]);
    // By the words it stored, it would be all off.
    expect(offBoardIds(short.doc, ctxOf(short, { ...layout, texts: {} }))).toEqual(["mine"]);
    const long = boundAt(1.15, "A long stored name of another camera");
    expect(offBoardIds(long.doc, ctxOf(long))).toEqual(["mine"]);
    expect(long.board.offBoardOf(long.doc)).toEqual(["mine"]);
    expect(offBoardIds(long.doc, ctxOf(long, { ...long.board.layoutOf(long.doc), texts: {} }))).toEqual([]);
  });

  it("is not, of what is attached, without a measure of its words: that is drawn", () => {
    const edit = attachedAt(1.9);
    expect(offBoardIds(edit.doc, { ...ctxOf(edit), measure: undefined })).toEqual([]);
  });

  it("is what is all off by its words as they are shown and as they are typed, both", () => {
    // In capitals the words are wider: a little on the artboard still.
    const words = "iiiiiiiiiiiiiiii";
    const wide = (text, fontPx) => [...text].reduce((w, ch) => w + (ch === ch.toUpperCase() ? 1.2 : 0.2) * fontPx, 0);
    const edit = openBoard().attach(ownText({ text: words, x: 1.05, y: 0.5, fontSize: 60, textCase: "upper" }));
    expect(offBoardIds(edit.doc, { ...ctxOf(edit), measure: (text, { fontPx }) => wide(text, fontPx) })).toEqual([]);
    expect(offBoardIds(edit.doc, { ...ctxOf(edit), measure: (text, { fontPx }) => wide(text.toLowerCase(), fontPx) })).toEqual(["mine"]);
    // And typed in capitals they are wider than they are shown: the box the layout has, of the
    // words as they are typed, is still on it.
    const small = openBoard().attach(ownText({ text: words.toUpperCase(), x: 1.05, y: 0.5, fontSize: 60, textCase: "lower" }));
    expect(offBoardIds(small.doc, { ...ctxOf(small), measure: (text, { fontPx }) => wide(text, fontPx) })).toEqual([]);
    expect(offBoardIds(small.doc, { ...ctxOf(small), measure: (text, { fontPx }) => wide(text.toLowerCase(), fontPx) })).toEqual(["mine"]);
  });
});

describe("apart", () => {
  const rect = (x, y, w, h) => affine.quad(affine.identity(), { x, y, w, h });
  const unit = rect(0, 0, 1, 1);
  // Across the corner: the box around it is on the unit square, and it is not.
  const strip = [[1.5, 0.88], [1.52, 0.9], [0.92, 1.5], [0.9, 1.48]];

  it.each([
    ["one beside the other", rect(1.2, 0, 1, 1), true],
    ["one over the other", rect(0, -1.2, 1, 1), true],
    ["two that touch", rect(1, 0, 1, 1), true],
    ["two that touch but for the last digit", rect(1 - 1e-13, 0, 1, 1), true],
    ["two that have a bit in common", rect(0.99, 0, 1, 1), false],
    ["one in the other", rect(0.4, 0.4, 0.1, 0.1), false],
    ["one around the other", rect(-1, -1, 3, 3), false],
    ["a turned one at its corner", strip, true],
    ["a turned one on it", strip.map(([x, y]) => [x - 0.21, y - 0.21]), false],
    ["one without a width, on it", rect(0.5, 0.2, 0, 0.5), false],
    ["one without a width, beside it", rect(1.5, 0.2, 0, 0.5), true],
    ["one without a height, over it", rect(0.2, -0.5, 0.5, 0), true],
    ["a turned one without a width, at its corner", [[1.5, 0.88], [1.5, 0.88], [0.88, 1.5], [0.88, 1.5]], true],
  ])("%s", (_what, other, expected) => {
    expect(apart(unit, other)).toBe(expected);
    expect(apart(other, unit)).toBe(expected);
  });
});
