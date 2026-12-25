import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createGroup, createTextLayer, deepFreeze, docEquals, validateDoc, valueEquals } from "../../../../shared/editDocument.mjs";
import { d4FromLegacy, geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { BASE_STATE, cloneState } from "../state/editorStateModel";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import { createBlobStore } from "./blobStore";
import { layOutColoured } from "./boardLayout";
import { addAttached, boardOf, patchBoard, patchPhoto, photoOf, removeNode, reorderChildren, setBoardChildren, setGeometry, setNodeFields } from "./commands";
import { frameOf, placedOf, withCameraPad } from "./frameCommands";
import { docFromLegacy, legacyFromDoc } from "./legacy";
import { childrenOf, gathered, placeIn, withChildren } from "./nodeTree";
import { PHOTO_ID } from "./photoDoc";
import { EXIF, SCREEN, envOf, stubbedDocument } from "./testing/todaysFrame";
import { createBoardLayers } from "./boardTransition";
import { resolveArtboard } from "./layout";
import { createTransition } from "./transition";
import { drawablesOf } from "../render/drawables";
import { planDocument } from "../render/renderPlan";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const S1 = { w: 6048, h: 4024 };
const SHA = "3f9c0e6a51d27b8894c3fe20ad517c96b0e4d2f1";
const pixels = (what) => `data:image/png;base64,${what}`;

// ── Layers and states of today ───────────────────────────────────────────────

const text = (id, patch) => createDefaultLayer({ id, text: id, x: 0.31, y: 0.62, fontSize: 220, strokeWidth: 2.5, shadowX: -3, glowBlur: 31, rotation: 12, ...patch });
const sticker = (id, stickerPath, patch) => createStickerLayer({ stickerPath, naturalWidth: 900, naturalHeight: 600, sourceLabel: "猫" }, { id, x: 0.7, y: 0.35, scale: 0.18, rotation: -8, ...patch });
const wash = (id, patch) => createOverlayLayer({ id, sourceLabel: "蒙层", edge: "left", coverage: 0.4, opacity: 70, ...patch });
const FILL = { mode: "solid", color: "#ffffff", opacity: 80 };
const handwriting = (id, stickerPath, patch) => sticker(id, stickerPath, {
  handwriting: { rawPath: "/raw.png", text: "东京", prompt: "", styleId: "brush", refImagePath: null, provider: "gemini", model: "m", fill: FILL }, ...patch,
});
const bound = (id, patch) => text(id, { tokenSource: { content: "{camera_model}" }, ...patch });
// One the user put on the artboard, as a v1 layer says so (docFromLegacy): a node of its
// own there, pinned to its edges. The editor's layers say nothing of it (onBoardIn), and
// a new one is put there by its id (writeLayers' `onBoard`).
const framed = (layer) => ({ ...layer, fromPreset: true });
const isFramed = (layer) => !!layer.fromPreset;
const unframed = ({ fromPreset: _framed, ...layer }) => layer;

const ONE_OF_EACH = [
  text("t"), bound("b"), sticker("cat", pixels("cat")), sticker("file", "/cat.png"), sticker("lib", `/stickers/${SHA}.png`),
  handwriting("ink", pixels("ink")), sticker("logo", pixels("leica"), { logoRef: { variant: "symbol", kind: null, strict: false, color: "#f4f4f4" } }), wash("w"),
];

// The photo as it is, turned, straightened, and both.
const GEOMETRIES = {
  upright: {},
  turned: { quarterTurns: 1, flipX: true },
  straightened: { freeAngle: 7, crop: { cx: 0.52, cy: 0.47, w: 0.5, h: 0.5 } },
  "turned and straightened": { quarterTurns: 3, flipY: true, freeAngle: -12.5, crop: { cx: 0.48, cy: 0.55, w: 0.4, h: 0.45 } },
};
const IN_EACH = Object.entries(GEOMETRIES);

const stateWith = (patch) => ({ ...cloneState(BASE_STATE), ...patch });
const canvasWith = (patch) => ({ ...cloneState(BASE_STATE).canvas, ...patch });
const LUT = { id: "k", name: "K", strength: 0.4 };
const CANVAS = canvasWith({
  pad: { top: 0.1, right: 0.2, bottom: 0.3, left: 0.4 }, bg: { mode: "blur", blur: 50 }, aspect: "4:5",
  photo: { radius: 3, shadow: 4 }, mockup: { id: "m", fit: "fill", rotation: 0, reflection: false },
});

// ── A document, read and written ─────────────────────────────────────────────

// What the frame is laid out with: the photo's EXIF, the logos, a text's width.
const ENV = Object.freeze({ ...envOf(EXIF["Canon R5"]), version: 1 });
const env = () => ENV;

// Every document is sound, and frozen through and through: a write that wrote in the
// one it is given would throw. `raw`: without that, for writing many. `attached`: layers
// a tool put on the photo, wherever they are (a document made of today's edit has one
// off the photo on the artboard).
function open({ state = {}, layers = [], attached = [], ...edit } = {}) {
  const store = createBlobStore();
  const blobs = { ...store, put: vi.fn(store.put) };
  const raw = createTransition({ s1: S1, blobs, env });
  const checked = (write) => (doc, ...args) => {
    const out = deepFreeze(write(doc, ...args));
    expect(validateDoc(out)).toEqual([]);
    return out;
  };
  const T = { ...raw, setGeometry: checked(setGeometry), writeLayers: checked(raw.writeLayers), writeState: checked(raw.writeState) };
  const made = deepFreeze(docFromLegacy({ editorState: stateWith(state), layers, ...edit }, { s1: S1, blobs, env: ENV }));
  const read = raw.layers(made);
  const isOnBoard = onBoardIn(made);
  const doc = attached.length ? T.writeLayers(made, [...read.filter((layer) => !isOnBoard(layer)), ...attached, ...read.filter(isOnBoard)]) : made;
  return { blobs, doc, raw, T };
}

const idsOf = (items) => items.map(({ id }) => id);
const nodeOf = (doc, id) => photoOf(doc).children.find((node) => node.id === id);
const ownOf = (doc, id) => placedOf(doc).find((node) => node.id === id);
// Whether a layer read of `doc` is on its artboard: an element of its template's, or one
// of the user's own there. That is where its node is.
function onBoardIn(doc) {
  const own = new Set(idsOf(placedOf(doc)));
  return ({ id }) => own.has(id) || id.startsWith("frame/");
}
// What a v1 layer says of whose it is, which the editor has of where its node is.
const roleless = ({ fromPreset: _framed, presetId: _template, presetKey: _key, ...layer }) => layer;
const cloneLayers = (layers) => layers.map((layer) => ({ ...layer }));
const withLayer = (layers, id, patch) => layers.map((layer) => (layer.id === id ? { ...layer, ...patch } : layer));
const changedKeys = (before, after) => Object.keys({ ...before, ...after }).filter((key) => before[key] !== after[key]).sort();

// The first place where two values are further apart than `eps`, or null.
function farApart(actual, expected, eps, path = "") {
  if (typeof actual === "number" && typeof expected === "number") return Math.abs(actual - expected) <= eps ? null : `${path}: ${actual}, not ${expected}`;
  if (actual === null || expected === null || typeof actual !== "object" || typeof expected !== "object") return actual === expected ? null : `${path}: ${actual}, not ${expected}`;
  for (const key of Object.keys({ ...actual, ...expected })) {
    const far = farApart(actual[key], expected[key], eps, `${path}.${key}`);
    if (far) return far;
  }
  return null;
}

// What is on the artboard is laid out anew for it, colours and all, as a tool reads it:
// what is attached to the photo is as it is stored, but a text bound to the photo's data,
// which has the words the whole document is laid out with (review N43). The conversion's
// v1 layers say which are the frame's, and they are those on the artboard.
function expectAsConverted(T, doc, blobs) {
  const photo = photoOf(doc);
  const bare = setBoardChildren(doc, boardOf(doc).children.map((node) => (node === photo ? { ...photo, children: [] } : node)));
  const layout = { ...layOutColoured(bare, ENV), texts: layOutColoured(doc, ENV).texts };
  const whole = legacyFromDoc(doc, { s1: S1, blobs, layout });
  expect(farApart(T.layers(doc), whole.layers.map(roleless), 2e-9)).toBe(null);
  expect(whole.layers.map(isFramed)).toEqual(T.layers(doc).map(onBoardIn(doc)));
  expect(T.state(doc)).toEqual(whole.state);
}

// The layers, but a text attached to the photo and bound to its data, with the words the
// whole of `doc` is laid out with (review N43).
function withWordsOf(doc, layers) {
  const { texts } = layOutColoured(doc, ENV);
  const bound = new Set(idsOf(photoOf(doc).children.filter((node) => node.type === "text" && node.bind)));
  return layers.map((layer) => (bound.has(layer.id) ? { ...layer, text: texts[layer.id] } : layer));
}

// ── Reading ──────────────────────────────────────────────────────────────────

const TURNS = [0, 1, 2, 3].flatMap((quarterTurns) => [false, true].flatMap((flipX) => [false, true].map((flipY) => ({ quarterTurns, flipX, flipY }))));

describe("reading", () => {
  const everything = { lut: LUT, canvas: CANVAS, aspectKey: "2.35:1" };
  const layers = [framed(text("f")), ...ONE_OF_EACH, framed(sticker("g", pixels("sony")))];

  it.each(TURNS)("is what the whole conversion reads: $quarterTurns, mirrored $flipX and $flipY", (turn) => {
    for (const freeAngle of [0, 12.5, -30]) {
      for (const crop of [BASE_STATE.crop, { cx: 0.5, cy: 0.4, w: 0.45, h: 0.5 }]) {
        const { T, doc, blobs } = open({ state: { ...everything, ...turn, freeAngle, crop }, layers });
        expectAsConverted(T, doc, blobs);
      }
    }
  });

  // What is on the artboard is where its pins put it, which is all but the last bits. A
  // text bound to the photo's data has the words the photo's EXIF gives (review N43).
  it("is what was put in, to the last bit, where the photo is not turned", () => {
    const { T, doc } = open({ state: { crop: { cx: 0.5, cy: 0.4, w: 0.45, h: 0.5 } }, layers });
    const isOnBoard = onBoardIn(doc);
    const laidOut = ONE_OF_EACH.map((layer) => (layer.id === "b" ? { ...layer, text: "Canon EOS R5" } : layer));
    expect(T.layers(doc).filter((layer) => !isOnBoard(layer))).toEqual(laidOut);
    expect(farApart(T.layers(doc).filter(isOnBoard), layers.filter(isFramed).map(unframed), 1e-12)).toBe(null);
  });

  // Review N43: a text bound to the photo's data, attached to it, with the words another
  // camera gave it. Until the photo's EXIF is at hand it says those; then what the EXIF
  // says, wherever it is read: the tools, the layout, the stage and the file alike.
  it("when EXIF arrives late, the text the tool reads = the laid-out text", () => {
    let now = Object.freeze({ ...ENV, exif: {}, version: 2 });
    const store = createBlobStore();
    const T = createTransition({ s1: S1, blobs: store, env: () => now });
    const made = docFromLegacy({ editorState: stateWith({}), layers: [bound("b", { text: "Leica Q3" })] }, { s1: S1, blobs: store, env: now });
    const doc = T.writeLayers(made, [...T.layers(made)]);
    const { sid } = photoOf(doc).source;
    const drawn = (at) => drawablesOf(planDocument(at, T.layoutOf(at), { kind: "view", scale: 1 }, { sources: { [sid]: S1 } }), { blobs: store });
    const wordsOf = (at) => ({
      tool: T.layers(at)[0].text, read: T.read(at, nodeOf(at, "b")).text, layout: T.layoutOf(at).texts.b,
      whole: layOutColoured(at, now).texts.b, drawn: drawn(at)[0].layer.text,
    });
    const all = (words) => ({ tool: words, read: words, layout: words, whole: words, drawn: words });
    expect(wordsOf(doc)).toEqual(all("Leica Q3"));

    now = ENV;
    expect(wordsOf(doc)).toEqual(all("Canon EOS R5"));
    // What it reads, written back, is no change; a drag moves it and leaves its words and
    // what it is bound to as they are stored.
    expect(T.writeLayers(doc, [...T.layers(doc)])).toBe(doc);
    const dragged = T.writeLayers(doc, withLayer(T.layers(doc), "b", { x: 0.2 }));
    expect(changedKeys(nodeOf(doc, "b"), nodeOf(dragged, "b"))).toEqual(["anchor"]);
    expect(wordsOf(dragged)).toEqual(all("Canon EOS R5"));
    expect(T.layers(dragged)[0].tokenSource).toEqual({ content: "{camera_model}" });
  });

  // R5's C4b (audit R5H-15): one cache of a bound text's words, boardLayout.js's. The words
  // are one object for the same words, whatever else is laid out anew, the layout's texts
  // have them, and transition.js reads them there; a photo with none bound lays nothing out.
  it("keeps a bound text's words one object for the same words, whatever else is laid out anew", () => {
    let now = Object.freeze({ ...ENV, exif: {}, version: 2 });
    const store = createBlobStore();
    const layOut = vi.fn(resolveArtboard);
    const B = createBoardLayers({ s1: S1, blobs: store, env: () => now, layOut });
    const made = docFromLegacy({ editorState: stateWith({}), layers: [bound("b", { text: "Leica Q3" })] }, { s1: S1, blobs: store, env: now });
    const words = B.attachedWords(made);
    expect(words).toEqual({ b: "Leica Q3" });
    expect(B.layoutOf(made).texts.b).toBe("Leica Q3");
    const padded = patchBoard(made, { fill: { ...boardOf(made).fill, bg: { mode: "solid", color: "#123456" } } });
    expect(B.layoutOf(padded)).not.toBe(B.layoutOf(made));
    expect(B.attachedWords(padded)).toBe(words);
    now = ENV;
    expect(B.attachedWords(made)).toEqual({ b: "Canon EOS R5" });
    now = Object.freeze({ ...ENV, exif: {}, version: 3 });
    expect(B.attachedWords(made)).toBe(words);
    // transition.js's layers have them.
    const T = createTransition({ s1: S1, blobs: store, env: () => now });
    expect(T.layers(made)[0].text).toBe("Leica Q3");
    const plain = docFromLegacy({ editorState: stateWith({}), layers: [createDefaultLayer({ id: "p", text: "Plain" })] }, { s1: S1, blobs: store, env: now });
    layOut.mockClear();
    expect(B.attachedWords(plain)).toBe(null);
    expect(layOut).not.toHaveBeenCalled();
  });

  // The same, with the text moved and made larger before the EXIF comes: what a tool wrote
  // is read back as it was written, place and size, but in the words laid out now.
  it("when EXIF arrives after a write, the written place and size are kept and the words are the laid-out ones", () => {
    let now = Object.freeze({ ...ENV, exif: {}, version: 2 });
    const store = createBlobStore();
    const T = createTransition({ s1: S1, blobs: store, env: () => now });
    const made = docFromLegacy({ editorState: stateWith({}), layers: [bound("b", { text: "Leica Q3" })] }, { s1: S1, blobs: store, env: now });
    const doc = T.writeLayers(made, [...T.layers(made)]);
    const { sid } = photoOf(doc).source;
    const drawn = (at) => drawablesOf(planDocument(at, T.layoutOf(at), { kind: "view", scale: 1 }, { sources: { [sid]: S1 } }), { blobs: store });
    const wordsOf = (at) => ({
      tool: T.layers(at)[0].text, read: T.read(at, nodeOf(at, "b")).text, layout: T.layoutOf(at).texts.b,
      whole: layOutColoured(at, now).texts.b, drawn: drawn(at)[0].layer.text,
    });
    const all = (words) => ({ tool: words, read: words, layout: words, whole: words, drawn: words });
    const written = T.writeLayers(doc, withLayer(T.layers(doc), "b", { x: 0.2, y: 0.7, fontSize: 300 }));
    expect(wordsOf(written)).toEqual(all("Leica Q3"));

    now = ENV;
    expect(wordsOf(written)).toEqual(all("Canon EOS R5"));
    for (const layer of [T.layers(written)[0], T.read(written, nodeOf(written, "b"))]) {
      expect(layer).toMatchObject({ x: expect.closeTo(0.2, 12), y: expect.closeTo(0.7, 12), fontSize: 300 });
    }
    // Read back as it is, it writes nothing.
    expect(T.writeLayers(written, [...T.layers(written)])).toBe(written);
  });

  it("gives the same objects for the same document", () => {
    const { T, doc } = open({ state: { ...everything, ...GEOMETRIES.straightened }, layers });
    expect(T.layers(doc)).toBe(T.layers(doc));
    expect(T.state(doc)).toBe(T.state(doc));
  });

  // A template's on the photo, what is attached to it, what is on the artboard.
  it("has the order there is, the photo's layers under the artboard's", () => {
    const { T, doc } = open({ layers: [framed(text("f1")), text("a"), framed(text("f2")), wash("b")] });
    expect(idsOf(T.layers(doc))).toEqual(["a", "b", "f1", "f2"]);
    // Each in the order of its nodes.
    const reordered = reorderChildren(doc, PHOTO_ID, ["b", "a"]);
    const onBoard = boardOf(reordered).children;
    const ordered = setBoardChildren(reordered, onBoard.map((node) => onBoard.find(({ id }) => id === ({ f1: "f2", f2: "f1" }[node.id] ?? node.id))));
    expect(idsOf(T.layers(ordered))).toEqual(["b", "a", "f2", "f1"]);
    expect(idsOf(T.layers(ordered))).toEqual(idsOf(legacyFromDoc(ordered, { s1: S1, blobs: createBlobStore(), layout: T.layoutOf(ordered) }).layers));
  });

  it("the frame's layers are read once of a layout, whatever is attached to the photo", () => {
    const { T, doc } = open({ layers: [text("a"), framed(text("f"))] });
    const out = T.writeLayers(doc, withLayer(T.layers(doc), "a", { x: 0.2 }));
    expect(T.layoutOf(out)).toBe(T.layoutOf(doc));
    expect(T.layers(out)[1]).toBe(T.layers(doc)[1]);
  });

  it("reads on from what else changes a document", () => {
    const { T, doc } = open({ state: GEOMETRIES.straightened, layers: [text("a"), wash("w")] });
    const before = T.layers(doc);
    const node = createTextLayer({ id: "new", text: "new", fontSize: 60, anchor: { u: 0.5, v: 0.5 } });
    const after = T.layers(addAttached(doc, { layerId: PHOTO_ID, node }));
    expect(idsOf(after)).toEqual(["a", "w", "new"]);
    expect(after.slice(0, 2)).toEqual(before);
    after.slice(0, 2).forEach((layer, i) => expect(layer).toBe(before[i]));
    // Turned, they are at their points of the photo, and elsewhere in the turned one.
    const turned = T.setGeometry(doc, { ...photoOf(doc).geometry, angle: 9 });
    expect(T.layers(turned)[0].x).not.toBe(before[0].x);
    expect(T.layers(turned)[1]).toBe(before[1]);
  });

  it("an orientation has one way of being said, whichever turns and mirrors it was made by", () => {
    const turnsIn = ({ quarterTurns, flipX, flipY }) => ({ quarterTurns, flipX, flipY });
    const read = new Set();
    for (const quarterTurns of [0, 1, 2, 3]) {
      for (const [flipX, flipY] of [[false, false], [true, false], [false, true], [true, true]]) {
        const { T, doc } = open({ state: { quarterTurns, flipX, flipY } });
        const state = turnsIn(T.state(doc));
        expect(state.flipY).toBe(false);
        expect(d4FromLegacy(state)).toEqual(d4FromLegacy({ quarterTurns, flipX, flipY }));
        read.add(JSON.stringify(state));
      }
    }
    expect(read.size).toBe(8);
  });

  it("a ratio of its own", () => {
    const custom = { aspectKey: "custom", customAspect: { w: 1, h: 2.35 } };
    const { T, doc } = open({ state: { ...GEOMETRIES.straightened, ...custom } });
    expect(T.state(doc)).toMatchObject(custom);
    expect(photoOf(doc).geometry).toMatchObject({ aspect: "custom", customAspect: custom.customAspect });
  });
});

// ── Writing layers ───────────────────────────────────────────────────────────

// What a tool changes of a layer, and what that is of its node.
const CHANGES = [
  ["t", { text: "KYOTO" }, ["text"]],
  ["t", { x: 0.123456789 }, ["anchor"]],
  ["t", { x: 0.1, y: 1.07 }, ["anchor"]], // dragged into a margin
  ["t", { fontSize: 97 }, ["fontSize"]],
  ["t", { shadowX: -7, shadowBlur: 13.7, glowBlur: 0 }, ["glowBlur", "shadowBlur", "shadowX"]],
  ["t", { rotation: 33.3 }, ["rotation"]],
  ["t", { opacity: 40, fillColor: "#123456" }, ["fillColor", "opacity"]],
  ["t", { zPosition: 0.3 }, ["occlusion"]],
  ["t", { zPosition: 0 }, ["occlusion"]],
  ["t", { preset: "Dune", tracking: 0.55, bgRadius: 40 }, ["bgRadius", "preset", "tracking"]],
  ["t", { later: { a: 1 } }, ["later"]],
  ["t", { preset: undefined }, ["preset"]],
  ["t", { tokenSource: { exif: { fields: ["iso"], labeled: true, sep: " " } } }, ["bind"]],
  ["b", { tokenSource: undefined, text: "mine" }, ["bind", "text"]],
  ["b", { text: "X-T5" }, ["bind", "text"]], // what it last said
  ["cat", { scale: 0.2 }, ["scale"]],
  ["cat", { x: 0.2, y: 0.3 }, ["anchor"]],
  ["cat", { outlineWidth: 6, glowBlur: 12 }, ["glowBlur", "outlineWidth"]],
  ["cat", { stickerPath: pixels("dog") }, ["source"]],
  ["cat", { stickerPath: "/dog.png", naturalWidth: 10 }, ["natural", "source"]],
  ["cat", { sourceLabel: "狗" }, ["name"]],
  ["file", { stickerPath: `/stickers/${SHA}.png` }, ["source"]],
  ["lib", { stickerPath: pixels("owl") }, ["source"]],
  ["ink", { stickerPath: pixels("red ink"), handwriting: { ...handwriting("ink", "").handwriting, fill: { ...FILL, color: "#ff0000" } } }, ["pixels", "tint"]],
  ["logo", { stickerPath: pixels("sony"), logoRef: { variant: "wordmark", kind: null, strict: false, color: "#141414" } }, ["pixels", "source", "tint"]],
  ["w", { opacity: 10, edge: "right" }, ["edge", "opacity"]],
  ["w", { gradient: { angle: 30, stops: [{ pos: 0, color: "#102030", opacity: 0 }, { pos: 1, color: "#000000", opacity: 0.9 }] } }, ["gradient"]],
  ["w", { zPosition: 0.3 }, ["occlusion"]],
];

describe.each(IN_EACH)("writing one layer, on a photo that is %s", (_name, state) => {
  const { T, doc, blobs } = open({ state, layers: [...ONE_OF_EACH, framed(text("f"))] });

  it.each(CHANGES)("%s: %j", (id, patch, fields) => {
    const given = withLayer(T.layers(doc), id, patch);
    const out = T.writeLayers(doc, given);
    // Read as it was given, and the others are the same objects; but a text bound to the
    // photo's data, which has the words the whole document is laid out with (review N43).
    expect(valueEquals(T.layers(out), withWordsOf(out, given))).toBe(true);
    T.layers(out).forEach((layer, i) => { if (layer.id !== id) expect(layer).toBe(given[i]); });
    expect(T.state(out)).toBe(T.state(doc));
    expectAsConverted(T, out, blobs);
    // Only this much of the document is another.
    expect(changedKeys(nodeOf(doc, id), nodeOf(out, id))).toEqual(fields);
    for (const node of photoOf(doc).children) if (node.id !== id) expect(nodeOf(out, node.id)).toBe(node);
    placedOf(doc).forEach((node, i) => expect(placedOf(out)[i]).toBe(node));
    const behind = fields.includes("occlusion");
    expect(changedKeys(photoOf(doc), photoOf(out))).toEqual(behind ? ["children", "masks"] : ["children"]);
    expect(changedKeys(boardOf(doc), boardOf(out))).toEqual(["children"]);
    // And back it is no change.
    expect(docEquals(T.writeLayers(out, T.layers(doc), doc), doc)).toBe(true);
  });
});

describe("writing what is not another one", () => {
  it.each(IN_EACH)("is no change, on a photo that is %s", (_name, state) => {
    const { T, doc, blobs } = open({ state, layers: [framed(sticker("f", pixels("sony"))), ...ONE_OF_EACH] });
    const layers = T.layers(doc);
    blobs.put.mockClear();
    for (const given of [layers, [...layers], cloneLayers(layers), structuredClone(layers)]) {
      expect(T.writeLayers(doc, given)).toBe(doc);
      expect(T.writeLayers(doc, given, doc)).toBe(doc);
    }
    // A key that says nothing.
    expect(T.writeLayers(doc, withLayer(layers, "t", { later: undefined }))).toBe(doc);
    expect(T.layers(doc)).toBe(layers);
    expect(blobs.put).not.toHaveBeenCalled();
  });

  it("is no change of the copies beside the layer that is another", () => {
    const { T, doc, blobs } = open({ state: GEOMETRIES.straightened, layers: [...ONE_OF_EACH, framed(text("f"))] });
    const layers = T.layers(doc);
    blobs.put.mockClear();
    for (const given of [cloneLayers(layers), structuredClone(layers)]) {
      const out = T.writeLayers(doc, withLayer(given, "t", { x: 0.4 }));
      expect(T.layers(out).filter((layer, i) => layer !== layers[i])).toEqual([{ ...layers[0], x: 0.4 }]);
      for (const node of photoOf(doc).children.slice(1)) expect(nodeOf(out, node.id)).toBe(node);
      expect(ownOf(out, "f")).toBe(ownOf(doc, "f"));
    }
    expect(blobs.put).not.toHaveBeenCalled();
  });

  it("nor is what a document has no place for", () => {
    const { T, doc } = open({ layers: [wash("w"), text("t")] });
    const [w, t] = T.layers(doc);
    expect(T.writeLayers(doc, [{ ...w, x: 0.2, rotation: 40, zPosition: 1 }, { ...t, zPosition: 1.2, presetKey: "k" }])).toBe(doc);
    // Beside a change it is not read back, and a layer of nothing else is the one it was.
    const out = T.writeLayers(doc, [{ ...w, x: 0.2 }, { ...t, zPosition: 1.2, x: 0.2 }]);
    expect(T.layers(out)[0]).toBe(w);
    expect(T.layers(out)[1]).toEqual({ ...t, x: 0.2 });
  });
});

describe("a write of some of a layer", () => {
  it("takes away what is no longer there", () => {
    const { T, doc } = open({ layers: [text("t")] });
    const { preset: _preset, bgColor: _bgColor, ...rest } = T.layers(doc)[0];
    const out = T.writeLayers(doc, [rest]);
    expect(changedKeys(nodeOf(doc, "t"), nodeOf(out, "t"))).toEqual(["bgColor", "preset"]);
    expect(nodeOf(out, "t")).not.toHaveProperty("preset");
    expect(T.layers(out)).toEqual([rest]);
  });

  it("leaves what of its node today's layers do not have", () => {
    const { T, doc } = open({ layers: [text("t")] });
    const locked = setNodeFields(doc, "t", { locked: true });
    const out = T.writeLayers(locked, withLayer(T.layers(locked), "t", { x: 0.2 }));
    expect(nodeOf(out, "t").locked).toBe(true);
    expect(T.layers(out)[0].x).toBe(0.2);
  });
});

describe("the numbers a tool gave", () => {
  it.each(IN_EACH)("are the numbers it reads, on a photo that is %s", (_name, state) => {
    const { raw, doc } = open({ state, layers: [text("t"), sticker("s", "/s.png")] });
    let at = doc;
    let other = 0;
    for (let i = 1; i <= 200; i += 1) {
      const part = (k) => (i * k) % 1;
      const given = raw.layers(at).map((layer) => ({
        ...layer, x: part(0.618033988749), y: part(0.754877666246), shadowX: 20 * part(0.569840290998),
        ...(layer.type === "text" ? { fontSize: 20 + 200 * part(0.324717957244) } : { scale: 0.01 + part(0.819172513396) }),
      }));
      at = raw.writeLayers(at, given);
      if (!valueEquals(raw.layers(at), given)) other += 1;
    }
    expect(other).toBe(0);
  });

  it("and a size that is left out is the default it stands for, where the photo is turned", () => {
    const { T, doc } = open({ state: GEOMETRIES.turned, layers: [text("t", { glowBlur: undefined })] });
    expect(T.layers(doc)[0].glowBlur).toBeCloseTo(24, 9);
    const [layer] = T.layers(T.writeLayers(doc, withLayer(T.layers(doc), "t", { glowBlur: undefined, x: 0.2 })));
    expect(layer.x).toBe(0.2);
    expect(layer.glowBlur).toBeCloseTo(24, 9);
  });
});

describe("the array as a whole", () => {
  const start = () => open({ layers: [framed(text("f1")), text("a"), sticker("b", pixels("cat")), framed(text("f2")), wash("c")] });
  // What is the photo's is read in the order it is given, and what is the artboard's over
  // it in the order it is given: what is there now, and new ones of `onBoard`. A new one
  // on the artboard is where its pins put it.
  const sidesOf = (doc, onBoard) => (layer) => onBoardIn(doc)(layer) || onBoard.includes(layer.id);
  const inOrder = (given, isOnBoard) => [...given.filter((layer) => !isOnBoard(layer)), ...given.filter(isOnBoard)];
  const expectWritten = (T, doc, given, onBoard = []) => {
    const isOnBoard = sidesOf(doc, onBoard);
    const out = T.writeLayers(doc, given, null, { onBoard });
    expect(farApart(T.layers(out), inOrder(given, isOnBoard), 1e-12)).toBe(null);
    expect(idsOf(photoOf(out).children)).toEqual(idsOf(given.filter((layer) => !isOnBoard(layer))));
    expect(idsOf(placedOf(out))).toEqual(idsOf(given.filter(isOnBoard)));
    return out;
  };

  it("in another order: the same nodes", () => {
    const { T, doc } = start();
    const [a, b, c, f1, f2] = T.layers(doc);
    for (const given of [[a, b, c, f1, f2], [c, f2, b, a, f1], [f2, a, b, f1, c], [b, f1, a, f2, c]]) {
      const out = expectWritten(T, doc, given);
      T.layers(out).forEach((layer, i) => expect(layer).toBe(inOrder(given, onBoardIn(doc))[i]));
      for (const node of photoOf(doc).children) expect(nodeOf(out, node.id)).toBe(node);
      for (const node of placedOf(doc)) expect(ownOf(out, node.id)).toBe(node);
      // Only the artboard's moved: the photo is left alone.
      if (valueEquals(idsOf(photoOf(out).children), ["a", "b", "c"])) expect(photoOf(out)).toBe(photoOf(doc));
    }
  });

  it("one more, at either end and between", () => {
    const { T, doc } = start();
    // The last on the artboard, as the user's own.
    for (const [layer, onBoard] of [[text("new"), []], [sticker("new", pixels("dog")), []], [wash("new"), []], [text("new"), ["new"]]]) {
      for (let at = 0; at <= 5; at += 1) {
        const given = T.layers(doc).slice();
        given.splice(at, 0, layer);
        const out = expectWritten(T, doc, given, onBoard);
        for (const node of photoOf(doc).children) expect(nodeOf(out, node.id)).toBe(node);
      }
    }
  });

  it("fewer, and none", () => {
    const { T, doc } = start();
    const layers = T.layers(doc);
    for (const { id } of layers) expectWritten(T, doc, layers.filter((layer) => layer.id !== id));
    const none = expectWritten(T, doc, []);
    expect(boardOf(none).children).toEqual([photoOf(none)]);
    expect(photoOf(none).children).toEqual([]);
    expect(docEquals(expectWritten(T, none, layers.map((layer) => ({ ...layer })), idsOf(placedOf(doc))), doc)).toBe(true);
  });

  it("a layer of another kind under an id that is taken", () => {
    const { T, doc } = start();
    const out = expectWritten(T, doc, T.layers(doc).map((layer) => (layer.id === "a" ? sticker("a", "/a.png") : layer)));
    expect(nodeOf(out, "a").type).toBe("image");
    expect(nodeOf(out, "b")).toBe(nodeOf(doc, "b"));
  });

  it("every layer has an id a document can have, and keeps it", () => {
    const { T, doc } = open();
    const given = [text("ok"), text(undefined), text(""), text("ok"), text("toString"), text(PHOTO_ID), text("mine"), text("mine"), text("frame/model")];
    const out = T.writeLayers(doc, given, null, { onBoard: ["mine"] });
    // A template's element that there is none of is nothing.
    expect(idsOf(T.layers(out))).toEqual(["ok", "legacy-1", "legacy-2", "legacy-3", "legacy-4", "legacy-5", "mine", "legacy-6"]);
    expect(idsOf(placedOf(out))).toEqual(["mine", "legacy-6"]);
    expect(T.writeLayers(out, T.layers(out))).toBe(out);
    expect(T.writeLayers(out, cloneLayers(T.layers(out)))).toBe(out);
  });

  it("what today's tools leave out is what the layers had without it", () => {
    const { T, doc } = open({ state: GEOMETRIES.turned });
    const out = T.writeLayers(doc, [{ id: "a", text: "a", x: 0.1, y: 0.2, fontSize: 30 }, { id: "b", type: "sticker", stickerPath: "/b.png", x: 0.1, y: 0.2 }]);
    const [a, b] = T.layers(out);
    expect(a).toMatchObject({ type: "text", x: 0.1, y: 0.2, fontSize: 30, rotation: 0, opacity: 100, zPosition: 1 });
    expect(b).toMatchObject({ stickerPath: "/b.png", x: 0.1, y: 0.2, zPosition: 1, sourceLabel: null });
    expect(b.scale).toBeCloseTo(0.4, 12);
  });
});

// A node the user hid is in no v1 layer: today's tools neither change it nor take it away.
describe("what is hidden", () => {
  // `b` hidden between `a` and `c`, and `f` the user's own on the artboard.
  const start = () => {
    const { T, doc } = open({ layers: [text("a"), sticker("b", pixels("cat")), text("c"), framed(text("f"))] });
    return { T, shown: doc, doc: deepFreeze(setNodeFields(doc, "b", { visible: false })) };
  };

  it("is not read, and is where it was", () => {
    const { T, doc, shown } = start();
    expect(idsOf(T.layers(shown))).toEqual(["a", "b", "c", "f"]);
    expect(idsOf(T.layers(doc))).toEqual(["a", "c", "f"]);
    expect(idsOf(photoOf(doc).children)).toEqual(["a", "b", "c"]);
    expect(T.writeLayers(doc, T.layers(doc))).toBe(doc);
    expect(T.writeLayers(doc, cloneLayers(T.layers(doc)))).toBe(doc);
  });

  it("stays as it is, above what it was above, whatever is written of the others", () => {
    const { T, doc } = start();
    const [a, c, f] = T.layers(doc);
    const cases = [
      [[{ ...a, text: "A" }, c, f], ["a", "b", "c"]],
      [[{ ...a, x: 0.4, y: 0.1 }, c, f], ["a", "b", "c"]], // dragged
      [[c, a, f], ["c", "a", "b"]],
      [[a, f], ["a", "b"]],
      [[c, f], ["b", "c"]],
      [[], ["b"]],
      [[a, c, { ...c, id: "pasted", x: c.x + 0.03 }, f], ["a", "b", "c", "pasted"]],
      [[text("new"), a, c, f], ["new", "a", "b", "c"]],
    ];
    for (const [given, children] of cases) {
      const out = T.writeLayers(doc, given);
      expect(nodeOf(out, "b")).toBe(nodeOf(doc, "b"));
      expect(idsOf(photoOf(out).children)).toEqual(children);
      expect(idsOf(T.layers(out))).toEqual(idsOf(given));
    }
  });

  it("keeps its id: a new layer is named past it", () => {
    const { T, doc: made } = open({ layers: [text("a"), text("legacy-1")] });
    const doc = deepFreeze(setNodeFields(made, "legacy-1", { visible: false }));
    const out = T.writeLayers(doc, [...T.layers(doc), text(undefined), text("")]);
    expect(idsOf(photoOf(out).children)).toEqual(["a", "legacy-1", "legacy-2", "legacy-3"]);
    expect(nodeOf(out, "legacy-1")).toBe(nodeOf(doc, "legacy-1"));
  });

  // An array read before it was hidden, of a tool that has not read anew (a drag going on,
  // an undo it missed): what it says of the hidden one is nothing.
  it("is left as it is by a write of layers read while it was shown, and no copy of it is made", () => {
    const { T, doc, shown } = start();
    const stale = T.layers(shown);
    for (const given of [stale, cloneLayers(stale), withLayer(stale, "b", { x: 0.2, scale: 0.5 }), withLayer(stale, "a", { text: "A" })]) {
      for (const head of [null, shown, doc]) {
        const out = T.writeLayers(doc, given, head);
        expect(nodeOf(out, "b")).toBe(nodeOf(doc, "b"));
        expect(idsOf(photoOf(out).children)).toEqual(["a", "b", "c"]);
        expect(idsOf(T.layers(out))).toEqual(["a", "c", "f"]);
      }
    }
    expect(T.writeLayers(doc, stale)).toBe(doc);
  });

  it("on the artboard too", () => {
    const { T, doc: made } = open({ layers: [text("a"), framed(text("f")), framed(text("g"))] });
    const stale = T.layers(made);
    const doc = deepFreeze(setNodeFields(made, "f", { visible: false }));
    expect(idsOf(T.layers(doc))).toEqual(["a", "g"]);
    for (const given of [stale, [], T.layers(doc).toReversed(), [...T.layers(doc), text(undefined)]]) {
      const out = T.writeLayers(doc, given);
      expect(ownOf(out, "f")).toBe(ownOf(doc, "f"));
      expect(placedOf(out).filter((node) => node.id === "f")).toHaveLength(1);
    }
  });

  // The head's node is put back only where it is shown: written again, a layer is shown.
  it("a layer the head has hidden, gone from the live doc and written again, comes back shown", () => {
    const { T, doc: made } = open({ layers: [text("a"), sticker("b", pixels("cat")), text("c")] });
    const shown = deepFreeze(made);
    const head = deepFreeze(setNodeFields(made, "b", { visible: false }));
    const live = deepFreeze(removeNode(head, "b"));
    const out = T.writeLayers(live, T.layers(shown), head);
    expect(nodeOf(out, "b").visible).toBe(true);
    expect(idsOf(T.layers(out))).toEqual(["a", "b", "c"]);
  });

  // The view is fitted by the state's margins, and the stage draws the layout's: a camera
  // the state still had would fit the artboard too small and off the middle.
  it("a camera's template: no camera in the state, as the layout has none and the whole conversion reads none; shown, the state it had", () => {
    const { T, doc: shown, blobs } = open({ state: { canvas: { ...CANVAS, mockup: SCREEN } } });
    const id = frameOf(shown).id;
    const hidden = deepFreeze(setNodeFields(shown, id, { visible: false }));
    expect(T.layoutOf(shown).camera).not.toBe(null);
    expect(T.state(shown).canvas.mockup).toEqual(frameOf(shown).params.mockup);
    expect(T.layoutOf(hidden).camera).toBe(null);
    expect(T.state(hidden).canvas.mockup).toBe(null);
    expect(T.state(hidden)).toEqual(legacyFromDoc(hidden, { s1: S1, blobs, layout: T.layoutOf(hidden) }).state);
    // The margins, the ratio and the background stay: they are the artboard's.
    const { mockup: _camera, ...rest } = T.state(shown).canvas;
    expect(T.state(hidden).canvas).toMatchObject(rest);
    // No write of it changes the camera, and shown again it is the state there was.
    expect(T.writeState(hidden, T.state(hidden))).toBe(hidden);
    expect(T.writeState(hidden, T.state(shown))).toBe(hidden);
    expect(T.state(setNodeFields(hidden, id, { visible: true }))).toBe(T.state(shown));
  });

  // As commands.hasLayerBehind has it: shown again, it is behind the subject again.
  it("behind the subject keeps the depth mask", () => {
    const { T, doc: made } = open({ layers: [text("a", { zPosition: 0.4 }), text("c")] });
    const doc = deepFreeze(setNodeFields(made, "a", { visible: false }));
    const out = T.writeLayers(doc, withLayer(T.layers(doc), "c", { text: "C" }));
    expect(photoOf(out).masks).toBe(photoOf(doc).masks);
    expect(photoOf(out).masks).toHaveLength(1);
  });
});

// What the tools read of what is in a group, and where a write of it goes.
describe("what is in a group", () => {
  // On the photo `a`, `g` with `b` and in `h` in it `c`, and `d`; on the artboard a camera, `e`,
  // `k` with `f`, and `i`. `g` and `k` say more of themselves than a group that was just made.
  const start = (patch) => {
    const layers = [text("a"), sticker("b", pixels("cat")), text("c", { zPosition: 0.4 }), text("d"), framed(text("e")), framed(text("f")), framed(text("i"))];
    const { T, doc: made } = open({ state: { canvas: CANVAS }, layers });
    const grouped = [[["c"], { id: "h" }], [["b", "h"], { id: "g", name: "Sky", opacity: 40 }], [["f"], { id: "k", opacity: 50, locked: true }]]
      .reduce((doc, [ids, group]) => gathered(doc, ids, createGroup({ ...group, ...patch?.[group.id] })), made);
    return { T, flat: made, doc: deepFreeze(grouped) };
  };
  const ON_PHOTO = ["a", ["g", ["b", ["h", ["c"]]]], "d"];
  const ON_BOARD = ["frame", "e", ["k", ["f"]], "i"];
  const treeOf = (nodes) => nodes.map(({ id, type, children }) => (type === "group" ? [id, treeOf(children)] : id));
  const treesOf = (doc) => [photoOf(doc).children, boardOf(doc).children.filter(({ id }) => id !== PHOTO_ID)].map(treeOf);
  const groupIn = (doc, id) => (({ children: _children, ...own }) => own)(placeIn(doc, id).node);

  it("is read as it would be out of it, in the order it is drawn, and is where it was", () => {
    const { T, doc, flat } = start();
    expect(treesOf(doc)).toEqual([ON_PHOTO, ON_BOARD]);
    expect(idsOf(T.layers(doc))).toEqual(["a", "b", "c", "d", "e", "f", "i"]);
    expect(T.layers(doc)).toEqual(T.layers(flat));
    expect(T.layers(doc)).toBe(T.layers(doc));
    for (const head of [null, doc, flat]) {
      expect(T.writeLayers(doc, T.layers(doc), head)).toBe(doc);
      expect(T.writeLayers(doc, cloneLayers(T.layers(doc)), head)).toBe(doc);
    }
  });

  it("is written where it is, with what else is there left alone", () => {
    const { T, doc, flat } = start();
    for (const id of ["b", "c", "f"]) {
      const given = withLayer(T.layers(doc), id, { rotation: 30 });
      const out = T.writeLayers(doc, given, doc);
      expect(treesOf(out)).toEqual([ON_PHOTO, ON_BOARD]);
      expect(T.layers(out)).toEqual(given);
      // What it is out of the group, the same write makes it.
      expect(placeIn(out, id).node).toEqual(placeIn(T.writeLayers(flat, withLayer(T.layers(flat), id, { rotation: 30 })), id).node);
      for (const other of ["a", "b", "c", "d", "e", "f", "i"].filter((one) => one !== id)) expect(placeIn(out, other).node).toBe(placeIn(doc, other).node);
      for (const group of ["g", "h", "k"]) expect(groupIn(out, group)).toEqual(groupIn(doc, group));
    }
  });

  it("stays in it, on the side it is on, wherever it is moved", () => {
    const { T, doc } = start();
    const sent = (id, at) => T.writeLayers(doc, withLayer(T.layers(doc), id, at), doc);
    // Out of a group these go to the other side, off the photo and back onto it.
    expect(placeIn(sent("a", { x: 0.5, y: 1.2 }), "a").side).toBe("board");
    for (const id of ["b", "c"]) expect(treesOf(sent(id, { x: 0.5, y: 1.2 }))).toEqual([ON_PHOTO, ON_BOARD]);
    expect(treesOf(sent("f", { x: 0.5, y: 0.5 }))).toEqual([ON_PHOTO, ON_BOARD]);
  });

  it("is no part of the order: the others go around the group, which stays above what it was above", () => {
    const { T, doc } = start();
    const byId = new Map(T.layers(doc).map((layer) => [layer.id, layer]));
    const given = (ids) => treesOf(T.writeLayers(doc, [...ids].map((id) => byId.get(id) ?? text(id)), doc));
    expect(given("dcbaife")).toEqual([["d", "a", ON_PHOTO[1]], ["frame", "i", "e", ON_BOARD[2]]]);
    expect(given("bcadfei")).toEqual([ON_PHOTO, ON_BOARD]);
    expect(given("bcadnfei")).toEqual([[...ON_PHOTO, "n"], ON_BOARD]);
    expect(given("bcdfi")).toEqual([[ON_PHOTO[1], "d"], ["frame", ON_BOARD[2], "i"]]);
  });

  it("is taken away with its layer, and the groups that leaves empty with it, but no other", () => {
    const { T, doc: made } = start();
    const doc = deepFreeze(withChildren(made, "g", [...childrenOf(made, "g"), createGroup({ id: "empty" })]));
    const without = (...ids) => T.writeLayers(doc, T.layers(doc).filter(({ id }) => !ids.includes(id)), doc);
    expect(treesOf(without("b"))).toEqual([["a", ["g", [["h", ["c"]], ["empty", []]]], "d"], ON_BOARD]);
    expect(treesOf(without("c", "f"))).toEqual([["a", ["g", ["b", ["empty", []]]], "d"], ["frame", "e", "i"]]);
    expect(treesOf(T.writeLayers(made, T.layers(made).filter(({ id }) => !["b", "c"].includes(id)), made))).toEqual([["a", "d"], ON_BOARD]);
    // With the last of them behind the subject the depth mask goes too.
    expect(photoOf(doc).masks).toHaveLength(1);
    expect(photoOf(without("c")).masks).toEqual([]);
    expect(photoOf(without("b")).masks).toBe(photoOf(doc).masks);
  });

  it("is not read in a hidden group, nor written or taken away, whatever is given", () => {
    const { T, doc } = start({ h: { visible: false }, k: { visible: false } });
    expect(idsOf(T.layers(doc))).toEqual(["a", "b", "d", "e", "i"]);
    const stale = T.layers(start().doc);
    for (const given of [stale, [], T.layers(doc), withLayer(stale, "c", { text: "C", x: 0.5, y: 1.2 }), withLayer(stale, "f", { text: "F" })]) {
      const out = T.writeLayers(doc, given, doc);
      for (const id of ["h", "k"]) expect(placeIn(out, id).node).toBe(placeIn(doc, id).node);
      expect(idsOf(T.layers(out))).toEqual(idsOf(given).filter((id) => !["c", "f"].includes(id)));
    }
  });

  it("no layer is a group, or named as one: one given by its id is nothing, and a new one is named past it", () => {
    const { T, doc } = start();
    const layers = T.layers(doc);
    for (const id of ["g", "h", "k"]) {
      expect(T.writeLayers(doc, [...layers, text(id)], doc)).toBe(doc);
      expect(T.writeLayers(doc, [...layers, text(id)], doc, { onBoard: [id] })).toBe(doc);
    }
    const named = deepFreeze(gathered(doc, ["a"], createGroup({ id: "legacy-4" })));
    const out = T.writeLayers(named, [...T.layers(named), text(undefined)], named);
    expect(idsOf(photoOf(out).children)).toEqual(["legacy-4", "g", "d", "legacy-5"]);
  });

  it("is the head's own again, moved and moved back, or as it was written before", () => {
    const { T, doc } = start();
    for (const id of ["b", "c", "f"]) {
      const layers = T.layers(doc);
      const away = T.writeLayers(doc, withLayer(layers, id, { x: 0.44, rotation: 5 }), doc);
      const back = T.writeLayers(away, cloneLayers(layers), doc);
      expect(placeIn(back, id).node).toBe(placeIn(doc, id).node);
      expect(docEquals(back, doc)).toBe(true);
    }
  });

  it("the head has in a hidden group is the head's own, shown, once it is gone and written again", () => {
    const { T, doc: shown } = start();
    const { doc: head } = start({ h: { visible: false } });
    const live = deepFreeze(removeNode(head, "h"));
    const out = T.writeLayers(live, T.layers(shown), head);
    expect(T.layers(out)).toEqual(T.layers(shown));
    expect(placeIn(out, "c")).toMatchObject({ groups: [], node: placeIn(head, "c").node });
  });
});

describe("the frame's layers", () => {
  // A camera's template, and what the user put on the artboard: words and a logo.
  const start = () => open({ state: { canvas: CANVAS }, layers: [framed(text("f")), text("a"), framed(sticker("g", pixels("sony")))] });
  const layerOf = (layers, id) => layers.find((layer) => layer.id === id);

  it("are written as they are, and those that are not another one stay the object they were", () => {
    const { T, doc, blobs } = start();
    expect(frameOf(doc)).toMatchObject({ type: "instance", params: { mockup: CANVAS.mockup } });
    blobs.put.mockClear();
    const given = withLayer(cloneLayers(T.layers(doc)), "f", { text: "mine", tokenSource: undefined });
    const out = T.writeLayers(doc, given);
    // Words grow from the edges they are pinned to, turned as they are.
    const { x: _x, y: _y, ...written } = layerOf(T.layers(out), "f");
    const { x: _gx, y: _gy, ...asGiven } = layerOf(given, "f");
    expect(farApart(written, asGiven, 1e-12)).toBe(null);
    expect(ownOf(out, "f").text).toBe("mine");
    expect(layerOf(T.layers(out), "g")).toBe(layerOf(T.layers(doc), "g"));
    expect(ownOf(out, "g")).toBe(ownOf(doc, "g"));
    expect(photoOf(out)).toBe(photoOf(doc));
    expect(frameOf(out)).toBe(frameOf(doc));
    // Their pixels were put away when they were made, and none since.
    expect(blobs.put).not.toHaveBeenCalled();
    expect(blobs.size()).toBe(1);
    const back = T.writeLayers(out, cloneLayers(T.layers(doc)), doc);
    expect(ownOf(back, "f")).toBe(ownOf(doc, "f"));
    expect(docEquals(back, doc)).toBe(true);
  });

  it("others of the user's in place of those there were, and the photo's left alone", () => {
    const { T, doc } = start();
    const a = layerOf(T.layers(doc), "a");
    const out = T.writeLayers(doc, [wash("s"), a, text("f2"), text("h")], null, { onBoard: ["f2", "h"] });
    expect(idsOf(placedOf(out))).toEqual(["f2", "h"]);
    expect(idsOf(photoOf(out).children)).toEqual(["s", "a"]);
    expect(nodeOf(out, "a")).toBe(nodeOf(doc, "a"));
    expect(frameOf(out)).toBe(frameOf(doc));
  });

  // Which of them a layer is goes by its node, until a drag takes one from the photo.
  it("a layer stays where its node is, whatever it says of the frame or it is given as", () => {
    const { T, doc } = start();
    expect(T.layers(doc).some((layer) => "fromPreset" in layer || "presetId" in layer || "presetKey" in layer)).toBe(false);
    const joined = T.writeLayers(doc, T.layers(doc).map((layer) => (layer.id === "a" ? framed(layer) : layer)), null, { onBoard: ["a"] });
    expect(joined).toBe(doc);
    // One of the artboard's stays there, of `onBoard` or not.
    expect(T.writeLayers(doc, cloneLayers(T.layers(doc)), null, { onBoard: [] })).toBe(doc);
    expect(T.writeLayers(doc, cloneLayers(T.layers(doc)), null, { onBoard: ["g"] })).toBe(doc);
  });
});

// ── Pixels ───────────────────────────────────────────────────────────────────

describe("the blobs", () => {
  it("get a layer's pixels, and no path", () => {
    const { T, doc, blobs } = open();
    const out = T.writeLayers(doc, ONE_OF_EACH);
    expect(blobs.put.mock.calls.flat()).toEqual([pixels("cat"), pixels("ink"), pixels("leica")]);
    expect(JSON.stringify(out)).not.toContain("data:");
    blobs.put.mockClear();
    T.writeLayers(out, T.layers(out).map((layer) => ({ ...layer, opacity: 50 })).filter(({ stickerPath }) => !stickerPath?.startsWith("data:")));
    expect(blobs.put).not.toHaveBeenCalled();
  });

  it("of a layer that is written, and of no other", () => {
    const { T, doc, blobs } = open({ layers: ONE_OF_EACH });
    blobs.put.mockClear();
    const layers = T.layers(doc);
    T.writeLayers(doc, withLayer(cloneLayers(layers), "t", { x: 0.2 }));
    expect(blobs.put).not.toHaveBeenCalled();
    const out = T.writeLayers(doc, withLayer(cloneLayers(layers), "cat", { x: 0.2 }));
    expect(new Set(blobs.put.mock.calls.flat())).toEqual(new Set([pixels("cat")]));
    expect(nodeOf(out, "cat").source).toBe(nodeOf(doc, "cat").source);
    expect(blobs.size()).toBe(3);
  });

  it("have one picture more for another colour, and the head's again for its own", () => {
    const { T, doc, blobs } = open({ layers: [handwriting("ink", pixels("ink"))] });
    const layers = T.layers(doc);
    const out = T.writeLayers(doc, withLayer(layers, "ink", { stickerPath: pixels("red") }), doc);
    expect(blobs.size()).toBe(2);
    expect(T.layers(out)[0].stickerPath).toBe(pixels("red"));
    expect(nodeOf(T.writeLayers(out, withLayer(T.layers(out), "ink", { stickerPath: pixels("ink") }), doc), "ink")).toBe(nodeOf(doc, "ink"));
  });
});

// ── Another geometry ─────────────────────────────────────────────────────────

const geometryOf = (patch) => geometryFromLegacy(stateWith(patch));

describe("another geometry", () => {
  // One a tool dragged off the photo, still the photo's.
  const OFF = text("off", { y: 1.07 });
  const layers = [...ONE_OF_EACH, OFF, framed(text("f"))];
  const openOn = (state, given = layers) => open({ state, layers: given.filter((layer) => layer !== OFF), attached: given.includes(OFF) ? [OFF] : [] });
  const ANGLES = [[0, BASE_STATE.crop], [7, { cx: 0.5, cy: 0.45, w: 0.4, h: 0.4 }], [-30, { cx: 0.48, cy: 0.5, w: 0.3, h: 0.3 }]];

  it.each(IN_EACH)("leaves every node and the frame's layers, from a photo that is %s", (_name, state) => {
    const { T, doc } = openOn(state);
    for (const turn of TURNS) {
      for (const [freeAngle, crop] of ANGLES) {
        const out = T.setGeometry(doc, geometryOf({ ...turn, freeAngle, crop }));
        expect(photoOf(out).children).toBe(photoOf(doc).children);
        placedOf(doc).forEach((node, i) => expect(placedOf(out)[i]).toBe(node));
      }
    }
  });

  it.each(IN_EACH)("has a layer at its point of the photo, upright and as large against it, from a photo that is %s", (_name, state) => {
    const { T, doc, blobs } = openOn(state);
    const read = (of, id) => T.layers(of).find((layer) => layer.id === id);
    for (const turn of TURNS) {
      for (const [freeAngle, crop] of ANGLES) {
        const geometry = geometryOf({ ...turn, freeAngle, crop });
        const out = T.setGeometry(doc, geometry);
        const { s1, s2, P } = makeFrames(geometry, { s1: S1 });
        for (const id of ["t", "cat", "off"]) {
          const { anchor, rotation, ...node } = nodeOf(out, id);
          const layer = read(out, id);
          const [x, y] = P("S1n", "W")([anchor.u, anchor.v]);
          expect(Math.hypot(x - layer.x * s2.w, y - layer.y * s2.h)).toBeLessThan(1e-6);
          expect(layer.rotation).toBe(rotation);
          for (const size of id === "cat" ? ["scale", "shadowBlur"] : ["fontSize", "strokeWidth", "shadowX", "glowBlur"]) {
            expect(layer[size] * s2.w).toBeCloseTo(node[size] * s1.w, 6);
          }
        }
        // A wash covers the photo, whichever way up. What is on the artboard is where its
        // pins put it on this one (expectAsConverted).
        expect(read(out, "w")).toBe(read(doc, "w"));
        expectAsConverted(T, out, blobs);
      }
    }
  });

  it("leaves washes, in their array", () => {
    const { T, doc } = open({ layers: [wash("v"), wash("w")] });
    const before = T.layers(doc);
    const out = T.setGeometry(doc, geometryOf(GEOMETRIES.straightened));
    for (const at of [out, doc, out]) expect(T.layers(at)).toBe(before);
  });

  it("but not how large the crop is: a layer is the same node in any of them, to the bit", () => {
    const { raw, doc } = open({ state: GEOMETRIES.straightened });
    const narrow = setGeometry(doc, geometryOf({ ...GEOMETRIES.straightened, crop: { ...GEOMETRIES.straightened.crop, w: 0.3137, h: 0.271 } }));
    const given = Array.from({ length: 60 }, (_, i) => text(`t${i}`, { x: (i * 0.618033988749) % 1, y: (i * 0.754877666246) % 1 }));
    expect(photoOf(raw.writeLayers(narrow, given)).children).toEqual(photoOf(raw.writeLayers(doc, given)).children);
  });

  it.each([
    ["a crop", "upright", { crop: { cx: 0.3, cy: 0.4, w: 0.2, h: 0.3 } }],
    ["the ratio", "upright", { aspectKey: "4:5" }],
    ["a crop resized about its centre, at an angle", "straightened", { crop: { ...GEOMETRIES.straightened.crop, w: 0.313, h: 0.27 } }],
  ])("%s moves nothing of the photo's: the same array, where the artboard has nothing", (_what, from, patch) => {
    const { T, doc } = openOn(GEOMETRIES[from], layers.filter((layer) => !isFramed(layer)));
    const before = T.layers(doc);
    const geometry = geometryOf({ ...GEOMETRIES[from], ...patch });
    const out = T.setGeometry(doc, geometry);
    expect(photoOf(out).children).toBe(photoOf(doc).children);
    expect(T.layers(out)).toBe(before);
    expect(T.layers(doc)).toBe(before);
    // What is on the artboard is laid out on the other one, and the photo's stay.
    const framedDoc = T.writeLayers(doc, [...before, text("f")], null, { onBoard: ["f"] });
    const after = T.layers(T.setGeometry(framedDoc, geometry));
    before.forEach((layer, i) => expect(after[i]).toBe(layer));
  });

  // The pixels of the crop's centre are all a node's place depends on, and they round.
  it("with its centre on the same pixels, a last bit away, leaves the nodes and what they read as", () => {
    const at = (cx) => ({ ...GEOMETRIES.straightened, crop: { ...GEOMETRIES.straightened.crop, cx } });
    const [cx, next] = [0.35136999999999996, 0.35137];
    expect(next - cx).toBe(Number.EPSILON / 4);
    expect(next * S1.w).toBe(cx * S1.w);
    const { T, doc } = open({ state: at(cx) });
    const written = T.writeLayers(doc, [text("t", { x: 0.10310000000000001 })]);
    const before = T.layers(written);
    const out = T.setGeometry(written, geometryOf(at(next)));
    expect(photoOf(out).geometry.crop.cx).toBe(next);
    expect(photoOf(out).children).toBe(photoOf(written).children);
    expect(T.layers(out)).toBe(before);
    expect(T.layers(written)).toBe(before);
    expect(before[0].x).toBe(0.10310000000000001);
  });

  it("is the one there is, where it says the same", () => {
    const { T, doc } = openOn(GEOMETRIES.straightened);
    expect(T.setGeometry(doc, structuredClone(photoOf(doc).geometry))).toBe(doc);
  });

  it.each(IN_EACH)("there and back, by whichever way, a layer reads as what was given, from a photo that is %s", (_name, state) => {
    const { T, doc } = open({ state });
    const given = T.writeLayers(doc, layers.map(unframed), null, { onBoard: idsOf(layers.filter(isFramed)) });
    const before = T.layers(given);
    const isOnBoard = onBoardIn(given);
    let at = given;
    for (let i = 1; i <= 30; i += 1) {
      at = T.setGeometry(at, geometryOf({ ...GEOMETRIES.straightened, quarterTurns: i % 4, freeAngle: 7 + i / 10, crop: { cx: 0.5 + i / 3000, cy: 0.5, w: 0.4, h: 0.4 } }));
      T.layers(at);
    }
    const back = T.layers(T.setGeometry(at, photoOf(given).geometry));
    expect(back).toEqual(before);
    // What is on the artboard is laid out again: the last few layouts are kept, not thirty.
    back.forEach((layer, i) => { if (!isOnBoard(layer)) expect(layer).toBe(before[i]); });
  });

  it("reads the same, to the bit, whatever it was read on before", () => {
    const { raw, doc } = openOn(GEOMETRIES.straightened);
    const on = (state) => structuredClone(raw.layers(setGeometry(doc, geometryOf(state))));
    const first = IN_EACH.map(([, state]) => on(state));
    for (const order of [[3, 1, 2, 0], [2, 0, 3, 1]]) for (const i of order) expect(on(IN_EACH[i][1])).toEqual(first[i]);
  });

  // The sizes go by the width of the turned photo alone, which neither an angle nor a
  // mirror changes. Worked out on it they would be off in the last bit: 96.99999999999999.
  it.each([[6000, 4000, 25], [6016, 4016, 20], [6016, 4016, 97]])("of the same width has the sizes that were given, to the bit: %i × %i, %i", (w, h, fontSize) => {
    const T = createTransition({ s1: { w, h }, blobs: createBlobStore(), env });
    const onItsSide = { quarterTurns: 1, freeAngle: 3, crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 } };
    const given = [text("t", { fontSize, shadowX: -7 }), sticker("s", "/s.png", { scale: fontSize / 300 })];
    const doc = T.writeLayers(docFromLegacy({ editorState: stateWith(onItsSide), layers: [] }, { s1: { w, h }, blobs: createBlobStore(), env: ENV }), given);
    const sizesOf = (layers) => layers.map(({ x: _x, y: _y, ...rest }) => rest);
    for (const other of [{ freeAngle: 3.1 }, { freeAngle: 0 }, { quarterTurns: 3 }, { flipX: true, freeAngle: -3 }, { crop: { cx: 0.45, cy: 0.5, w: 0.5, h: 0.5 } }]) {
      const read = T.layers(setGeometry(doc, geometryOf({ ...onItsSide, ...other })));
      expect(valueEquals(sizesOf(read), sizesOf(given))).toBe(true);
      expect([read[0].x, read[0].y]).not.toEqual([given[0].x, given[0].y]);
    }
    const [upright] = T.layers(setGeometry(doc, geometryOf({})));
    expect(upright.fontSize).toBeCloseTo((fontSize * h) / w, 9);
  });

  it("a layer is where it was put on any of them", () => {
    const { T, doc } = openOn({});
    const angled = T.setGeometry(doc, geometryOf(GEOMETRIES.straightened));
    const written = T.writeLayers(angled, withLayer(T.layers(angled), "t", { x: 0.2 }));
    expect(nodeOf(written, "cat")).toBe(nodeOf(doc, "cat"));
    const away = T.setGeometry(T.setGeometry(written, geometryOf({})), geometryOf(GEOMETRIES.turned));
    expect(nodeOf(away, "t")).toBe(nodeOf(written, "t"));
    expect(T.layers(away)[0].x).not.toBeCloseTo(0.2, 3);
    const back = T.setGeometry(away, geometryOf(GEOMETRIES.straightened));
    expect(T.layers(back)[0]).toBe(T.layers(written)[0]);
  });

  it("reads one node by itself, in the document or not", () => {
    const { T, doc } = openOn({});
    const without = T.writeLayers(doc, T.layers(doc).filter(({ id }) => id !== "t"));
    const turned = T.setGeometry(doc, geometryOf(GEOMETRIES.turned));
    const node = nodeOf(doc, "t");
    expect(T.read(turned, node)).toBe(T.layers(turned)[0]);
    expect(T.read(T.setGeometry(without, geometryOf(GEOMETRIES.turned)), node)).toBe(T.layers(turned)[0]);
    expect(T.read(without, node)).toEqual(T.layers(doc)[0]);
  });
});

