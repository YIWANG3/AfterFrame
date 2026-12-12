// Which plans the main process saves (sharpRoute.js), and with what: those the save
// before the plan gave it (testing/legacySave.js), with the same numbers and the whole
// pixels the main process works out of the file itself (electron/ipc/saveFile.js), and
// none whose export is not at the photo's own pixels.

import { describe, expect, it } from "vitest";
import { geometryFromLegacy, makeFrames, sharpLattice } from "../../../../shared/editGeometry.mjs";
import { photoOf } from "../doc/commands";
import { photoDoc } from "../doc/photoDoc";
import { createTransition } from "../doc/transition";
import { canvasActive } from "../imageMath";
import { imageOf, planDocument } from "./renderPlan";
import { sharpArgsOf } from "./sharpRoute";
import { legacySavedEdit } from "./testing/legacySave";
import { corpusEnv, corpusGroups } from "./testing/saveCorpus";

const API = { has: (name) => name === "processAndSave" };
let entries = null;
const ENTRIES = () => (entries ??= Object.values(corpusGroups()).flatMap((make) => make()));
const named = (name) => ENTRIES().find((entry) => entry.name === name);

function planOf(entry, doc = entry.doc, picture = entry.s1) {
  const transition = createTransition({ s1: entry.s1, blobs: entry.blobs, env: () => corpusEnv(entry.exif) });
  const plan = planDocument(doc, transition.layoutOf(doc), { kind: "export" }, { sources: { [photoOf(doc).source.sid]: picture } });
  return { plan, transition };
}
// What the main process cuts of a file the photo's size (saveFile.js, latticeOfFile).
const fileLattice = ({ quarterTurns, freeAngle, flipX, flipY, crop }, s1) => {
  const { extract, bounds } = sharpLattice(makeFrames(geometryFromLegacy({ quarterTurns, flipX, flipY, freeAngle, normalizedCrop: crop }), { s1 }));
  return { extract, bounds };
};
const argsOf = (entry, env = {}) => sharpArgsOf(planOf(entry).plan, { api: API, pixelPath: "/photos/photo.jpg", ...env });
const withScale = (doc, scale) => ({ ...doc, artboards: [{ ...doc.artboards[0], export: { scale } }] });

