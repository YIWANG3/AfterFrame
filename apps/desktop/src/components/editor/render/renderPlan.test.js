// The render plan (renderPlan.js) of the documents of the save's corpus (testing/saveCorpus.js):
// the numbers of the save before it, and what it draws in the order that save drew it.

import { describe, expect, it } from "vitest";
import { createGroup, createTextLayer, validateDoc } from "../../../../shared/editDocument.mjs";
import { geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { boardOf, featherOf, patchPhoto, photoOf, setBoardChildren } from "../doc/commands";
import { newReport, runEdit } from "../doc/testing/editOperations";
import { createTransition } from "../doc/transition";
import { canvasActive, canvasMockupAsset, getOutputDimensions, resolveCanvasPad } from "../imageMath";
import { depthMatrixForOutput } from "./depthProjection";
import { mockupOutputScale } from "./mockupLayout";
import { contentRect } from "./renderContent";
import { drawOrder, imageOf, latticeOf, planDocument } from "./renderPlan";
import { legacySavedEdit } from "./testing/legacySave";
import { corpusEnv, corpusGroups } from "./testing/saveCorpus";

const EXPORT = { kind: "export" };
const GROUPS = corpusGroups();
let entries = null;
const named = (name) => {
  entries ??= new Map(Object.values(GROUPS).flatMap((make) => make()).map((entry) => [entry.name, entry]));
  return entries.get(name);
};

const transitionOf = (entry) => createTransition({ s1: entry.s1, blobs: entry.blobs, env: () => corpusEnv(entry.exif) });
const sourcesOf = (entry, picture = entry.s1) => ({
  [photoOf(entry.doc).source.sid]: { ...picture, downsampled: entry.source === "downsampled" },
});
const planOf = (entry, { transition = transitionOf(entry), doc = entry.doc, sources = sourcesOf(entry) } = {}) => (
  planDocument(doc, transition.layoutOf(doc), EXPORT, { sources })
);

/** Today's save (saveImage.js, the canvas path) of an entry, from what the editor gives it
 *  (saveArgs.js): the output's size, the photo's box on it, the depth's matrix. */
function todays(entry, transition) {
  const layout = transition.layoutOf(entry.doc);
  const layers = transition.layers(entry.doc);
  const edit = legacySavedEdit({ state: transition.state(entry.doc), layers, depthFeather: featherOf(entry.doc), layout });
  const { quarterTurns, flipX, flipY, freeAngle, normalizedCrop } = edit;
  const [fullW, fullH] = quarterTurns % 2 ? [entry.s1.h, entry.s1.w] : [entry.s1.w, entry.s1.h];
  const cut = contentRect(normalizedCrop, fullW, fullH);
  const padActive = canvasActive({ pad: edit.canvasPad, aspect: edit.canvasAspect, mockup: edit.canvasMockup });
  const asset = canvasMockupAsset({ mockup: edit.canvasMockup });
  let size = { w: cut.width, h: cut.height };
  let rect = { x: 0, y: 0, width: cut.width, height: cut.height };
  let outScale = 1;
  if (padActive) {
    const short = Math.min(cut.width, cut.height);
    const pad = edit.layoutPad ?? resolveCanvasPad({ pad: edit.canvasPad, aspect: edit.canvasAspect, mockup: edit.canvasMockup }, cut.width, cut.height);
    const dims = getOutputDimensions({ width: fullW, height: fullH }, pad, normalizedCrop);
    if (asset) outScale = mockupOutputScale(asset, edit.canvasMockup, cut.width, cut.height);
    size = { w: Math.max(1, Math.round(dims.width * outScale)), h: Math.max(1, Math.round(dims.height * outScale)) };
    rect = { x: pad.left * short * outScale, y: pad.top * short * outScale, width: cut.width * outScale, height: cut.height * outScale };
  }
  const s1 = quarterTurns % 2 ? { w: fullH, h: fullW } : { w: fullW, h: fullH };
  const frames = makeFrames(geometryFromLegacy({ quarterTurns, flipX, flipY, freeAngle, normalizedCrop }), { s1 });
  return {
    edit, layers, padActive, camera: padActive && asset ? edit.canvasMockup : null, size, cut, outScale,
    place: { x: rect.x, y: rect.y, w: rect.width, h: rect.height },
    depth: layers.some(({ zPosition }) => zPosition != null && zPosition < 1)
      ? { feather: edit.depthFeather, matrix: depthMatrixForOutput({ frames, contentRect: rect }), clip: padActive ? rect : null }
      : null,
  };
}

describe("a document's render plan", () => {
  for (const [group, make] of Object.entries(GROUPS)) {
    it(`is today's save of it, in its numbers and in what it draws: ${group}`, () => {
      for (const entry of make()) {
        const transition = transitionOf(entry);
        const plan = planOf(entry, { transition });
        const image = imageOf(plan);
        const today = todays(entry, transition);
        const at = entry.name;
        // What is drawn, in the order it is drawn: the strong invariant of R2's C1.
        expect(drawOrder(plan), at).toEqual(today.layers.map(({ id }) => id));
        expect(plan.size, at).toEqual(today.size);
        expect(image.place, at).toEqual(today.place);
        expect(image.k, at).toBe(today.outScale);
        expect(image.source.cut, at).toEqual(today.cut);
        expect(plan.fill, at).toEqual({ drawn: today.padActive, bg: today.edit.canvasBg });
        expect(image.style, at).toEqual(today.padActive ? today.edit.canvasPhoto : null);
        expect(plan.ops.find(({ op }) => op === "camera")?.spec ?? null, at).toEqual(today.camera);
        const { quarterTurns, flipX, flipY, freeAngle, normalizedCrop } = today.edit;
        expect(image.source.edit, at).toEqual({ quarterTurns, flipX, flipY, freeAngle, normalizedCrop });
        expect(image.masks?.depth ?? null, at).toEqual(today.depth);
        expect(plan.ops.findIndex(({ op }) => op === "image"), at).toBe(today.camera ? 1 : 0);
      }
    });
  }

  it("draws what the editor drew at every step of a long random edit, in its order", () => {
    const { history, env, photo } = runEdit(1, newReport());
    const docs = history.steps.map(({ doc }) => doc);
    expect(docs.length).toBeGreaterThan(20);
    for (const doc of docs) {
      const transition = createTransition({ s1: photo.s1, blobs: history.blobs, env: () => env });
      const entry = { doc, s1: photo.s1, blobs: history.blobs, exif: null };
      expect(drawOrder(planOf(entry, { transition }))).toEqual(transition.layers(doc).map(({ id }) => id));
    }
  });

  it("is the same whatever order the photo's adjustments are stored in", () => {
    const entry = named("layers/lut-text");
    const [lut] = photoOf(entry.doc).adjustments;
    const others = [
      { ...lut, id: "off", enabled: false, lut: { ...lut.lut, id: "lut-2" } },
      { id: "warm", kind: "white-balance", v: 1, enabled: true, mask: null },
      { id: "later", kind: "grain", v: 1, enabled: true, mask: null },
    ];
    const plans = [[lut, ...others], [...others].reverse().concat(lut), [others[1], lut, others[2], others[0]]]
      .map((adjustments) => planOf(entry, { doc: patchPhoto(entry.doc, { adjustments }) }));
    const [first, ...rest] = plans;
    expect(imageOf(first).adjust.map(({ id }) => id)).toEqual(["warm", "lut", "later"]);
    expect(first.need.adjustments).toEqual([{ kind: "white-balance", v: 1 }, { kind: "lut", v: 1 }, { kind: "grain", v: 1 }]);
    for (const plan of rest) expect(plan).toEqual(first);
  });

  it("has nothing that is hidden in it, and no camera of a template that is", () => {
    const element = planOf(named("layers/hidden-element"));
    expect(drawOrder(element)).not.toContain("frame/model");
    expect(drawOrder(element).length).toBeGreaterThan(0);
    const attached = named("layers/hidden-attached");
    const [hidden, shown] = photoOf(attached.doc).children.map(({ id }) => id);
    expect(drawOrder(planOf(attached))).toEqual([shown]);
    expect(hidden).not.toBe(shown);
    expect(drawOrder(planOf(named("layers/hidden-instance")))).toEqual([]);
    // The camera, and its limit on the size: a hidden one has neither.
    const camera = planOf(named("layers/hidden-camera"));
    expect(camera.ops.map(({ op }) => op)).toEqual(["image"]);
    expect(imageOf(camera).k).toBe(1);
    const shownCamera = planOf(named("frame/camera-screen/3x2/screen"));
    expect(shownCamera.ops[0]).toMatchObject({ op: "camera", spec: { id: expect.any(String) } });
  });

  it("reads a smaller picture of the photo as a preview, which is no pixel-for-pixel copy", () => {
    const small = imageOf(planOf(named("source/downsampled-text")));
    expect(small.source.tier).toBe("preview");
    expect(small.source.exactBlit).toBe(false);
    const full = imageOf(planOf(named("source/changed-text")));
    expect(full.source.tier).toBe("full");
    expect(full.source.exactBlit).toBe(true);
    const straight = imageOf(planOf(named("edge/5472x3648/straight-7")));
    expect(straight.source.exactBlit).toBe(false);
    // Without the picture there is no size: the main process can still save it.
    const entry = named("source/changed-text");
    const unknown = planOf(entry, { sources: {} });
    expect(unknown.size).toBeNull();
    expect(imageOf(unknown)).toMatchObject({ place: null, toTarget: null, source: { tier: null, cut: null } });
    expect(drawOrder(unknown)).toEqual(drawOrder(planOf(entry)));
  });

  it("says what the document asks of the file: its format and quality, 92 where it says none", () => {
    const entry = named("layers/text-plain");
    expect(planOf(entry).encode).toEqual({ format: null, quality: 92 });
    expect(planOf(entry, { doc: { ...entry.doc, encode: { format: "webp", quality: 80 } } }).encode).toEqual({ format: "webp", quality: 80 });
  });

  it("is of the export: a thumbnail, a slice, the preview and a layer alone are later steps'", () => {
    const entry = named("layers/text-plain");
    const layout = transitionOf(entry).layoutOf(entry.doc);
    for (const [kind, step] of [["thumbnail", /C9/], ["slice", /R3/], ["view", /R4/], ["layer", /R4/], ["print", /no target/]]) {
      expect(() => planDocument(entry.doc, layout, { kind }, { sources: sourcesOf(entry) })).toThrow(step);
    }
  });

  // No command makes a group, nor puts anything under the photo: the documents below are
  // not sound (validateDoc), and are given to the plan as they are.
  it("refuses a group, which nothing draws yet", () => {
    const entry = named("layers/margin-text");
    const group = createGroup({ id: "g", children: [createTextLayer({ id: "in-group", text: "x", place: { x: { left: 0.1 }, y: { top: 0.1 } } })] });
    const doc = setBoardChildren(entry.doc, [...boardOf(entry.doc).children, group]);
    const layout = transitionOf(entry).layoutOf(entry.doc);
    expect(() => planDocument(doc, layout, EXPORT, { sources: sourcesOf(entry) })).toThrow(/group/);
  });

  it("draws the artboard in the order of the tree, the photo where it is", () => {
    const entry = named("layers/margin-text");
    const { children } = boardOf(entry.doc);
    const [photo, ...rest] = children;
    expect(photo.id).toBe(boardOf(entry.doc).driver);
    const doc = setBoardChildren(entry.doc, [...rest, photo]);
    expect(validateDoc(doc).map(({ code }) => code)).toContain("driver-order");
    const sound = planOf(entry);
    const plan = planOf(entry, { doc });
    expect(sound.ops.map(({ op }) => op)).toEqual(["image", "node"]);
    expect(plan.ops.map(({ op }) => op)).toEqual(["node", "image"]);
    expect(drawOrder(plan)).toEqual([...drawOrder(sound).slice(1), drawOrder(sound)[0]]);
  });
});

describe("the plan's whole pixels, by today's rule", () => {
  it("are those of no other rule yet", () => {
    const frames = makeFrames(geometryFromLegacy({}), { s1: { w: 30, h: 20 } });
    expect(() => latticeOf(frames, { pad: null }, { rule: "plan", normalizedCrop: null, canvas: {} })).toThrow(/rule/);
    expect(latticeOf(frames, { pad: null }, { rule: "today", normalizedCrop: null, canvas: {} })).toEqual({
      size: { w: 30, h: 20 }, photo: { x: 0, y: 0, w: 30, h: 20 }, k: 1, cut: { x: 0, y: 0, width: 30, height: 20 }, short: 20,
    });
  });
});