// ── The head ─────────────────────────────────────────────────────────────────

describe("what comes to be as the head has it", () => {
  const layers = [...ONE_OF_EACH, framed(text("f"))];

  it.each(IN_EACH)("a layer moved and moved back, on a photo that is %s", (_name, state) => {
    const { T, doc } = open({ state, layers });
    const before = T.layers(doc);
    for (const id of ["t", "cat", "ink", "w"]) {
      const away = T.writeLayers(doc, withLayer(before, id, { x: 0.111, y: 0.222, opacity: 12 }), doc);
      expect(nodeOf(away, id)).not.toBe(nodeOf(doc, id));
      // A copy of it, too.
      const back = T.writeLayers(away, cloneLayers(before), doc);
      expect(nodeOf(back, id)).toBe(nodeOf(doc, id));
      expect(docEquals(back, doc)).toBe(true);
    }
  });

  it.each(IN_EACH)("all of them taken out and put back, on a photo that is %s", (_name, state) => {
    const { T, doc } = open({ state, layers });
    const none = T.writeLayers(doc, [], doc);
    for (const given of [T.layers(doc), structuredClone(T.layers(doc))]) {
      const back = T.writeLayers(none, given, doc);
      for (const node of photoOf(doc).children) expect(nodeOf(back, node.id)).toBe(node);
      placedOf(doc).forEach((node, i) => expect(placedOf(back)[i]).toBe(node));
      expect(docEquals(back, doc)).toBe(true);
    }
  });

  it("but not a layer a last bit away from it", () => {
    const { T, doc } = open({ state: GEOMETRIES.straightened, layers });
    const before = T.layers(doc);
    const away = T.writeLayers(doc, withLayer(before, "t", { x: 0.5 }), doc);
    const near = T.writeLayers(away, withLayer(before, "t", { x: before[0].x + Number.EPSILON / 4 }), doc);
    expect(nodeOf(near, "t")).not.toBe(nodeOf(doc, "t"));
    expect(T.layers(near)[0].x).toBe(before[0].x + Number.EPSILON / 4);
  });

  it("not its nodes by the numbers they have on another geometry, which are another place there", () => {
    const { T, doc } = open({ state: GEOMETRIES.straightened, layers });
    const at = T.setGeometry(doc, geometryOf({ ...GEOMETRIES.straightened, freeAngle: 9 }));
    const away = T.writeLayers(at, withLayer(withLayer(T.layers(at), "t", { x: 0.1 }), "w", { opacity: 1 }), doc);
    const back = T.writeLayers(away, T.layers(doc), doc);
    expect(nodeOf(back, "t")).not.toEqual(nodeOf(doc, "t"));
    expect(T.layers(back)).toEqual(T.layers(doc));
    // A wash says the same on all of them.
    expect(nodeOf(back, "w")).toBe(nodeOf(doc, "w"));
    // And what the head itself reads as is what it was, in the order of its nodes.
    const before = T.layers(doc);
    const isOnBoard = onBoardIn(doc);
    const ofPhoto = before.filter((layer) => !isOnBoard(layer));
    const reordered = reorderChildren(doc, PHOTO_ID, idsOf(ofPhoto).reverse());
    expect(T.layers(reordered)).toEqual([...ofPhoto].reverse().concat(before.filter(isOnBoard)));
  });

  it.each(IN_EACH)("its nodes on another geometry: a layer moved and moved back on a photo that is %s", (_name, state) => {
    const { T, doc } = open({ layers });
    const at = T.setGeometry(doc, geometryOf(state));
    const before = T.layers(at);
    for (const id of ["t", "cat", "ink", "w"]) {
      const away = T.writeLayers(at, withLayer(before, id, { x: 0.111, opacity: 12 }), doc);
      const back = T.writeLayers(away, cloneLayers(before), doc);
      expect(nodeOf(back, id)).toBe(nodeOf(doc, id));
      expect(docEquals(T.setGeometry(back, photoOf(doc).geometry), doc)).toBe(true);
    }
  });

  it("its geometry, with its nodes: also of a layer moved and moved back in between", () => {
    const { T, doc } = open({ state: GEOMETRIES.straightened, layers });
    const at = T.writeState(doc, { ...T.state(doc), freeAngle: 9 }, doc);
    expect(T.state(at).freeAngle).toBe(9);
    const away = T.writeLayers(at, withLayer(T.layers(at), "t", { x: 0.1 }), doc);
    const there = T.writeLayers(away, cloneLayers(T.layers(at)), doc);
    const back = T.writeState(there, { ...T.state(there), freeAngle: 7 }, doc);
    expect(photoOf(back).geometry).toBe(photoOf(doc).geometry);
    for (const node of photoOf(doc).children) expect(nodeOf(back, node.id)).toBe(node);
    expect(docEquals(back, doc)).toBe(true);
    expect(T.layers(back)).toEqual(T.layers(doc));
  });

  it("but not its nodes of a layer that was moved meanwhile, which stays where it was moved to", () => {
    const { T, doc } = open({ state: GEOMETRIES.straightened, layers });
    const at = T.writeState(doc, { ...T.state(doc), freeAngle: 9 }, doc);
    const away = T.writeLayers(at, withLayer(T.layers(at), "t", { x: 0.1 }), doc);
    const back = T.writeState(away, { ...T.state(away), freeAngle: 7 }, doc);
    expect(nodeOf(back, "t")).toBe(nodeOf(away, "t"));
    expect(nodeOf(back, "t")).not.toBe(nodeOf(doc, "t"));
    expect(nodeOf(back, "cat")).toBe(nodeOf(doc, "cat"));
  });

  it("each part of the state", () => {
    const state = { canvas: canvasWith({ ...CANVAS, scrim: { mode: "solid", color: "#000000", opacity: 30, edge: "bottom", coverage: 0.5 } }), lut: LUT };
    const { T, doc } = open({ state });
    const away = T.writeState(doc, stateWith({ lut: { ...LUT, strength: 1 } }), doc);
    const back = T.writeState(away, stateWith(state), doc);
    expect(changedKeys(boardOf(doc), boardOf(back))).toEqual(["children"]);
    // The template with its camera, and the old scrim on the photo, are the head's.
    expect(frameOf(back)).toBe(frameOf(doc));
    expect(changedKeys(photoOf(doc), photoOf(back))).toEqual([]);
    for (const slot of ["canvas", "lut"]) expect(T.state(away)[slot]).not.toEqual(T.state(doc)[slot]);
    expect(T.state(back)).toBe(T.state(doc));
  });
});

