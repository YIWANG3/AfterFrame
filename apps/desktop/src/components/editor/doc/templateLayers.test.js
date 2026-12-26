// What a stored template says of what is on the artboard: each thing as it is shown on the photo
// it is saved of, which is in the layout and not in the document. (A whole template saved, and
// put on again: userTemplate.test.js.)

import { describe, expect, it } from "vitest";
import { createImageLayer, createTextLayer } from "../../../../shared/editDocument.mjs";
import { makeFrames } from "../../../../shared/editGeometry.mjs";
import { photoOf } from "./commands";
import { componentFromBuiltin } from "./components";
import { applyTemplate, fillOfBg } from "./frameCommands";
import { setShown } from "./layerCommands";
import { resolveArtboard } from "./layout";
import { newPicture, newText, newWash, placedAt } from "./newNodes";
import { blankDoc, photoDoc } from "./photoDoc";
import { inkFields, logoPicture } from "./pictures";
import { layerOfNode, templateLayersOf } from "./templateLayers";
import { EXIF, envOf, measure } from "./testing/todaysFrame";

const S1 = { w: 3000, h: 2000 };
const CANON = EXIF["Canon R5"];
const PLACE = { h: { edge: "left", d: 0.1 }, v: { edge: "bottom", d: 0.05 }, of: "parent" };
const ANCHOR = { u: 0.5, v: 0.5 };
const BLOBS = { get: (key) => `data:${key}` };

const camera = (patch) => createTextLayer({
  id: "camera", text: "as typed", bind: { content: "{camera_model}", from: "driver", resolved: "as typed" }, fontFamily: "Inter", fontSize: 48, place: PLACE, ...patch,
});
const logo = (patch) => createImageLayer({
  id: "logo", source: { kind: "brand-logo", logoRef: { variant: "wordmark", kind: null, strict: false }, bind: "driver" },
  pixels: { kind: "file", path: "/stored.png" }, natural: { w: 480, h: 400 }, height: 0.08, place: PLACE, ...patch,
});
const docOf = (nodes, { children = [], ...more } = {}) => (
  photoDoc({ s1: S1, photo: { children }, artboard: { children: nodes, ...more }, size: { pad: { bottom: 0.3 } } })
);

// `node` of the document as a layer of a template.
function layerOf(doc, node, { exif = CANON, colors, env = envOf(exif) } = {}) {
  const layout = { ...resolveArtboard(doc, env), ...(colors && { colors }) };
  return { layout, layer: layerOfNode(node, makeFrames(photoOf(doc).geometry, { s1: S1 }), layout, BLOBS) };
}

describe("a thing that is laid out", () => {
  // On the photo as an element of a template can be.
  it.each([["on the artboard", {}], ["on the photo", { place: undefined, anchor: ANCHOR }]])("has the words of this photo: %s", (_where, at) => {
    const node = camera(at);
    const doc = at.anchor ? docOf([], { children: [node] }) : docOf([node]);
    expect(layerOf(doc, node).layer).toMatchObject({ type: "text", text: "Canon EOS R5", tokenSource: { content: "{camera_model}" } });
    // And its own while the photo's are not known.
    expect(layerOf(doc, node, { env: { ...envOf(CANON), exif: undefined } }).layer.text).toBe("as typed");
  });

  it("has the logo of this photo's camera, as high as it then is", () => {
    const { layer, layout } = layerOf(docOf([logo()]), logo());
    const { src, natural, height } = layout.logos.logo;
    expect(src).toMatch(/^data:logo,canon:/);
    expect(natural.w / natural.h).not.toBeCloseTo(1.2, 1);
    expect(layer).toMatchObject({ type: "sticker", stickerPath: src, naturalWidth: natural.w, naturalHeight: natural.h, logoRef: { variant: "wordmark" } });
    // A scale is of the photo's width, which is 1.5 R here.
    expect(layer.scale).toBeCloseTo((height * (natural.w / natural.h)) / 1.5, 12);
  });

  it("has the logo it is stored with until that one is loaded", () => {
    const { layer } = layerOf(docOf([logo()]), logo(), { env: { ...envOf(CANON), logoImage: () => null } });
    expect(layer).toMatchObject({ stickerPath: "/stored.png", naturalWidth: 480, naturalHeight: 400 });
    expect(layer.scale).toBeCloseTo((0.08 * 1.2) / 1.5, 12);
  });

  it("has the colours the layout shows it with, and a picture's `src` before any other", () => {
    const [words, wash] = [camera({ fillColor: "#111111" }), newWash({ mode: "solid", color: "#000000" }, { id: "wash" })];
    const doc = docOf([words, logo()], { children: [wash] });
    const colors = { camera: { fillColor: "#eeeeee" }, logo: { src: "data:light" }, wash: { color: "#222222" } };
    expect(layerOf(doc, words, { colors }).layer.fillColor).toBe("#eeeeee");
    expect(layerOf(doc, wash, { colors }).layer).toMatchObject({ type: "overlay", color: "#222222" });
    const { layer, layout } = layerOf(doc, logo(), { colors });
    expect(layer).toMatchObject({ stickerPath: "data:light", naturalWidth: layout.logos.logo.natural.w });
    expect(layer).not.toHaveProperty("src");
    expect(layerOf(doc, words).layer.fillColor).toBe("#111111");
  });
});

