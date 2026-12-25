import { describe, expect, it } from "vitest";
import { createImageLayer, createTextLayer, validateDoc } from "../../../../shared/editDocument.mjs";
import { d4FromLegacy, geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { normalizeScrim } from "../render/canvasHelpers";
import { docFromAgentRecipe, recipeLayers } from "./agentRecipe";
import { resolveArtboard } from "./layout";
import { newPicture, newText } from "./newNodes";
import { seenLeaves } from "./seenNodes";
import { overPhoto } from "./testing/overPhoto";

const S1 = { w: 6000, h: 4000 };
const STICKER = { width: 900, height: 600 };

// Monospace stand-in for the DOM measure: half an em per character.
const measure = (text, { fontPx }) => String(text).length * fontPx * 0.5;
const docOf = (payload) => docFromAgentRecipe(payload, { s1: S1, measure, stickerSize: () => STICKER });
const board = (doc) => doc.artboards[0];
const photo = (doc) => board(doc).children[0];
const around = (doc) => board(doc).children.slice(1);
const sound = (doc) => expect(validateDoc(doc, { forWrite: true })).toEqual([]);

const LAYERS = [
  { type: "text", text: "AfterFrame 测试", x: 0.4, y: 0.3, size: 0.05, color: "#222222", font: "Caveat", bold: true, italic: false, rotation: 12, opacity: 0.5, align: "left" },
  { type: "text", text: "bare" },
  { type: "text", text: "fx", font: "Some Other", bold: false, outline: { width: 3 }, glow: { radius: 40, opacity: 0.9 }, shadow: { x: 2, blur: 12, color: "#ff0000" } },
  { type: "text", text: "outlined", outline: {}, glow: {}, shadow: {}, x: 0, y: 1 },
  { type: "sticker", path: "/stickers/cat.png", x: 0.8, y: 0.2, scale: 0.15, rotation: -8, opacity: 0.8 },
  { type: "sticker", path: "/stickers/dog.png" },
];
// What each of them is, written out, and where over the photo (testing/overPhoto.js): what the
// save before the document drew of it (R2's C7 made the agent's handler save one). What a recipe
// leaves out is the middle of the photo, 0.06 of its width for a text and 0.4 for a sticker, whole.
const textLayer = ({ x = 0.5, y = 0.5, ...fields }) => (
  { ...createTextLayer(newText({ fontSize: 0.06 * 1920, align: "center", rotation: 0, opacity: 100, ...fields }, { id: null })), x, y, depth: 1 }
);
const stickerLayer = (path, { x = 0.5, y = 0.5, ...fields } = {}) => ({
  ...createImageLayer(newPicture({ source: { kind: "file", path }, natural: { w: 900, h: 600 } }, { scale: 0.4, rotation: 0, opacity: 100, ...fields }, { id: null }), { attached: true }),
  x, y, depth: 1,
});
const LAYERS_DRAWN = [
  textLayer({ text: "AfterFrame 测试", x: 0.4, y: 0.3, fontSize: 96, fillColor: "#222222", fontFamily: "Caveat", bold: true, fontWeight: 700, italic: false, rotation: 12, opacity: 50, align: "left" }),
  textLayer({ text: "bare" }),
  textLayer({
    text: "fx", fontFamily: "Some Other", bold: false, fontWeight: 400,
    strokeEnabled: true, strokeColor: "#000000", strokeWidth: 3,
    glow: true, glowColor: "#ffd76a", glowBlur: 40, glowOpacity: 90,
    shadow: true, shadowX: 2, shadowY: 4, shadowBlur: 12, shadowColor: "#ff0000", shadowOpacity: 60,
  }),
  textLayer({
    text: "outlined", x: 0, y: 1,
    strokeEnabled: true, strokeColor: "#000000", strokeWidth: 2,
    glow: true, glowColor: "#ffd76a", glowBlur: 24, glowOpacity: 80,
    shadow: true, shadowX: 0, shadowY: 4, shadowBlur: 8, shadowColor: "#000000", shadowOpacity: 60,
  }),
  stickerLayer("/stickers/cat.png", { x: 0.8, y: 0.2, scale: 0.15, rotation: -8, opacity: 80 }),
  stickerLayer("/stickers/dog.png"),
];
const MARGINS = { top: 0.05, right: 0.05, bottom: 0.18, left: 0.05 };
const CROP = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };

