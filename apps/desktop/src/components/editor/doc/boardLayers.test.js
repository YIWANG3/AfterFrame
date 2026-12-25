import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createGroup, createImageLayer, createTextLayer } from "../../../../shared/editDocument.mjs";
import { affine, makeFrames } from "../../../../shared/editGeometry.mjs";
import { apart, elementFields, isLayer, isOffBoard, layersOnBoard, offBoardIds, placedFields } from "./boardLayers";
import { boardOf, photoOf, setBoardChildren, setNodeFields } from "./commands";
import { componentOf, patchOverride, placedOf } from "./frameCommands";
import { createOverlayLayer, createStickerLayer } from "../textState";
import { resolveArtboard } from "./layout";
import { gathered } from "./nodeTree";
import { CANON, UNKNOWN_CAMERA, builtin, framed, openBoard, ownLogo, ownSticker, ownText, userTemplate } from "./testing/boardEdit";
import { EXIF, envOf, measure, stubbedDocument } from "./testing/todaysFrame";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const S1 = { w: 6000, h: 4000 };
// The photo's width in R: what a v1 size is in of a photo of this shape.
const WIDTH = 1.5;

const framesOf = (edit) => makeFrames(photoOf(edit.doc).geometry, { s1: S1 });
const contextOf = (edit) => ({ frames: framesOf(edit), layout: edit.board.layoutOf(edit.doc), measure, blobs: edit.blobs });
const readOf = (edit) => layersOnBoard(edit.doc, framesOf(edit), edit.board.layoutOf(edit.doc), edit.blobs);
const idsOf = (items) => items.map(({ id }) => id);
const withChildren = (edit, map) => edit.set(setBoardChildren(edit.doc, boardOf(edit.doc).children.map(map)));
const place = { h: { edge: "left", d: 0.1 }, v: { edge: "top", d: 0.1 }, of: "parent" };