// ── Writing the state ────────────────────────────────────────────────────────

describe("writing the state", () => {
  // Without a camera: around one, the margins go by its units (below).
  const everything = stateWith({ canvas: { ...CANVAS, mockup: null }, lut: LUT });
  const scrim = { edge: "bottom", from: "rgba(0,0,0,0)", to: "rgba(0,0,0,0.5)", height: 0.3 };
  const layers = [...ONE_OF_EACH, framed(text("f"))];

  // [what, the state from the one there is, what of the photo and the artboard changes]
  const SLOTS = [
    ["the angle", (s) => ({ ...s, freeAngle: 3, crop: { cx: 0.5, cy: 0.5, w: 0.7, h: 0.7 } }), ["geometry"], ["children"]],
    ["a turn", (s) => ({ ...s, quarterTurns: 1 }), ["geometry"], ["children"]],
    ["the crop", (s) => ({ ...s, crop: { cx: 0.4, cy: 0.5, w: 0.1, h: 0.2 } }), ["geometry"], ["children"]],
    ["the ratio of the crop", (s) => ({ ...s, aspectKey: "1:1" }), ["geometry"], ["children"]],
    ["the margins", (s) => ({ ...s, canvas: { ...s.canvas, pad: { ...s.canvas.pad, top: 0.5 } } }), [], ["size"]],
    ["the canvas's ratio", (s) => ({ ...s, canvas: { ...s.canvas, aspect: null } }), [], ["size"]],
    ["the background", (s) => ({ ...s, canvas: { ...s.canvas, bg: { mode: "gradient", gradient: { angle: 45, from: "#ffffff", to: "#000000" } } } }), [], ["fill"]],
    ["no background", (s) => ({ ...s, canvas: { ...s.canvas, bg: null } }), [], ["fill"]],
    ["the photo's corners", (s) => ({ ...s, canvas: { ...s.canvas, photo: { radius: 9, shadow: 4 } } }), ["style"], ["children"]],
    ["the LUT", (s) => ({ ...s, lut: { ...s.lut, strength: 0.41 } }), ["adjustments"], ["children"]],
    ["no LUT", (s) => ({ ...s, lut: null }), ["adjustments"], ["children"]],
  ];
  it.each(SLOTS)("%s: that, and nothing else", (what, change, ofPhoto, ofBoard) => {
    const { T, doc, blobs } = open({ state: everything, layers });
    const before = T.state(doc);
    const given = change(before);
    const out = T.writeState(doc, given);
    expect(T.writeState(doc, given, doc)).toEqual(out);
    expect(T.state(out)).toEqual(given);
    expect(changedKeys(photoOf(doc), photoOf(out))).toEqual(ofPhoto);
    expect(changedKeys(boardOf(doc), boardOf(out))).toEqual(ofBoard);
    // The parts that are not another one are the same objects, and so are the photo's
    // layers, but on a photo that is turned. What is on the artboard is where its pins put
    // it (expectAsConverted), and an array that reads the same is the one there was.
    for (const slot of ["canvas", "lut"]) if (given[slot] === before[slot]) expect(T.state(out)[slot]).toBe(before[slot]);
    const photosOf = (at) => T.layers(at).filter((layer) => !onBoardIn(at)(layer));
    if (what === "the angle" || what === "a turn") expect(photosOf(out)).not.toEqual(photosOf(doc));
    else photosOf(out).forEach((layer, i) => expect(layer).toBe(photosOf(doc)[i]));
    if (valueEquals(T.layers(out), T.layers(doc))) expect(T.layers(out)).toBe(T.layers(doc));
    expectAsConverted(T, out, blobs);
    expect(docEquals(T.writeState(out, before, doc), doc)).toBe(true);
  });

  // They are the template's commands' (setMockup, applyTemplate): a state read before one of
  // them, written back, takes nothing of it back.
  it.each([
    ["the camera", (s) => ({ ...s, canvas: { ...s.canvas, mockup: { ...s.canvas.mockup, reflection: true } } })],
    ["no camera", (s) => ({ ...s, canvas: { ...s.canvas, mockup: null } })],
    ["an old scrim", (s) => ({ ...s, canvas: { ...s.canvas, scrim } })],
  ])("%s is not written: it is the template's", (_what, change) => {
    const { T, doc } = open({ state: { ...everything, canvas: CANVAS }, layers });
    expect(frameOf(doc).params.mockup).toEqual(CANVAS.mockup);
    expect(T.writeState(doc, change(T.state(doc)))).toBe(doc);
    expect(T.writeState(doc, change(T.state(doc)), doc)).toBe(doc);
  });

  it("around a camera, another geometry has the margins in its units, and the head's again", () => {
    const { T, doc } = open({ state: { canvas: { ...CANVAS, mockup: SCREEN } }, layers });
    for (const change of [{ crop: { cx: 0.5, cy: 0.5, w: 1, h: 0.3 } }, { crop: { cx: 0.5, cy: 0.5, w: 0.2, h: 1 }, quarterTurns: 1 }]) {
      const out = T.writeState(doc, { ...T.state(doc), ...change }, doc);
      expect(boardOf(out).size.pad).not.toEqual(boardOf(doc).size.pad);
      expect(boardOf(out).size).toEqual(boardOf(withCameraPad(setGeometry(doc, photoOf(out).geometry), doc, { head: doc, exif: ENV.exif.s1 })).size);
      expect(T.writeGeometry(doc, photoOf(out).geometry, doc)).toEqual(out);
      // Unless the margins were the user's in this step.
      const pad = { ...T.state(doc).canvas.pad, top: 0.31 };
      expect(T.state(T.writeState(doc, { ...T.state(doc), ...change, canvas: { ...T.state(doc).canvas, pad } }, doc)).canvas.pad).toEqual(pad);
      expect(docEquals(T.writeState(out, T.state(doc), doc), doc)).toBe(true);
    }
  });

  it("that says the same is no change", () => {
    const { T, doc } = open({ state: { ...everything, ...GEOMETRIES.straightened }, layers });
    for (const given of [T.state(doc), { ...T.state(doc) }, structuredClone(T.state(doc)), cloneState(T.state(doc))]) {
      expect(T.writeState(doc, given)).toBe(doc);
      expect(T.writeState(doc, given, doc)).toBe(doc);
    }
  });

  it.each([
    ["a LUT's name", (s) => ({ ...s, lut: { ...s.lut, name: "K2" } })],
    ["a background without a gradient, written out", (s) => ({ ...s, canvas: { ...s.canvas, bg: { ...s.canvas.bg, gradient: null } } })],
    ["a name of the photo's corners and shadow", (s) => ({ ...s, canvas: { ...s.canvas, photo: { ...s.canvas.photo, name: "soft" } } })],
    ["an old scrim without a gradient, written out", (s) => ({ ...s, canvas: { ...s.canvas, scrim: { ...scrim, gradient: null } } }), { scrim }],
    ["a camera's layout, written out", (s) => ({ ...s, canvas: { ...s.canvas, mockup: { ...s.canvas.mockup, layout: "screen", exposure: 0, radius: 0 } } })],
    ["a canvas without what it does not have", (s) => ({ ...s, canvas: { pad: s.canvas.pad, bg: s.canvas.bg, aspect: s.canvas.aspect, photo: s.canvas.photo, mockup: s.canvas.mockup } })],
  ])("is as stateEquals has it: %s is no change", (_what, change, canvas = null) => {
    const { T, doc } = open({ state: { ...everything, canvas: { ...everything.canvas, ...canvas } } });
    expect(T.writeState(doc, change(T.state(doc)))).toBe(doc);
  });

  it("is the one there is, whatever the head calls the same", () => {
    const { T, doc } = open();
    const [a, b] = ["A", "B"].map((name) => T.writeState(doc, { ...T.state(doc), lut: { ...LUT, name } }));
    expect(T.writeState(a, structuredClone(T.state(a)), b)).toBe(a);
  });

  it("another way of writing the same turns and mirrors is no change", () => {
    const { T, doc } = open({ state: { ...everything, flipY: true }, layers });
    expect(T.state(doc)).toMatchObject({ quarterTurns: 2, flipX: true, flipY: false });
    expect(T.writeState(doc, { ...T.state(doc), quarterTurns: 0, flipX: false, flipY: true })).toBe(doc);
  });

  it("the whole state, as it was read: what was written since is gone", () => {
    const { T, doc } = open({ state: everything });
    const old = T.state(doc);
    const out = T.writeState(T.writeState(doc, { ...old, lut: null }), { ...old, aspectKey: "1:1" });
    expect(T.state(out)).toEqual({ ...old, aspectKey: "1:1" });
  });

  it("a state with parts left out is today's defaults there", () => {
    const { T, doc } = open({ state: everything });
    const out = T.writeState(doc, { aspectKey: "free", freeAngle: 0, quarterTurns: 0, flipX: false, flipY: false, crop: BASE_STATE.crop });
    expect(T.state(out)).toEqual(BASE_STATE);
  });

  it("keeps none of it: what is done to it afterwards is not done to the document", () => {
    const { T, doc } = open();
    const given = stateWith({ canvas: canvasWith({ bg: { mode: "gradient", gradient: { angle: 45, from: "#ffffff", to: "#000000", stops: [{ pos: 0, color: "#ffffff", opacity: 1 }] } } }), lut: { ...LUT }, crop: { cx: 0.4, cy: 0.5, w: 0.5, h: 0.5 } });
    const out = T.writeState(doc, given);
    const before = structuredClone(T.state(out));
    given.canvas.bg.gradient.stops[0].color = "#000000";
    given.canvas.pad.top = 1;
    given.lut.strength = 0;
    given.crop.cx = 0;
    expect(T.state(out)).toEqual(before);
    expect(Object.isFrozen(BASE_STATE.crop)).toBe(false);
  });
});

