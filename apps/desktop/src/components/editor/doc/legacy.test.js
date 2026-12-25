import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { BIND_EXIF_FIELDS, BIND_TOKENS, DEFAULT_FEATHER, docEquals, normalizeDoc, stableHash, validateDoc } from "../../../../shared/editDocument.mjs";
import { d4FromLegacy, geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { FRAME_TEMPLATES } from "../frameTemplates";
import { tokenSourceOf } from "../frameUserTemplates";
import { formatExif, resolveTokens } from "../render/frameRender";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import { layOutColoured } from "./boardLayout";
import { componentFromBuiltin } from "./components";
import { applyTemplate } from "./frameCommands";
import { legacyFromDoc } from "./legacy";
import { attachedFromLegacy, legacyFromAttached } from "./legacyLayers";
import { blankDoc } from "./photoDoc";
import { EXIF, envOf, stubbedDocument } from "./testing/todaysFrame";
import { BASE_STATE, docFromLegacy } from "./testing/v1Edit";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const S1 = { w: 6000, h: 4000 };
const SHA = "3f9c0e6a51d27b8894c3fe20ad517c96b0e4d2f1";
const pixels = (what) => `data:image/png;base64,${what}`;

function blobStore() {
  const kept = new Map();
  return {
    put: (dataUrl) => { const key = stableHash(dataUrl); kept.set(key, dataUrl); return key; },
    get: (key) => kept.get(key),
  };
}

// ── Every kind of layer there is on a photo today ────────────────────────────

const sticker = (stickerPath, overrides = {}) => createStickerLayer(
  { stickerPath, naturalWidth: 900, naturalHeight: 600, sourceLabel: "猫" },
  { x: 0.7, y: 0.35, scale: 0.18, rotation: -8, shadow: true, outlineWidth: 6, ...overrides },
);
const handwriting = (fill, overrides = {}) => sticker(pixels("inked"), {
  handwriting: { rawPath: "/jobs/raw.png", text: "东京", prompt: "", styleId: "brush", refImagePath: null, provider: "gemini", model: "m", fill },
  ...overrides,
});

const LAYERS = {
  text: createDefaultLayer({ text: "TOKYO", x: 0.31, y: 0.62, fontSize: 220, glow: true, glowBlur: 31, strokeWidth: 2.5, shadowX: -3, rotation: 12, tracking: 0.05, bgRadius: 40, preset: "Dune" }),
  "text off the photo": createDefaultLayer({ text: "margin", x: 0.5, y: 1.07 }),
  "text bound to the photo": createDefaultLayer({ text: "X100VI", x: 0.1, y: 0.2, tokenSource: { content: "{camera_model}" } }),
  "text bound to EXIF fields": createDefaultLayer({ text: "f/2", tokenSource: { exif: { fields: ["aperture"], labeled: true, sep: " · " } } }),
  "library sticker": sticker(`/Users/me/Library/stickers/${SHA}.png`),
  "library sticker on Windows": sticker(`C:\\Users\\me\\stickers\\${SHA}.png`),
  "file sticker": sticker("/Users/me/Pictures/cat.png"),
  "sticker by URL": sticker("media:///Users/me/cat.png"),
  "sticker of pixels": sticker(pixels("cat")),
  handwriting: handwriting({ mode: "solid", color: "#ffffff", opacity: 80 }),
  "handwriting in a gradient": handwriting({ mode: "gradient", from: "#ffd76a", fromOpacity: 1, to: "#ff7a59", toOpacity: 0.5, angle: 90 }),
  "brand logo": sticker(pixels("leica"), { logoRef: { variant: "symbol", kind: null, strict: false, color: "#f4f4f4" } }),
  "brand logo of the brand row": sticker(pixels("sony"), { logoRef: { variant: "wordmark", kind: null, strict: false, color: null, scope: "brand" } }),
  "logo of mine": sticker(pixels("mine"), { logoRef: { source: "personal", id: "logo-1", color: "#141414" } }),
  "logo of mine in its own colours": sticker(pixels("mine2"), { logoRef: { source: "personal", id: "logo-2", color: null } }),
  wash: createOverlayLayer({ sourceLabel: "蒙层", edge: "left", coverage: 0.4, opacity: 70, gradient: { angle: 30, stops: [{ pos: 0, color: "#102030", opacity: 0 }, { pos: 0.4, color: "#000000", opacity: 0.2 }, { pos: 1, color: "#000000", opacity: 0.9 }] } }),
};

// Every way of writing the eight orientations, the editor's and an agent's.
const TURNS = [-1, 0, 1, 2, 3, 6].flatMap((quarterTurns) => [false, true].flatMap(
  (flipX) => [false, true].map((flipY) => ({ quarterTurns, flipX, flipY })),
));
const ANGLES = [0, 12.5, -30];
const CROPS = [
  null,
  { x: 0.3, y: 0.15, width: 0.45, height: 0.5 },
  // A straightened crop's upright box may reach past the photo (getNormalizedCrop).
  { x: -0.06, y: 0.31, width: 1.12, height: 0.28 },
];

const framesFor = (turn, freeAngle = 0, normalizedCrop = null) => makeFrames(geometryFromLegacy({ ...turn, freeAngle, normalizedCrop }), { s1: S1 });
const UPRIGHT = framesFor({});

function eachGeometry(run) {
  for (const turn of TURNS) for (const angle of ANGLES) for (const crop of CROPS) run(framesFor(turn, angle, crop), { turn, angle, crop });
}

// Equal but for `eps` in the numbers.
function near(actual, expected, eps, path = "") {
  if (typeof expected === "number" && typeof actual === "number") {
    expect(Math.abs(actual - expected), `${path}: ${actual} is not ${expected}`).toBeLessThanOrEqual(eps);
  } else if (expected !== null && typeof expected === "object") {
    expect(actual, path).toBeTypeOf("object");
    const given = Object.keys(actual).filter((key) => actual[key] !== undefined).sort();
    expect(given, path).toEqual(Object.keys(expected).filter((key) => expected[key] !== undefined).sort());
    for (const key of given) near(actual[key], expected[key], eps, `${path}.${key}`);
  } else {
    expect(actual, path).toBe(expected);
  }
}

describe("a layer on the photo, as a node attached to it, and back", () => {
  for (const [what, layer] of Object.entries(LAYERS)) {
    it(`${what}: the same on every turned, straightened and cropped photo`, () => {
      const blobs = blobStore();
      eachGeometry((frames, at) => {
        const node = attachedFromLegacy(layer, frames, { blobs });
        near(legacyFromAttached(node, frames, { blobs }), layer, 1e-9, `${JSON.stringify(at)} `);
      });
    });

    it(`${what}: to the last bit on a photo that is not turned`, () => {
      const blobs = blobStore();
      for (const crop of CROPS) {
        const frames = framesFor({}, 0, crop);
        expect(legacyFromAttached(attachedFromLegacy(layer, frames, { blobs }), frames, { blobs })).toStrictEqual(layer);
      }
    });
  }

  it("is where a save draws it today: only shifted by the crop, however the photo is turned", () => {
    const layer = LAYERS.text;
    eachGeometry((frames, at) => {
      const { anchor } = attachedFromLegacy(layer, frames, { blobs: blobStore() });
      const [x, y] = frames.P("S1n", "S3")([anchor.u, anchor.v]);
      // saveImage.mapLayer: (x·W2 − the crop's left, y·H2 − its top).
      const left = frames.crop.cx - frames.crop.w / 2;
      const top = frames.crop.cy - frames.crop.h / 2;
      expect(Math.hypot(x - (layer.x * frames.s2.w - left), y - (layer.y * frames.s2.h - top)), JSON.stringify(at)).toBeLessThan(1e-6);
    });
  });

  it("is at that point of the photo, wherever a turn takes it", () => {
    // A quarter turn clockwise: what is now at (x, y) was at (y, 1 − x).
    expect(attachedFromLegacy({ ...LAYERS.text, x: 0.25, y: 0.75 }, framesFor({ quarterTurns: 1 })).anchor).toEqual({ u: 0.75, v: 0.75 });
    expect(attachedFromLegacy({ ...LAYERS.text, x: 0.25, y: 0.75 }, framesFor({ flipX: true })).anchor).toEqual({ u: 0.75, v: 0.75 });
    expect(attachedFromLegacy({ ...LAYERS.text, x: 0.25, y: 0.75 }, framesFor({ quarterTurns: 2 })).anchor).toEqual({ u: 0.75, v: 0.25 });
  });

  it("its sizes are 1/1920 of the photo's width, which a quarter turn makes the other side", () => {
    const turned = framesFor({ quarterTurns: 1 });
    const k = 4000 / 6000;
    const text = attachedFromLegacy(LAYERS.text, turned);
    for (const field of ["fontSize", "strokeWidth", "shadowX", "shadowY", "shadowBlur", "glowBlur"]) expect(text[field], field).toBe(LAYERS.text[field] * k);
    const logo = attachedFromLegacy(LAYERS["file sticker"], turned);
    for (const field of ["shadowX", "shadowY", "shadowBlur", "glowBlur", "scale"]) expect(logo[field], field).toBe(LAYERS["file sticker"][field] * k);
    expect(logo.outlineWidth).toBe(6); // pixels of the sticker's own picture
    // A half turn changes none of them.
    expect(attachedFromLegacy(LAYERS.text, framesFor({ quarterTurns: 2 })).fontSize).toBe(220);
  });

  it("two layers that both came back are the same, their keys' order too", () => {
    const blobs = blobStore();
    for (const crop of CROPS) {
      const frames = framesFor({}, 0, crop);
      const back = (layer) => legacyFromAttached(attachedFromLegacy(layer, frames, { blobs }), frames, { blobs });
      const once = Object.values(LAYERS).map(back);
      expect(JSON.stringify(once.map(back))).toBe(JSON.stringify(once));
      expect(JSON.stringify(once.map((layer) => back({ ...layer, x: layer.x + Number.EPSILON })))).not.toBe(JSON.stringify(once));
    }
  });

  it("a layer that leaves fields out (a test's) is drawn as it was", () => {
    const bare = { type: "sticker", stickerPath: "/a.png", x: 0.1, y: 0.2 };
    const node = attachedFromLegacy(bare, UPRIGHT, { index: 3 });
    expect(node).toMatchObject({ id: "legacy-3", type: "image", scale: 0.4, opacity: 100, rotation: 0, occlusion: null });
    expect(node).not.toHaveProperty("glowBlur"); // the renderers' own default, in the same unit
    expect(attachedFromLegacy(bare, framesFor({ quarterTurns: 1 }), { index: 3 }).glowBlur).toBe(16); // and here it is not
    expect(legacyFromAttached(node, UPRIGHT)).toEqual({ ...bare, id: "legacy-3", scale: 0.4, opacity: 100, rotation: 0, zPosition: 1, sourceLabel: null, naturalWidth: 0, naturalHeight: 0 });
    const words = attachedFromLegacy({ text: "a", x: 0, y: 0 }, UPRIGHT, { index: 0 });
    expect(words).toMatchObject({ id: "legacy-0", type: "text", text: "a", bind: null, autoColor: false });
  });
});

describe("what a layer's fields become", () => {
  const node = (layer, blobs = blobStore()) => attachedFromLegacy(layer, UPRIGHT, { blobs });

  it("depth: behind the subject below 1, 0 included, in front at 1 or with none", () => {
    for (const z of [0, 0.4]) {
      expect(node({ ...LAYERS.text, zPosition: z }).occlusion).toEqual({ mask: "depth", invert: false, z });
      expect(legacyFromAttached(node({ ...LAYERS.text, zPosition: z }), UPRIGHT).zPosition).toBe(z);
    }
    for (const z of [1, null, undefined]) {
      expect(node({ ...LAYERS.text, zPosition: z }).occlusion).toBe(null);
      expect(legacyFromAttached(node({ ...LAYERS.text, zPosition: z }), UPRIGHT).zPosition).toBe(1);
    }
    // A wash has no depth of its own, unless it was given one.
    expect(legacyFromAttached(node(LAYERS.wash), UPRIGHT)).not.toHaveProperty("zPosition");
    expect(legacyFromAttached(node({ ...LAYERS.wash, zPosition: 0.3 }), UPRIGHT).zPosition).toBe(0.3);
  });

  it("a bound text: the binding and what it last said", () => {
    expect(node(LAYERS["text bound to the photo"]).bind).toEqual({ content: "{camera_model}", from: "driver", resolved: "X100VI" });
    expect(node(LAYERS["text bound to EXIF fields"]).bind).toEqual({ exif: { fields: ["aperture"], labeled: true, sep: " · " }, from: "driver", resolved: "f/2" });
  });

  it("a sticker: where its picture is from", () => {
    expect(node(LAYERS["library sticker"])).toMatchObject({ name: "猫", source: { kind: "library", id: SHA, path: LAYERS["library sticker"].stickerPath }, natural: { w: 900, h: 600 } });
    expect(node(LAYERS["library sticker on Windows"]).source.id).toBe(SHA);
    expect(node(LAYERS["file sticker"]).source).toEqual({ kind: "file", path: "/Users/me/Pictures/cat.png" });
    expect(node(LAYERS["sticker by URL"]).source).toEqual({ kind: "file", path: "media:///Users/me/cat.png" });
    expect(node(LAYERS["sticker of pixels"]).source).toEqual({ kind: "blob", sha1: stableHash(pixels("cat")) });
  });

  it("a logo: which one, its tint apart", () => {
    expect(node(LAYERS["brand logo"])).toMatchObject({ source: { kind: "brand-logo", logoRef: { variant: "symbol", kind: null, strict: false }, bind: "driver" }, tint: { color: "#f4f4f4" } });
    expect(node(LAYERS["brand logo"]).source.logoRef).not.toHaveProperty("color");
    expect(node(LAYERS["brand logo of the brand row"])).toMatchObject({ source: { logoRef: { scope: "brand" } } });
    expect(node(LAYERS["brand logo of the brand row"])).not.toHaveProperty("tint");
    expect(node(LAYERS["logo of mine"])).toMatchObject({ source: { kind: "personal-logo", key: "logo-1" }, tint: { color: "#141414" } });
  });

  it("handwriting: the picture as generated, its matte, its fill and how it was made", () => {
    expect(node(LAYERS.handwriting)).toMatchObject({
      source: { kind: "file", path: "/jobs/raw.png" },
      matte: { kind: "luminance", noiseCut: 18, gain: 1.1, alphaFloor: 8 },
      tint: { fill: { mode: "solid", color: "#ffffff", opacity: 80 } },
      generation: { kind: "handwriting", text: "东京", prompt: "", styleId: "brush", refImage: null, provider: "gemini", model: "m", rawPath: "/jobs/raw.png" },
    });
    expect(node(LAYERS["handwriting in a gradient"]).tint.fill).toMatchObject({ mode: "gradient", angle: 90, toOpacity: 0.5 });
  });

  it("no pixels: what a layer draws is in the blob store, not in the document", () => {
    for (const layer of Object.values(LAYERS)) expect(JSON.stringify(node(layer))).not.toContain("data:");
  });

  it("a wash covers the photo: no anchor, not turned", () => {
    const wash = node(LAYERS.wash);
    expect(wash).toMatchObject({ type: "shape", shape: "wash", rotation: 0, opacity: 70, edge: "left", coverage: 0.4, name: "蒙层" });
    expect(wash).not.toHaveProperty("anchor");
  });
});

// ── The whole edit ───────────────────────────────────────────────────────────

const GRADIENT = { angle: 45, from: "#ffffff", to: "#000000", fromOpacity: 1, toOpacity: 1, stops: [{ pos: 0, color: "#ffffff", opacity: 1 }, { pos: 1, color: "#000000", opacity: 1 }] };
const frameLayer = (layer, extra = {}) => ({ ...layer, id: `frame-${layer.id}`, fromPreset: true, presetId: "bar-id", ...extra });
const FRAME_LAYERS = [frameLayer(LAYERS.text, { presetKey: "model" }), frameLayer(LAYERS["brand logo"], { zPosition: 0.6 }), frameLayer(LAYERS["text bound to the photo"])];
const SCRIM_LAYER = createOverlayLayer({ edge: "bottom", from: "rgba(0,0,0,0)", to: "rgba(0,0,0,0.5)", height: 0.3, fromPreset: true });
// One the user put on the artboard, of no template.
const ownLayer = (layer, id) => ({ ...layer, id, fromPreset: true });

const editorState = (patch = {}) => ({ ...BASE_STATE, ...patch });
const canvas = (patch) => ({ ...BASE_STATE.canvas, ...patch });
// Margins with no background of their own are white, as they are drawn.
const WHITE = { mode: "solid", color: "#ffffff" };

// What the frame is laid out with: the photo's EXIF, the logos, a text's width.
const ENV = Object.freeze({ ...envOf(EXIF["Canon R5"]), version: 1 });

// Where what is on the artboard is, as a tool reads it: what is attached to the photo is
// read as it is stored, its words too.
function layoutOf(doc) {
  const [board] = doc.artboards;
  const children = board.children.map((node) => (node.id === board.driver ? { ...node, children: [] } : node));
  return layOutColoured({ ...doc, artboards: [{ ...board, children }] }, ENV);
}

function roundTrip({ state = editorState(), layers = [], depth = null, crop = null, s1 = S1 } = {}) {
  const blobs = blobStore();
  const doc = docFromLegacy({ editorState: state, layers, depth }, { normalizedCrop: crop, s1, blobs, env: ENV });
  return { doc, back: legacyFromDoc(doc, { s1, blobs, layout: layoutOf(doc) }) };
}

// A layer off what is shown of the photo, where there are no margins, is on the artboard
// over the others, unless its anchor is on the photo. There, words bound to the photo say
// what this one has, and grow from the edges they are pinned to.
function expectRead(back, layers, doc, at) {
  const onBoard = new Set(doc.artboards[0].children.slice(1).map(({ id }) => id));
  const kept = layers.filter(({ id }) => !onBoard.has(id));
  const moved = layers.filter(({ id }) => onBoard.has(id));
  near(back.slice(0, kept.length), kept, 1e-9, at);
  expect(back.slice(kept.length).map(({ id, fromPreset }) => [id, fromPreset]), at).toEqual(moved.map(({ id }) => [id, true]));
  moved.forEach((layer, i) => {
    if (layer.tokenSource) expect(back[kept.length + i].text, at).toBe(ENV.exif.s1.camera_model);
    else near(back[kept.length + i], { ...layer, fromPreset: true }, 1e-9, at);
  });
}

// Of the photo's and on the artboard, in the order they are read.
const idsInDoc = (doc) => {
  const [photo, ...onBoard] = doc.artboards[0].children;
  return [...photo.children, ...onBoard].map(({ id }) => id);
};

describe("a whole edit as a document, and back", () => {
  it.each(TURNS)("every turn, angle and crop: $quarterTurns, mirrored $flipX and $flipY", (turn) => {
    const layers = Object.values(LAYERS);
    for (const freeAngle of ANGLES) for (const crop of CROPS) {
      const { doc, back } = roundTrip({ state: editorState({ ...turn, freeAngle, aspectKey: "2.35:1" }), layers, crop });
      const at = JSON.stringify({ turn, freeAngle, crop });
      // Eight ways of turning it, however they were written.
      expect(d4FromLegacy(back.state), at).toEqual(d4FromLegacy(turn));
      expect(back.state.freeAngle, at).toBe(freeAngle);
      expect(back.state.aspectKey, at).toBe("2.35:1");
      near(back.normalizedCrop, crop, 1e-9, at);
      expect(back.state.crop, at).toEqual(doc.artboards[0].children[0].geometry.crop);
      expectRead(back.layers, layers, doc, at);
      // A crop the angle leaves room for is sound; one that is not fails on that alone.
      expect(validateDoc(doc).filter((p) => p.code !== "crop-fits"), at).toEqual([]);
    }
  });

  it("is sound, reads as it is, and is the same each time", () => {
    const edit = {
      state: editorState({ freeAngle: 3, lut: { id: "k", name: "K", strength: 0.4 }, canvas: canvas({ pad: { top: 0.1, right: 0.2, bottom: 0.3, left: 0.4 }, bg: { mode: "blur", blur: 50 } }) }),
      layers: [...Object.values(LAYERS), ...FRAME_LAYERS],
      crop: { x: 0.2, y: 0.2, width: 0.5, height: 0.5 },
    };
    const { doc } = roundTrip(edit);
    expect(validateDoc(doc)).toEqual([]);
    expect(normalizeDoc(doc)).toEqual({ doc, readOnly: null });
    expect(roundTrip(edit).doc).toEqual(doc);
    expect(docEquals(roundTrip(edit).doc, doc)).toBe(true);
    // Nothing in it that JSON would lose.
    expect(docEquals(JSON.parse(JSON.stringify(doc)), doc)).toBe(true);
    expect(doc.artboards[0]).toMatchObject({ id: "artboard", driver: "photo", size: { mode: "hug", target: "photo" }, export: { scale: { mode: "native" } } });
  });

  it("leaves what it is given alone", () => {
    const freeze = (value) => {
      if (value && typeof value === "object" && !Object.isFrozen(value)) Object.values(Object.freeze(value)).forEach(freeze);
      return value;
    };
    const state = freeze(editorState({ canvas: canvas({ bg: { mode: "gradient", gradient: GRADIENT } }), lut: { id: "k", name: "K", strength: 1 } }));
    const { doc } = roundTrip({ state, layers: freeze([...Object.values(LAYERS)]) });
    expect(doc.artboards[0].fill.gradient).not.toBe(state.canvas.bg.gradient);
  });

  it("the size of the photo does not matter, only its shape", () => {
    const layers = Object.values(LAYERS);
    const edit = { state: editorState({ quarterTurns: 1, freeAngle: 8 }), layers, crop: { x: 0.2, y: 0.25, width: 0.5, height: 0.5 } };
    near(roundTrip({ ...edit, s1: { w: 2400, h: 1600 } }).doc, roundTrip(edit).doc, 1e-9);
  });

  it("takes the state's own crop when it is given no other, to the bit and back", () => {
    const given = (state, options) => docFromLegacy({ editorState: state, layers: [] }, { s1: S1, blobs: blobStore(), env: ENV, ...options });
    const cropOf = (doc) => doc.artboards[0].children[0].geometry.crop;
    for (const crop of [{ cx: 0.1 + 0.2, cy: 0.45, w: 1 / 3, h: 0.7 }, { cx: 0.5, cy: 0.5, w: 1, h: 1 }]) {
      const doc = given(editorState({ crop }));
      expect(cropOf(doc)).toEqual(crop);
      const { state, normalizedCrop } = legacyFromDoc(doc, { s1: S1, blobs: blobStore() });
      expect(state.crop).toEqual(crop);
      expect(state.crop).not.toBe(cropOf(doc)); // the document's own stays with it
      expect(cropOf(given({ ...editorState(), ...state }))).toEqual(crop);
      // The same box by its corner goes before it, and so does none.
      if (normalizedCrop) near(cropOf(given(editorState(), { normalizedCrop })), crop, 1e-15);
      expect(cropOf(given(editorState({ crop }), { normalizedCrop: null }))).toEqual({ cx: 0.5, cy: 0.5, w: 1, h: 1 });
    }
    // All of the photo, given or not.
    expect(roundTrip({ crop: null }).doc).toEqual(roundTrip({ crop: { x: 0, y: 0, width: 1, height: 1 } }).doc);
    expect(roundTrip({ crop: { x: 0, y: 0, width: 1, height: 1 } }).back.normalizedCrop).toBe(null);
  });

  it("a crop that is centred, or as wide or as high as the photo, is still a crop", () => {
    for (const crop of [
      { x: 0.1, y: 0.1, width: 0.8, height: 0.8 }, { x: 0.125, y: 0, width: 0.75, height: 1 }, { x: 0, y: 0.125, width: 1, height: 0.75 },
      { x: 0.25, y: 0, width: 0.75, height: 1 }, { x: 0, y: 0.25, width: 1, height: 0.75 },
    ]) near(roundTrip({ crop }).back.normalizedCrop, crop, 1e-12, JSON.stringify(crop));
  });

  it("has nothing but the photo on its artboard, where it is not laid out", () => {
    const { doc } = roundTrip();
    doc.artboards[0].children.push({ id: "x", type: "text", visible: true });
    expect(() => legacyFromDoc(doc, { s1: S1, blobs: blobStore() })).toThrow(RangeError);
  });

  it("the source: what is known of it, and its shape", () => {
    const source = { assetId: "a1", path: "/Photos/IMG_42.JPG", fingerprint: { size: 1, mtimeMs: 2 }, orientation: 6 };
    const doc = docFromLegacy({ editorState: editorState(), layers: [] }, { normalizedCrop: null, s1: S1, source, blobs: blobStore(), env: ENV });
    expect(doc.sources).toEqual({ s1: { ...source, rendition: "original", s1Aspect: 1.5 } });
    expect(doc.artboards[0].name).toBe("IMG_42.JPG");
  });
});

describe("the parts of an edit", () => {
  it("the LUT", () => {
    const lut = { id: "k2383", name: "Kodak 2383", strength: 0.7 };
    const { doc, back } = roundTrip({ state: editorState({ lut }) });
    expect(doc.artboards[0].children[0].adjustments).toEqual([
      { id: "lut", kind: "lut", v: 1, enabled: true, mask: null, strength: 0.7, lut: { id: "k2383", name: "Kodak 2383", hash: null, input: "display" } },
    ]);
    expect(back.state.lut).toEqual(lut);
    // Of a recipe that was opened it is known which file it was.
    const known = roundTrip({ state: editorState({ lut: { ...lut, hash: SHA } }) });
    expect(known.doc.artboards[0].children[0].adjustments[0].lut).toEqual({ id: "k2383", name: "Kodak 2383", hash: SHA, input: "display" });
    expect(known.back.state.lut).toEqual({ ...lut, hash: SHA });
    const none = roundTrip();
    expect(none.doc.artboards[0].children[0].adjustments).toEqual([]);
    expect(none.back.state.lut).toBe(null);
  });

  it("the depth mask: for a layer behind the subject, with or without a depth field, and for a field with no such layer", () => {
    const masks = (edit) => roundTrip(edit).doc.artboards[0].children[0].masks;
    const behind = { ...LAYERS.text, zPosition: 0 };
    expect(masks({ layers: [LAYERS.text] })).toEqual([]);
    expect(masks({ layers: [behind] })).toEqual([{ id: "depth", kind: "depth", v: 1, feather: DEFAULT_FEATHER, model: null }]);
    expect(masks({ depth: { feather: 0.2 } })).toEqual([{ id: "depth", kind: "depth", v: 1, feather: 0.2, model: null }]);
    expect(masks({ depth: { feather: 0, modelKey: "bundled:M:1", modelName: "M" } })[0]).toMatchObject({ feather: 0, model: { key: "bundled:M:1", name: "M" } });
    // A frame's logo can be behind the subject today: it is the photo's, then.
    expect(masks({ layers: [FRAME_LAYERS[1]] })).toHaveLength(1);
    expect(roundTrip({ layers: [FRAME_LAYERS[1]] }).doc.artboards[0].children[0].children.map(({ id }) => id)).toEqual([FRAME_LAYERS[1].id]);
    expect(roundTrip({ depth: { feather: 0.31 } }).back.depth).toEqual({ feather: 0.31 });
    expect(roundTrip().back.depth).toEqual({ feather: 0.08 });
  });

  it("the margins, the ratio and the photo's corners", () => {
    const state = editorState({ canvas: canvas({ pad: { top: 0.1, right: 0, bottom: 0.183, left: 0.02 }, aspect: "9:16", photo: { radius: 15, shadow: 45 } }) });
    const { doc, back } = roundTrip({ state });
    expect(doc.artboards[0].size).toEqual({ mode: "hug", target: "photo", pad: state.canvas.pad, aspect: "9:16" });
    expect(doc.artboards[0].children[0].style).toEqual({ radius: 15, shadow: 45 });
    expect(back.state.canvas).toEqual({ ...state.canvas, bg: WHITE });
  });

  const BACKGROUNDS = [
    ["none", null, null, null],
    ["a template's colour", { color: "#f4f3ef" }, { kind: "solid", color: "#f4f3ef" }, { mode: "solid", color: "#f4f3ef" }],
    ["a colour, with a gradient and a blur it does not use", { mode: "solid", color: "#000000", gradient: GRADIENT, blur: 40 }, { kind: "solid", color: "#000000", gradient: GRADIENT, blur: 40 }],
    ["a gradient, with a colour it does not use", { mode: "gradient", color: "#123456", gradient: GRADIENT }, { kind: "gradient", color: "#123456", gradient: GRADIENT }],
    ["the photo's colours", { mode: "palette", angle: 90 }, { kind: "derived", from: "photo", mode: "palette", angle: 90 }],
    ["the photo blurred", { mode: "blur", blur: 62 }, { kind: "derived", from: "photo", mode: "blur", blur: 62 }],
  ];
  for (const [what, bg, fill, written = bg] of BACKGROUNDS) {
    it(`the background: ${what}`, () => {
      const { doc, back } = roundTrip({ state: editorState({ canvas: canvas({ bg }) }) });
      expect(doc.artboards[0].fill).toEqual(fill);
      expect(back.state.canvas.bg).toEqual(written);
      // Read back and converted again, it stays.
      expect(roundTrip({ state: editorState({ canvas: back.state.canvas }) }).back.state.canvas).toEqual(back.state.canvas);
    });
  }

  // The split tool writes the slices into the document; an edit's state has none, and a
  // split left in a state from before is not read.
  it("the slices: those it is given, or none", () => {
    const SLICES = { kind: "row", aspectKey: "9:16", custom: { w: 3, h: 4 }, count: 5, auto: false, region: { x: 0.1, y: 0.1, w: 1 / 3, h: 0.7 } };
    const given = (state, options = {}) => docFromLegacy({ editorState: state, layers: [] }, { s1: S1, blobs: blobStore(), env: ENV, ...options });
    expect(given(editorState()).artboards[0].slices).toBe(null);
    const doc = given(editorState(), { slices: SLICES });
    expect(doc.artboards[0].slices).toEqual(SLICES);
    expect(validateDoc(doc)).toEqual([]);
    const before = { ...editorState(), split: { aspectKey: "3:4", custom: { width: 3, height: 4 }, count: 2, rect: { x: 0, y: 0.1, width: 1, height: 0.75 }, basis: { width: 2200, height: 733 }, auto: false } };
    const read = given(before);
    expect(read.artboards[0].slices).toBe(null);
    expect(docEquals(read, given(editorState()))).toBe(true);
    expect("split" in legacyFromDoc(doc, { s1: S1, blobs: blobStore(), layout: layoutOf(doc) }).state).toBe(false);
  });

  // A frame's layer behind the subject is the photo's (as it can be); the others are on the
  // artboard over everything of the photo's.
  it("the frame's layers, and the order of the whole array", () => {
    const { wash, handwriting: written } = LAYERS;
    const [own, ownToo] = [ownLayer(LAYERS.text, "own"), ownLayer(LAYERS["text bound to the photo"], "own-too")];
    const layers = [SCRIM_LAYER, LAYERS.text, own, wash, FRAME_LAYERS[1], written, ownToo];
    const { doc, back } = roundTrip({ layers });
    const { children: [photo, ...onBoard] } = doc.artboards[0];
    expect(photo.children.map((node) => node.id)).toEqual([SCRIM_LAYER.id, LAYERS.text.id, wash.id, FRAME_LAYERS[1].id, written.id]);
    expect(onBoard.map((node) => node.id)).toEqual(["own", "own-too"]);
    const order = [SCRIM_LAYER, LAYERS.text, wash, FRAME_LAYERS[1], written, own, ownToo];
    expect(back.layers.map((layer) => layer.id)).toEqual(order.map((layer) => layer.id));
    // Each as it was, but the photo's names a frame's no more.
    const { fromPreset: _scrim, ...scrim } = SCRIM_LAYER;
    const { fromPreset: _logo, presetId: _id, ...logo } = FRAME_LAYERS[1];
    near(back.layers.slice(0, 5), [scrim, LAYERS.text, wash, logo, written], 1e-12);
    // What is on the artboard is where its pins put it. Words that are bound are what this photo
    // says, from the edges they are pinned to.
    near(back.layers[5], own, 1e-9);
    const { x: _x, y: _y, ...bound } = back.layers[6];
    const { x: _gx, y: _gy, ...given } = ownToo;
    near(bound, { ...given, text: EXIF["Canon R5"].camera_model }, 1e-9);
  });

  it("layers without an id get one by their place", () => {
    const bare = [{ type: "text", text: "a", x: 0, y: 0 }, { type: "text", text: "b", x: 0, y: 0, fromPreset: true }, { type: "overlay", mode: "solid" }];
    const { doc, back } = roundTrip({ layers: bare });
    expect(idsInDoc(doc)).toEqual(["legacy-0", "legacy-2", "legacy-1"]);
    expect(back.layers.map((layer) => [layer.id, layer.type, layer.text])).toEqual([["legacy-0", "text", "a"], ["legacy-2", "overlay", undefined], ["legacy-1", "text", "b"]]);
    expect(validateDoc(doc)).toEqual([]);
  });

  it("no layer is lost for having no id, or another's: each gets one of its own", () => {
    const layer = (words, id) => ({ type: "text", text: words, x: 0, y: 0, ...(id === undefined ? null : { id }) });
    for (const [layers, ids] of [
      // What a name by its place would be is taken, by a layer after it.
      [[layer("a"), layer("b", "legacy-0")], ["legacy-1", "legacy-0"]],
      [[layer("a"), layer("b", "legacy-0"), layer("c"), layer("d", "legacy-2")], ["legacy-1", "legacy-0", "legacy-3", "legacy-2"]],
      [[layer("a"), layer("b"), layer("c", "legacy-0")], ["legacy-1", "legacy-2", "legacy-0"]],
      [[layer("a", "t"), layer("b", "t"), { ...layer("c", "t"), fromPreset: true }], ["t", "legacy-1", "legacy-2"]],
      [[layer("a", null), layer("b", null)], ["legacy-0", "legacy-1"]],
      [[layer("a", "photo")], ["legacy-0"]],
      // That of an element of the template, which nothing else can have.
      [[layer("a", "frame/model"), layer("b", "frames/mine")], ["legacy-0", "frames/mine"]],
    ]) {
      const { doc, back } = roundTrip({ layers });
      expect(validateDoc(doc)).toEqual([]);
      expect(idsInDoc(doc)).toEqual(ids);
      expect(back.layers.map((l) => [l.id, l.text])).toEqual(layers.map((l, i) => [ids[i], l.text]));
      // Named, they keep it.
      near(roundTrip({ layers: back.layers }).doc, doc, 1e-12);
    }
    expect(attachedFromLegacy(layer("a", null), UPRIGHT, { index: 3 }).id).toBe("legacy-3");
  });

  // The plain template of the camera, and the scrim a wash on the photo.
  it("a camera without any frame layer, and a scrim of before overlay layers", () => {
    const mockup = { id: "x100vi", fit: "fill", rotation: "auto", layout: "stack", reflection: false, exposure: 0.3 };
    const scrim = { mode: "gradient", color: "#000000", opacity: 60, edge: "bottom", coverage: 0.5, gradient: GRADIENT };
    const state = editorState({ canvas: canvas({ mockup, scrim, pad: { top: 0.06, right: 0, bottom: 0, left: 0 } }) });
    const { doc, back } = roundTrip({ state });
    const [photo, frame] = doc.artboards[0].children;
    expect(frame).toMatchObject({ type: "instance", params: { mockup } });
    expect(photo.children.map((node) => [node.id, node.type])).toEqual([["scrim", "shape"]]);
    expect(back.state.canvas).toEqual({ ...state.canvas, bg: WHITE, scrim: null });
    expect(back.layers.map((layer) => [layer.id, layer.type])).toEqual([["scrim", "overlay"]]);
  });

  it("a state from before a part existed", () => {
    const { back } = roundTrip({ state: { quarterTurns: 1, canvas: { pad: { bottom: 0.1 } } }, layers: null });
    expect(back.state).toMatchObject({ quarterTurns: 1, flipX: false, freeAngle: 0, lut: null });
    expect("split" in back.state).toBe(false);
    expect(back.state.canvas).toEqual(canvas({ pad: { top: 0, right: 0, bottom: 0.1, left: 0 }, bg: WHITE }));
    expect(back.layers).toEqual([]);
  });

  it("needs a layout to say where things on the artboard are, and cannot say what today's editor has not", () => {
    const framed = applyTemplate(blankDoc({ s1: S1 }), componentFromBuiltin({ id: "bar-id" }));
    const [board] = framed.artboards;
    const [photo, frame] = board.children;
    const layout = layOutColoured(framed, ENV);
    const read = (children, laidOut = layout) => legacyFromDoc({ ...framed, artboards: [{ ...board, children }] }, { s1: S1, blobs: blobStore(), layout: laidOut });
    expect(() => read(board.children, null)).toThrow(/once it is laid out/);
    const node = (more) => ({ id: "x", visible: true, ...more });
    for (const odd of [{ type: "shape", shape: "wash" }, { type: "image", source: { kind: "source", sid: "s1" }, place: {} }]) {
      for (const own of [node(odd), node({ type: "group", children: [{ ...node(odd), id: "y" }] })]) {
        expect(() => read([...board.children, own]), own.type).toThrow(/has nothing like [xy]$/);
      }
    }
    // Words of the photo's are what they are now.
    const said = { ...layout, texts: { ...layout.texts, x: "after" }, boxes: { ...layout.boxes, x: layout.boxes["frame/model"] } };
    const words = node({ ...layout.resolved.frame[0], id: "x", element: undefined, text: "before" });
    expect(read([...board.children, words], said).layers.at(-1)).toMatchObject({ id: "x", text: "after" });
    // What is not shown is not a layer.
    const washes = [{ id: "y", visible: false, type: "shape" }, { id: "z", visible: true, type: "shape" }];
    const hidden = node({ visible: false, type: "group", children: [{ id: "w", visible: true, type: "shape" }] });
    expect(read([{ ...photo, children: washes }, { ...frame, visible: false }, hidden]).layers.map(({ id }) => id)).toEqual(["z"]);
  });

  it("no photo's pixels, nor the layers' on it", () => {
    const { doc } = roundTrip({ layers: Object.values(LAYERS) });
    expect(JSON.stringify(doc)).not.toContain("data:");
  });
});

describe("the names a binding may use", () => {
  const exif = { camera_model: "A", lens_model: "B", capture_time: "2026-12-01T00:00:00Z", focal_length: 35, aperture: 2, shutter_speed: 0.01, iso: 100 };

  it("are all resolved by the frame engine", () => {
    for (const token of BIND_TOKENS) expect(resolveTokens(`{${token}}`, exif, { author: "C" }), token).not.toBe("");
    for (const field of BIND_EXIF_FIELDS) {
      expect(formatExif([field], exif), field).toBeTruthy();
      expect(formatExif([field], exif, { labeled: true }), field).toBeTruthy();
    }
  });

  it("are all the built-in templates use", () => {
    const sources = FRAME_TEMPLATES.flatMap((template) => template.elements.map(tokenSourceOf)).filter(Boolean);
    expect(sources.length).toBeGreaterThan(20);
    for (const { content, exif: row } of sources) {
      for (const [, token] of (content || "").matchAll(/\{(\w+)\}/g)) expect(BIND_TOKENS).toContain(token);
      for (const field of row?.fields || []) expect(BIND_EXIF_FIELDS).toContain(field);
    }
  });
});