// One but for what it is called, and what says where it is on the side it is on: that is x, y,
// its depth and its scale here.
const comparable = ({ id: _id, anchor: _anchor, occlusion: _depth, place: _place, height: _height, children: _none, ...node }) => node;

describe("the edit_asset shorthand as a document", () => {
  it("without margins, every layer is on the photo, and the layers are today's to the last bit", () => {
    const doc = docOf({ layers: LAYERS });
    sound(doc);
    expect(around(doc)).toEqual([]);
    const frames = makeFrames(photo(doc).geometry, { s1: S1 });
    expect(photo(doc).children.map((node) => comparable(overPhoto(node, { frames })))).toEqual(LAYERS_DRAWN.map(comparable));
    expect(photo(doc).children.map((node) => node.id)).toEqual(LAYERS.map((_, i) => `layer-${i}`));
  });

  it("turned, mirrored, cropped, straightened: the same layers and the same geometry", () => {
    for (const [geometry, drawn] of [
      [{ quarter_turns: 1 }, { quarterTurns: 1 }],
      [{ quarter_turns: -1, flip_x: true }, { quarterTurns: -1, flipX: true }],
      [{ flip_x: true, flip_y: true }, { flipX: true, flipY: true }],
      [{ quarter_turns: 6, flip_y: true }, { quarterTurns: 6, flipY: true }],
      [{ crop: CROP }, { normalizedCrop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 } }],
      [{ quarter_turns: 3, crop: { x: 0.05, y: 0.2, w: 0.9, h: 0.5 }, free_angle: 4 }, { quarterTurns: 3, freeAngle: 4, normalizedCrop: { x: 0.05, y: 0.2, width: 0.9, height: 0.5 } }],
      [{ free_angle: -12 }, { freeAngle: -12 }],
    ]) {
      const at = JSON.stringify(geometry);
      const doc = docOf({ geometry, layers: LAYERS });
      sound(doc);
      const today = geometryFromLegacy({ quarterTurns: 0, freeAngle: 0, flipX: false, flipY: false, normalizedCrop: null, ...drawn });
      expect({ ...photo(doc).geometry, overflow: false }, at).toEqual(today);
      expect(photo(doc).geometry.orient, at).toEqual(d4FromLegacy({ quarterTurns: geometry.quarter_turns, flipX: geometry.flip_x, flipY: geometry.flip_y }));
      const frames = makeFrames(photo(doc).geometry, { s1: S1 });
      expect(photo(doc).children.length + around(doc).length, at).toBe(LAYERS.length);
      for (const node of photo(doc).children) {
        const back = comparable(overPhoto(node, { frames }));
        const layer = comparable(LAYERS_DRAWN[Number(node.id.split("-")[1])]);
        for (const [key, value] of Object.entries(layer)) {
          if (typeof value === "number") expect(Math.abs(back[key] - value), `${key} ${at}`).toBeLessThan(1e-9);
          else expect(back[key], `${key} ${at}`).toEqual(value);
        }
      }
    }
  });

  it("a text's size is a fraction of the turned photo's width", () => {
    const size = (geometry) => photo(docOf({ geometry, layers: [{ type: "text", text: "a", size: 0.05 }] })).children[0].fontSize;
    expect(size({})).toBe(0.05 * 1920);
    // In the document, of the photo's own width.
    expect(size({ quarter_turns: 1 })).toBeCloseTo((0.05 * 1920 * 4000) / 6000, 9);
  });

  it("with margins, what is centred outside the content is on the artboard: the caption of e2e 28", () => {
    const payload = { geometry: { crop: CROP }, canvas: { pad: MARGINS, bg: "#ffffff" }, layers: [
      { type: "text", text: "AfterFrame 测试", y: 0.93, size: 0.05, color: "#222222" },
      { type: "text", text: "on it", y: 0.5 },
      { type: "sticker", path: "/stickers/cat.png", x: 0.95, y: 0.12, scale: 0.1 },
    ] };
    const doc = docOf(payload);
    sound(doc);
    expect(photo(doc).children.map((node) => node.text)).toEqual(["on it"]);
    const [caption, cat] = around(doc);
    expect(caption).toMatchObject({ id: "layer-0", type: "text", fillColor: "#222222", autoColor: false, place: { h: { edge: "center", d: 0 }, v: { edge: "bottom" }, of: "parent" } });
    expect(caption).not.toHaveProperty("anchor");
    expect(cat).toMatchObject({ id: "layer-2", type: "image", children: [], source: { kind: "file", path: "/stickers/cat.png" }, place: { h: { edge: "right" }, v: { edge: "top" } } });
    expect(cat).not.toHaveProperty("scale");

    // Where and how big the save draws them: by their centres on the photo's 6000 × 4000,
    // on an output of 4800 + 10% × 3200 by 3200 + 23% × 3200 px.
    const built = [
      textLayer({ text: "AfterFrame 测试", y: 0.93, fontSize: 96, fillColor: "#222222" }),
      textLayer({ text: "on it" }),
      stickerLayer("/stickers/cat.png", { x: 0.95, y: 0.12, scale: 0.1 }),
    ];
    const short = 3200;
    const out = { w: 4800 + 0.1 * short, h: 3200 + 0.23 * short };
    const today = (layer) => ({ x: 0.05 * short + layer.x * 6000 - 600, y: 0.05 * short + layer.y * 4000 - 400 });
    const centre = ({ edge, d }, half, length) => {
      if (edge === "center") return length / 2 + d * short;
      return edge === "left" || edge === "top" ? d * short + half : length - d * short - half;
    };
    const fontPx = (caption.fontSize / 1920) * short;
    expect(fontPx).toBeCloseTo((built[0].fontSize / 1920) * 6000, 9);
    const box = { w: measure(caption.text, { fontPx }), h: fontPx * 1.2 };
    expect(centre(caption.place.h, box.w / 2, out.w)).toBeCloseTo(today(built[0]).x, 6);
    expect(centre(caption.place.v, box.h / 2, out.h)).toBeCloseTo(today(built[0]).y, 6);
    const height = cat.height * short;
    expect(height * 1.5).toBeCloseTo(0.1 * 6000, 9);
    expect(centre(cat.place.h, (height * 1.5) / 2, out.w)).toBeCloseTo(today(built[2]).x, 6);
    expect(centre(cat.place.v, height / 2, out.h)).toBeCloseTo(today(built[2]).y, 6);
    for (const field of ["shadowX", "shadowY", "shadowBlur", "glowBlur"]) {
      expect((cat[field] / 1920) * short, field).toBeCloseTo((built[2][field] / 1920) * 6000, 9);
    }
  });

  it("laid out, every layer is today's again, what is on the artboard too", () => {
    const around = [
      { type: "text", text: "under it", x: 0.2, y: 1.08, size: 0.04, rotation: -5, align: "left", glow: { radius: 12 } },
      { type: "text", text: "beside it, longer", x: 0.98, y: 0.4, rotation: 90, opacity: 0.4 },
      { type: "sticker", path: "/stickers/cat.png", x: 0.5, y: 1.1, scale: 0.08, rotation: 30 },
    ];
    const built = [
      ...LAYERS_DRAWN,
      textLayer({ text: "under it", x: 0.2, y: 1.08, fontSize: 0.04 * 1920, rotation: -5, align: "left", glow: true, glowColor: "#ffd76a", glowBlur: 12, glowOpacity: 80 }),
      textLayer({ text: "beside it, longer", x: 0.98, y: 0.4, rotation: 90, opacity: 40 }),
      stickerLayer("/stickers/cat.png", { x: 0.5, y: 1.1, scale: 0.08, rotation: 30 }),
    ];
    for (const geometry of [{}, { crop: CROP }, { quarter_turns: 1, flip_x: true }, { quarter_turns: 3, crop: { x: 0.05, y: 0.2, w: 0.9, h: 0.5 }, free_angle: 4 }]) {
      for (const pad of [MARGINS, {}]) {
        const at = JSON.stringify({ geometry, pad });
        const payload = { geometry, canvas: { pad }, layers: [...LAYERS, ...around] };
        const doc = docOf(payload);
        const layout = resolveArtboard(doc, { measure, pictureSize: () => ({ w: 900, h: 600 }) });
        const frames = makeFrames(photo(doc).geometry, { s1: S1 });
        const layers = seenLeaves(doc, layout).map((node) => overPhoto(node, { frames, layout }));
        expect(layers, at).toHaveLength(built.length);
        for (const layer of layers) {
          const back = comparable(layer);
          const today = comparable(built[Number(layer.id.split("-")[1])]);
          expect(Object.keys(back).sort(), at).toEqual(Object.keys(today).sort());
          for (const [key, value] of Object.entries(today)) {
            if (typeof value === "number") expect(Math.abs(back[key] - value), `${key} ${at}`).toBeLessThan(1e-9);
            else expect(back[key], `${key} ${at}`).toEqual(value);
          }
        }
      }
    }
  });

  it("a rotated layer in a margin is pinned by the box it turns in", () => {
    const at = (rotation) => around(docOf({ canvas: { pad: MARGINS }, layers: [{ type: "text", text: "wide words", y: 1.09, rotation }] }))[0];
    expect(at(0).rotation).toBe(0);
    expect(at(90).rotation).toBe(90);
    expect(at(90).place.v.d).toBeLessThan(at(0).place.v.d);
  });

  it("without margins, a layer centred off the photo is on the artboard, as there is no such place on the photo", () => {
    const doc = docOf({ layers: [{ type: "text", text: "half in", y: 1.02 }, { type: "text", text: "in" }] });
    sound(doc);
    expect(around(doc).map((node) => node.text)).toEqual(["half in"]);
    expect(around(doc)[0].place.v).toMatchObject({ edge: "bottom" });
    expect(around(doc)[0].place.v.d).toBeLessThan(0);
    // One that is only off the crop is cut off with it, and stays on the photo.
    const cropped = docOf({ geometry: { crop: CROP }, layers: [{ type: "text", text: "cut off", y: 0.95 }] });
    sound(cropped);
    expect(photo(cropped).children).toHaveLength(1);
  });

  it("the crop may leave the photo: a free angle with no crop, a box past the edge", () => {
    const overflow = (geometry) => {
      const doc = docOf({ geometry });
      sound(doc);
      return photo(doc).geometry.overflow;
    };
    expect(overflow({})).toBe(false);
    expect(overflow({ quarter_turns: 1, crop: CROP })).toBe(false);
    expect(overflow({ free_angle: 5 })).toBe(true);
    expect(overflow({ free_angle: 5, crop: { x: 0.2, y: 0.2, w: 0.6, h: 0.6 } })).toBe(false);
    expect(overflow({ crop: { x: 0.5, y: 0.5, w: 0.8, h: 0.3 } })).toBe(true);
    // A text in a corner no photo covers is still in the content.
    const corner = docOf({ geometry: { free_angle: 20 }, layers: [{ type: "text", text: "corner", x: 0.01, y: 0.01 }] });
    sound(corner);
    expect(photo(corner).children[0].anchor.u).toBeLessThan(0);
  });

  it("the scrim is under everything on the photo", () => {
    for (const scrim of [{ edge: "bottom", from: "rgba(0,0,0,0)", to: "rgba(0,0,0,0.6)", height: 0.4 }, { mode: "solid", color: "#102030", opacity: 40 }]) {
      const doc = docOf({ canvas: { scrim }, layers: LAYERS });
      sound(doc);
      expect(photo(doc).children).toHaveLength(LAYERS.length + 1);
      expect(photo(doc).children[0]).toMatchObject({ id: "scrim", type: "shape", shape: "wash", name: null, ...normalizeScrim(scrim) });
    }
  });

  it("the margins are white unless told otherwise", () => {
    const pad = { bottom: 0.2 };
    expect(board(docOf({ canvas: { pad } })).fill).toEqual({ kind: "solid", color: "#ffffff" });
    expect(board(docOf({ canvas: { pad, bg: "#112233" } })).fill).toEqual({ kind: "solid", color: "#112233" });
    expect(board(docOf({ canvas: { pad } })).size).toEqual({ mode: "hug", target: "photo", pad: { top: 0, right: 0, bottom: 0.2, left: 0 }, aspect: null });
    const each = { top: 0.01, right: 0.02, bottom: 0.03, left: 0.04 };
    expect(board(docOf({ canvas: { pad: each } })).size.pad).toEqual(each);
  });

  it("without margins there is no background, whatever is asked for: a free angle's corners are empty", () => {
    for (const canvas of [{}, { bg: "#112233" }, { pad: { top: 0 }, bg: "#112233" }]) {
      expect(board(docOf({ canvas })).fill).toBe(null);
      const turned = docOf({ canvas, geometry: { free_angle: 5 } });
      expect(board(turned).fill).toBe(null);
      expect(photo(turned).geometry.overflow).toBe(true);
    }
  });

  it("what is on the artboard is over everything on the photo, though it came first", () => {
    const payload = { canvas: { pad: { bottom: 0.2 } }, layers: [
      { type: "text", text: "CAPTION", y: 1.01, size: 0.1 },
      { type: "sticker", path: "/stickers/cat.png", y: 0.95, scale: 0.3 },
      { type: "text", text: "over the cat", y: 0.95 },
    ] };
    const doc = docOf(payload);
    // Among themselves they keep the order they came in.
    expect(photo(doc).children.map((node) => node.id)).toEqual(["layer-1", "layer-2"]);
    expect(around(doc).map((node) => node.id)).toEqual(["layer-0"]);
  });

  it("a caption under a turned photo: in short edges, which is then the width", () => {
    const doc = docOf({ geometry: { quarter_turns: 1 }, canvas: { pad: { bottom: 0.2 } }, layers: [{ type: "text", text: "caption", x: 0.3, y: 1.1, size: 0.05 }] });
    sound(doc);
    const [caption] = around(doc);
    // 4000 × 6000, the output 4000 × 6800.
    expect(caption.fontSize).toBeCloseTo(0.05 * 1920, 9);
    const box = { w: measure("caption", { fontPx: 200 }) / 4000, h: (200 * 1.2) / 4000 };
    expect(caption.place).toMatchObject({ h: { edge: "left" }, v: { edge: "bottom" } });
    expect(caption.place.h.d).toBeCloseTo(0.3 - box.w / 2, 9);
    expect(caption.place.v.d).toBeCloseTo((6800 - 1.1 * 6000) / 4000 - box.h / 2, 9);
  });

  it("with margins, the content ends where the photo does, on every side", () => {
    const where = (x, y, geometry = {}) => {
      const doc = docOf({ geometry, canvas: { pad: MARGINS }, layers: [{ type: "text", text: "a", x, y }] });
      sound(doc);
      return photo(doc).children.length ? "on the photo" : "around it";
    };
    for (const [x, y] of [[0.9, 0.5], [0.99, 0.01], [0.01, 0.99], [0, 0.5], [1, 0.5], [0.5, 0], [0.5, 1]]) expect(where(x, y), `${x} ${y}`).toBe("on the photo");
    for (const [x, y] of [[1.01, 0.5], [-0.01, 0.5], [0.5, 1.01], [0.5, -0.01]]) expect(where(x, y), `${x} ${y}`).toBe("around it");
    // Cropped, where the crop does.
    expect(where(0.85, 0.5, { crop: CROP })).toBe("on the photo");
    expect(where(0.95, 0.5, { crop: CROP })).toBe("around it");
  });

  it("a crop without a corner starts at the photo's", () => {
    expect(photo(docOf({ geometry: { crop: { w: 0.5, h: 0.6 } } })).geometry.crop).toEqual({ cx: 0.25, cy: 0.3, w: 0.5, h: 0.6 });
  });

  it("the source: what is known of it", () => {
    const doc = docFromAgentRecipe({}, { s1: S1, source: { assetId: "a1", path: "/Photos/IMG_42.JPG", orientation: 6 } });
    sound(doc);
    expect(doc.sources).toEqual({ s1: { assetId: "a1", path: "/Photos/IMG_42.JPG", rendition: "original", fingerprint: null, orientation: 6, s1Aspect: 1.5 } });
    expect(board(doc).name).toBe("IMG_42.JPG");
  });

  it("is the same each time, and takes numbers written as text", () => {
    const payload = { geometry: { crop: CROP }, canvas: { pad: MARGINS }, layers: LAYERS };
    expect(docOf(payload)).toEqual(docOf(JSON.parse(JSON.stringify(payload))));
    const doc = docOf({ geometry: { quarter_turns: "1", crop: { x: "0.1", y: "0.1", w: "0.8", h: "0.8" } }, layers: [{ type: "text", text: "a", x: "0.25", y: "0.5" }] });
    sound(doc);
    expect(photo(doc).children[0].anchor).toEqual({ u: 0.5, v: 0.75 });

    // The sizes too, wherever the layer is.
    const styled = (n) => docOf({ canvas: { pad: { bottom: n(0.2) } }, layers: [0.5, 1.1].map((y) => ({
      type: "text", text: "a", x: n(0.25), y: n(y), size: n(0.05), rotation: n(10), opacity: n(0.5),
      outline: { width: n(3) }, glow: { radius: n(40) }, shadow: { x: n(1), y: n(2), blur: n(5) },
    })) });
    const written = styled(String);
    sound(written);
    expect(board(written).size.pad).toEqual({ top: 0, right: 0, bottom: 0.2, left: 0 });
    expect(photo(written).children[0]).toMatchObject({ strokeWidth: 3, glowBlur: 40, shadowX: 1, shadowY: 2, shadowBlur: 5 });
    expect(written).toEqual(styled(Number));
  });

  it("refuses what today's does, in the same words", () => {
    for (const [layers, error] of [
      [[{ type: "text" }], "text layer requires text"],
      [[{ type: "sticker" }], "sticker layer requires path (absolute file path of a PNG)"],
      [[{ type: "video" }], "unsupported layer type: video (supported: text, sticker)"],
    ]) {
      expect(() => docOf({ layers })).toThrow(error);
      // Before anything is loaded for the save (src/agent/editRecipe.js).
      expect(() => recipeLayers({ layers })).toThrow(error);
    }
  });

  // Whose fonts a save loads before it makes the document (src/agent/editRecipe.js). A picture
  // has none.
  it("gives the texts of the document, for their fonts to be loaded", () => {
    const texts = recipeLayers({ layers: LAYERS });
    expect(texts.map(({ id, type }) => [id, type])).toEqual([0, 1, 2, 3].map((i) => [`layer-${i}`, "text"]));
    expect(texts[0]).toMatchObject({ text: "AfterFrame 测试", fontFamily: "Caveat", bold: true });
    // What the document says of them, but for where they are.
    const { children } = photo(docOf({ layers: LAYERS }));
    texts.forEach((text, i) => expect(children[i]).toMatchObject(text));
    expect(recipeLayers({})).toEqual([]);
  });

  it("refuses half a quarter turn, which a document has no word for", () => {
    expect(() => docOf({ geometry: { quarter_turns: 0.5 } })).toThrow(RangeError);
  });
});