// An agent's crop may leave the photo (docFromAgentRecipe's `overflow`), and stays where it
// is for as long as no tool has made another of it: validateDoc refuses one out there that
// may not be.
describe("a crop out past the photo", () => {
  // The numbers of a run, the same in every run.
  let seed;
  const random = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x297a2d39) | 0;
    return ((seed ^ (seed >>> 13)) >>> 0) / 2 ** 32;
  };
  const between = (from, to) => from + random() * (to - from);
  const outOf = (patch) => ({ ...geometryFromLegacy(patch), overflow: true });
  const { T, doc: whole } = open({ state: { lut: LUT }, layers: [text("t")] });
  const OUT = outOf({ normalizedCrop: { x: -0.1, y: 0.2, width: 0.7, height: 0.9 } });
  const at = (geometry) => T.setGeometry(whole, geometry);

  it("is read with that it may, and one inside the photo without", () => {
    expect(T.state(at(OUT))).toEqual({ ...T.state(whole), crop: OUT.crop, overflow: true });
    expect(Object.hasOwn(T.state(whole), "overflow")).toBe(false);
  });

  it("is the same crop of a sound document, whatever else is written, for any crop and angle", () => {
    seed = 7;
    const others = [
      (s) => ({ ...s, canvas: { ...s.canvas, pad: { top: 0, right: 0, bottom: 0.2, left: 0 } } }),
      (s) => ({ ...s, lut: null }),
      (s) => ({ ...s, aspectKey: "1:1" }),
    ];
    let out = 0;
    for (let i = 0; i < 300; i += 1) {
      const [width, height] = [between(0.05, 1.3), between(0.05, 1.3)];
      const given = geometryFromLegacy({
        quarterTurns: Math.floor(between(0, 4)), flipX: random() < 0.5, freeAngle: random() < 0.4 ? 0 : between(-45, 45),
        normalizedCrop: random() < 0.2 ? null : { x: between(-0.3, 0.8), y: between(-0.3, 0.8), width, height },
      });
      const doc = setGeometry(whole, { ...given, overflow: true });
      const inside = !validateDoc(setGeometry(whole, given)).length;
      out += inside ? 0 : 1;
      const read = T.state(doc);
      // As read, copied (a drag's), and with something else changed: with the document and
      // its geometry the head's or not.
      expect(T.writeState(doc, cloneState(read), doc)).toBe(doc);
      const next = T.writeState(doc, others[i % 3](cloneState(read)));
      expect(photoOf(next).geometry).toEqual({ ...photoOf(doc).geometry, aspect: i % 3 === 2 ? "1:1" : "free" });
      expect(photoOf(next).geometry.crop).toBe(photoOf(doc).geometry.crop);
    }
    expect(out).toBeGreaterThan(200); // most are out past the photo
  });

  it("is inside, and may not leave, once a tool has made another of it", () => {
    const doc = at(OUT);
    const moved = T.writeState(doc, { ...T.state(doc), crop: { cx: 0.4, cy: 0.5, w: 0.7, h: 0.9 } }, doc);
    expect(photoOf(moved).geometry.overflow).toBe(false);
    // Straightened alone, it is as much another one.
    const small = at(outOf({ freeAngle: 3, normalizedCrop: { x: 0.3, y: 0.3, width: 0.3, height: 0.3 } }));
    expect(photoOf(T.writeState(small, { ...T.state(small), freeAngle: 4 }, small)).geometry.overflow).toBe(false);
  });

  it("may again where it is the head's, or the one a drag began on", () => {
    const doc = at(OUT);
    const began = T.state(doc);
    const moved = T.writeState(doc, { ...began, crop: { cx: 0.4, cy: 0.5, w: 0.7, h: 0.9 } }, doc);
    expect(photoOf(T.writeState(moved, cloneState(began), doc)).geometry).toBe(photoOf(doc).geometry);
    expect(photoOf(T.writeState(moved, cloneState(began), whole, { from: doc })).geometry).toEqual(OUT);
  });

  it("carried over to another rendition is the one it was, of that rendition's fractions", () => {
    const doc = at(OUT);
    const crop = { ...OUT.crop, cy: 0.67, h: 0.95 };
    expect(photoOf(T.writeState(doc, { ...T.state(doc), crop }, null, { carried: true })).geometry).toEqual({ ...OUT, crop });
  });
});

