import { describe, expect, it, vi } from "vitest";
import { createTextLayer, deepFreeze, docEquals, validateDoc, valueEquals } from "../../../../shared/editDocument.mjs";
import { d4FromLegacy, geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { BASE_STATE, cloneState } from "../state/editorStateModel";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import { createBlobStore } from "./blobStore";
import { addAttached, boardOf, patchBoard, patchPhoto, photoOf, setGeometry, setNodeFields } from "./commands";
import { docFromLegacy, legacyFromDoc } from "./legacy";
import { PHOTO_ID } from "./photoDoc";
import { createTransition } from "./transition";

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
const framed = (layer, presetKey = "model") => ({ ...layer, fromPreset: true, presetId: "bar-id", presetKey });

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
const splitWith = (patch) => ({ ...cloneState(BASE_STATE).split, ...patch });
const LUT = { id: "k", name: "K", strength: 0.4 };
const CANVAS = canvasWith({
  pad: { top: 0.1, right: 0.2, bottom: 0.3, left: 0.4 }, bg: { mode: "blur", blur: 50 }, aspect: "4:5",
  photo: { radius: 3, shadow: 4 }, mockup: { id: "m", fit: "fill", rotation: 0, reflection: false },
});

// ── A document, read and written ─────────────────────────────────────────────

// Every document is sound, and frozen through and through: a write that wrote in the
// one it is given would throw. `raw`: without that, for writing many.
function open({ state = {}, layers = [], ...edit } = {}) {
  const store = createBlobStore();
  const blobs = { ...store, put: vi.fn(store.put) };
  const raw = createTransition({ s1: S1, blobs });
  const checked = (write) => (doc, ...args) => {
    const out = deepFreeze(write(doc, ...args));
    expect(validateDoc(out, { transition: true })).toEqual([]);
    return out;
  };
  const doc = deepFreeze(docFromLegacy({ editorState: stateWith(state), layers, ...edit }, { s1: S1, blobs, frame: "legacy" }));
  return {
    blobs,
    doc,
    raw,
    T: { ...raw, setGeometry: checked(setGeometry), writeLayers: checked(raw.writeLayers), writeState: checked(raw.writeState) },
  };
}

const idsOf = (items) => items.map(({ id }) => id);
const nodeOf = (doc, id) => photoOf(doc).children.find((node) => node.id === id);
const orderOf = (doc) => boardOf(doc).legacyFrame.order;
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

function expectAsConverted(T, doc, blobs) {
  const whole = legacyFromDoc(doc, { s1: S1, blobs });
  expect(farApart(T.layers(doc), whole.layers, 2e-9)).toBe(null);
  expect(T.state(doc)).toEqual(whole.state);
}

// ── Reading ──────────────────────────────────────────────────────────────────

const TURNS = [0, 1, 2, 3].flatMap((quarterTurns) => [false, true].flatMap((flipX) => [false, true].map((flipY) => ({ quarterTurns, flipX, flipY }))));

describe("reading", () => {
  const everything = { lut: LUT, canvas: CANVAS, split: splitWith({ count: 3, aspectKey: "1:1" }), aspectKey: "2.35:1" };
  const layers = [framed(text("f")), ...ONE_OF_EACH, framed(sticker("g", pixels("sony")), "logo")];

  it.each(TURNS)("is what the whole conversion reads: $quarterTurns, mirrored $flipX and $flipY", (turn) => {
    for (const freeAngle of [0, 12.5, -30]) {
      for (const crop of [BASE_STATE.crop, { cx: 0.5, cy: 0.4, w: 0.45, h: 0.5 }]) {
        const { T, doc, blobs } = open({ state: { ...everything, ...turn, freeAngle, crop }, layers });
        expectAsConverted(T, doc, blobs);
      }
    }
  });

  it("is what was put in, to the last bit, where the photo is not turned", () => {
    const { T, doc } = open({ state: { crop: { cx: 0.5, cy: 0.4, w: 0.45, h: 0.5 } }, layers });
    expect(T.layers(doc)).toEqual(layers);
  });

  it("gives the same objects for the same document", () => {
    const { T, doc } = open({ state: { ...everything, ...GEOMETRIES.straightened }, layers });
    expect(T.layers(doc)).toBe(T.layers(doc));
    expect(T.state(doc)).toBe(T.state(doc));
  });

  it("has today's order, the frame's layers among the others", () => {
    const { T, doc } = open({ layers: [framed(wash("f1"), "scrim"), text("a"), framed(text("f2")), wash("b")] });
    expect(idsOf(T.layers(doc))).toEqual(["f1", "a", "f2", "b"]);
    const orderedAs = (order) => patchBoard(doc, { legacyFrame: { ...boardOf(doc).legacyFrame, order } });
    // The same children, in another order with the frame's.
    expect(idsOf(T.layers(orderedAs(["a", "f2", "b", "f1"])))).toEqual(["a", "f2", "b", "f1"]);
    // As legacyFromDoc: what the order does not name comes last, what it names and is
    // not there is nothing.
    for (const order of [["f2", "gone", "b"], [], ["b", "a"]]) {
      expect(idsOf(T.layers(orderedAs(order)))).toEqual(idsOf(legacyFromDoc(orderedAs(order), { s1: S1, blobs: createBlobStore() }).layers));
    }
  });

  it("the frame's layers are the document's own", () => {
    const { T, doc } = open({ layers: [text("a"), framed(text("f"))] });
    expect(T.layers(doc)[1]).toBe(boardOf(doc).legacyFrame.layers[0]);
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
    // Read as it was given, and the others are the same objects.
    expect(valueEquals(T.layers(out), given)).toBe(true);
    T.layers(out).forEach((layer, i) => { if (layer.id !== id) expect(layer).toBe(given[i]); });
    expect(T.state(out)).toBe(T.state(doc));
    expectAsConverted(T, out, blobs);
    // Only this much of the document is another.
    expect(changedKeys(nodeOf(doc, id), nodeOf(out, id))).toEqual(fields);
    for (const node of photoOf(doc).children) if (node.id !== id) expect(nodeOf(out, node.id)).toBe(node);
    expect(orderOf(out)).toBe(orderOf(doc));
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
      expect(boardOf(out).legacyFrame).toBe(boardOf(doc).legacyFrame);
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
  const start = () => open({ layers: [framed(wash("f1"), "scrim"), text("a"), sticker("b", pixels("cat")), framed(text("f2")), wash("c")] });
  const expectWritten = (T, doc, given) => {
    const out = T.writeLayers(doc, given);
    expect(valueEquals(T.layers(out), given)).toBe(true);
    expect(orderOf(out)).toEqual(idsOf(given));
    expect(idsOf(photoOf(out).children)).toEqual(idsOf(given.filter((layer) => !layer.fromPreset)));
    expect(idsOf(boardOf(out).legacyFrame.layers)).toEqual(idsOf(given.filter((layer) => layer.fromPreset)));
    return out;
  };

  it("in another order: the same nodes", () => {
    const { T, doc } = start();
    const [f1, a, b, f2, c] = T.layers(doc);
    for (const given of [[a, b, c, f1, f2], [c, f2, b, a, f1], [f2, a, b, f1, c], [b, f1, a, f2, c]]) {
      const out = expectWritten(T, doc, given);
      T.layers(out).forEach((layer, i) => expect(layer).toBe(given[i]));
      for (const node of photoOf(doc).children) expect(nodeOf(out, node.id)).toBe(node);
      // Only the frame's moved: the photo is left alone.
      if (valueEquals(idsOf(photoOf(out).children), ["a", "b", "c"])) expect(photoOf(out)).toBe(photoOf(doc));
    }
  });

  it("one more, at either end and between", () => {
    const { T, doc } = start();
    for (const layer of [text("new"), sticker("new", pixels("dog")), wash("new"), framed(text("new"))]) {
      for (let at = 0; at <= 5; at += 1) {
        const given = T.layers(doc).slice();
        given.splice(at, 0, layer);
        const out = expectWritten(T, doc, given);
        for (const node of photoOf(doc).children) expect(nodeOf(out, node.id)).toBe(node);
      }
    }
  });

  it("fewer, and none", () => {
    const { T, doc } = start();
    const layers = T.layers(doc);
    for (const { id } of layers) expectWritten(T, doc, layers.filter((layer) => layer.id !== id));
    const none = expectWritten(T, doc, []);
    expect(photoOf(none).children).toEqual([]);
    expect(expectWritten(T, none, layers.map((layer) => ({ ...layer })))).toEqual(doc);
  });

  it("a layer of another kind under an id that is taken", () => {
    const { T, doc } = start();
    const out = expectWritten(T, doc, T.layers(doc).map((layer) => (layer.id === "a" ? sticker("a", "/a.png") : layer)));
    expect(nodeOf(out, "a").type).toBe("image");
    expect(nodeOf(out, "b")).toBe(nodeOf(doc, "b"));
  });

  it("every layer has an id a document can have, and keeps it", () => {
    const { T, doc } = open();
    const given = [text("ok"), text(undefined), text(""), text("ok"), text("toString"), text(PHOTO_ID), framed(text("ok"))];
    const out = T.writeLayers(doc, given);
    expect(idsOf(T.layers(out))).toEqual(["ok", "legacy-1", "legacy-2", "legacy-3", "legacy-4", "legacy-5", "legacy-6"]);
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

describe("the frame's layers", () => {
  const start = () => open({ state: { canvas: CANVAS }, layers: [framed(text("f")), text("a"), framed(sticker("g", pixels("sony")), "logo")] });

  it("are written as they are, and those that are not another one stay the object they were", () => {
    const { T, doc, blobs } = start();
    blobs.put.mockClear();
    const given = withLayer(cloneLayers(T.layers(doc)), "f", { text: "mine", tokenSource: undefined });
    const out = T.writeLayers(doc, given);
    expect(valueEquals(T.layers(out), given)).toBe(true);
    expect(boardOf(out).legacyFrame.layers[0]).toEqual({ ...framed(text("f")), text: "mine" });
    expect(boardOf(out).legacyFrame.layers[1]).toBe(boardOf(doc).legacyFrame.layers[1]);
    expect(photoOf(out)).toBe(photoOf(doc));
    // Their pixels stay in them.
    expect(blobs.put).not.toHaveBeenCalled();
    expect(blobs.size()).toBe(0);
    const { mockup, scrim, order } = boardOf(doc).legacyFrame;
    expect(changedKeys({ mockup, scrim, order }, boardOf(out).legacyFrame)).toEqual(["layers"]);
    expect(boardOf(T.writeLayers(out, cloneLayers(T.layers(doc)), doc)).legacyFrame).toEqual(boardOf(doc).legacyFrame);
  });

  it("another frame in place of one, between the photo's layers", () => {
    const { T, doc } = start();
    const [, a] = T.layers(doc);
    const out = T.writeLayers(doc, [framed(wash("s"), "scrim"), a, framed(text("f"), "date"), framed(text("h"), "lens")]);
    expect(orderOf(out)).toEqual(["s", "a", "f", "h"]);
    expect(idsOf(boardOf(out).legacyFrame.layers)).toEqual(["s", "f", "h"]);
    expect(nodeOf(out, "a")).toBe(nodeOf(doc, "a"));
  });

  it("a layer that comes to be the frame's, or is no longer", () => {
    const { T, doc } = start();
    const joined = T.writeLayers(doc, T.layers(doc).map((layer) => (layer.id === "a" ? framed(layer) : layer)));
    expect(photoOf(joined).children).toEqual([]);
    expect(boardOf(joined).legacyFrame).toMatchObject({ order: ["f", "a", "g"], layers: [{ id: "f" }, { id: "a" }, { id: "g" }] });
    const left = T.writeLayers(doc, T.layers(doc).map((layer) => (layer.id === "g" ? { ...layer, fromPreset: undefined } : layer)));
    expect(idsOf(photoOf(left).children)).toEqual(["a", "g"]);
    expect(boardOf(left).legacyFrame).toMatchObject({ order: ["f", "a", "g"], layers: [{ id: "f" }] });
    expect(T.layers(left)[2].stickerPath).toBe(pixels("sony"));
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
  const layers = [...ONE_OF_EACH, text("off", { y: 1.07 }), framed(text("f"))];
  const ANGLES = [[0, BASE_STATE.crop], [7, { cx: 0.5, cy: 0.45, w: 0.4, h: 0.4 }], [-30, { cx: 0.48, cy: 0.5, w: 0.3, h: 0.3 }]];

  it.each(IN_EACH)("leaves every node and the frame's layers, from a photo that is %s", (_name, state) => {
    const { T, doc } = open({ state, layers });
    for (const turn of TURNS) {
      for (const [freeAngle, crop] of ANGLES) {
        const out = T.setGeometry(doc, geometryOf({ ...turn, freeAngle, crop }));
        expect(photoOf(out).children).toBe(photoOf(doc).children);
        expect(boardOf(out).legacyFrame).toBe(boardOf(doc).legacyFrame);
      }
    }
  });

  it.each(IN_EACH)("has a layer at its point of the photo, upright and as large against it, from a photo that is %s", (_name, state) => {
    const { T, doc, blobs } = open({ state, layers });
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
        // A wash covers the photo, whichever way up, and the frame is not on it.
        for (const id of ["w", "f"]) expect(read(out, id)).toBe(read(doc, id));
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
  ])("%s moves nothing: the same array", (_what, from, patch) => {
    const { T, doc } = open({ state: GEOMETRIES[from], layers });
    const before = T.layers(doc);
    const out = T.setGeometry(doc, geometryOf({ ...GEOMETRIES[from], ...patch }));
    expect(photoOf(out).children).toBe(photoOf(doc).children);
    expect(T.layers(out)).toBe(before);
    expect(T.layers(doc)).toBe(before);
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
    const { T, doc } = open({ state: GEOMETRIES.straightened, layers });
    expect(T.setGeometry(doc, structuredClone(photoOf(doc).geometry))).toBe(doc);
  });

  it.each(IN_EACH)("there and back, by whichever way, a layer reads as what was given, from a photo that is %s", (_name, state) => {
    const { T, doc } = open({ state });
    const given = T.writeLayers(doc, layers);
    const before = T.layers(given);
    let at = given;
    for (let i = 1; i <= 30; i += 1) {
      at = T.setGeometry(at, geometryOf({ ...GEOMETRIES.straightened, quarterTurns: i % 4, freeAngle: 7 + i / 10, crop: { cx: 0.5 + i / 3000, cy: 0.5, w: 0.4, h: 0.4 } }));
      T.layers(at);
    }
    const back = T.layers(T.setGeometry(at, photoOf(given).geometry));
    expect(back).toEqual(before);
    back.forEach((layer, i) => expect(layer).toBe(before[i]));
  });

  it("reads the same, to the bit, whatever it was read on before", () => {
    const { raw, doc } = open({ state: GEOMETRIES.straightened, layers });
    const on = (state) => structuredClone(raw.layers(setGeometry(doc, geometryOf(state))));
    const first = IN_EACH.map(([, state]) => on(state));
    for (const order of [[3, 1, 2, 0], [2, 0, 3, 1]]) for (const i of order) expect(on(IN_EACH[i][1])).toEqual(first[i]);
  });

  // The sizes go by the width of the turned photo alone, which neither an angle nor a
  // mirror changes. Worked out on it they would be off in the last bit: 96.99999999999999.
  it.each([[6000, 4000, 25], [6016, 4016, 20], [6016, 4016, 97]])("of the same width has the sizes that were given, to the bit: %i × %i, %i", (w, h, fontSize) => {
    const T = createTransition({ s1: { w, h }, blobs: createBlobStore() });
    const onItsSide = { quarterTurns: 1, freeAngle: 3, crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 } };
    const given = [text("t", { fontSize, shadowX: -7 }), sticker("s", "/s.png", { scale: fontSize / 300 })];
    const doc = T.writeLayers(docFromLegacy({ editorState: stateWith(onItsSide), layers: [] }, { s1: { w, h }, blobs: createBlobStore(), frame: "legacy" }), given);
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
    const { T, doc } = open({ layers });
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
    const { T, doc } = open({ layers });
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
      for (const [i, layer] of boardOf(doc).legacyFrame.layers.entries()) expect(boardOf(back).legacyFrame.layers[i]).toBe(layer);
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
    // And what the head itself reads as is what it was.
    const before = T.layers(doc);
    const { legacyFrame } = boardOf(doc);
    const reordered = patchBoard(doc, { legacyFrame: { ...legacyFrame, order: [...legacyFrame.order].reverse() } });
    expect(T.layers(reordered)).toEqual([...before].reverse());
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
    const state = { canvas: canvasWith({ ...CANVAS, scrim: { mode: "solid", color: "#000000", opacity: 30, edge: "bottom", coverage: 0.5 } }), lut: LUT, split: splitWith({ count: 3 }) };
    const { T, doc } = open({ state });
    const away = T.writeState(doc, stateWith({ lut: { ...LUT, strength: 1 }, split: splitWith({ count: 2 }) }), doc);
    const back = T.writeState(away, stateWith(state), doc);
    expect(changedKeys(boardOf(doc), boardOf(back))).toEqual(["children", "legacyFrame"]);
    expect(boardOf(back).legacyFrame).toEqual(boardOf(doc).legacyFrame);
    expect(boardOf(back).legacyFrame.mockup).toBe(boardOf(doc).legacyFrame.mockup);
    expect(changedKeys(photoOf(doc), photoOf(back))).toEqual([]);
    for (const slot of ["canvas", "split", "lut"]) expect(T.state(away)[slot]).not.toEqual(T.state(doc)[slot]);
    expect(T.state(back)).toBe(T.state(doc));
  });
});

// ── Writing the state ────────────────────────────────────────────────────────

describe("writing the state", () => {
  const everything = stateWith({ canvas: CANVAS, lut: LUT, split: splitWith({ count: 3, rect: { x: 0.1, y: 0, width: 0.5, height: 1 }, basis: { width: 2200, height: 1464 }, auto: false }) });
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
    ["the camera", (s) => ({ ...s, canvas: { ...s.canvas, mockup: { ...s.canvas.mockup, reflection: true } } }), [], ["legacyFrame"]],
    ["no camera", (s) => ({ ...s, canvas: { ...s.canvas, mockup: null } }), [], ["legacyFrame"]],
    ["an old scrim", (s) => ({ ...s, canvas: { ...s.canvas, scrim } }), [], ["legacyFrame"]],
    ["the LUT", (s) => ({ ...s, lut: { ...s.lut, strength: 0.41 } }), ["adjustments"], ["children"]],
    ["no LUT", (s) => ({ ...s, lut: null }), ["adjustments"], ["children"]],
    ["the split", (s) => ({ ...s, split: { ...s.split, aspectKey: "custom", custom: { width: 5, height: 7 } } }), [], ["slices"]],
    ["the split's region", (s) => ({ ...s, split: { ...s.split, rect: { x: 0.2, y: 0, width: 0.5, height: 1 } } }), [], ["slices"]],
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
    // The parts that are not another one are the same objects, and so are the layers,
    // but on a photo that is turned: the frame's alone.
    for (const slot of ["canvas", "split", "lut"]) if (given[slot] === before[slot]) expect(T.state(out)[slot]).toBe(before[slot]);
    if (what === "the angle" || what === "a turn") {
      expect(T.layers(out)).not.toEqual(T.layers(doc));
      expect(T.layers(out).at(-1)).toBe(T.layers(doc).at(-1));
    } else {
      expect(T.layers(out)).toBe(T.layers(doc));
    }
    expectAsConverted(T, out, blobs);
    expect(docEquals(T.writeState(out, before, doc), doc)).toBe(true);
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
    const given = stateWith({ canvas: canvasWith({ bg: { mode: "gradient", gradient: { angle: 45, from: "#ffffff", to: "#000000", stops: [{ pos: 0, color: "#ffffff", opacity: 1 }] } } }), lut: { ...LUT }, crop: { cx: 0.4, cy: 0.5, w: 0.5, h: 0.5 }, split: splitWith({ rect: { x: 0, y: 0, width: 1, height: 1 }, basis: { width: 9, height: 6 } }) });
    const out = T.writeState(doc, given);
    const before = structuredClone(T.state(out));
    given.canvas.bg.gradient.stops[0].color = "#000000";
    given.canvas.pad.top = 1;
    given.lut.strength = 0;
    given.crop.cx = 0;
    given.split.rect.x = 1;
    given.split.basis.width = 1;
    expect(T.state(out)).toEqual(before);
    expect(Object.isFrozen(BASE_STATE.crop)).toBe(false);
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

// ── The split ────────────────────────────────────────────────────────────────

describe("the split", () => {
  it("the default region is read back as the split tool wrote it, and is no edit", () => {
    const { T, doc } = open({ state: { split: splitWith({ aspectKey: "1:1" }) } });
    const split = splitWith({ aspectKey: "1:1", rect: { x: 0, y: 0.1234567, width: 1, height: 0.7 }, basis: { width: 2200, height: 1464 }, auto: true });
    const out = T.writeState(doc, { ...T.state(doc), split });
    expect(T.state(out).split).toEqual(split);
    expect(docEquals(out, doc)).toBe(true);
    const other = { ...split, rect: { ...split.rect, y: 0.2 } };
    expect(T.state(T.writeState(out, { ...T.state(out), split: other })).split).toEqual(other);
  });

  it("a region reaches past a straightened photo, as today's does", () => {
    const { T, doc } = open({ state: GEOMETRIES.straightened });
    const split = splitWith({ count: 2, rect: { x: -0.07, y: 0.02, width: 1.14, height: 0.6 }, basis: { width: 1400, height: 931 }, auto: false });
    const out = T.writeState(doc, { ...T.state(doc), split });
    expect(T.state(out).split).toEqual(split);
    expect(boardOf(out).slices).toMatchObject({ legacy: true, region: { x: -0.07, y: 0.02, w: 1.14, h: 0.6 } });
    expect(validateDoc(out).map(({ code }) => code)).toContain("slices-region");
    expect(docEquals(out, doc)).toBe(false);
  });
});

// ── The depth mask ───────────────────────────────────────────────────────────

describe("the depth mask", () => {
  const masksOf = (doc) => photoOf(doc).masks;

  it("is there while a layer is behind the subject, the frame's too", () => {
    const { T, doc } = open({ layers: [text("a"), wash("w"), framed(text("f"))] });
    for (const id of ["a", "w", "f"]) {
      const out = T.writeLayers(doc, withLayer(T.layers(doc), id, { zPosition: 0.4 }));
      expect(masksOf(out)).toEqual([{ id: "depth", kind: "depth", v: 1, feather: 0.08, model: null }]);
      expect(T.writeLayers(out, withLayer(T.layers(out), id, { zPosition: 0.2 })).artboards[0].children[0].masks).toBe(masksOf(out));
      const back = T.writeLayers(out, T.layers(doc), doc);
      expect(masksOf(back)).toEqual([]);
      expect(docEquals(back, doc)).toBe(true);
    }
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
