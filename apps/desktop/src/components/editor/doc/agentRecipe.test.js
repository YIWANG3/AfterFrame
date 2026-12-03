import { beforeAll, describe, expect, it, vi } from "vitest";
import { validateDoc } from "../../../../shared/editDocument.mjs";
import { d4FromLegacy, geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { normalizeScrim } from "../render/canvasHelpers";
import { docFromAgentRecipe } from "./agentRecipe";
import { legacyFromAttached, legacyFromDoc } from "./legacy";

// Today's handler, up to the save: what it would draw.
const bridge = vi.hoisted(() => ({ request: null, saved: null, reply: null }));
vi.mock("../../../api", () => ({
  default: {
    onAgentRender: (handler) => { bridge.request = handler; return () => {}; },
    sendAgentRenderResult: (_id, result) => { bridge.reply = result; },
    quickRegister: async () => ({ asset_id: "new" }),
  },
}));
vi.mock("../render/saveImage", () => ({ saveEditedImage: async (ctx) => { bridge.saved = ctx; } }));

const S1 = { w: 6000, h: 4000 };
const STICKER = { width: 900, height: 600 };

async function todays(payload) {
  bridge.saved = null;
  bridge.reply = null;
  await bridge.request({ requestId: 1, kind: "edit", payload: { imagePath: "/photo.jpg", savePath: "/out.jpg", ...payload } });
  if (bridge.reply.error) throw new Error(bridge.reply.error);
  return bridge.saved;
}

beforeAll(async () => {
  vi.stubGlobal("Image", class {
    naturalWidth = STICKER.width;
    naturalHeight = STICKER.height;
    set src(value) { this.url = value; queueMicrotask(() => this.onload()); }
    get src() { return this.url; }
  });
  const { registerRenderBridge } = await import("../../../agent/renderBridge");
  registerRenderBridge();
});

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
const MARGINS = { top: 0.05, right: 0.05, bottom: 0.18, left: 0.05 };
const CROP = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };

// The layers as saveImage would get them, but for their ids (counters there) and
// a sticker's URL.
const comparable = ({ id: _id, stickerPath, ...layer }) => ({ ...layer, stickerPath: stickerPath?.replace("media://", "") });

describe("the edit_asset shorthand as a document", () => {
  it("without margins, every layer is on the photo, and the layers are today's to the last bit", async () => {
    const doc = docOf({ layers: LAYERS });
    sound(doc);
    expect(around(doc)).toEqual([]);
    const { layers } = legacyFromDoc(doc, { s1: S1 });
    const { layers: built } = await todays({ layers: LAYERS });
    expect(layers.map(comparable)).toEqual(built.map(comparable));
    expect(photo(doc).children.map((node) => node.id)).toEqual(LAYERS.map((_, i) => `layer-${i}`));
  });

  it("turned, mirrored, cropped, straightened: the same layers and the same geometry", async () => {
    for (const geometry of [
      { quarter_turns: 1 }, { quarter_turns: -1, flip_x: true }, { flip_x: true, flip_y: true }, { quarter_turns: 6, flip_y: true },
      { crop: CROP }, { quarter_turns: 3, crop: { x: 0.05, y: 0.2, w: 0.9, h: 0.5 }, free_angle: 4 }, { free_angle: -12 },
    ]) {
      const at = JSON.stringify(geometry);
      const doc = docOf({ geometry, layers: LAYERS });
      sound(doc);
      const { layers: built, quarterTurns, freeAngle, flipX, flipY, normalizedCrop } = await todays({ geometry, layers: LAYERS });
      const today = geometryFromLegacy({ quarterTurns, freeAngle, flipX, flipY, normalizedCrop });
      expect({ ...photo(doc).geometry, overflow: false }, at).toEqual(today);
      expect(photo(doc).geometry.orient, at).toEqual(d4FromLegacy({ quarterTurns: geometry.quarter_turns, flipX: geometry.flip_x, flipY: geometry.flip_y }));
      const frames = makeFrames(photo(doc).geometry, { s1: S1 });
      expect(photo(doc).children.length + around(doc).length, at).toBe(LAYERS.length);
      for (const node of photo(doc).children) {
        const back = comparable(legacyFromAttached(node, frames));
        const layer = comparable(built[Number(node.id.split("-")[1])]);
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

  it("with margins, what is centred outside the content is on the artboard: the caption of e2e 28", async () => {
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

    // Where and how big today's save draws them: saveImage.mapLayer, on an
    // output of 4800 + 10% × 3200 by 3200 + 23% × 3200 px.
    const { layers: built } = await todays(payload);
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

  it("the margins are white unless told otherwise", async () => {
    expect(board(docOf({})).fill).toEqual({ kind: "solid", color: "#ffffff" });
    expect(board(docOf({ canvas: { bg: "#112233" } })).fill).toEqual({ kind: "solid", color: "#112233" });
    expect(board(docOf({ canvas: { pad: { bottom: 0.2 } } })).size).toEqual({ mode: "hug", target: "photo", pad: { top: 0, right: 0, bottom: 0.2, left: 0 }, aspect: null });
    expect((await todays({ canvas: { pad: { bottom: 0.2 } } })).canvasBg).toEqual({ mode: "solid", color: "#ffffff" });
  });

  it("is the same each time, and takes numbers written as text", () => {
    const payload = { geometry: { crop: CROP }, canvas: { pad: MARGINS }, layers: LAYERS };
    expect(docOf(payload)).toEqual(docOf(JSON.parse(JSON.stringify(payload))));
    const doc = docOf({ geometry: { quarter_turns: "1", crop: { x: "0.1", y: "0.1", w: "0.8", h: "0.8" } }, layers: [{ type: "text", text: "a", x: "0.25", y: "0.5" }] });
    sound(doc);
    expect(photo(doc).children[0].anchor).toEqual({ u: 0.5, v: 0.75 });
  });

  it("refuses what today's does, in the same words", async () => {
    for (const layers of [[{ type: "text" }], [{ type: "sticker" }], [{ type: "video" }]]) {
      const error = await todays({ layers }).then(() => null, (e) => e.message);
      expect(error).toBeTruthy();
      expect(() => docOf({ layers })).toThrow(error);
    }
  });

  it("refuses half a quarter turn, which a document has no word for", () => {
    expect(() => docOf({ geometry: { quarter_turns: 0.5 } })).toThrow(RangeError);
  });
});
