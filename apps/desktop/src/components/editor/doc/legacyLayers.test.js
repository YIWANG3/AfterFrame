// A node's layer where the document is laid out: what the node is shown with on this
// photo is in the layout, and not in the document.

import { describe, expect, it } from "vitest";
import { createImageLayer, createShapeLayer, createTextLayer } from "../../../../shared/editDocument.mjs";
import { makeFrames } from "../../../../shared/editGeometry.mjs";
import { resolveArtboard } from "./layout";
import { legacyFromDoc } from "./legacy";
import { legacyFromNode } from "./legacyLayers";
import { PHOTO_ID, photoDoc } from "./photoDoc";
import { EXIF, envOf } from "./testing/todaysFrame";

const S1 = { w: 3000, h: 2000 };
const CANON = EXIF["Canon R5"];
const PLACE = { h: { edge: "left", d: 0.1 }, v: { edge: "bottom", d: 0.05 }, of: "parent" };
const ANCHOR = { u: 0.5, v: 0.5 };

const camera = (patch) => createTextLayer({ id: "camera", text: "as typed", bind: { content: "{camera_model}", from: "driver", resolved: "as typed" }, fontFamily: "Inter", fontSize: 48, place: PLACE, ...patch });
const logo = (patch) => createImageLayer({
  id: "logo", source: { kind: "brand-logo", logoRef: { variant: "wordmark", kind: null, strict: false }, bind: "driver" },
  pixels: { kind: "file", path: "/stored.png" }, natural: { w: 480, h: 400 }, height: 0.08, place: PLACE, ...patch,
});
const wash = createShapeLayer({ id: "wash", shape: "rect", color: "#000000", mode: "solid" });

function docOf(nodes, children = []) {
  return photoDoc({ s1: S1, photo: { children }, artboard: { children: nodes }, size: { pad: { bottom: 0.3 } } });
}

// Each node's layer, by its id.
function layersOf(doc, { exif = CANON, colors, env = envOf(exif) } = {}) {
  const layout = { ...resolveArtboard(doc, env), ...(colors && { colors }) };
  const [board] = doc.artboards;
  const photo = board.children.find(({ id }) => id === PHOTO_ID);
  const frames = makeFrames(photo.geometry, { s1: S1 });
  const nodes = [...board.children.filter((node) => node !== photo), ...photo.children];
  return { layout, layers: Object.fromEntries(nodes.filter(({ id }) => layout.logos[id] !== null).map((node) => [node.id, legacyFromNode(node, frames, layout)])) };
}

describe("the layer of a node that is laid out", () => {
  it.each([["on the artboard", {}], ["on the photo", { place: undefined, anchor: ANCHOR }]])("has the words of this photo: %s", (_where, at) => {
    const doc = at.anchor ? docOf([], [camera(at)]) : docOf([camera(at)]);
    const { layers } = layersOf(doc);
    expect(layers.camera).toMatchObject({ type: "text", text: "Canon EOS R5", tokenSource: { content: "{camera_model}" } });
    // And its own while the photo's are not known.
    expect(layersOf(doc, { env: { ...envOf(CANON), exif: undefined } }).layers.camera.text).toBe("as typed");
  });

  it("has the logo of this photo's camera, as high as it then is", () => {
    const { layers, layout } = layersOf(docOf([logo()]));
    const { src, natural, height } = layout.logos.logo;
    expect(src).toMatch(/^data:logo,canon:/);
    expect(natural.w / natural.h).not.toBeCloseTo(1.2, 1);
    expect(layers.logo).toMatchObject({ type: "sticker", stickerPath: src, naturalWidth: natural.w, naturalHeight: natural.h, logoRef: { variant: "wordmark" } });
    // A scale is of the photo's width, which is 1.5 R here.
    expect(layers.logo.scale).toBeCloseTo((height * (natural.w / natural.h)) / 1.5, 12);
  });

  it("has the logo it is stored with until that one is loaded", () => {
    const { layers } = layersOf(docOf([logo()]), { env: { ...envOf(CANON), logoImage: () => null } });
    expect(layers.logo).toMatchObject({ stickerPath: "/stored.png", naturalWidth: 480, naturalHeight: 400 });
    expect(layers.logo.scale).toBeCloseTo((0.08 * 1.2) / 1.5, 12);
  });

  it("has the colours the layout shows it with, and a picture's `src` before any other", () => {
    const doc = docOf([camera({ fillColor: "#111111" }), logo()], [wash]);
    const { layers, layout } = layersOf(doc, { colors: { camera: { fillColor: "#eeeeee" }, logo: { src: "data:light" }, wash: { color: "#222222" } } });
    expect(layers.camera.fillColor).toBe("#eeeeee");
    expect(layers.wash).toMatchObject({ type: "overlay", color: "#222222" });
    expect(layers.logo).toMatchObject({ stickerPath: "data:light", naturalWidth: layout.logos.logo.natural.w });
    expect(layers.logo).not.toHaveProperty("src");
    expect(layersOf(doc).layers.camera.fillColor).toBe("#111111");
  });
});

describe("the layers of a document", () => {
  it("are without the logo a photo's camera has none of, which stays in the document", () => {
    const doc = docOf([logo(), camera()]);
    const idsOf = (exif) => legacyFromDoc(doc, { s1: S1, layout: resolveArtboard(doc, envOf(exif)) }).layers.map(({ id }) => id);
    expect(idsOf(CANON)).toEqual(["logo", "camera"]);
    expect(idsOf({ make: "Acme Optics" })).toEqual(["camera"]);
    expect(idsOf(CANON)).toEqual(["logo", "camera"]);
  });
});
