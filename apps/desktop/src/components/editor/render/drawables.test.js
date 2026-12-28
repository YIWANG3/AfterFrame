// What the plan draws over the photo (drawables.js), projected straight from the document,
// is each node there is, said by the turned photo as a template's layer is
// (doc/templateLayers.js layerOfNode), where the save before the plan put such a layer
// (saveImage.js's mapLayer): over the save's whole corpus, its fields and sizes to the last
// digits a sum of floats can differ in, its place by what the plan rounds the photo's box by.
// doc/projectLayers.test.js proves the same of one attached layer and its numbers alone; the
// numbers as they come out in a save's calls, to the last digit, saveDocument.calls.test.js.

import { describe, expect, it } from "vitest";
import { DEFAULT_GEOMETRY } from "../../../../shared/editDocument.mjs";
import { affine, constrainCrop, geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { FRAME_ID } from "../../../../shared/editRecipe.mjs";
import { createBlobStore } from "../doc/blobStore";
import { createBoardLayout } from "../doc/boardLayout";
import { isOffBoard } from "../doc/boardLayers";
import { boardOf, patchBoard, photoOf } from "../doc/commands";
import { anchoredAt, newText } from "../doc/newNodes";
import { photoDoc } from "../doc/photoDoc";
import { seenLeaves } from "../doc/seenNodes";
import { layerOfNode } from "../doc/templateLayers";
import { scaledSizes } from "../layerSizeFields";
import { drawablesOf, drawnNode } from "./drawables";
import { readEditedSrc } from "./editedPicture";
import { imageOf, planDocument } from "./renderPlan";
import { crowded, inGroups } from "./testing/groupedDocs";
import { drawnOfLayer } from "./testing/drawn";
import { differences } from "./testing/nearly";
import { corpusEnv, corpusGroups } from "./testing/saveCorpus";

const GROUPS = corpusGroups();

const inputsOf = ({ s1, blobs, exif }) => ({ s1, blobs, env: () => corpusEnv(exif) });
const layoutOf = (doc, entry) => createBoardLayout(inputsOf(entry)).layoutOf(doc);

/** saveImage.js's mapLayer, on the output the plan has: a photo pixel (X, Y) of the turned
 *  photo lands at the photo's box plus its distance from the cut's corner, and sizes go by
 *  the output's width. */
function mapLayerOf(plan) {
  const image = imageOf(plan);
  const { cut, edit: { quarterTurns } } = image.source;
  const fullW = quarterTurns % 2 ? image.s1.h : image.s1.w;
  const fullH = quarterTurns % 2 ? image.s1.w : image.s1.h;
  const { w: compW, h: compH } = plan.size;
  const { x, y, w, h } = image.place;
  const outScale = image.k;
  return (layer) => {
    if (layer.type === "overlay") return { ...layer, overlayRect: { x: x / compW, y: y / compH, width: w / compW, height: h / compH } };
    const k = (fullW * outScale) / compW;
    return {
      ...layer,
      x: (x + (layer.x * fullW - cut.x) * outScale) / compW,
      y: (y + (layer.y * fullH - cut.y) * outScale) / compH,
      ...scaledSizes(layer, k),
    };
  };
}

function drawnBoth(entry) {
  const layout = layoutOf(entry.doc, entry);
  const frames = makeFrames(photoOf(entry.doc).geometry, { s1: entry.s1 });
  const sources = { [photoOf(entry.doc).source.sid]: { ...entry.s1, downsampled: false } };
  const plan = planDocument(entry.doc, layout, { kind: "export" }, { sources });
  // Without what the user moved wholly off the artboard, which is not drawn (R2's question
  // 8). A template's element is the template's, wherever it is.
  const isAway = ({ id }) => isOffBoard(layout, id) && !id.startsWith(`${FRAME_ID}/`);
  return {
    plan,
    planned: drawablesOf(plan, { layout, blobs: entry.blobs }).map(({ layer }) => layer),
    // (None in a template is behind the subject.)
    today: seenLeaves(entry.doc, layout).filter((node) => !isAway(node)).map((node) => drawnOfLayer({
      ...mapLayerOf(plan)(layerOfNode(node, frames, layout, entry.blobs)), ...(node.occlusion ? { zPosition: node.occlusion.z } : null),
    })),
  };
}
const withoutPlace = ({ x: _x, y: _y, rect: _rect, ...layer }) => layer;

describe("what the plan draws over the photo", () => {
  for (const [group, make] of Object.entries(GROUPS)) {
    it(`is everything there is, field for field, sized by the output's width, to 1e-9: ${group}`, () => {
      const wrong = make().flatMap((entry) => {
        const { planned, today } = drawnBoth(entry);
        return differences(planned.map(withoutPlace), today.map(withoutPlace), { at: entry.name });
      });
      expect(wrong).toEqual([]);
    });
  }

  // The plan's photo is on whole pixels, cut where the main process cuts (renderPlan.js,
  // latticeOf), and a layer goes with the photo's own pixels. mapLayer knows only the cut's
  // corner and one scale, so the two are apart by what the photo's box is rounded by, as many
  // times that as the layer is photos away from the corner: that to the digit, and within a
  // pixel of it where a straightened photo is turned about sharp's point.
  for (const [group, make] of Object.entries(GROUPS)) {
    it(`goes, by the plan's own whole pixels, with the photo's box from where mapLayer puts it on that file: ${group}`, () => {
      const far = make().flatMap((entry) => {
        const { plan, planned, today } = drawnBoth(entry);
        const { w, h } = plan.size;
        const { place, k, geometry, source: { cut } } = imageOf(plan);
        const withBox = (at, corner, side, of) => ((at - corner) / (k * of)) * (side - k * of);
        return planned.flatMap((layer, i) => {
          const was = today[i];
          const off = layer.type === "shape"
            ? Math.max(...["x", "y", "width", "height"].map((key) => Math.abs(layer.rect[key] - was.rect[key]) * (key === "x" || key === "width" ? w : h)))
            : Math.hypot(
              (layer.x - was.x) * w - withBox(was.x * w, place.x, place.w, cut.width),
              (layer.y - was.y) * h - withBox(was.y * h, place.y, place.h, cut.height),
            );
          return off <= (geometry.angle ? 1 : 1e-6) ? [] : [`${entry.name} #${i}: ${off.toFixed(3)} px`];
        });
      });
      expect(far).toEqual([]);
    });
  }

  // A straightened photo drawn at a scale (a camera's file, an export in px) is turned one way
  // and back the other, but for the last digits: a text on it is not turned by those, which
  // would keep it off the whole pixels (layerRaster.finishLayer), a little soft.
  it("is not turned by the last digits of a straightened photo's own turn", () => {
    const s1 = { w: 4000, h: 3000 };
    const children = [anchoredAt(newText({ text: "t", fontSize: 90 }, { id: "t" }), { u: 0.45, v: 0.4 })];
    const turned = [];
    for (let tenth = -150; tenth <= 150; tenth += 7) {
      const blobs = createBlobStore();
      const geometry = constrainCrop(geometryFromLegacy({ freeAngle: tenth / 10, normalizedCrop: { x: 0.2, y: 0.2, width: 0.5, height: 0.5 } }), s1);
      const doc = photoDoc({ s1, photo: { geometry, children } });
      const layouts = createBoardLayout({ s1, blobs, env: () => corpusEnv() });
      const layout = layouts.layoutOf(doc);
      const board = boardOf(doc);
      const small = patchBoard(doc, { export: { ...board.export, scale: { mode: "long-edge", px: 903 } } });
      const plan = planDocument(small, layouts.layoutOf(small), { kind: "export" }, { sources: { [photoOf(small).source.sid]: s1 } });
      expect(Math.max(plan.size.w, plan.size.h)).toBe(903);
      for (const { layer } of drawablesOf(plan, { layout, blobs })) if (layer.rotation !== 0) turned.push([tenth / 10, layer.rotation]);
    }
    expect(turned).toEqual([]);
  });

  it("has every kind of layer in it", () => {
    const types = new Set(Object.values(GROUPS).flatMap((make) => make()).flatMap((entry) => drawnBoth(entry).planned.map(({ type }) => type)));
    expect([...types].sort()).toEqual(["image", "shape", "text"]);
  });

  it("has the groups each thing is in as the plan has them, and no such key where it is in none", () => {
    const entry = Object.values(GROUPS).flatMap((make) => make()).find(({ name }) => name === "layers/margin-text");
    const drawn = (doc) => drawablesOf(
      planDocument(doc, layoutOf(doc, entry), { kind: "export" }, { sources: { [photoOf(doc).source.sid]: entry.s1 } }), { blobs: entry.blobs },
    );
    const plain = drawn(crowded(entry.doc));
    expect(plain.flatMap((item) => Object.keys(item))).toEqual(plain.flatMap(() => ["id", "layer"]));
    const grouped = drawn(inGroups(crowded(entry.doc), { onPhoto: 80, inner: 50 }));
    expect(grouped.map(({ id, layer }) => ({ id, layer }))).toEqual(plain);
    const [onPhoto, inner] = [{ id: "on-photo", opacity: 80 }, { id: "inner", opacity: 50 }];
    expect(Object.fromEntries(grouped.map(({ id, within }) => [id, within]))).toMatchObject({ p1: [onPhoto], p2: [onPhoto, inner], p3: [onPhoto, inner] });
    expect(grouped.filter((item) => "within" in item)).toHaveLength(4);
  });
});

describe("a picture that is edited", () => {
  const frames = { s1: { w: 400, h: 200 }, s2: { w: 400, h: 200 }, s3: { w: 400, h: 200 } };
  const on = { frames, toTarget: affine.identity(), target: { w: 400, h: 200 }, layout: { boxes: { n: { matrix: affine.scale(80, 60) } }, photo: { box: { x: 0, y: 0 } } }, k: 1 };
  const node = { id: "n", type: "image", src: "/n.png", natural: { w: 900, h: 300 }, place: {}, rotation: 0 };
  const geometry = { ...DEFAULT_GEOMETRY, crop: { cx: 0.6, cy: 0.45, w: 0.4, h: 0.5 } };

  it("is asked for with its edits, and is as large as its crop leaves it", () => {
    const drawn = drawnNode({ ...node, geometry, style: { radius: 20 } }, on);
    expect(readEditedSrc(drawn.src)).toMatchObject({ base: "/n.png", look: { geometry: { crop: geometry.crop }, lut: null, radius: 20 } });
    expect(drawn.natural).toEqual({ w: 360, h: 150 });
    // What it is asked for by says it all.
    expect(["geometry", "style", "adjustments"].filter((field) => field in drawn)).toEqual([]);
  });

  it("is as any other where nothing is left of them", () => {
    const plain = drawnNode(node, on);
    expect(plain).toMatchObject({ src: "/n.png", natural: node.natural });
    expect(drawnNode({ ...node, geometry: DEFAULT_GEOMETRY, style: { radius: 0 }, adjustments: [] }, on)).toEqual(plain);
  });
});

describe("a node on the artboard, projected", () => {
  it("is at the centre of its box, as big as the box is wide, and turned with the target", () => {
    const frames = { s1: { w: 400, h: 200 }, s2: { w: 400, h: 200 }, s3: { w: 400, h: 200 } };
    const layout = { photo: { box: { x: 0.5, y: 0.25 } }, boxes: { n: { matrix: [0.5, 0, 1, 0, 0.25, 2, 0, 0, 1] } } };
    const node = { id: "n", type: "image", src: "/n.png", place: {}, rotation: 10, shadowX: 2, scale: 99 };
    // The target is the content, twice as big and a quarter turn round.
    const toTarget = [0, -2, 400, 2, 0, 0, 0, 0, 1];
    const target = { w: 400, h: 800 };
    const placed = drawnNode(node, { frames, toTarget, target, layout, turn: 90, k: 2 });
    // Its centre is at (1.25, 2.125) of the artboard: (150, 375) of the content.
    expect(placed.x * target.w).toBeCloseTo(400 - 2 * 375, 9);
    expect(placed.y * target.h).toBeCloseTo(2 * 150, 9);
    expect(placed.rotation).toBeCloseTo(100, 9);
    expect(placed.scale).toBeCloseTo((0.5 * 200 * 2) / 400, 9);
    expect(placed.shadowX).toBeCloseTo((2 * 200 * 2) / 400, 9);
  });
});
