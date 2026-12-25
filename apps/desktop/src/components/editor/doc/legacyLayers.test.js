// A node's layer where the document is laid out: what the node is shown with on this
// photo is in the layout, and not in the document.

import { describe, expect, it } from "vitest";
import { createImageLayer, createShapeLayer, createTextLayer } from "../../../../shared/editDocument.mjs";
import { affine, geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { createDefaultLayer, createStickerLayer } from "../textState";
import { createBlobStore } from "./blobStore";
import { resolveArtboard } from "./layout";
import { legacyFromDoc } from "./legacy";
import { attachedFromLegacy, boardOf, legacyFromNode, placedAt, placedFromLegacy } from "./legacyLayers";
import * as made from "./newNodes";
import { scaledNodeSizes } from "./nodeSizes";
import { PHOTO_ID, photoDoc } from "./photoDoc";
import { inkFields, logoPicture, pictureRef } from "./pictures";
import { EXIF, envOf, measure } from "./testing/todaysFrame";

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

// What the artboard's panel puts on it: made there, of its lengths already.
describe("placedAt", () => {
  const env = envOf(CANON);
  const { size } = resolveArtboard(docOf([]), env); // 1.5 × 1.3 R
  const laidOut = (node) => resolveArtboard(docOf([node]), env).boxes[node.id];
  const centreOf = (node) => affine.apply(laidOut(node).matrix, [0.5, 0.5]);

  it.each([
    ["near the right and the bottom", { x: 1.3, y: 1.2 }, { h: "right", v: "bottom" }],
    ["near the left and the top", { x: 0.2, y: 0.1 }, { h: "left", v: "top" }],
  ])("is a text whose centre is where it is put, %s, pinned to the edges it is nearest", (_where, centre, edges) => {
    const node = placedAt(createDefaultLayer({ id: "mine", text: "f/8", fontSize: 40, fromPreset: true }), centre, size, { measure });
    expect(node).toMatchObject({ type: "text", id: "mine", text: "f/8", fontSize: 40, place: { h: { edge: edges.h }, v: { edge: edges.v } } });
    const [x, y] = centreOf(node);
    expect([x, y].map((n) => n.toFixed(9))).toEqual([centre.x, centre.y].map((n) => n.toFixed(9)));
  });

  it("is a picture as wide as its `scale` in R, its pixels in the store", () => {
    const blobs = createBlobStore();
    const sticker = createStickerLayer({ stickerPath: "data:image/png;base64,AA", naturalWidth: 300, naturalHeight: 100 }, { id: "logo", scale: 0.2, logoRef: { source: "personal", id: "me", color: "#ffffff" } });
    const node = placedAt(sticker, { x: 1.2, y: 1.2 }, size, { measure, blobs });
    expect(node).toMatchObject({ type: "image", source: { kind: "personal-logo", key: "me" }, tint: { color: "#ffffff" }, pixels: { kind: "blob" } });
    expect(blobs.get(node.pixels.sha1)).toBe("data:image/png;base64,AA");
    const { x, y, w, h } = affine.bbox(laidOut(node).quad);
    expect([x + w / 2, y + h / 2, w, h].map((n) => n.toFixed(9))).toEqual([1.2, 1.2, 0.2, 0.2 / 3].map((n) => n.toFixed(9)));
  });

  // A library sticker's entry says 900 × 300 and its file, outline and all, is 924 × 324:
  // the layout lays it out in the file's shape, and it is put down that shape, as wide as
  // it was put down.
  describe("a sticker whose picture is of another shape than it says", () => {
    const decoded = { w: 924, h: 324 };
    const sticker = createStickerLayer({ stickerPath: "/library/cat.png", naturalWidth: 900, naturalHeight: 300 }, { id: "cat", scale: 0.05 });
    const shown = { ...env, pictureSize: (source) => (source.path === "/library/cat.png" ? decoded : null) };
    const widthOf = (node) => affine.bbox(resolveArtboard(docOf([node]), shown).boxes[node.id].quad).w;

    it("is as wide as it was put down, in the picture's shape", () => {
      const node = placedAt(sticker, { x: 0.5, y: 1.2 }, size, { measure, pictureSize: shown.pictureSize });
      expect(node.height).toBeCloseTo((0.05 * 324) / 924, 12);
      expect(widthOf(node)).toBeCloseTo(0.05, 12);
    });

    it("without the picture's size, is the shape it says, as it was", () => {
      const node = placedAt(sticker, { x: 0.5, y: 1.2 }, size, { measure });
      expect(node.height).toBeCloseTo(0.05 / 3, 12);
      expect(widthOf(node)).toBeCloseTo((0.05 / 3) * (924 / 324), 12);
    });

    it("a logo is the logo's shape", () => {
      const asked = [];
      const logoOf = createStickerLayer({ stickerPath: "/logo.png", naturalWidth: 300, naturalHeight: 100 }, { id: "logo", scale: 0.2, logoRef: { source: "personal", id: "me", color: null } });
      const node = placedAt(logoOf, { x: 1.2, y: 1.2 }, size, { measure, pictureSize: (source) => asked.push(source) && decoded });
      expect([node.height, asked]).toEqual([expect.closeTo(0.2 / 3, 12), []]);
    });

    // Its picture's source is the file it was generated as (rawPath, 1024 × 1024 here), not
    // the cropped ink it is drawn of (600 × 180), which its `natural` is the size of: 0.2
    // wide, it is 0.2 × 180 / 600 = 0.06 high.
    it("handwriting is as wide as it was put down, in the shape of its ink", () => {
      const raw = { w: 1024, h: 1024 };
      const pictureSize = (source) => (source?.path === "/gen/raw.png" ? raw : null);
      const shownHw = { ...env, pictureSize };
      const ink = createStickerLayer({ stickerPath: "data:image/png;base64,AAAA", naturalWidth: 600, naturalHeight: 180 }, {
        id: "hw", scale: 0.2, handwriting: { rawPath: "/gen/raw.png", text: "hi", fill: { mode: "solid", color: "#000000" } },
      });
      const node = placedAt(ink, { x: 0.75, y: 1.2 }, size, { measure, blobs: createBlobStore(), pictureSize });
      expect(node.source).toEqual({ kind: "file", path: "/gen/raw.png" });
      expect(node.natural).toEqual({ w: 600, h: 180 });
      expect(node.height).toBeCloseTo(0.06, 12);
      expect(affine.bbox(resolveArtboard(docOf([node]), shownHw).boxes[node.id].quad).w).toBeCloseTo(0.2, 12);
    });

    // Issue 615's M3: put down before that file is decoded (or with nothing else on the
    // artboard, when nothing says the size of any picture), and decoded after.
    it("handwriting is one box whether or not the file it was generated as is decoded, whenever it was put down", () => {
      const ink = createStickerLayer({ stickerPath: "data:image/png;base64,AAAA", naturalWidth: 600, naturalHeight: 600 }, {
        id: "hw", scale: 0.08, handwriting: { rawPath: "/gen/raw.png", text: "爱", fill: { mode: "solid", color: "#000000" } },
      });
      const sizes = { none: undefined, "not yet": () => null, decoded: () => ({ w: 1536, h: 512 }) };
      const nodes = Object.values(sizes).map((pictureSize) => placedAt(ink, { x: 0.75, y: 1.2 }, size, { measure, blobs: createBlobStore(), pictureSize }));
      for (const node of nodes) {
        expect(node).toEqual({ ...nodes[0], pixels: node.pixels });
        const boxes = Object.values(sizes).map((pictureSize) => resolveArtboard(docOf([node]), { ...env, pictureSize }).boxes.hw);
        expect(boxes[1]).toEqual(boxes[0]);
        expect(boxes[2]).toEqual(boxes[0]);
        const { w, h } = affine.bbox(boxes[0].quad);
        expect([w, h]).toEqual([expect.closeTo(0.08, 12), expect.closeTo(0.08, 12)]);
      }
    });
  });
});

// The nodes newNodes.js makes, against those these made of a new layer: the same to the last
// bit, their fields in the same order (a recipe is compared by its text).
describe("the makers of newNodes.js give what a layer gave", () => {
  const LOOK = { fontSize: 220, strokeWidth: 2.5, shadowX: -3, glowBlur: 31, rotation: 12, opacity: 70 };
  const HOW = { rawPath: "/gen/raw.png", text: "东京", prompt: "", styleId: "brush", refImagePath: null, provider: "gemini", model: "m", fill: { mode: "solid", color: "#203080" } };
  const MINE = { source: "personal", id: "me", color: "#ffffff" };
  const picture = (stickerPath, more) => createStickerLayer({ stickerPath, naturalWidth: 900, naturalHeight: 600, sourceLabel: "猫" }, { ...LOOK, ...more });
  const drawn = (more) => ({ natural: { w: 900, h: 600 }, name: "猫", ...more });
  // What a layer of each kind says, and the maker's node of the same.
  const KINDS = {
    "a text": [() => createDefaultLayer({ ...LOOK, id: "n", text: "a b" }), () => made.newText({ ...LOOK, text: "a b" }, { id: "n" })],
    "a new one's look": [() => createDefaultLayer({ id: "n" }), () => made.newText({ text: "New Text" }, { id: "n" })],
    "words of the photo's": [
      () => createDefaultLayer({ ...LOOK, id: "n", text: "R5", tokenSource: { content: "{camera_model}", secondary: true }, strokeMode: "outside" }),
      () => made.newText({ ...LOOK, text: "R5", bind: { content: "{camera_model}", secondary: true }, strokeMode: "outside" }, { id: "n" }),
    ],
    "a picture": [() => picture("/cat.png", { id: "n", scale: 0.18 }), (blobs) => made.newPicture(drawn({ source: pictureRef("/cat.png", blobs) }), { ...LOOK, scale: 0.18 }, { id: "n" })],
    "handwriting": [
      () => picture("data:ink", { id: "n", handwriting: HOW }),
      (blobs) => made.newPicture({ ...inkFields({ dataUrl: "data:ink", natural: { w: 900, h: 600 }, handwriting: HOW }, blobs), name: "猫" }, LOOK, { id: "n" }),
    ],
    "a logo": [
      () => picture("data:mine", { id: "n", logoRef: MINE }),
      (blobs) => made.newPicture(drawn({ ...logoPicture(MINE), pixels: pictureRef("data:mine", blobs) }), LOOK, { id: "n" }),
    ],
  };
  // Turned, mirrored, cut, straightened, in a photo that is wide and one that is high.
  const VIEWS = [{ w: 6048, h: 4024 }, { w: 3000, h: 4000 }].flatMap((s1) => [
    {}, { quarterTurns: 1 }, { quarterTurns: 3, flipX: true }, { quarterTurns: 2, flipY: true }, { crop: { x: 0.13, y: 0.21, width: 0.61, height: 0.47 } },
    { freeAngle: 7.3, crop: { x: 0.2, y: 0.22, width: 0.5, height: 0.5 } }, { quarterTurns: 1, flipX: true, freeAngle: -12.5, crop: { x: 0.24, y: 0.3, width: 0.41, height: 0.43 } },
  ].map(({ crop = null, ...turned }) => makeFrames(geometryFromLegacy({ ...turned, normalizedCrop: crop }), { s1 })));
  const PLACES = [{ x: 0.5, y: 0.5 }, { x: 0.31, y: 0.62 }, { x: 0.07, y: 1.13 }];
  const same = (node, was, at) => expect(JSON.stringify(node), at).toBe(JSON.stringify(was));

  it.each(Object.entries(KINDS))("on the photo: %s", (_name, [layerOf, nodeOf]) => {
    const blobs = createBlobStore();
    for (const frames of VIEWS) {
      for (const at of PLACES) {
        const node = made.attachedAt(nodeOf(blobs), at, frames);
        same(node, attachedFromLegacy({ ...layerOf(), ...at }, frames, { blobs }), JSON.stringify([frames.angle, frames.orient, at]));
      }
    }
  });

  it("on the photo, behind the subject as far", () => {
    const blobs = createBlobStore();
    const occlusion = { mask: "depth", invert: false, z: 0.4 };
    for (const [layerOf, nodeOf] of Object.values(KINDS)) {
      same(made.attachedAt({ ...nodeOf(blobs), occlusion }, PLACES[1], VIEWS[1]), attachedFromLegacy({ ...layerOf(), ...PLACES[1], zPosition: 0.4 }, VIEWS[1], { blobs }));
    }
  });

  it.each(Object.entries(KINDS))("on the artboard, its sizes in R: %s", (_name, [layerOf, nodeOf]) => {
    const blobs = createBlobStore();
    for (const pictureSize of [undefined, () => ({ w: 924, h: 324 }), () => null]) {
      for (const [centre, board] of [[{ x: 0.2, y: 0.1 }, { w: 1.5, h: 1.3 }], [{ x: 0.75, y: 1.21 }, { w: 1.5, h: 1.3 }], [{ x: 1.31, y: 0.66 }, { w: 1.37, h: 1.09 }]]) {
        const { scale = 0.4 } = layerOf();
        same(made.placedAt(nodeOf(blobs), centre, board, { width: scale, measure, pictureSize }), placedAt(layerOf(), centre, board, { measure, blobs, pictureSize }));
      }
    }
  });

  it.each(Object.entries(KINDS))("around the photo, over crop, margins, turn, mirror and angle: %s", (_name, [layerOf, nodeOf]) => {
    const blobs = createBlobStore();
    for (const frames of VIEWS) {
      const { s2, s3 } = frames;
      const short = Math.min(s3.w, s3.h);
      for (const [left, top, right, bottom] of [[0.05, 0.05, 0.05, 0.18], [0.31, 0, 0.07, 0.6]]) {
        const layout = { size: { w: s3.w / short + left + right, h: s3.h / short + top + bottom }, photo: { box: { x: left, y: top } } };
        for (const at of PLACES) {
          const node = nodeOf(blobs);
          const sized = { ...node, ...scaledNodeSizes(node, s2.w / short) };
          const [x, y] = made.contentPoint(at, frames);
          same(
            made.placedAt(sized, { x: left + x / short, y: top + y / short }, layout.size, { width: sized.scale, measure }),
            placedFromLegacy({ ...layerOf(), ...at }, frames, boardOf(layout), { measure, blobs }),
          );
        }
      }
    }
  });
});