// What is in a template that is on the user's disk by now, word for word.
describe("in the words a template is stored in", () => {
  const FILL = { mode: "solid", color: "#203080" };
  const HOW = { rawPath: "/jobs/page.png", text: "by hand", prompt: "in ink", styleId: null, refImagePath: "/look.jpg", provider: "gemini", model: "m", fill: FILL };
  const natural = { w: 300, h: 100 };

  it.each([
    ["words of one's own", newText({ text: "by me" }, { id: "n" }), { type: "text", text: "by me" }],
    ["words that have a name", newText({ text: "by me", name: "Author" }, { id: "n" }), { type: "text", text: "by me", sourceLabel: "Author" }],
    ["a sticker", newPicture({ source: { kind: "library", id: "cat", path: "/stickers/cat.png" }, natural, name: "Cat" }, {}, { id: "n" }), {
      type: "sticker", sourceLabel: "Cat", stickerPath: "/stickers/cat.png", naturalWidth: 300, naturalHeight: 100,
    }],
    ["a picture whose size is not known", newPicture({ source: { kind: "file", path: "/a.png" } }, {}, { id: "n" }), { type: "sticker", stickerPath: "/a.png", naturalWidth: 0, naturalHeight: 0 }],
    ["a logo of one's own", newPicture({ ...logoPicture({ source: "personal", id: "me", color: "#ffffff" }), pixels: { kind: "blob", sha1: "me" }, natural }, {}, { id: "n" }), {
      type: "sticker", stickerPath: "data:me", logoRef: { source: "personal", id: "me", color: "#ffffff" },
    }],
    ["handwriting", newPicture(inkFields({ dataUrl: "data:ink", natural, handwriting: HOW }, { put: () => "ink" }), {}, { id: "n" }), {
      type: "sticker", stickerPath: "data:ink", handwriting: HOW,
    }],
  ])("%s", (_what, node, said) => {
    const placed = placedAt(node, { x: 0.4, y: 1.2 }, { w: 1.5, h: 1.3 }, { width: 0.3, measure });
    const { layer } = layerOf(docOf([placed]), placed);
    expect(layer).toMatchObject({ id: "n", zPosition: 1, ...said });
    for (const own of ["name", "source", "pixels", "natural", "tint", "matte", "generation", "bind", "place", "visible", "locked", "blend"]) expect(layer).not.toHaveProperty(own);
  });

  const GRADIENT = { from: "#111111", to: "#eeeeee", angle: 90 };
  it.each([
    ["none", null, null],
    ["a colour, with a gradient and a blur it does not use", { mode: "solid", color: "#000000", gradient: GRADIENT, blur: 40 }],
    ["a gradient, with a colour it does not use", { mode: "gradient", color: "#123456", gradient: GRADIENT }],
    ["the photo's colours", { mode: "palette", angle: 90 }],
    ["the photo blurred", { mode: "blur", blur: 62 }],
  ])("the background: %s", (_what, bg) => {
    const doc = docOf([], { fill: fillOfBg(bg) });
    expect(templateLayersOf(doc, { s1: S1, layout: resolveArtboard(doc, envOf(CANON)), blobs: BLOBS }).canvas.bg).toEqual(bg);
  });
});

it("a template has nothing of its own that is not shown on this photo", () => {
  const framed = applyTemplate(blankDoc({ s1: S1 }), componentFromBuiltin({ id: "bar-id" }), { exif: CANON });
  const idsIn = (doc) => templateLayersOf(doc, { s1: S1, layout: resolveArtboard(doc, envOf(CANON)), blobs: BLOBS }).layers.map(({ id }) => id);
  expect(idsIn(framed)).toContain("frame/model");
  expect(idsIn(setShown(framed, ["frame/model"], false))).toEqual(idsIn(framed).filter((id) => id !== "frame/model"));
});

it("a template can have nothing of another photo on the artboard, nor of a wash by itself there", () => {
  const read = (node) => {
    const doc = docOf([]);
    const layout = resolveArtboard(doc, envOf(CANON));
    const [board] = doc.artboards;
    return templateLayersOf({ ...doc, artboards: [{ ...board, children: [...board.children, node] }] }, { s1: S1, layout, blobs: BLOBS });
  };
  for (const odd of [{ type: "shape", shape: "wash" }, { type: "image", source: { kind: "source", sid: "s1" }, place: {} }]) {
    const node = { id: "x", visible: true, ...odd };
    for (const own of [node, { id: "x", visible: true, type: "group", children: [{ ...node, id: "y" }] }]) {
      expect(() => read(own), own.type).toThrow(/^A template can have nothing like [xy]$/);
    }
  }
});