describe("what stays the same object", () => {
  it("the state and its parts, whatever is written of the layers", () => {
    const { T, raw, doc } = open({ state: { canvas: CANVAS, lut: LUT, ...GEOMETRIES.straightened }, layers: [...ONE_OF_EACH, framed(text("f"))] });
    const before = T.state(doc);
    let at = doc;
    for (let i = 0; i < 100; i += 1) at = raw.writeLayers(at, withLayer(raw.layers(at), i % 2 ? "t" : "cat", { x: i / 100 }));
    expect(at).not.toBe(doc);
    expect(T.state(at)).toBe(before);
    expect(T.state(T.writeLayers(doc, []))).toBe(before);
  });

  it("the crop, while it is the same", () => {
    const { T, doc } = open({ state: GEOMETRIES.straightened });
    const { crop } = T.state(doc);
    for (const patch of [{ freeAngle: 5 }, { aspectKey: "1:1" }, { crop: { ...crop }, lut: LUT }]) {
      expect(T.state(T.writeState(doc, { ...T.state(doc), ...patch })).crop).toBe(crop);
    }
  });
});

// ── The slices ───────────────────────────────────────────────────────────────

// The split tool writes the slices into the document (doc/slices.js): none of the state, and
// what a tool writes of it passes the ones there are on, the same object.
describe("the slices", () => {
  const DRAGGED = { kind: "row", aspectKey: "1:1", custom: { w: 3, h: 4 }, count: 3, auto: false, region: { x: 0.1, y: 0.2, w: 0.5, h: 0.6 } };

  it.each(IN_EACH)("are none of the state, and stay what they are whatever it writes: %s", (_what, geometry) => {
    const { T, doc: made } = open({ state: geometry });
    const doc = deepFreeze(patchBoard(made, { slices: DRAGGED }));
    expect("split" in T.state(doc)).toBe(false);
    const slices = boardOf(doc).slices;
    for (const patch of [{ quarterTurns: 1 }, { canvas: CANVAS }, { lut: LUT }, { crop: { cx: 0.5, cy: 0.5, w: 0.6, h: 0.5 } }]) {
      expect(boardOf(T.writeState(doc, { ...T.state(doc), ...patch }, doc)).slices).toBe(slices);
    }
    expect(boardOf(T.writeLayers(doc, [text("t")])).slices).toBe(slices);
  });
});

