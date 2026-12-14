// The whole photo as a document of its own (photoView.js, R4's 丙 2): turned and mirrored,
// graded, nothing else; drawn through its view plan on the preview, the preview turned as
// the editor turns it (transformedPreview), to the pixel.

import { afterEach, describe, expect, it, vi } from "vitest";
import { geometryFromLegacy, legacyFromGeometry } from "../../../../shared/editGeometry.mjs";
import { buildTransformedCanvas } from "../render/canvasHelpers";
import { paintPhoto } from "../render/drawView";
import { imageOf, planDocument } from "../render/renderPlan";
import { recorder } from "../render/testing/recordingContext";
import { corpusEnv, corpusGroups } from "../render/testing/saveCorpus";
import { boardOf, patchPhoto, photoOf } from "./commands";
import { photoDoc } from "./photoDoc";
import { photoViewOf } from "./photoView";
import { createTransition } from "./transition";

afterEach(() => vi.unstubAllGlobals());

const entries = Object.values(corpusGroups()).flatMap((make) => make());
const named = (name) => entries.find((entry) => entry.name === name);

const D4 = [0, 1, 2, 3].flatMap((quarterTurns) => [false, true].map((flipX) => ({ quarterTurns, flipX })));
const PREVIEW_MAX_EDGE = 2200;

// The preview of a photo as useEditorImage makes it (canvasHelpers.buildPreviewSource), and
// the scale of its pixels to the photo's own.
function previewOf(s1) {
  const scale = Math.min(1, PREVIEW_MAX_EDGE / Math.max(s1.w, s1.h));
  return { w: Math.max(1, Math.round(s1.w * scale)), h: Math.max(1, Math.round(s1.h * scale)), scale };
}