describe("the main process's save of a plan", () => {
  it("is today's: of the same documents, with the same geometry and quality, and the file's whole pixels", () => {
    let saved = 0;
    for (const entry of ENTRIES()) {
      const { plan, transition } = planOf(entry);
      const edit = legacySavedEdit({ state: transition.state(entry.doc), layers: transition.layers(entry.doc), depthFeather: 0, layout: transition.layoutOf(entry.doc) });
      const { quarterTurns, freeAngle, flipX, flipY, normalizedCrop, canvasPad: pad, canvasAspect: aspect, canvasMockup: mockup, layers, lut, offBoard } = edit;
      // The save before: no layer, no margins, ratio or camera, no LUT (the corpus grades every one).
      // But for what the user moved wholly off the artboard, which it drew and the plan does
      // not (R2's C6, question 8).
      const drawn = layers.filter(({ id }) => !offBoard.includes(id));
      const today = drawn.length === 0 && !canvasActive({ pad, aspect, mockup }) && !lut;
      const args = sharpArgsOf(plan, { api: API, pixelPath: "/photos/photo.jpg", grade: lut && (() => {}) });
      const transform = { quarterTurns, freeAngle, flipX, flipY, crop: normalizedCrop };
      // The integers the plan gives are those the main process works out of the file.
      expect(args, entry.name).toEqual(today ? { transform: { ...transform, lattice: { expected: fileLattice(transform, entry.s1) } }, quality: 92 } : null);
      if (!today) continue;
      saved += 1;
      // At the photo's own pixels, the size of what it cuts.
      const image = imageOf(plan);
      expect(image.k, entry.name).toBe(1);
      expect(plan.size, entry.name).toEqual({ w: args.transform.lattice.expected.extract.width, h: args.transform.lattice.expected.extract.height });
    }
    expect(saved).toBeGreaterThan(50);
  });

  // The plan's integers are of the picture it was given: of a smaller one, not the file's.
  it("holds the main process to no integers of a picture smaller than the file", () => {
    const entry = named("source/changed-bare");
    const small = { w: Math.round(entry.s1.w / 4), h: Math.round(entry.s1.h / 4), downsampled: true };
    const args = sharpArgsOf(planOf(entry, entry.doc, small).plan, { api: API, pixelPath: "/p.jpg" });
    expect(args.transform.lattice).toEqual({ expected: null });
  });

  // A photo only straightened (an agent's, its corners empty) is cut the photo's size.
  it("is of a photo straightened and not cropped, as it was", () => {
    const s1 = { w: 1200, h: 800 };
    const doc = photoDoc({ s1, photo: { geometry: geometryFromLegacy({ freeAngle: 4 }) } });
    const entry = { s1, doc, blobs: {}, exif: null };
    const args = sharpArgsOf(planOf(entry).plan, { api: API, pixelPath: "/p.jpg" });
    const whole = { x: 0, y: 0, width: 1, height: 1 };
    expect(args.transform).toMatchObject({ freeAngle: 4, crop: whole, lattice: { expected: fileLattice({ freeAngle: 4, crop: whole }, s1) } });
    expect(args.transform.lattice.expected.extract).toMatchObject({ width: 1200, height: 800 });
  });

  // A box out past the photo (an agent's): the main process would move it inside, or cut
  // it short, so it is drawn on a canvas, at the size asked for (R2's C7, K6). Before C7
  // the main process cut it as it did before the plan.
  it("leaves a box out past the photo to a canvas, which keeps its size", () => {
    const s1 = { w: 1200, h: 800 };
    const geometry = { ...geometryFromLegacy({ normalizedCrop: { x: -0.1, y: 0.2, width: 0.7, height: 0.9 } }), overflow: true };
    const entry = { s1, doc: photoDoc({ s1, photo: { geometry } }), blobs: {}, exif: null };
    const { plan } = planOf(entry);
    expect(sharpArgsOf(plan, { api: API, pixelPath: "/p.jpg" })).toBeNull();
    expect(plan.size).toEqual({ w: 840, h: 720 });
    // Inside the photo, the same box is the main process's.
    const inside = { ...entry, doc: photoDoc({ s1, photo: { geometry: geometryFromLegacy({ normalizedCrop: { x: 0.1, y: 0.05, width: 0.7, height: 0.9 } }) } }) };
    expect(sharpArgsOf(planOf(inside).plan, { api: API, pixelPath: "/p.jpg" }).transform).toHaveProperty("lattice");
  });

  it("is not where anything is drawn over the photo, even a wash no one can see, nor around or on it", () => {
    for (const name of ["layers/text-plain", "layers/wash-clear", "layers/sticker", "layers/margin-text", "layers/bar-id", "frame/camera-screen/3x2/screen"]) {
      expect(argsOf(named(name)), name).toBeNull();
    }
    expect(argsOf(named("layers/lut"), { grade: async (canvas) => canvas })).toBeNull();
    expect(argsOf(named("layers/lut"))).not.toBeNull();
  });

  // R2's question 8: nothing of it is in the file.
  it("is where all that is drawn over the photo is wholly off the artboard", () => {
    const entry = named("layers/off-board-bare");
    const { transition } = planOf(entry);
    expect(transition.layers(entry.doc)).toHaveLength(1);
    expect(argsOf(entry)).toMatchObject({ transform: { crop: expect.any(Object) }, quality: 92 });
  });

  // And where it is a text attached to the photo, dragged wholly past its edge with no
  // margin (e2e 141), as the layout's measure places it.
  it("is where all that is on the photo is attached to it and wholly off the artboard", () => {
    const entry = named("layers/off-board-attached");
    const transition = createTransition({ s1: entry.s1, blobs: entry.blobs, env: () => corpusEnv(entry.exif) });
    const sources = { [photoOf(entry.doc).source.sid]: entry.s1 };
    const planWith = (more) => planDocument(entry.doc, transition.layoutOf(entry.doc), { kind: "export" }, { sources, ...more });
    expect(transition.layers(entry.doc)).toHaveLength(1);
    expect(sharpArgsOf(planWith({ measure: corpusEnv(entry.exif).measure }), { api: API, pixelPath: "/photos/photo.jpg" })).toMatchObject({ transform: { crop: expect.any(Object) }, quality: 92 });
    expect(sharpArgsOf(planWith({}), { api: API, pixelPath: "/photos/photo.jpg" })).toBeNull();
  });

  it("is not where there is no main process or no file", () => {
    const entry = named("source/changed-bare");
    expect(argsOf(entry)).not.toBeNull();
    expect(argsOf(entry, { api: { has: () => false } })).toBeNull();
    expect(argsOf(entry, { pixelPath: null })).toBeNull();
  });

  // The slices' save (saveDocument, R3) is another of the main process's, which an older
  // main process (a dev window not restarted) or the web build does not have.
  it("is of the main process's save it is asked for, where it has that one", () => {
    const entry = named("source/changed-bare");
    const method = "processAndSavePanels";
    expect(argsOf(entry, { method })).toBeNull();
    const both = { has: (name) => name === "processAndSave" || name === method };
    expect(argsOf(entry, { api: both, method })).toEqual(argsOf(entry));
    expect(argsOf(entry, { api: { has: (name) => name === method }, method })).toEqual(argsOf(entry));
    expect(argsOf(entry, { api: { has: (name) => name === method } })).toBeNull();
  });

  // The main process saves at the file's own pixels; an export of another size would come
  // out the photo's size, not the one its row says.
  it("is only of an export at the photo's own pixels, without a camera", () => {
    const entry = named("source/changed-bare");
    const at = (scale) => sharpArgsOf(planOf(entry, withScale(entry.doc, scale)).plan, { api: API, pixelPath: "/p.jpg" });
    expect(at({ mode: "native" })).not.toBeNull();
    expect(at({ mode: "factor", k: 1 })).not.toBeNull();
    expect(at({ mode: "factor", k: 0.5 })).toBeNull();
    // Short of its own 840 × 640 (U2: past it, it is that size, below).
    expect(at({ mode: "long-edge", px: 512 })).toBeNull();
    expect(at({ mode: "width", px: 600 })).toBeNull();
    const { plan } = planOf(entry);
    expect(sharpArgsOf({ ...plan, ops: [{ op: "camera" }, ...plan.ops] }, { api: API, pixelPath: "/p.jpg" })).toBeNull();
    // Drawn smaller than its scale (saveDocument's, under a canvas's limit).
    expect(sharpArgsOf({ ...plan, shrink: 0.5 }, { api: API, pixelPath: "/p.jpg" })).toBeNull();
  });

  // U2: a width or a long edge past the photo's own size is that size (layout.js
  // effectiveScale), which the main process saves as well as ever.
  it("is of a width or a long edge at or past the photo's own size, which is that size", () => {
    const entry = named("source/changed-bare");
    const at = (scale) => sharpArgsOf(planOf(entry, withScale(entry.doc, scale)).plan, { api: API, pixelPath: "/p.jpg" });
    const own = at({ mode: "native" });
    const { w, h } = planOf(entry).plan.size;
    expect(own).not.toBeNull();
    for (const scale of [{ mode: "long-edge", px: Math.max(w, h) }, { mode: "long-edge", px: 100000 }, { mode: "width", px: w }, { mode: "width", px: 100000 }]) {
      expect(at(scale), JSON.stringify(scale)).toEqual(own);
    }
    expect(at({ mode: "long-edge", px: Math.max(w, h) - 1 })).toBeNull();
  });

  it("reads the EXIF of another file where it is given one", () => {
    const entry = named("source/changed-bare");
    expect(argsOf(entry, { metadataPath: "/photos/photo.cr3" })).toMatchObject({ metadataPath: "/photos/photo.cr3" });
    expect(argsOf(entry, { metadataPath: "/photos/photo.jpg" })).not.toHaveProperty("metadataPath");
    expect(argsOf(entry)).not.toHaveProperty("metadataPath");
    expect(argsOf(entry, { quality: 80 })).toMatchObject({ quality: 80 });
  });
});