// ── The depth mask ───────────────────────────────────────────────────────────

describe("the depth mask", () => {
  const masksOf = (doc) => photoOf(doc).masks;

  it("is there while a layer is behind the subject", () => {
    const { T, doc } = open({ layers: [text("a"), wash("w"), framed(text("f"))] });
    for (const id of ["a", "w"]) {
      const out = T.writeLayers(doc, withLayer(T.layers(doc), id, { zPosition: 0.4 }));
      expect(masksOf(out)).toEqual([{ id: "depth", kind: "depth", v: 1, feather: 0.08, model: null }]);
      expect(T.writeLayers(out, withLayer(T.layers(out), id, { zPosition: 0.2 })).artboards[0].children[0].masks).toBe(masksOf(out));
      const back = T.writeLayers(out, T.layers(doc), doc);
      expect(masksOf(back)).toEqual([]);
      expect(docEquals(back, doc)).toBe(true);
    }
  });

  // Nothing hides what is on the artboard.
  it("is not there for a layer on the artboard, which is not behind anything", () => {
    const { T, doc } = open({ layers: [text("a"), framed(text("f"))] });
    const out = T.writeLayers(doc, withLayer(T.layers(doc), "f", { zPosition: 0.4 }));
    expect(masksOf(out)).toEqual([]);
    expect(T.layers(out).find(({ id }) => id === "f").zPosition).toBe(1);
  });

  it("stays for a softness that was set", () => {
    const { T, doc } = open({ layers: [text("a", { zPosition: 0.4 })], depth: { feather: 0.3, modelKey: "dav2" } });
    const out = T.writeLayers(doc, withLayer(T.layers(doc), "a", { zPosition: 1 }));
    expect(masksOf(out)).toBe(masksOf(doc));
    expect(masksOf(T.writeLayers(out, []))).toBe(masksOf(doc));
  });

  it("is let be by a write of nothing", () => {
    const { T, doc } = open({ layers: [text("a")], depth: { feather: 0.08, modelKey: "dav2" } });
    expect(T.writeLayers(doc, cloneLayers(T.layers(doc)))).toBe(doc);
  });

  it("is one mask among others", () => {
    const { raw, doc } = open({ layers: [text("a")] });
    const other = { id: "brush", kind: "brush", v: 1 };
    const withOther = deepFreeze(patchPhoto(doc, { masks: [other] }));
    const behind = raw.writeLayers(withOther, withLayer(raw.layers(withOther), "a", { zPosition: 0.4 }));
    expect(idsOf(masksOf(behind))).toEqual(["brush", "depth"]);
    expect(masksOf(raw.writeLayers(behind, raw.layers(withOther)))).toEqual([other]);
  });
});