describe("photoViewOf", () => {
  it("keeps of the photo its turn, mirror and adjustments, and nothing around or on it", () => {
    for (const name of ["layers/lut-margins", "layers/camera-stack-sticker", "layers/lut-text", "frame/bar-id/3x2", "geometry/o1/q1-a7-fraction/text"]) {
      const entry = named(name);
      const { doc, layout } = photoViewOf(entry.doc);
      const photo = photoOf(doc);
      const was = photoOf(entry.doc);
      expect(photo.id, name).toBe(was.id);
      expect(photo.geometry, name).toEqual({ ...geometryFromLegacy({}), orient: was.geometry.orient });
      expect(photo.adjustments, name).toEqual(was.adjustments);
      expect(photo.children, name).toEqual([]);
      const board = boardOf(doc);
      expect(board.children, name).toEqual([photo]);
      expect(board.size.pad, name).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
      expect(board.size.aspect ?? null, name).toBeNull();
      expect(board.fill ?? null, name).toBeNull();
      expect(doc.components, name).toEqual({});
      expect(layout.camera, name).toBeNull();
      // Laid out as the photo turned is: S2's shape.
      const s2 = photo.geometry.orient.q % 2 ? { w: entry.s1.h, h: entry.s1.w } : entry.s1;
      expect(layout.size.w / layout.size.h, name).toBeCloseTo(s2.w / s2.h, 9);
    }
  });

  it("is the same one for the same turn, mirror, picture and adjustments, whatever else changes", () => {
    const entry = named("layers/lut-margins");
    const first = photoViewOf(entry.doc);
    const cropped = patchPhoto(entry.doc, { geometry: { ...photoOf(entry.doc).geometry, angle: 4, crop: { cx: 0.4, cy: 0.5, w: 0.3, h: 0.4 } } });
    expect(photoViewOf(cropped)).toBe(first);
    const turned = patchPhoto(entry.doc, { geometry: { ...photoOf(entry.doc).geometry, orient: { q: 1, flop: false } } });
    expect(photoViewOf(turned)).not.toBe(first);
    const ungraded = patchPhoto(entry.doc, { adjustments: [] });
    expect(photoViewOf(ungraded).key).not.toBe(first.key);
    expect(photoViewOf(entry.doc)).toBe(first);
  });

  // Every editor document's source is "s1": another photo of the same shape, turn and
  // adjustments is another document all the same, which holds that photo.
  it("is another for another photo of the same shape, each with its own source", () => {
    const a = photoDoc({ s1: { w: 6000, h: 4000 }, source: { path: "/a.jpg", assetId: "A" } });
    const b = photoDoc({ s1: { w: 6000, h: 4000 }, source: { path: "/b.jpg", assetId: "B" } });
    const [ofA, ofB] = [photoViewOf(a), photoViewOf(b)];
    expect(ofB).not.toBe(ofA);
    expect(ofA.doc.sources.s1).toMatchObject({ path: "/a.jpg", assetId: "A" });
    expect(ofB.doc.sources.s1).toMatchObject({ path: "/b.jpg", assetId: "B" });
    expect(photoViewOf(a)).toBe(ofA);
  });

  it("is a document the save's plan draws: its export is the photo turned, at its own pixels", () => {
    const entry = named("layers/lut-margins");
    const { doc, layout } = photoViewOf(entry.doc);
    const transition = createTransition({ s1: entry.s1, blobs: entry.blobs, env: () => corpusEnv(entry.exif) });
    expect(transition.layoutOf(entry.doc).size).not.toEqual(layout.size);
    const sid = photoOf(doc).source.sid;
    const plan = planDocument(doc, layout, { kind: "export" }, { sources: { [sid]: entry.s1 } });
    expect(plan.fill.drawn).toBe(false);
    expect(plan.ops.map(({ op }) => op)).toEqual(["image"]);
    expect(imageOf(plan).adjust).toEqual(photoOf(entry.doc).adjustments.filter(({ enabled }) => enabled));
  });

  // R4's 丙 2: its plan on the preview is the turn's whole-number D4, so what paintPhoto
  // draws through it is what buildTransformedCanvas draws: the same transform, the same
  // picture, the same size. Of every turn and mirror, and of photos of odd sizes.
  it("drawn through its view plan on the preview is the preview turned and mirrored, to the pixel", () => {
    for (const s1 of [{ w: 6000, h: 4000 }, { w: 6007, h: 4001 }, { w: 4001, h: 6007 }, { w: 8256, h: 5504 }, { w: 1999, h: 1333 }, { w: 2201, h: 37 }]) {
      const preview = previewOf(s1);
      for (const turn of D4) {
        const at = JSON.stringify([s1, turn]);
        const doc = photoDoc({ s1, photo: { geometry: geometryFromLegacy({ ...turn, freeAngle: 3, normalizedCrop: { x: 0.1, y: 0.2, width: 0.5, height: 0.6 } }) } });
        const view = photoViewOf(doc);
        const sid = photoOf(view.doc).source.sid;
        const plan = planDocument(view.doc, view.layout, { kind: "view", scale: preview.scale }, { sources: { [sid]: s1 } });

        const r = recorder();
        vi.stubGlobal("document", r.document);
        const source = r.picture("preview", preview.w, preview.h);
        const { quarterTurns, flipX, flipY } = legacyFromGeometry(photoOf(view.doc).geometry);
        const turned = buildTransformedCanvas(source, preview.w, preview.h, quarterTurns * 90, flipX, flipY);
        const canvas = r.document.createElement("canvas");
        paintPhoto(canvas.getContext("2d"), { base: source, toS1: [s1.w / preview.w, 0, 0, 0, s1.h / preview.h, 0, 0, 0, 1] }, imageOf(plan));
        const calls = (on) => r.log.filter(([of, method]) => of === on && (method === "setTransform" || method === "drawImage")).map(([, ...call]) => call);
        expect(plan.size, at).toEqual({ w: turned.width, h: turned.height });
        expect(calls("c0.ctx").map(([method]) => method), at).toEqual(["setTransform", "drawImage"]);
        expect(calls("c1.ctx"), at).toEqual(calls("c0.ctx"));
      }
    }
  });
});
