// What the plan draws over the photo (drawables.js), projected straight from the document,
// is where the save before it put each layer (saveImage.js's mapLayer, of the editor's v1
// layers): on the whole pixels of that save (testing/legacySave.js, legacyLattice), over
// the save's whole corpus, to the last digits a sum of floats can differ in; on the plan's
// own, within a pixel. doc/projectLayers.test.js proves the same of one attached layer and
// its numbers alone.

import { describe, expect, it } from "vitest";
import { constrainCrop, geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { createBlobStore } from "../doc/blobStore";
import { boardOf, featherOf, patchBoard, photoOf, setGeometry } from "../doc/commands";
import { docFromLegacy } from "../doc/legacy";
import { createTransition } from "../doc/transition";
import { scaledSizes } from "../layerSizeFields";
import { BASE_STATE } from "../state/editorStateModel";
import { createDefaultLayer } from "../textState";
import { drawablesOf, projectPlaced } from "./drawables";
import { imageOf, planDocument } from "./renderPlan";
import { crowded, inGroups } from "./testing/groupedDocs";
import { legacyLattice, legacySavedEdit } from "./testing/legacySave";
import { differences } from "./testing/nearly";
import { corpusEnv, corpusGroups } from "./testing/saveCorpus";

const GROUPS = corpusGroups();

const transitionOf = (entry) => createTransition({ s1: entry.s1, blobs: entry.blobs, env: () => corpusEnv(entry.exif) });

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

// Without what the user moved wholly off the artboard, which today's save drew out of
// sight and the plan does not draw (R2's question 8).
function todaysLayers(entry, transition, layout) {
  const layers = transition.layers(entry.doc);
  const { offBoard } = legacySavedEdit({ state: transition.state(entry.doc), layers, depthFeather: featherOf(entry.doc), layout });
  return layers.filter(({ id }) => !offBoard.includes(id));
}

// The plan on the whole pixels of the save before it: its size, and the photo's box, scale,
// cut and M(S3 → target) on it.
function onLegacyLattice(plan, entry, layout) {
  const image = imageOf(plan);
  const { pad, aspect } = boardOf(entry.doc).size;
  const canvas = { pad: { ...pad }, aspect: aspect && typeof aspect === "object" ? `${aspect.w}:${aspect.h}` : aspect, mockup: layout.camera ?? null };
  const lattice = legacyLattice(makeFrames(image.geometry, { s1: image.s1 }), layout, { normalizedCrop: image.source.edit.normalizedCrop, canvas });
  const moved = { ...image, place: lattice.photo, k: lattice.k, toTarget: lattice.toTarget, source: { ...image.source, cut: lattice.cut } };
  return { ...plan, size: lattice.size, ops: plan.ops.map((op) => (op === image ? moved : op)) };
}

function drawnBoth(entry, { legacy = true } = {}) {
  const transition = transitionOf(entry);
  const layout = transition.layoutOf(entry.doc);
  const sources = { [photoOf(entry.doc).source.sid]: { ...entry.s1, downsampled: false } };
  const planned = planDocument(entry.doc, layout, { kind: "export" }, { sources });
  const plan = legacy ? onLegacyLattice(planned, entry, layout) : planned;
  return {
    plan,
    planned: drawablesOf(plan, { layout, blobs: entry.blobs }).map(({ layer }) => layer),
    today: todaysLayers(entry, transition, layout).map(mapLayerOf(plan)),
  };
}

describe("what the plan draws over the photo", () => {
  for (const [group, make] of Object.entries(GROUPS)) {
    it(`is where the save before drew it, on its whole pixels, to 1e-9: ${group}`, () => {
      const wrong = make().flatMap((entry) => {
        const { planned, today } = drawnBoth(entry);
        return differences(planned, today, { at: entry.name });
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
        const { plan, planned, today } = drawnBoth(entry, { legacy: false });
        const { w, h } = plan.size;
        const { place, k, geometry, source: { cut } } = imageOf(plan);
        const withBox = (at, corner, side, of) => ((at - corner) / (k * of)) * (side - k * of);
        return planned.flatMap((layer, i) => {
          const was = today[i];
          const off = layer.type === "overlay"
            ? Math.max(...["x", "y", "width", "height"].map((key) => Math.abs(layer.overlayRect[key] - was.overlayRect[key]) * (key === "x" || key === "width" ? w : h)))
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
    const layers = [createDefaultLayer({ id: "t", text: "t", x: 0.45, y: 0.4, fontSize: 90 })];
    const turned = [];
    for (let tenth = -150; tenth <= 150; tenth += 7) {
      const blobs = createBlobStore();
      const geometry = constrainCrop(geometryFromLegacy({ freeAngle: tenth / 10, normalizedCrop: { x: 0.2, y: 0.2, width: 0.5, height: 0.5 } }), s1);
      const doc = setGeometry(docFromLegacy({ editorState: BASE_STATE, layers }, { s1, blobs, env: corpusEnv() }), geometry);
      const transition = createTransition({ s1, blobs, env: () => corpusEnv() });
      const layout = transition.layoutOf(doc);
      const board = boardOf(doc);
      const small = patchBoard(doc, { export: { ...board.export, scale: { mode: "long-edge", px: 903 } } });
      const plan = planDocument(small, transition.layoutOf(small), { kind: "export" }, { sources: { [photoOf(small).source.sid]: s1 } });
      expect(Math.max(plan.size.w, plan.size.h)).toBe(903);
      for (const { layer } of drawablesOf(plan, { layout, blobs })) if (layer.rotation !== 0) turned.push([tenth / 10, layer.rotation]);
    }
    expect(turned).toEqual([]);
  });

  it("has every kind of layer in it", () => {
    const types = new Set(Object.values(GROUPS).flatMap((make) => make()).flatMap((entry) => drawnBoth(entry).planned.map(({ type }) => type)));
    expect([...types].sort()).toEqual(["overlay", "sticker", "text"]);
  });

  it("has the groups each thing is in as the plan has them, and no such key where it is in none", () => {
    const entry = Object.values(GROUPS).flatMap((make) => make()).find(({ name }) => name === "layers/margin-text");
    const drawn = (doc) => drawablesOf(
      planDocument(doc, transitionOf(entry).layoutOf(doc), { kind: "export" }, { sources: { [photoOf(doc).source.sid]: entry.s1 } }), { blobs: entry.blobs },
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

describe("a node on the artboard, projected", () => {
  it("is at the centre of its box, as big as the box is wide, and turned with the target", () => {
    const frames = { s3: { w: 400, h: 200 } };
    const layout = { photo: { box: { x: 0.5, y: 0.25 } }, boxes: { n: { matrix: [0.5, 0, 1, 0, 0.25, 2, 0, 0, 1] } } };
    const node = { id: "n", type: "image", rotation: 10, shadowX: 2, scale: 99 };
    // The target is the content, twice as big and a quarter turn round.
    const toTarget = [0, -2, 400, 2, 0, 0, 0, 0, 1];
    const target = { w: 400, h: 800 };
    const placed = projectPlaced(node, { frames, toTarget, target, layout });
    // Its centre is at (1.25, 2.125) of the artboard: (150, 375) of the content.
    expect(placed.x * target.w).toBeCloseTo(400 - 2 * 375, 9);
    expect(placed.y * target.h).toBeCloseTo(2 * 150, 9);
    expect(placed.rotation).toBeCloseTo(100, 9);
    expect(placed.scale).toBeCloseTo((0.5 * 200 * 2) / 400, 9);
    expect(placed.shadowX).toBeCloseTo((2 * 200 * 2) / 400, 9);
  });
});