describe("layersOnBoard", () => {
  it("is nothing of a photo alone", () => {
    expect(readOf(openBoard())).toEqual({ onPhoto: [], onBoard: [] });
  });

  // An element's id is its instance's and its key; that it is the template's is where its
  // node is, and a layer says nothing of it.
  it("has a template's elements by their ids", () => {
    const { onPhoto, onBoard } = readOf(framed("bar-id"));
    expect(onPhoto).toEqual([]);
    expect(idsOf(onBoard)).toEqual(["model", "lens", "logo"].map((key) => `frame/${key}`));
    expect(onBoard.filter((layer) => ["fromPreset", "presetId", "presetKey"].some((key) => key in layer))).toEqual([]);
  });

  it("tells what it has on the photo from what it has in the margins", () => {
    const { onPhoto, onBoard } = readOf(openBoard().template(userTemplate()));
    expect(onPhoto.map(({ type }) => type)).toEqual(["overlay"]);
    expect(onBoard.map(({ type }) => type)).toEqual(["text", "text", "text", "sticker", "sticker", "sticker", "sticker"]);
  });

  it("is in the order it is drawn", () => {
    const edit = framed("bar-id").add(ownText({ id: "a" }), ownText({ id: "b" }));
    const [photo, frame, a, b] = boardOf(edit.doc).children;
    edit.set(setBoardChildren(edit.doc, [photo, a, frame, b]));
    expect(idsOf(readOf(edit).onBoard)).toEqual(["a", "frame/model", "frame/lens", "frame/logo", "b"]);
  });

  it.each(["frame", "mine"])("has nothing of %s where it is not shown", (id) => {
    const edit = framed("bar-id").add(ownText());
    withChildren(edit, (node) => (node.id === id ? { ...node, visible: false } : node));
    expect(idsOf(readOf(edit).onBoard).some((other) => other.startsWith(id))).toBe(false);
    expect(readOf(edit).onBoard.length).toBeGreaterThan(0);
  });

  // The layers panel's eye on one of a template's elements (U1): in its override.
  it("has nothing of an element its override hides, and the others in their places", () => {
    const edit = framed("bar-id").add(ownText());
    edit.set(patchOverride(edit.doc, "lens", { visible: false, locked: true }));
    expect(idsOf(readOf(edit).onBoard)).toEqual(["frame/model", "frame/logo", "mine"]);
    edit.set(patchOverride(edit.doc, "lens", { visible: true }));
    expect(idsOf(readOf(edit).onBoard)).toEqual(["frame/model", "frame/lens", "frame/logo", "mine"]);
  });

  it("has no logo of one's own that this photo's camera has none of", () => {
    const edit = framed("bar-id").add(ownLogo(), ownText()).surroundings({ exif: { s1: UNKNOWN_CAMERA } });
    expect(idsOf(readOf(edit).onBoard).filter((id) => !id.startsWith("frame/"))).toEqual(["mine"]);
  });

  it("has nothing of what today's tools have nothing like", () => {
    const edit = openBoard().add(ownText());
    const photo = createImageLayer({ id: "p", source: { kind: "source", sid: "s1" }, width: 0.2, place });
    edit.set(setBoardChildren(edit.doc, [...boardOf(edit.doc).children, photo]));
    expect(idsOf(readOf(edit).onBoard)).toEqual(["mine"]);
  });

  // `mine`, then `x` and in a group of its own `y`, in a group.
  const grouped = ({ outer, inner } = {}) => {
    const edit = openBoard().add(ownText());
    const [x, y] = ["x", "y"].map((id) => createTextLayer({ id, text: id, fontSize: 60, place }));
    const group = createGroup({ id: "g", opacity: 50, ...outer, children: [x, createGroup({ id: "h", ...inner, children: [y] })] });
    return edit.set(setBoardChildren(edit.doc, [...boardOf(edit.doc).children, group]));
  };

  it("has what is in a group each by itself, as it would be out of it, and no layer of the group", () => {
    const { onBoard } = readOf(grouped());
    expect(idsOf(onBoard)).toEqual(["mine", "x", "y"]);
    const edit = grouped();
    edit.set(setBoardChildren(edit.doc, boardOf(edit.doc).children.flatMap((node) => (node.type === "group" ? [node.children[0], ...node.children[1].children] : [node]))));
    expect(onBoard).toEqual(readOf(edit).onBoard);
  });

  it("has nothing of what is in a group that is not shown, or in one in that", () => {
    expect(idsOf(readOf(grouped({ inner: { visible: false } })).onBoard)).toEqual(["mine", "x"]);
    expect(idsOf(readOf(grouped({ outer: { visible: false } })).onBoard)).toEqual(["mine"]);
  });

  it.each([
    ["a text", createTextLayer({ place }), true],
    ["a picture", createImageLayer({ source: { kind: "file", path: "/a.png" }, place }), true],
    ["a photo", createImageLayer({ source: { kind: "source", sid: "s1" }, place }), false],
    ["what is pinned nowhere", createTextLayer(), false],
    ["a group", createGroup({ place }), false],
  ])("isLayer of %s", (_what, node, expected) => expect(isLayer(node)).toBe(expected));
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
    const offAt = (y, layer) => {
      const edit = openBoard({ env: { pictureSize: () => LONG } }).attach(createStickerLayer(layer, { id: "mine", x: 0.5, y, scale: 0.1, ...layer }));
      return edit.board.offBoardOf(edit.doc);
    };
    const square = { stickerPath: "/library/old.png", naturalWidth: 100, naturalHeight: 100 };
    const HIGH = 0.1 * 1.5; // the photo is 1.5 as wide as high
    const between = 1 + HIGH / 4; // off by the long one, on by the square one
    expect(offAt(between, square)).toEqual(["mine"]);
    expect(offAt(1 + HIGH / 6 - 1e-4, square)).toEqual([]);
    const ink = { ...square, stickerPath: "data:image/png;base64,AAAA", handwriting: { rawPath: "/gen/raw.png", text: "a" } };
    const logo = { ...square, stickerPath: "data:canon", logoRef: { variant: "symbol", kind: null, strict: false, color: null, scope: "brand" } };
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
      const picture = { stickerPath: "/whole.png", naturalWidth: 100, naturalHeight: 100 };
      const edit = openBoard({ env: { pictureSize: ({ path }) => SHAPES[path] ?? null } })
        .attach(createStickerLayer(picture, { id: "mine", x: 0.5, y: 0.5, scale: 0.1, ...picture, ...at }));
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
    const edit = openBoard().attach(createOverlayLayer({ id: "wash", edge: "top", coverage: 0.2 })).attach(ownText({ x: 1.9, y: 0.5 }));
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
    const boundAt = (x, text) => openBoard().attach(ownText({ text, tokenSource: { content: "{camera_model}" }, x, y: 0.5, fontSize: 60 }));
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

describe("what is changed of a template's element", () => {
  const changed = (edit, key, patch) => {
    const context = contextOf(edit);
    const part = context.layout.resolved.frame.find(({ element }) => element === key);
    const was = edit.layer(`frame/${key}`);
    return elementFields(part, was, { ...was, ...(typeof patch === "function" ? patch(was) : patch) }, context);
  };
  const ofBar = (key, patch) => changed(framed("bar-full"), key, patch);
  const ofUser = (key, patch) => changed(openBoard().template(userTemplate()), key, patch);

  it("is nothing where nothing is", () => expect(ofBar("model", {})).toEqual({}));

  it.each([
    ["grown, pinned to a side", { fontSize: 60 }, "bar-full", "model", ["h"]],
    ["grown, in the middle", { fontSize: 60 }, "text-margin", "model", null],
    ["turned", { rotation: 5 }, "bar-full", "model", ["h"]],
    ["moved along x", ({ x }) => ({ x: x + 0.02 }), "bar-full", "model", ["h"]],
    ["moved along y", ({ y }) => ({ y: y + 0.005 }), "bar-full", "model", ["v"]],
    ["moved along both", ({ x, y }) => ({ x: x + 0.02, y: y + 0.005 }), "bar-full", "model", ["h", "v"]],
    ["made another colour", { fillColor: "#ff0000" }, "bar-full", "model", null],
    ["a line on the photo, moved along one axis", ({ x }) => ({ x: x + 0.02 }), "overlay-exif", "exif", ["h", "v"]],
    ["a line on the photo, grown", { fontSize: 60 }, "overlay-exif", "exif", ["h", "v"]],
  ])("%s, is only of the pins that changed", (_what, patch, template, key, axes) => {
    const fields = changed(framed(template), key, patch);
    expect(fields.place ? Object.keys(fields.place).filter((axis) => axis !== "of").sort() : null).toEqual(axes);
    expect(fields.place?.of).toBe(fields.place && "parent");
  });

  it("has its sizes in R", () => {
    expect(ofBar("model", { fontSize: 60 }).fontSize).toBe(60 * WIDTH);
    expect(ofBar("model", { shadowBlur: 10 }).shadowBlur).toBe(10 * WIDTH);
    expect(ofBar("model", { tracking: 0.2 })).toEqual({ tracking: 0.2 });
  });

  it("is pinned to the edge it is nearest to, from its box to that", () => {
    const { place: { h } } = ofBar("model", { x: 0.9 });
    expect(h.edge).toBe("right");
  });

  it("words that are typed are in place of those it was bound to", () => {
    expect(ofUser("l1", { text: "Mine", tokenSource: undefined })).toEqual({ text: "Mine", bind: undefined });
    expect(ofUser("l2", { text: "" })).toEqual({ text: "", bind: undefined });
  });

  it("and what it is bound to is in place of those", () => {
    const tokenSource = { content: "{lens_model}" };
    expect(ofUser("l2", { tokenSource, text: "RF50" })).toEqual({ text: undefined, bind: { ...tokenSource, from: "driver", resolved: "RF50" } });
    expect(ofUser("l1", { tokenSource })).toMatchObject({ text: undefined, bind: tokenSource });
  });

  it("words that changed under a binding are typed", () => {
    expect(ofUser("l1", { text: "Mine" })).toEqual({ text: "Mine", bind: undefined });
  });

  it("which logo it is, is the user's, and which colour that has", () => {
    const { logoRef } = framed("bar-full").layer("frame/logo");
    expect(ofBar("logo", { logoRef: { ...logoRef, color: "#cc0011" } })).toMatchObject({ source: { kind: "brand-logo" }, tint: { color: "#cc0011" } });
    expect(ofBar("logo", { logoRef: { source: "personal", id: "me", color: "#ffffff" } })).toEqual({ source: { kind: "personal-logo", key: "me" }, tint: { color: "#ffffff" } });
  });

  it("a logo that has no colour of its own any more has none", () => {
    const fields = ofUser("l4", ({ logoRef }) => ({ logoRef: { ...logoRef, color: null } }));
    expect([Object.keys(fields).includes("tint"), fields.tint]).toEqual([true, undefined]);
  });

  it("which picture a sticker has is the template's to say", () => {
    expect(ofUser("l6", { stickerPath: "/dog.png", naturalWidth: 10, naturalHeight: 10 })).toEqual({});
  });

  it("made bigger, a picture has a height", () => {
    const was = framed("bar-full").layer("frame/logo");
    const fields = ofBar("logo", { scale: was.scale * 2 });
    expect(Object.keys(fields).sort()).toEqual(["height", "place"]);
    expect(fields.height).toBeCloseTo((was.scale * 2 * WIDTH * was.naturalHeight) / was.naturalWidth, 12);
  });

  it("a wash of it has its own fields and no place", () => {
    expect(changed(framed("overlay-exif"), "scrim", { opacity: 30, color: "#112233", x: 0.1 })).toEqual({ opacity: 30, color: "#112233" });
  });

  it("is in front of the subject, whatever it is given as", () => {
    expect(ofBar("model", { zPosition: 0.2 })).toEqual({});
    expect(changed(framed("overlay-exif"), "scrim", { zPosition: 0.2 })).toEqual({});
  });

  it("has a name", () => {
    expect(ofUser("l6", { sourceLabel: "Dog" })).toEqual({ name: "Dog" });
    expect(ofUser("l6", { sourceLabel: undefined })).toEqual({ name: null });
  });
});

describe("what is changed of what the user put there", () => {
  const withAll = () => framed("bar-full").add(ownText(), ownSticker(), ownLogo());
  const changed = (edit, id, patch, more = null) => {
    const node = placedOf(edit.doc).find((other) => other.id === id);
    const was = edit.layer(id);
    return placedFields(node, was, { ...was, ...(typeof patch === "function" ? patch(was) : patch) }, { ...contextOf(edit), ...more });
  };
  const nodeOf = (edit, id) => placedOf(edit.doc).find((node) => node.id === id);

  it.each(["mine", "cat", "cam"])("is nothing of %s where nothing is", (id) => expect(changed(withAll(), id, {})).toEqual({}));

  it("has its sizes in R", () => {
    expect(changed(withAll(), "mine", { glowBlur: 8 })).toEqual({ glowBlur: 8 * WIDTH });
  });

  it("a colour that is chosen goes by no background", () => {
    expect(changed(withAll(), "mine", { fillColor: "#ff0000" })).toEqual({ fillColor: "#ff0000", autoColor: false });
  });

  it.each([
    ["along x", ({ x }) => ({ x: x - 0.3 }), "h", "v"],
    ["along y", ({ y }) => ({ y: y - 0.3 }), "v", "h"],
  ])("moved %s, its pin of the other axis is the one it has", (_what, patch, axis, other) => {
    const edit = withAll();
    const { place: after, ...rest } = changed(edit, "mine", patch);
    expect(rest).toEqual({});
    expect(after[axis]).not.toEqual(nodeOf(edit, "mine").place[axis]);
    expect(after[other]).toBe(nodeOf(edit, "mine").place[other]);
  });

  it.each([
    ["left", "h", { x: -0.05, y: 0.5 }],
    ["right", "h", { x: 1.05, y: 0.5 }],
    ["top", "v", { x: 0.5, y: -0.05 }],
    ["bottom", "v", { x: 0.5, y: 1.1 }],
  ])("grown, it stays about its centre and at the edge it is pinned to (%s)", (edge, axis, at) => {
    const edit = openBoard().margins({ top: 0.3, right: 0.3, bottom: 0.3, left: 0.3 }).add(ownText(at));
    const { x, y } = edit.layer("mine");
    const { place: before } = nodeOf(edit, "mine");
    edit.change("mine", { fontSize: 33 });
    expect(nodeOf(edit, "mine").place[axis]).toEqual({ ...before[axis], d: expect.any(Number) });
    expect(before[axis].edge).toBe(edge);
    expect([edit.layer("mine").x, edit.layer("mine").y]).toEqual([expect.closeTo(x, 12), expect.closeTo(y, 12)]);
  });

  it("grown in the middle, it keeps the pin it has there", () => {
    const edit = framed("bar-full").add(ownText({ x: 0.5, y: 1.06 }));
    const { place: before } = nodeOf(edit, "mine");
    const { place: after } = changed(edit, "mine", { fontSize: 99 });
    expect(before.h.edge).toBe("center");
    expect(after.h).toBe(before.h);
    expect(after.v).not.toEqual(before.v);
  });

  it("words that are typed are bound to nothing", () => {
    const edit = framed("bar-full").add(ownText({ tokenSource: { content: "{camera_model}" }, text: "Canon EOS R5" }));
    expect(changed(edit, "mine", { text: "Mine", tokenSource: undefined })).toEqual({ text: "Mine", bind: null });
    expect(changed(edit, "mine", { text: "Mine" })).toEqual({ text: "Mine", bind: null });
  });

  it("a binding goes by the words it is seen in", () => {
    const tokenSource = { content: "{lens_model}" };
    expect(changed(withAll(), "mine", { tokenSource, text: "RF50" })).toEqual({ text: "RF50", bind: { ...tokenSource, from: "driver", resolved: "RF50" } });
  });

  it("made bigger, a picture has a height, and no width that would be in its place", () => {
    const fields = changed(withAll(), "cat", ({ scale }) => ({ scale: scale * 2 }));
    expect(fields.height).toBeCloseTo((0.1 * WIDTH) / 3, 12);
    expect([Object.keys(fields).includes("width"), fields.width]).toEqual([true, undefined]);
  });

  // A library sticker's entry says 900 × 300 and its file, outline and all, is 924 × 324:
  // the stage and the layout show it in the file's shape, and a size given is the size
  // that is read back.
  describe("a sticker whose picture is of another shape than it says", () => {
    const decoded = { w: 924, h: 324 };
    const shown = () => framed("bar-full", { env: { pictureSize: () => decoded } }).add(ownSticker());

    it("put down and resized, is as big as it is given", () => {
      const edit = shown();
      expect(edit.layer("cat").scale).toBeCloseTo(0.05, 12);
      edit.change("cat", { scale: 0.08 });
      expect(edit.layer("cat").scale).toBeCloseTo(0.08, 12);
      edit.change("cat", { x: 0.3 });
      expect(edit.layer("cat").scale).toBeCloseTo(0.08, 12);
    });

    it("has the height of the picture's shape", () => {
      const edit = shown();
      const fields = changed(edit, "cat", { scale: 0.08 }, { pictureSize: () => decoded });
      expect(fields.height).toBeCloseTo((0.08 * WIDTH * 324) / 924, 12);
    });

    it("without the picture's size, has the height of the shape it says, as it had", () => {
      expect(changed(shown(), "cat", { scale: 0.08 }).height).toBeCloseTo((0.08 * WIDTH) / 3, 12);
    });

    // Handwriting's source is the file it was generated as (rawPath, 1024 × 1024 here), and
    // it is drawn of the ink cut out of that (600 × 180), in whose shape it is laid out:
    // resized to 0.08 of the photo's width, 0.12 R, it is 0.12 × 180 / 600 = 0.036 R high.
    it("handwriting resized reads back the width it was given, in the shape of its ink", () => {
      const raw = { w: 1024, h: 1024 };
      const ink = createStickerLayer({ stickerPath: "data:ink", naturalWidth: 600, naturalHeight: 180 }, {
        id: "hw", x: 0.3, y: 1.06, scale: 0.05, handwriting: { rawPath: "/gen/raw.png", text: "hi", fill: { mode: "solid", color: "#000000" } },
      });
      const edit = framed("bar-full", { env: { pictureSize: (source) => (source?.path === "/gen/raw.png" ? raw : null) } }).add(ink);
      expect(edit.layer("hw").scale).toBeCloseTo(0.05, 12);
      edit.change("hw", { scale: 0.08 });
      expect(edit.layer("hw").scale).toBeCloseTo(0.08, 12);
      expect(placedOf(edit.doc).find(({ id }) => id === "hw").height).toBeCloseTo((0.08 * WIDTH * 180) / 600, 12);
    });

    // A new colour can come with another ink, where the page has been generated anew since.
    it("ink of another shape is as wide as the ink before it, where that was", () => {
      const inkOf = (w, h) => ({ stickerPath: `data:ink${w}`, naturalWidth: w, naturalHeight: h });
      for (const at of [{ x: 0.3, y: 1.06 }, { x: 0.9, y: 1.08 }, { x: 0.12, y: 1.05, rotation: 30 }]) {
        const ink = createStickerLayer(inkOf(600, 600), {
          id: "hw", scale: 0.05, handwriting: { rawPath: "/gen/raw.png", text: "hi", fill: { mode: "solid", color: "#000000" } }, ...at,
        });
        const edit = framed("bar-full").add(ink);
        const was = edit.layer("hw");
        edit.change("hw", { ...inkOf(900, 300), handwriting: { ...was.handwriting, fill: { mode: "solid", color: "#ff0000" } } });
        const now = edit.layer("hw");
        for (const key of ["x", "y", "scale"]) expect(now[key], `${key} at ${at.x}, ${at.y}`).toBeCloseTo(was[key], 12);
        expect(placedOf(edit.doc).find(({ id }) => id === "hw").height).toBeCloseTo((0.05 * WIDTH) / 3, 12);
      }
    });
  });

  it("with a width, it is as big as it is given", () => {
    const edit = withAll();
    edit.set(setNodeFields(edit.doc, "cat", { width: 0.2, height: undefined }));
    const { scale } = edit.layer("cat");
    edit.change("cat", { scale: scale * 2 });
    expect(edit.layer("cat").scale).toBeCloseTo(scale * 2, 12);
  });

  it("another picture is all of that one", () => {
    const edit = withAll();
    const ink = { stickerPath: "data:ink", naturalWidth: 40, naturalHeight: 20, handwriting: { rawPath: "/raw.png", text: "東", fill: { mode: "solid", color: "#ffffff" } } };
    const asInk = changed(edit, "cat", ink);
    expect(asInk).toMatchObject({ source: { kind: "file", path: "/raw.png" }, natural: { w: 40, h: 20 }, matte: {}, generation: { kind: "handwriting" }, pixels: { kind: "blob" } });
    edit.change("cat", ink);
    const asFile = changed(edit, "cat", { stickerPath: "/dog.png", handwriting: undefined });
    expect(asFile).toMatchObject({ source: { kind: "file", path: "/dog.png" } });
    for (const key of ["tint", "matte", "generation", "pixels"]) expect([Object.keys(asFile).includes(key), asFile[key]]).toEqual([true, undefined]);
  });

  it("a logo that has no colour of its own any more has none", () => {
    const edit = withAll();
    const fields = changed(edit, "cam", ({ logoRef }) => ({ logoRef: { ...logoRef, color: null } }));
    expect([Object.keys(fields).includes("tint"), fields.tint]).toEqual([true, undefined]);
  });

  describe("a camera's logo that is shown as another", () => {
    const shownAs = (image) => {
      const edit = framed("text-margin", { env: { logoImage: () => CANON } }).add(ownLogo());
      return edit.surroundings({ logoImage: () => image });
    };
    const WIDE = { src: "data:wide", naturalWidth: 1200, naturalHeight: 200 };

    it.each([
      ["moved", ({ x }) => ({ x: x - 0.01 })],
      ["made bigger", ({ scale }) => ({ scale: scale * 1.5 })],
      ["turned", { rotation: 5 }],
      ["recoloured", ({ logoRef }) => ({ logoRef: { ...logoRef, color: "#cc0011" } })],
    ])("%s, is that one from here on, with its height", (what, patch) => {
      const edit = shownAs(WIDE);
      const fields = changed(edit, "cam", patch);
      expect(fields).toMatchObject({ natural: { w: 1200, h: 200 }, pixels: { kind: "blob" } });
      expect(edit.blobs.get(fields.pixels.sha1)).toBe(WIDE.src);
      // Its colour only where it was chosen.
      expect(Object.keys(fields).includes("tint")).toBe(what === "recoloured");
      const scale = typeof patch === "function" ? patch(edit.layer("cam")).scale : undefined;
      expect(fields.height).toBeCloseTo(((scale ?? edit.layer("cam").scale) * WIDTH) / 6, 12);
    });

    it("has no colour it is only seen in", () => {
      const layOut = (doc, env) => ({ ...resolveArtboard(doc, env), colors: { cam: { tint: { color: "#f4f4f4" } } } });
      const edit = framed("text-margin", { env: { logoImage: () => CANON }, layOut }).add(ownLogo()).surroundings({ logoImage: () => WIDE });
      expect(edit.layer("cam").logoRef.color).toBe("#f4f4f4");
      edit.change("cam", ({ x }) => ({ x: x - 0.01 }));
      expect(nodeOf(edit, "cam")).toMatchObject({ tint: { color: "#141414" }, natural: { w: 1200, h: 200 } });
    });

    it("has only what is changed, where that is none of that", () => {
      expect(changed(shownAs(WIDE), "cam", { opacity: 40 })).toEqual({ opacity: 40 });
    });

    it("of the same proportions is none", () => {
      const fields = changed(shownAs({ ...CANON, src: "data:other" }), "cam", ({ x }) => ({ x: x - 0.01 }));
      expect(Object.keys(fields)).toEqual(["place"]);
    });

    it("is none while it is not loaded", () => {
      const fields = changed(shownAs(null), "cam", ({ x }) => ({ x: x - 0.01 }));
      expect(Object.keys(fields)).toEqual(["place"]);
    });
  });
});

describe("a layer that is read of an artboard", () => {
  it("has the words, the size and the place it is seen in", () => {
    const edit = framed("bar-full").add(ownText({ tokenSource: { content: "{camera_model}" }, text: "stored" }));
    const { x, y, fontSize, text } = edit.layer("mine");
    expect(text).toBe("Canon EOS R5");
    expect(fontSize).toBeCloseTo(20, 12);
    const layout = edit.board.layoutOf(edit.doc);
    const [cx, cy] = affine.apply(layout.boxes.mine.matrix, [0.5, 0.5]);
    expect([x * WIDTH, y]).toEqual([expect.closeTo(cx - layout.photo.box.x, 12), expect.closeTo(cy - layout.photo.box.y, 12)]);
  });

  it("of a template that is no document's any more is the one there is", () => {
    const edit = framed("bar-full").template(builtin("bar-id"));
    expect(componentOf(edit.doc).id).toBe("bar-id");
    expect(readOf(edit).onBoard).toEqual(readOf(framed("bar-id")).onBoard);
  });
});
