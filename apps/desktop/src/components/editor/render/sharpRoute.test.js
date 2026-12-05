// Which plans the main process saves (sharpRoute.js), and with what: those today's save gave
// it (saveImage.js), with the same numbers, and none whose export is not at the photo's
// own pixels.

import { describe, expect, it } from "vitest";
import { photoOf } from "../doc/commands";
import { createTransition } from "../doc/transition";
import { canvasActive } from "../imageMath";
import { planDocument } from "./renderPlan";
import { sharpArgsOf } from "./sharpRoute";
import { legacySavedEdit } from "./testing/legacySave";
import { corpusEnv, corpusGroups } from "./testing/saveCorpus";

const API = { has: (name) => name === "processAndSave" };
let entries = null;
const ENTRIES = () => (entries ??= Object.values(corpusGroups()).flatMap((make) => make()));
const named = (name) => ENTRIES().find((entry) => entry.name === name);

function planOf(entry, doc = entry.doc) {
  const transition = createTransition({ s1: entry.s1, blobs: entry.blobs, env: () => corpusEnv(entry.exif) });
  const plan = planDocument(doc, transition.layoutOf(doc), { kind: "export" }, { sources: { [photoOf(doc).source.sid]: entry.s1 } });
  return { plan, transition };
}
const argsOf = (entry, env = {}) => sharpArgsOf(planOf(entry).plan, { api: API, pixelPath: "/photos/photo.jpg", ...env });
const withScale = (doc, scale) => ({ ...doc, artboards: [{ ...doc.artboards[0], export: { scale } }] });

describe("the main process's save of a plan", () => {
  it("is today's: of the same documents, with the same geometry and quality", () => {
    let saved = 0;
    for (const entry of ENTRIES()) {
      const { plan, transition } = planOf(entry);
      const edit = legacySavedEdit({ state: transition.state(entry.doc), layers: transition.layers(entry.doc), depthFeather: 0, layout: transition.layoutOf(entry.doc) });
      const { quarterTurns, freeAngle, flipX, flipY, normalizedCrop, canvasPad: pad, canvasAspect: aspect, canvasMockup: mockup, layers, lut } = edit;
      // saveImage.js: no layer, no margins, ratio or camera, no LUT (the corpus grades every one).
      const today = layers.length === 0 && !canvasActive({ pad, aspect, mockup }) && !lut;
      const args = sharpArgsOf(plan, { api: API, pixelPath: "/photos/photo.jpg", grade: lut && (() => {}) });
      expect(args, entry.name).toEqual(today ? { transform: { quarterTurns, freeAngle, flipX, flipY, crop: normalizedCrop }, quality: 92 } : null);
      if (today) saved += 1;
    }
    expect(saved).toBeGreaterThan(50);
  });

  it("is not where anything is drawn over the photo, even a wash no one can see, nor around or on it", () => {
    for (const name of ["layers/text-plain", "layers/wash-clear", "layers/sticker", "layers/margin-text", "layers/bar-id", "frame/camera-screen/3x2/screen"]) {
      expect(argsOf(named(name)), name).toBeNull();
    }
    expect(argsOf(named("layers/lut"), { grade: async (canvas) => canvas })).toBeNull();
    expect(argsOf(named("layers/lut"))).not.toBeNull();
  });

  it("is not where there is no main process or no file", () => {
    const entry = named("source/changed-bare");
    expect(argsOf(entry)).not.toBeNull();
    expect(argsOf(entry, { api: { has: () => false } })).toBeNull();
    expect(argsOf(entry, { pixelPath: null })).toBeNull();
  });

  // The main process saves at the file's own pixels; an export of another size would come
  // out the photo's size, not the one its row says.
  it("is only of an export at the photo's own pixels, without a camera", () => {
    const entry = named("source/changed-bare");
    const at = (scale) => sharpArgsOf(planOf(entry, withScale(entry.doc, scale)).plan, { api: API, pixelPath: "/p.jpg" });
    expect(at({ mode: "native" })).not.toBeNull();
    expect(at({ mode: "factor", k: 1 })).not.toBeNull();
    expect(at({ mode: "factor", k: 0.5 })).toBeNull();
    expect(at({ mode: "long-edge", px: 2048 })).toBeNull();
    expect(at({ mode: "width", px: 840 })).toBeNull();
    const { plan } = planOf(entry);
    expect(sharpArgsOf({ ...plan, ops: [{ op: "camera" }, ...plan.ops] }, { api: API, pixelPath: "/p.jpg" })).toBeNull();
  });

  it("reads the EXIF of another file where it is given one", () => {
    const entry = named("source/changed-bare");
    expect(argsOf(entry, { metadataPath: "/photos/photo.cr3" })).toMatchObject({ metadataPath: "/photos/photo.cr3" });
    expect(argsOf(entry, { metadataPath: "/photos/photo.jpg" })).not.toHaveProperty("metadataPath");
    expect(argsOf(entry)).not.toHaveProperty("metadataPath");
    expect(argsOf(entry, { quality: 80 })).toMatchObject({ quality: 80 });
  });
});
