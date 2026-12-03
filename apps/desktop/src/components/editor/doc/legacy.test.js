import { describe, expect, it } from "vitest";
import { BIND_EXIF_FIELDS, BIND_TOKENS, stableHash } from "../../../../shared/editDocument.mjs";
import { geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { FRAME_TEMPLATES } from "../frameTemplates";
import { tokenSourceOf } from "../frameUserTemplates";
import { formatExif, resolveTokens } from "../render/frameRender";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import { attachedFromLegacy, legacyFromAttached, rebaseAttached } from "./legacy";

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

describe("keeping today's positions when the geometry changes", () => {
  const all = Object.values(LAYERS);
  const places = (layer) => ({ x: layer.x, y: layer.y, scale: layer.scale, fontSize: layer.fontSize, glowBlur: layer.glowBlur, shadowY: layer.shadowY });

  it("turned, mirrored, straightened, cropped: every layer reads back where it was", () => {
    const blobs = blobStore();
    const before = framesFor({ flipX: true }, 5, CROPS[1]);
    const nodes = all.map((layer) => attachedFromLegacy(layer, before, { blobs }));
    eachGeometry((after, at) => {
      rebaseAttached(nodes, before, after).forEach((node, i) => {
        near(places(legacyFromAttached(node, after, { blobs })), places(legacyFromAttached(nodes[i], before, { blobs })), 1e-9, JSON.stringify(at));
      });
    });
  });

  it("a wash, and everything else about a layer, stays as it is", () => {
    const node = { ...attachedFromLegacy(LAYERS.text, UPRIGHT), later: 1 };
    const wash = attachedFromLegacy(LAYERS.wash, UPRIGHT);
    const [text, same] = rebaseAttached([node, wash], UPRIGHT, framesFor({ quarterTurns: 1 }));
    expect(same).toBe(wash);
    expect(text).toMatchObject({ id: node.id, text: "TOKYO", later: 1, occlusion: null });
  });

  it("nothing is touched by a change that does not move them", () => {
    const nodes = all.map((layer) => attachedFromLegacy(layer, UPRIGHT, { blobs: blobStore() }));
    // Uncropped photos have no angle to turn about the box: its size and place say nothing.
    expect(rebaseAttached(nodes, UPRIGHT, framesFor({}, 0, CROPS[1]))).toBe(nodes);
    // Turned about the same centre, whatever the box's size.
    const wide = framesFor({}, 7, { x: 0.1, y: 0.1, width: 0.6, height: 0.6 });
    const narrow = framesFor({}, 7, { x: 0.2, y: 0.2, width: 0.4, height: 0.4 });
    expect(rebaseAttached(nodes, wide, narrow)).toBe(nodes);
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
