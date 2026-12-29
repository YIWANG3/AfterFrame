// The render plan (renderPlan.js) of the documents of the save's corpus (testing/saveCorpus.js):
// what it draws is what the document shows, in the order it has it, with the document's
// background, style, camera, edit and depth. Its whole pixels are its own (latticeOf):
// the photo on whole pixels inside the file, the file the size its label says, that of the
// save before the plan but where that was wrong.

import { describe, expect, it } from "vitest";
import { createGroup, validateDoc } from "../../../../shared/editDocument.mjs";
import { affine, constrainCrop, d4Dims, d4FromLegacy, d4Matrix, geometryFromLegacy, legacyFromGeometry, makeFrames, rasterize } from "../../../../shared/editGeometry.mjs";
import { FRAME_ID } from "../../../../shared/editRecipe.mjs";
import { isOffBoard } from "../doc/boardLayers";
import { createBoardLayout } from "../doc/boardLayout";
import { componentFromBuiltin } from "../doc/components";
import { boardOf, featherOf, mapAttached, patchBoard, patchPhoto, photoOf, setBoardChildren } from "../doc/commands";
import { applyTemplate } from "../doc/frameCommands";
import { cameraOf, exportPxPerR, isNativeScale, resolveArtboard } from "../doc/layout";
import { withChildren } from "../doc/nodeTree";
import { photoDoc } from "../doc/photoDoc";
import { seenLeaves } from "../doc/seenNodes";
import { newReport, runEdit } from "../doc/testing/editOperations";
import { EXIF, envOf } from "../doc/testing/todaysFrame";
import { turnedBoard } from "../doc/testing/turnedBoard";
import { canvasActive, canvasMockupAsset, getNormalizedCrop } from "../imageMath";
import { exportLimitOf, exportSizeOf } from "../layers/exportSize";
import { mockupOutputScale } from "./mockupLayout";
import { REGION_MAX_EDGE, drawOrder, drawnNodes, exportPixelsOf, imageOf, latticeOf, pictureCutOf, planDocument, planRegion, savedScaleOf, stageOwnWidthOf } from "./renderPlan";
import { sharpArgsOf } from "./sharpRoute";
import { crowded, inGroups } from "./testing/groupedDocs";
import { contentRect, getOutputDimensions } from "./testing/legacyCuts";
import { corpusEnv, corpusGroups, marginGroups } from "./testing/saveCorpus";

const EXPORT = { kind: "export" };
const GROUPS = corpusGroups();
let entries = null;
const named = (name) => {
  entries ??= new Map(Object.values(GROUPS).flatMap((make) => make()).map((entry) => [entry.name, entry]));
  return entries.get(name);
};

const layoutsOf = (entry) => createBoardLayout({ s1: entry.s1, blobs: entry.blobs, env: () => corpusEnv(entry.exif) });
const sourcesOf = (entry, picture = entry.s1) => ({
  [photoOf(entry.doc).source.sid]: { ...picture, downsampled: entry.source === "downsampled" },
});
const planOf = (entry, { layouts = layoutsOf(entry), doc = entry.doc, sources = sourcesOf(entry) } = {}) => (
  planDocument(doc, layouts.layoutOf(doc), EXPORT, { sources })
);

/** What there is to draw of an entry, read off its document and its layout and not off a
 *  plan: what is seen, in the order it is drawn, but for what the user moved wholly
 *  off the artboard (R2's C6, question 8); the turns, the crop, the background, the photo's
 *  style, the camera and the depth's softness. And the whole pixels it had in the save
 *  before the plan (the canvas path, until R2's C10; testing/legacyCuts.js), which the plan's
 *  own are held against: the output's size and the photo's box on it. */
function todays({ doc, s1 }, layouts) {
  const layout = layouts.layoutOf(doc);
  // A template's element is the template's, wherever it is.
  const isAway = ({ id }) => isOffBoard(layout, id) && !id.startsWith(`${FRAME_ID}/`);
  const nodes = seenLeaves(doc, layout).filter((node) => !isAway(node));
  const { geometry, style } = photoOf(doc);
  const { size: { pad: margins, aspect }, fill } = boardOf(doc);
  const { quarterTurns, flipX, flipY, freeAngle, overflow } = legacyFromGeometry(geometry);
  const normalizedCrop = getNormalizedCrop({ crop: geometry.crop, freeAngle, overflow });
  const mockup = cameraOf(layout);
  const padActive = canvasActive({ pad: margins, aspect, mockup });
  const asset = canvasMockupAsset({ mockup });
  const [fullW, fullH] = quarterTurns % 2 ? [s1.h, s1.w] : [s1.w, s1.h];
  const cut = contentRect(normalizedCrop, fullW, fullH);
  let size = { w: cut.width, h: cut.height };
  let place = { x: 0, y: 0, ...size };
  if (padActive) {
    const short = Math.min(cut.width, cut.height);
    const dims = getOutputDimensions({ width: fullW, height: fullH }, layout.pad, normalizedCrop);
    const k = asset ? mockupOutputScale(asset, mockup, cut.width, cut.height) : 1;
    size = { w: Math.max(1, Math.round(dims.width * k)), h: Math.max(1, Math.round(dims.height * k)) };
    place = { x: layout.pad.left * short * k, y: layout.pad.top * short * k, w: cut.width * k, h: cut.height * k };
  }
  return {
    ids: nodes.map(({ id }) => id),
    edit: { quarterTurns, flipX, flipY, freeAngle, normalizedCrop },
    padActive, fill, style: padActive ? style : null, camera: padActive && asset ? mockup : null,
    depth: nodes.some(({ occlusion }) => occlusion && occlusion.z < 1) ? { feather: featherOf(doc) } : null,
    size, place,
  };
}

describe("a document's render plan", () => {
  // Its numbers are held below ("the plan's whole pixels") and, as they come out in a
  // save's calls, by saveDocument.calls.test.js.
  for (const [group, make] of Object.entries(GROUPS)) {
    it(`draws what the document shows, in its order, as it says: ${group}`, () => {
      for (const entry of make()) {
        const layouts = layoutsOf(entry);
        const plan = planOf(entry, { layouts });
        const image = imageOf(plan);
        const today = todays(entry, layouts);
        const at = entry.name;
        // What is drawn, in the order it is drawn: the strong invariant of R2's C1.
        expect(drawOrder(plan), at).toEqual(today.ids);
        expect(plan.fill, at).toEqual({ drawn: today.padActive, fill: today.fill });
        expect(image.style, at).toEqual(today.style);
        expect(plan.ops.find(({ op }) => op === "camera")?.spec ?? null, at).toEqual(today.camera);
        expect(image.source.edit, at).toEqual(today.edit);
        // The depth goes with the photo, on the pixels the plan draws it with (R4's C7: the
        // save before put it by the crop's corner, today's), clipped to it in margins.
        const rect = { x: image.place.x, y: image.place.y, width: image.place.w, height: image.place.h };
        expect(image.masks?.depth ?? null, at).toEqual(today.depth && {
          feather: today.depth.feather, matrix: image.source.matrix, clip: today.padActive ? rect : null,
        });
        expect(plan.ops.findIndex(({ op }) => op === "image"), at).toBe(today.camera ? 1 : 0);
      }
    });
  }

  it("draws what the editor drew at every step of a long random edit, in its order", () => {
    const { history, env, photo } = runEdit(1, newReport());
    const docs = history.steps.map(({ doc }) => doc);
    expect(docs.length).toBeGreaterThan(20);
    for (const doc of docs) {
      const layouts = createBoardLayout({ s1: photo.s1, blobs: history.blobs, env: () => env });
      const entry = { doc, s1: photo.s1, blobs: history.blobs, exif: null };
      expect(drawOrder(planOf(entry, { layouts }))).toEqual(todays(entry, layouts).ids);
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

  // R2's question 8: none of it is in the file. A template's element is the template's,
  // wherever it is.
  it("has nothing in it that the user moved wholly off the artboard", () => {
    for (const name of ["layers/off-board", "layers/off-board-bare"]) {
      const entry = named(name);
      const layouts = layoutsOf(entry);
      const layout = layouts.layoutOf(entry.doc);
      const [away] = seenLeaves(entry.doc, layout);
      expect(isOffBoard(layout, away.id), name).toBe(true);
      const plan = planOf(entry, { layouts });
      expect(drawOrder(plan), name).toEqual([]);
      expect(plan.need.masks, name).toEqual([]);
    }
    // The same text on the artboard is drawn.
    expect(drawOrder(planOf(named("layers/margin-text")))).toHaveLength(2);
    // What is attached to the photo is the photo's wherever it is, also wholly past the
    // artboard's edge (e2e 141): the layout has no box of it (boardLayout.js layoutOf), so
    // where the photo puts it says, by its words' width (the layout's measure). Without one
    // it is drawn, out of sight.
    const plain = named("layers/text-plain");
    const [words] = photoOf(plain.doc).children;
    const { measure } = corpusEnv(plain.exif);
    const at = (u) => mapAttached(plain.doc, (child) => ({ ...child, anchor: { u, v: 0.5 } }));
    const drawn = (doc, more) => drawOrder(planDocument(doc, layoutsOf(plain).layoutOf(doc), EXPORT, { sources: sourcesOf(plain), ...more }));
    expect(isOffBoard(layoutsOf(plain).layoutOf(at(1.9)), words.id)).toBe(false);
    expect(drawn(at(1.9), { measure })).toEqual([]);
    expect(drawn(at(1.9))).toEqual([words.id]);
    // Its words a little on the artboard still: drawn.
    expect(drawn(at(1.02), { measure })).toEqual([words.id]);
    const witness = named("layers/off-board-attached");
    expect(drawn(witness.doc, { measure })).toEqual([]);
    expect(layoutsOf(witness).offBoardOf(witness.doc)).toEqual(photoOf(witness.doc).children.map(({ id }) => id));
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

  // A slice is no target (R3): the export, cut into panels (saveDocument).
  it("is of an export, a thumbnail, a view or a layer alone, and there is no slice", () => {
    const entry = named("layers/text-plain");
    const layout = layoutsOf(entry).layoutOf(entry.doc);
    const sources = sourcesOf(entry);
    for (const [target, refused] of [
      [{ kind: "slice" }, /there is no target "slice"/],
      [{ kind: "print" }, /there is no target "print"/],
      [{ kind: "view" }, /a view is drawn at a scale above 0, not undefined/],
      [{ kind: "view", scale: 0 }, /above 0, not 0/],
      [{ kind: "layer", stage: "finished" }, /not "finished" \(not yet\)/],
      [{ kind: "layer" }, /geometry, before-lut, plain, not "undefined"/],
      [{ kind: "layer", stage: "plain" }, /its \{ w, h \} is the target's tier/],
      [{ kind: "layer", stage: "before-lut" }, /`maxEdge` long/],
      [{ kind: "layer", stage: "geometry", id: "text-1" }, /"text-1" is not the photo/],
    ]) {
      expect(() => planDocument(entry.doc, layout, target, { sources }), JSON.stringify(target)).toThrow(refused);
    }
    expect(planDocument(entry.doc, layout, { kind: "view", scale: 0.5 }, { sources }).target).toEqual({ kind: "view", scale: 0.5 });
    const photoId = photoOf(entry.doc).id;
    expect(imageOf(planDocument(entry.doc, layout, { kind: "layer", stage: "geometry", id: photoId }, { sources })).id).toBe(photoId);
  });

  // What is seen (the stage, the split tool's picture; R4's 丙 1): the export at the photo's
  // own size, drawn smaller by the scale, field for field, but that nothing is encoded. Every
  // document of the corpus, at its size, about a third and a twentieth.
  describe("of a view", () => {
    for (const [group, make] of Object.entries({ ...GROUPS, ...marginGroups() })) {
      it(`is the export at the photo's own size times its scale: ${group}`, () => {
        for (const entry of make()) {
          const layout = layoutsOf(entry).layoutOf(entry.doc);
          const sources = sourcesOf(entry);
          for (const scale of [1, 0.37, 0.05]) {
            const at = `${entry.name} at ${scale}`;
            const view = () => planDocument(entry.doc, layout, { kind: "view", scale }, { sources });
            let exported;
            try {
              exported = planDocument(entry.doc, layout, { kind: "export", native: true }, { sources, shrink: scale });
            } catch (error) {
              // Too thin to be drawn that small: the view says so as the export does.
              expect(view, at).toThrow(error.message);
              continue;
            }
            const { target, encode, ...drawn } = view();
            const { target: _export, encode: _file, ...asExported } = exported;
            expect(target, at).toEqual({ kind: "view", scale });
            expect(encode, at).toBeNull();
            expect(drawn, at).toEqual(asExported);
          }
        }
      });
    }

    // At a width (R5's C5b: the framed stage at the artboard's width on screen, in its px):
    // what a save at that width (Export size, a width) plans, field for field but the target
    // and that nothing is encoded; at the photo's own width or past it, its own (the view at
    // scale 1). Every document of the corpus, at ten widths short of its own and two past.
    const SHORT = [0.97, 0.9, 0.81, 0.73, 0.6, 0.47, 0.33, 0.21, 0.12, 0.05];
    for (const [group, make] of Object.entries({ ...GROUPS, ...marginGroups() })) {
      it(`at a width is the export saved at that width: ${group}`, () => {
        for (const entry of make()) {
          const layout = layoutsOf(entry).layoutOf(entry.doc);
          const sources = sourcesOf(entry);
          const own = stageOwnWidthOf(entry.doc, layout, entry.s1);
          expect(own, entry.name).toBeGreaterThan(0);
          let compared = 0;
          for (const width of [...new Set(SHORT.map((f) => Math.max(1, Math.floor(own * f))))]) {
            const at = `${entry.name} at ${width} of ${own}`;
            const view = () => planDocument(entry.doc, layout, { kind: "view", width }, { sources });
            const doc = patchBoard(entry.doc, { export: { ...boardOf(entry.doc).export, scale: { mode: "width", px: width } } });
            let saved;
            try {
              saved = planDocument(doc, layout, EXPORT, { sources });
            } catch (error) {
              // Too thin to be drawn that small: the view says so as the save does.
              expect(view, at).toThrow(error.message);
              continue;
            }
            const { target, encode, ...drawn } = view();
            const { target: _export, encode: _file, ...asSaved } = saved;
            expect(target, at).toEqual({ kind: "view", width });
            expect(encode, at).toBeNull();
            expect(drawn, at).toEqual(asSaved);
            // Never capped below the own width (the plan's 2b): the lattice is that wide.
            expect(drawn.size.w, at).toBe(width);
            compared += 1;
          }
          // Not only widths too thin to draw: most of the ten are planned.
          expect(compared, entry.name).toBeGreaterThanOrEqual(5);
          for (const width of [own, own + 13]) {
            const at = `${entry.name} at ${width}, its own ${own}`;
            const { target, ...drawn } = planDocument(entry.doc, layout, { kind: "view", width }, { sources });
            const { target: _one, ...asOwn } = planDocument(entry.doc, layout, { kind: "view", scale: 1 }, { sources });
            expect(target, at).toEqual({ kind: "view", width });
            expect(drawn, at).toEqual(asOwn);
          }
        }
      });
    }

    it("at a width is a whole number of px, 1 or more, and not a scale too", () => {
      const entry = named("frame/bar-id/3x2");
      const layout = layoutsOf(entry).layoutOf(entry.doc);
      const sources = sourcesOf(entry);
      for (const [target, refused] of [
        [{ kind: "view", width: 0 }, /a width of whole px, 1 or more, not 0/],
        [{ kind: "view", width: 1.5 }, /not 1.5/],
        [{ kind: "view", width: Number.NaN }, /not null/],
        [{ kind: "view", width: null }, /not null/],
        [{ kind: "view", width: 900, scale: 1 }, /at a width or at a scale, not both/],
      ]) {
        expect(() => planDocument(entry.doc, layout, target, { sources }), JSON.stringify(target)).toThrow(refused);
      }
      expect(planDocument(entry.doc, layout, { kind: "view", width: 1 }, { sources }).size.w).toBe(1);
    });

    // Where the photo's own lattice is not known (no pixels), a width is not what the document
    // asks: the photo's own, as at scale 1 (savedInR would read the document's export).
    it("at a width without the photo's pixels is the photo's own, never the document's export", () => {
      const entry = named("frame/bar-id/3x2");
      const doc = patchBoard(entry.doc, { export: { ...boardOf(entry.doc).export, scale: { mode: "long-edge", px: 900 } } });
      const layout = layoutsOf(entry).layoutOf(doc);
      const { target: _w, ...drawn } = planDocument(doc, layout, { kind: "view", width: 700 }, { sources: {} });
      const { target: _s, ...asOwn } = planDocument(doc, layout, { kind: "view", scale: 1 }, { sources: {} });
      expect(drawn.exportScale).toEqual({ mode: "native" });
      expect(drawn).toEqual(asOwn);
      expect(stageOwnWidthOf(doc, layout, null)).toBeNull();
    });

    // The corpus saves every document at the photo's own size; one saved at a width or a long
    // edge is seen at the photo's own size all the same, not at the size it is saved at.
    it("is the photo's own size times its scale, of a document saved at a width or a long edge", () => {
      for (const name of ["layers/lut-margins", "frame/bar-id/3x2", "frame/camera-screen/3x2/screen"]) {
        const entry = named(name);
        const layout = layoutsOf(entry).layoutOf(entry.doc);
        const sources = sourcesOf(entry);
        for (const scale of [{ mode: "width", px: 1080 }, { mode: "long-edge", px: 900 }]) {
          const doc = patchBoard(entry.doc, { export: { ...boardOf(entry.doc).export, scale } });
          const saved = planDocument(doc, layout, EXPORT, { sources });
          for (const k of [1, 0.37]) {
            const at = `${name}, ${scale.mode} ${scale.px}, at ${k}`;
            const { target: _view, encode: _none, ...drawn } = planDocument(doc, layout, { kind: "view", scale: k }, { sources });
            const { target: _export, encode: _file, ...asExported } = planDocument(doc, layout, { kind: "export", native: true }, { sources, shrink: k });
            expect(drawn, at).toEqual(asExported);
            // A document for which that is another size than it is saved at.
            if (k === 1) expect(drawn.size, at).not.toEqual(saved.size);
          }
        }
      }
    });
  });

  // A layer alone (R4's 丙 13): the photo's picture, at three stages, and nothing else.
  describe("of a layer alone", () => {
    const S1 = { w: 6007, h: 4001 };
    const TIER = { w: 2200, h: 1465 };
    const layerOf = (legacy, target, s1 = S1) => {
      const doc = photoDoc({ s1, photo: { geometry: geometryFromLegacy(legacy) } });
      const sid = photoOf(doc).source.sid;
      const layout = resolveArtboard(doc, { ...envOf(EXIF["Canon R5"]), renditions: { [sid]: s1 }, version: 1 });
      return planDocument(doc, layout, { kind: "layer", ...target }, { sources: { [sid]: { ...s1, downsampled: false } } });
    };

    it("is one op, the photo's picture: no background, camera, node or depth, nothing encoded", () => {
      for (const name of ["layers/lut-margins", "layers/camera-stack-sticker", "layers/lut-text"]) {
        const entry = named(name);
        const layout = layoutsOf(entry).layoutOf(entry.doc);
        const photo = photoOf(entry.doc);
        const exported = imageOf(planOf(entry));
        for (const target of [
          { stage: "geometry" }, { stage: "before-lut", maxEdge: 280 }, { stage: "plain", tier: { w: entry.s1.w / 4, h: entry.s1.h / 4 } },
        ]) {
          const at = `${name} ${target.stage}`;
          const plan = planDocument(entry.doc, layout, { kind: "layer", ...target }, { sources: sourcesOf(entry) });
          expect(plan.ops.map(({ op }) => op), at).toEqual(["image"]);
          expect(plan.fill, at).toEqual({ drawn: false, fill: null });
          expect(plan.encode, at).toBeNull();
          expect(drawOrder(plan), at).toEqual([]);
          const image = imageOf(plan);
          expect(image, at).toMatchObject({ id: photo.id, style: null, masks: null, children: [], place: { x: 0, y: 0, ...plan.size } });
          // Graded where it is as it is seen; before the LUT, and of the geometry, not.
          expect(image.adjust, at).toEqual(target.stage === "plain" ? exported.adjust : []);
          expect(plan.need.adjustments.length, at).toBe(target.stage === "plain" ? exported.adjust.length : 0);
          expect(Number.isInteger(plan.size.w) && Number.isInteger(plan.size.h), at).toBe(true);
        }
      }
      expect(imageOf(planOf(named("layers/lut-margins"))).adjust.length).toBeGreaterThan(0);
    });

    // R4's 6.1: the layer's geometry is the sticker tool's region (planRegion, from
    // renderPhotoRegion.js).
    it("of the geometry is the region of the photo at its own pixels, the long edge to 4096", () => {
      for (const legacy of [{}, { quarterTurns: 1, flipX: true, freeAngle: 12.5 }, { quarterTurns: 3, normalizedCrop: { x: 0.1, y: 0.2, width: 0.7, height: 0.6 } }]) {
        const region = { cx: 0.3, cy: 0.35, w: 0.22, h: 0.16 };
        for (const [s1, given] of [[S1, {}], [S1, { region }], [{ w: 8256, h: 5504 }, {}], [S1, { region, maxEdge: 300 }]]) {
          const plan = layerOf(legacy, { stage: "geometry", ...given }, s1);
          const want = planRegion({ geometry: geometryFromLegacy(legacy), region: given.region ?? null, s1, maxEdge: given.maxEdge });
          const at = JSON.stringify([legacy, s1, given]);
          expect(plan.size, at).toEqual(want.size);
          expect(imageOf(plan).source.matrix, at).toEqual(want.matrix);
          expect(imageOf(plan).geometry, at).toEqual(want.geometry);
          expect(imageOf(plan).k, at).toBe(want.scale);
          expect(Math.max(plan.size.w, plan.size.h), at).toBeLessThanOrEqual(given.maxEdge ?? REGION_MAX_EDGE);
        }
      }
    });

    // renderPhotoRegion.test.js's, of the plan: not made smaller nor straightened, each pixel
    // of the box on screen is copied as it is, turned and mirrored like it.
    it("of the geometry copies the very pixels that are in the box on screen, turned and mirrored like it", () => {
      const W = 60;
      const H = 40;
      const photo = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => y * W + x));
      const mirror = { x: (rows) => rows.map((row) => [...row].reverse()), y: (rows) => [...rows].reverse() };
      const turnRight = (rows) => rows[0].map((_, x) => rows.map((row) => row[x]).reverse());
      for (const quarterTurns of [0, 1, 2, 3]) {
        for (const [flipX, flipY] of [[false, false], [true, false], [false, true]]) {
          let onScreen = photo;
          if (flipX) onScreen = mirror.x(onScreen);
          if (flipY) onScreen = mirror.y(onScreen);
          for (let i = 0; i < quarterTurns; i += 1) onScreen = turnRight(onScreen);
          const box = { x: 5, y: 3, w: 13, h: 21 };
          const s2 = { w: onScreen[0].length, h: onScreen.length };
          const plan = layerOf({ quarterTurns, flipX, flipY }, {
            stage: "geometry",
            region: { cx: (box.x + box.w / 2) / s2.w, cy: (box.y + box.h / 2) / s2.h, w: box.w / s2.w, h: box.h / s2.h },
          }, { w: W, h: H });
          expect(plan.size).toEqual({ w: box.w, h: box.h });
          const back = affine.invert(imageOf(plan).source.matrix);
          const drawn = Array.from({ length: box.h }, (_, y) => Array.from({ length: box.w }, (_, x) => {
            const [px, py] = affine.apply(back, [x + 0.5, y + 0.5]);
            return photo[Math.floor(py)][Math.floor(px)];
          }));
          expect(drawn).toEqual(onScreen.slice(box.y, box.y + box.h).map((row) => row.slice(box.x, box.x + box.w)));
        }
      }
    });

    // renderPhotoRegion.test.js's too: made smaller, each side by its own rounding, the box
    // corner to corner on the picture, a thin one's long side not cut by what its short one is.
    it("made smaller puts the box corner to corner on its picture, each side rounded on its own", () => {
      for (const { s1, legacy, maxEdge } of [
        { s1: { w: 8256, h: 5504 }, legacy: { normalizedCrop: { x: 0, y: 0.4 - 125.5 / 5504, width: 1, height: 251 / 5504 } }, maxEdge: 4096 },
        { s1: { w: 4200, h: 40 }, legacy: { quarterTurns: 1, flipX: true }, maxEdge: 4096 },
        { s1: { w: 9000, h: 6000 }, legacy: { freeAngle: -12.5, normalizedCrop: { x: 0.1, y: 0.49, width: 0.8, height: 0.02 } }, maxEdge: 4096 },
        { s1: S1, legacy: { quarterTurns: 3, freeAngle: 12.5 }, maxEdge: 280 },
      ]) {
        for (const stage of ["geometry", "before-lut"]) {
          const plan = layerOf(legacy, { stage, maxEdge }, s1);
          const image = imageOf(plan);
          const frames = makeFrames(image.geometry, { s1 });
          const { w, h } = frames.s3;
          const at = JSON.stringify([s1, legacy, stage]);
          expect(image.k, at).toBeLessThan(1);
          expect(Math.max(plan.size.w, plan.size.h), at).toBe(maxEdge);
          expect(Math.abs(plan.size.w - w * image.k), at).toBeLessThanOrEqual(0.5);
          expect(Math.abs(plan.size.h - h * image.k), at).toBeLessThanOrEqual(0.5);
          const corners = affine.quad(affine.mul(image.source.matrix, frames.M("S3", "S1")), { x: 0, y: 0, w, h });
          const own = affine.quad(affine.identity(), { x: 0, y: 0, ...plan.size });
          corners.forEach(([x, y], i) => {
            expect(Math.abs(x - own[i][0]), at).toBeLessThan(1e-9);
            expect(Math.abs(y - own[i][1]), at).toBeLessThan(1e-9);
          });
        }
      }
    });

    // The LUT thumbnails' (useLutTool, lutThumb.js): cut and straightened, 280 long, not
    // graded, and no region.
    it("before its LUT is the crop, straightened, `maxEdge` long, whatever region is asked", () => {
      const legacy = { quarterTurns: 1, freeAngle: 7, normalizedCrop: { x: 0.1, y: 0.2, width: 0.7, height: 0.6 } };
      const plan = layerOf(legacy, { stage: "before-lut", maxEdge: 280, region: { cx: 0.3, cy: 0.3, w: 0.1, h: 0.1 } });
      const want = planRegion({ geometry: geometryFromLegacy(legacy), s1: S1, maxEdge: 280 });
      expect(plan.size).toEqual(want.size);
      expect(imageOf(plan).source.matrix).toEqual(want.matrix);
      // Never larger than the photo's own pixels.
      expect(layerOf({}, { stage: "before-lut", maxEdge: 280 }, { w: 200, h: 100 }).size).toEqual({ w: 200, h: 100 });
    });

    // The file's cut on the turned picture (pictureCut.test.js): what the layout samples, the
    // photo row's and the templates' thumbnails (usePlainLayer).
    it("as it is seen is the preview's cut of its turned picture, in that picture's whole pixels", () => {
      for (const legacy of [
        {}, { quarterTurns: 1, flipX: true }, { freeAngle: 7, normalizedCrop: { x: 0.1, y: 0.2, width: 0.7, height: 0.6 } },
        { quarterTurns: 3, freeAngle: -12.5, normalizedCrop: { x: 0.23, y: 0.11, width: 0.41, height: 0.57 } },
        { normalizedCrop: { x: 0.6, y: 0.7, width: 0.4003, height: 0.3001 } },
      ]) {
        const geometry = geometryFromLegacy(legacy);
        const tier = legacy.quarterTurns % 2 ? { w: TIER.h, h: TIER.w } : TIER;
        const plan = layerOf(legacy, { stage: "plain", tier });
        const image = imageOf(plan);
        const freeAngle = legacy.freeAngle ?? 0;
        const cut = pictureCutOf(geometry, { s1: S1, size: tier });
        const at = JSON.stringify(legacy);
        expect(image.source.cut, at).toEqual(cut);
        expect(plan.size, at).toEqual({ w: cut.width, h: cut.height });
        // Its matrix is where the cut puts the photo's pixels: the cut's corners are those of
        // the box it is turned about.
        const frames = makeFrames(geometry, { s1: S1 });
        const onTier = affine.mul(affine.scale(tier.w / frames.s2.w, tier.h / frames.s2.h), frames.M("S1", "S2"));
        const middle = affine.apply(affine.mul(image.source.matrix, affine.invert(onTier)), [cut.x + cut.width / 2, cut.y + cut.height / 2]);
        const wanted = freeAngle ? [cut.width / 2, cut.height / 2] : [cut.width / 2 + cut.x - Math.round(cut.x), cut.height / 2 + cut.y - Math.round(cut.y)];
        middle.forEach((v, i) => expect(v, at).toBeCloseTo(wanted[i], 9));
      }
      // The picture it is cut of is the target's: a plan without the photo's pixels has the
      // size all the same.
      const doc = photoDoc({ s1: S1, photo: { geometry: geometryFromLegacy({}) } });
      const layout = resolveArtboard(doc, { ...envOf(EXIF["Canon R5"]), renditions: {}, version: 1 });
      const unknown = planDocument(doc, layout, { kind: "layer", stage: "plain", tier: TIER }, { sources: {} });
      expect(unknown.size).toEqual({ w: TIER.w, h: TIER.h });
      expect(imageOf(unknown).source.matrix).toBeNull();
    });
  });

  // A template's thumbnail (R2's C9): of a small picture of the photo, at that picture's own
  // size whatever the export says, a JPEG of quality 82, nothing behind the subject.
  describe("of a thumbnail", () => {
    const SMALL = { w: 240, h: 160 };
    const thumbnailOf = (entry, { doc = entry.doc, maxEdge } = {}) => (
      planDocument(doc, layoutsOf(entry).layoutOf(doc), { kind: "thumbnail", maxEdge }, { sources: sourcesOf(entry, SMALL) })
    );
    const exportScaled = (doc, scale) => patchBoard(doc, { export: { ...boardOf(doc).export, scale } });

    it("is the picture's own size, the export's at its native scale, whatever scale the export has", () => {
      const entry = named("frame/bar-id/3x2");
      const native = planDocument(entry.doc, layoutsOf(entry).layoutOf(entry.doc), EXPORT, { sources: sourcesOf(entry, SMALL) });
      const plan = thumbnailOf(entry);
      expect(imageOf(plan)).toMatchObject({ k: 1, place: { w: SMALL.w, h: SMALL.h } });
      expect(plan.size.h).toBeGreaterThan(SMALL.h);
      expect([plan.size, imageOf(plan).place]).toEqual([native.size, imageOf(native).place]);
      expect(thumbnailOf(entry, { doc: exportScaled(entry.doc, { mode: "width", px: 4000 }) }).size).toEqual(plan.size);
      expect(thumbnailOf(entry, { doc: exportScaled(entry.doc, { mode: "factor", k: 3 }) }).size).toEqual(plan.size);
      expect(plan).toMatchObject({ target: { kind: "thumbnail" }, encode: { format: "jpeg", quality: 82 }, exportScale: { mode: "native" }, shrink: 1 });
    });

    it("is drawn smaller where its long edge would be past maxEdge", () => {
      const entry = named("frame/bar-id/3x2");
      const whole = thumbnailOf(entry);
      const plan = thumbnailOf(entry, { maxEdge: 120 });
      expect(plan.shrink).toBeCloseTo(120 / Math.max(whole.size.w, whole.size.h), 9);
      expect(Math.max(plan.size.w, plan.size.h)).toBeLessThanOrEqual(121);
      expect(plan.size.w / plan.size.h).toBeCloseTo(whole.size.w / whole.size.h, 1);
      expect(thumbnailOf(entry, { maxEdge: 10_000 })).toMatchObject({ size: whole.size, shrink: 1 });
    });

    it("has nothing behind the subject: there is no depth to hide it", () => {
      const entry = named("layers/depth-behind");
      expect(planOf(entry).need.masks).toEqual(["depth"]);
      const plan = thumbnailOf(entry);
      expect(plan.need.masks).toEqual([]);
      expect(imageOf(plan).masks).toBeNull();
      expect(drawOrder(plan)).toEqual(drawOrder(planOf(entry)));
    });
  });

  // What the documents of the next two have is not drawn yet, or not sound (validateDoc):
  // they are given to the plan as they are.
  it("refuses a group cut to its box, which nothing draws yet, wherever it is", () => {
    const entry = named("layers/margin-text");
    const layout = layoutsOf(entry).layoutOf(entry.doc);
    const clip = createGroup({ id: "cut", kind: "clip" });
    const onBoard = setBoardChildren(entry.doc, [...boardOf(entry.doc).children, createGroup({ id: "g", children: [clip] })]);
    const onPhoto = withChildren(entry.doc, photoOf(entry.doc).id, [...photoOf(entry.doc).children, clip]);
    for (const doc of [onBoard, onPhoto]) {
      expect(() => planDocument(doc, layout, EXPORT, { sources: sourcesOf(entry) })).toThrow(/"cut" is a group cut to its box/);
    }
  });

  it("draws the background of an artboard turned the other way round, which has no margins but its ratio's", () => {
    const entry = named("edge/4032x3024/crop");
    expect(planOf(entry).fill.drawn).toBe(false);
    const turned = turnedBoard(entry.doc, layoutsOf(entry).layoutOf);
    expect(boardOf(turned).size.aspect).toEqual({ w: expect.any(Number), h: expect.any(Number) });
    expect(planOf(entry, { doc: turned }).fill.drawn).toBe(true);
  });

  it("draws the background in the photo's round corners, with nothing around it", () => {
    const entry = named("edge/4032x3024/crop");
    const styled = (style) => planOf(entry, { doc: patchPhoto(entry.doc, { style }) }).fill.drawn;
    expect([styled({ radius: 30, shadow: 0 }), styled({ radius: 0, shadow: 30 })]).toEqual([true, false]);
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

// ── What is in groups ───────────────────────────────────────────────────────────

describe("the plan of what is in groups", () => {
  const entry = () => named("layers/margin-text");
  const planned = (doc) => planOf(entry(), { doc });
  const withinOf = (plan) => Object.fromEntries(drawnNodes(plan).map((item) => [item.id, item.within?.map(({ id, opacity }) => `${id} ${opacity}`)]));
  const opsOf = (plan) => plan.ops.map(({ op, id, opacity }) => [op, op === "image" ? "photo" : id, ...(opacity === undefined ? [] : [opacity])]);

  it("is, of opaque ones, of an empty and of a hidden one, the one of what is in them put there without", () => {
    const doc = crowded(entry().doc);
    const grouped = inGroups(doc);
    const board = [
      createGroup({ id: "empty", opacity: 50 }), createGroup({ id: "hollow", opacity: 50, children: [createGroup({ id: "in-hollow", opacity: 50 })] }),
      createGroup({ id: "hidden", opacity: 50, visible: false, children: [{ ...boardOf(doc).children.at(-1), id: "b3" }] }),
    ];
    const hidden = createGroup({ id: "off", opacity: 50, visible: false, children: [{ ...photoOf(doc).children.at(-1), id: "p4" }] });
    const full = withChildren(setBoardChildren(grouped, [...boardOf(grouped).children, ...board]), photoOf(doc).id, [hidden, ...photoOf(grouped).children]);
    expect(validateDoc(full)).toEqual([]);
    const [{ layout: _has, ...without }, { layout: _hasGroups, ...within }] = [planned(doc), planned(full)];
    // Field by field, the keys with them: no `within` of nothing.
    expect(JSON.stringify(within)).toBe(JSON.stringify(without));
  });

  it("says of each thing the see-through ones it is in, the outermost first, and of those on the artboard where they begin and end", () => {
    const doc = inGroups(crowded(entry().doc), { onPhoto: 80, inner: 50, onBoard: 30 });
    const plan = planned(doc);
    const own = photoOf(entry().doc).children.map(({ id }) => id);
    expect(own).toHaveLength(1);
    const margin = boardOf(entry().doc).children.at(-1).id;
    expect(withinOf(plan)).toEqual({
      [own[0]]: ["on-photo 80"], p1: ["on-photo 80"], p2: ["on-photo 80", "inner 50"], p3: ["on-photo 80", "inner 50"],
      [margin]: undefined, b1: ["on-board 30"], b2: ["on-board 30"],
    });
    expect(opsOf(plan)).toEqual([["image", "photo"], ["node", margin], ["begin", "on-board", 30], ["node", "b1"], ["node", "b2"], ["end", "on-board"]]);
    expect(drawOrder(plan)).toEqual(drawOrder(planned(crowded(entry().doc))));
    // An opaque one between two that are not is not named.
    expect(withinOf(planned(inGroups(crowded(entry().doc), { inner: 50 }))).p2).toEqual(["inner 50"]);
  });

  it("nests what begins and ends, and has neither about what is not drawn", () => {
    const doc = crowded(entry().doc);
    const [b1, b2] = boardOf(doc).children.slice(-2);
    const rest = boardOf(doc).children.slice(0, -2);
    const nested = (more) => setBoardChildren(doc, [...rest, createGroup({ id: "a", opacity: 60, children: [b1, createGroup({ id: "b", opacity: 40, children: [{ ...b2, ...more }] })] })]);
    expect(opsOf(planned(nested())).slice(-6)).toEqual([["begin", "a", 60], ["node", "b1"], ["begin", "b", 40], ["node", "b2"], ["end", "b"], ["end", "a"]]);
    expect(withinOf(planned(nested())).b2).toEqual(["a 60", "b 40"]);
    expect(opsOf(planned(nested({ visible: false }))).slice(-3)).toEqual([["begin", "a", 60], ["node", "b1"], ["end", "a"]]);
    // Wholly off the artboard.
    const away = nested({ place: { h: { edge: "right", d: 5 }, v: { edge: "center", d: 0 }, of: "parent" } });
    expect(opsOf(planned(away)).slice(-3)).toEqual([["begin", "a", 60], ["node", "b1"], ["end", "a"]]);
  });

  it("has the depth of what is in one on the photo", () => {
    const behind = named("layers/depth-behind");
    const doc = inGroups(crowded(behind.doc), { onPhoto: 80 });
    const plan = planOf(behind, { doc });
    expect(plan.need.masks).toEqual(["depth"]);
    expect(imageOf(plan).masks).toEqual(imageOf(planOf(behind)).masks);
  });
});

// ── The whole pixels (latticeOf) ────────────────────────────────────────────────

const ratioOf = (aspect) => {
  if (!aspect) return null;
  if (typeof aspect === "object") return { a: aspect.w, b: aspect.h };
  const [a, b] = String(aspect).split(":").map(Number);
  return { a, b };
};
const sidesOf = ({ size, place }) => ({ left: place.x, top: place.y, right: size.w - place.x - place.w, bottom: size.h - place.y - place.h });

describe("the plan's whole pixels", () => {
  for (const [group, make] of Object.entries(GROUPS)) {
    it(`put the photo on whole pixels inside the file, the size the label says, today's but where it was wrong: ${group}`, () => {
      for (const entry of make()) {
        const layouts = layoutsOf(entry);
        const layout = layouts.layoutOf(entry.doc);
        const plan = planOf(entry, { layouts });
        const image = imageOf(plan);
        const today = todays(entry, layouts);
        const at = entry.name;
        const { place, size } = { place: image.place, size: plan.size };
        const sides = sidesOf({ size, place });
        expect(Object.values(place).every(Number.isInteger), at).toBe(true);
        expect(Math.min(...Object.values(sides)), at).toBeGreaterThanOrEqual(0);
        expect({ w: place.w, h: place.h }, at).toEqual(rasterize(makeFrames(image.geometry, { s1: entry.s1 }), image.k).size);
        expect(exportPixelsOf(entry.doc, layout, entry.s1), at).toEqual(size);
        expect(exportSizeOf(entry.doc, layout, entry.s1), at).toBe(`${size.w} × ${size.h}`);
        // No side the layout leaves bare has a line of the ground.
        for (const side of ["top", "right", "bottom", "left"]) if (layout.pad[side] < 1e-12) expect(sides[side], `${at} ${side}`).toBe(0);
        const camera = plan.ops.some(({ op }) => op === "camera");
        const ratio = ratioOf(boardOf(entry.doc).size.aspect);
        const near = camera ? 2 : 0;
        if (ratio) {
          // Exactly the ratio, or not padded where the photo's edges are the file's.
          const exact = size.w === Math.round((size.h * ratio.a) / ratio.b) || size.h === Math.round((size.w * ratio.b) / ratio.a);
          const kept = size.w === today.size.w && size.h === today.size.h && (sides.left + sides.right === 0 || sides.top + sides.bottom === 0);
          expect(exact || kept, at).toBe(true);
          expect(Math.min(Math.abs(size.w - today.size.w), Math.abs(size.h - today.size.h)), at).toBeLessThanOrEqual(near);
        } else {
          expect(Math.abs(size.w - today.size.w), at).toBeLessThanOrEqual(near);
          expect(Math.abs(size.h - today.size.h), at).toBeLessThanOrEqual(near);
          if (!camera) {
            expect(Math.abs(place.x - today.place.x), at).toBeLessThanOrEqual(0.5);
            expect(Math.abs(place.y - today.place.y), at).toBeLessThanOrEqual(0.5);
          }
        }
      }
    });
  }

  // The numbers of R2's plan (section 8), each a case it names.
  const u = (v) => ({ top: v, right: v, bottom: v, left: v });
  const FRAC = { x: 0.1013, y: 0.0721, width: 0.7777, height: 0.8123 };
  const UNEVEN = { top: 0.0333, right: 0.08, bottom: 0.0717, left: 0.05 };
  const PANO = { x: 0.02, y: 0.41, width: 0.96, height: 0.1234 };
  function caseOf({ s1, crop = null, q = 0, angle = 0, pad = null, aspect = null, tpl = null, scale = null, cropPx = null }) {
    const box = cropPx ? { x: 0.05, y: 0, width: cropPx[0] / s1.w, height: cropPx[1] / s1.h } : crop;
    const legacy = geometryFromLegacy({ quarterTurns: q, freeAngle: angle, normalizedCrop: box });
    // As the crop tool leaves it.
    const geometry = constrainCrop(legacy, d4Dims(legacy.orient, s1.w, s1.h));
    let doc = photoDoc({ s1, photo: { geometry } });
    if (tpl) doc = applyTemplate(doc, componentFromBuiltin({ id: tpl }), { exif: EXIF["Canon R5"] });
    if (pad || aspect) {
      const sized = { ...boardOf(doc).size, ...(pad ? { pad: { ...boardOf(doc).size.pad, ...pad } } : null), ...(aspect ? { aspect } : null) };
      doc = patchBoard(doc, { size: sized, ...(tpl ? null : { fill: { kind: "solid", color: "#ffffff" } }) });
    }
    if (scale) doc = patchBoard(doc, { export: { ...boardOf(doc).export, scale } });
    const layout = resolveArtboard(doc, { ...envOf(EXIF["Canon R5"]), renditions: { [photoOf(doc).source.sid]: s1 }, version: 1 });
    const plan = planDocument(doc, layout, EXPORT, { sources: { [photoOf(doc).source.sid]: { ...s1, downsampled: false } } });
    const { place } = imageOf(plan);
    return { plan, layout, doc, at: `${plan.size.w}x${plan.size.h} photo ${place.w}x${place.h}@${place.x},${place.y}`, sides: sidesOf({ size: plan.size, place }), label: exportSizeOf(doc, layout, s1) };
  }
  const CASES = [
    // Which axis a ratio pads is chosen on the integers (rule-3).
    ["bar-id 1:1 a pixel off the ratio", { s1: { w: 4032, h: 3024 }, crop: { x: 0.1380414993, y: 0.09204167617, width: 0.7239170015, height: 0.8159166477 }, tpl: "bar-id", aspect: "1:1" }, "2919x2919 photo 2919x2467@0,0", { right: 0, bottom: 452 }],
    ["vbar-right 1:1 a pixel off the ratio", { s1: { w: 6000, h: 4000 }, crop: { x: 0.2724841118, y: 0.09729788875, width: 0.4550317764, height: 0.8054042225 }, tpl: "vbar-right", aspect: "1:1" }, "3222x3222 photo 2730x3222@0,0", { right: 492, bottom: 0 }],
    ["a bottom margin, 1:1", { s1: { w: 6000, h: 4000 }, crop: { x: 0.2, y: 0.2, width: 0.44975, height: 0.6013 }, pad: { bottom: 0.122 }, aspect: "1:1" }, "2699x2699 photo 2699x2405@0,0", { bottom: 294 }],
    // A margin on the near side alone, an odd number over: the odd pixel to the near side,
    // so that the far side stays the photo's (nearShare).
    ["a top margin alone, 1:1, an odd number over: the odd pixel to the near side", { s1: { w: 6000, h: 4000 }, crop: { x: 0.2, y: 0.2, width: 0.44975, height: 0.6013 }, pad: { top: 0.0601 }, aspect: "1:1" }, "2699x2699 photo 2699x2405@0,220", { bottom: 74 }],
    ["a left margin alone, 1:1, an odd number over: the odd pixel to the near side", { s1: { w: 4000, h: 6000 }, crop: { x: 0.2, y: 0.2, width: 0.6013, height: 0.44975 }, pad: { left: 0.0601 }, aspect: "1:1" }, "2699x2699 photo 2405x2699@220,0", { right: 74 }],
    // Margins not alike (rule-5).
    ["uneven margins, 4:5", { s1: { w: 4032, h: 3024 }, aspect: "4:5", pad: UNEVEN }, "4425x5531 photo 4032x3024@151,1195", { right: 242, bottom: 1312 }],
    // No margin, an odd number over: the odd pixel to the far side (rule-5).
    ["no margin, 1:1, three over", { s1: { w: 8192, h: 5464 }, cropPx: [5471, 5464], aspect: "1:1" }, "5471x5471 photo 5471x5464@0,3", { bottom: 4 }],
    // Not padded: the photo's edges are the file's, within the layout's tolerance (rule-4).
    ["not padded: 4001 x 4000, 1:1", { s1: { w: 6000, h: 4000 }, cropPx: [4001, 4000], aspect: "1:1" }, "4001x4000 photo 4001x4000@0,0", {}],
    ["not padded: 5469 x 5464, 1:1", { s1: { w: 8192, h: 5464 }, cropPx: [5469, 5464], aspect: "1:1" }, "5469x5464 photo 5469x5464@0,0", {}],
    ["not padded: 2001 x 2000, 1:1", { s1: { w: 3000, h: 2000 }, cropPx: [2001, 2000], aspect: "1:1" }, "2001x2000 photo 2001x2000@0,0", {}],
    // Cameras under their limit (rule-1): no line of the ground, no column of the photo cut.
    ["stacked plain camera, straightened 7°", { s1: { w: 3000, h: 4500 }, angle: 7, tpl: "camera-screen-stack-plain" }, "2050x5632 photo 2050x3075@0,2557", { right: 0, bottom: 0 }],
    ["stacked plain camera, turned and cropped", { s1: { w: 4032, h: 3024 }, q: 1, crop: { x: 0.05, y: 0.1, width: 0.6, height: 0.7 }, tpl: "camera-screen-stack-plain" }, "1814x5086 photo 1814x2822@0,2264", { right: 0, bottom: 0 }],
    ["stacked plain camera, a small crop", { s1: { w: 4032, h: 3024 }, crop: { x: 0.4692, y: 0.0568, width: 0.3461, height: 0.3173 }, tpl: "camera-screen-stack-plain" }, "1395x1944 photo 1395x960@0,984", { right: 0, bottom: 0 }],
    ["stacked camera", { s1: { w: 3000, h: 4500 }, tpl: "camera-screen-stack" }, "2479x6123 photo 2049x3074@215,2588", {}],
    ["screen camera", { s1: { w: 3000, h: 4500 }, tpl: "camera-screen" }, "1935x2766 photo 731x1096@882,1006", {}],
    // An export in pixels: its edge exactly that (rule-6).
    ["long edge 2048, turned, straightened, uneven margins", { s1: { w: 4032, h: 3024 }, q: 1, angle: 0.5, pad: UNEVEN, scale: { mode: "long-edge", px: 2048 } }, "1609x2048 photo 1424x1898@71,47", {}],
    ["long edge 2048, 4:5, uneven margins: pinned on the margins", { s1: { w: 4032, h: 3024 }, aspect: "4:5", pad: UNEVEN, scale: { mode: "long-edge", px: 2048 } }, "1638x2048 photo 1493x1120@56,442", {}],
    // U2: never larger than the photo's own pixels. R2 had this one made larger, 2048x176.
    ["long edge 2048 of a small panorama: its own size", { s1: { w: 120, h: 80 }, crop: PANO, scale: { mode: "long-edge", px: 2048 }, capped: true }, "115x10 photo 115x10@0,0", {}],
    ["width 1600", { s1: { w: 4032, h: 3024 }, crop: FRAC, pad: u(0.05), scale: { mode: "width", px: 1600 } }, "1600x1278 photo 1484x1162@58,58", { right: 58, bottom: 58 }],
    ["half the size", { s1: { w: 4032, h: 3024 }, crop: FRAC, pad: u(0.0333), scale: { mode: "factor", k: 0.5 } }, "1650x1310 photo 1568x1228@41,41", {}],
    // A crop only, a margin, a ratio, the half pixel at the edge.
    ["a crop only", { s1: { w: 4032, h: 3024 }, crop: FRAC }, "3136x2456 photo 3136x2456@0,0", {}],
    ["a margin of 0.0333", { s1: { w: 4032, h: 3024 }, crop: FRAC, pad: u(0.0333) }, "3300x2620 photo 3136x2456@82,82", { right: 82, bottom: 82 }],
    ["a crop, 1:1", { s1: { w: 4032, h: 3024 }, crop: FRAC, aspect: "1:1" }, "3136x3136 photo 3136x2456@0,340", { bottom: 340 }],
    ["a crop, 4:5", { s1: { w: 4032, h: 3024 }, crop: FRAC, aspect: "4:5" }, "3136x3920 photo 3136x2456@0,732", { bottom: 732 }],
    ["a crop, 4:5, margins", { s1: { w: 4032, h: 3024 }, crop: FRAC, aspect: "4:5", pad: u(0.05) }, "3382x4228 photo 3136x2456@123,886", { bottom: 886 }],
    ["a crop, bar-id", { s1: { w: 4032, h: 3024 }, crop: FRAC, tpl: "bar-id" }, "3136x2905 photo 3136x2456@0,0", { bottom: 449 }],
    ["a panorama, 9:16, margins", { s1: { w: 6000, h: 4000 }, crop: PANO, aspect: "9:16", pad: u(0.05) }, "5809x10327 photo 5760x494@25,4917", {}],
    ["the right half of an odd width", { s1: { w: 4001, h: 3001 }, crop: { x: 0.5, y: 0, width: 0.5, height: 1 } }, "2001x3001 photo 2001x3001@0,0", {}],
  ];
  for (const [name, given, at, sides] of CASES) {
    it(`are R2's numbers: ${name}`, () => {
      const got = caseOf(given);
      expect(got.at).toBe(at);
      expect(got.sides).toMatchObject(sides);
      expect(Math.min(...Object.values(got.sides))).toBeGreaterThanOrEqual(0);
      expect(got.label).toBe(`${got.plan.size.w} × ${got.plan.size.h}`);
      const ratio = ratioOf(given.aspect);
      if (ratio && !name.startsWith("not padded")) {
        const { w, h } = got.plan.size;
        expect(w === Math.round((h * ratio.a) / ratio.b) || h === Math.round((w * ratio.b) / ratio.a)).toBe(true);
      }
      if (given.scale?.px) {
        const edge = given.scale.mode === "width" ? got.plan.size.w : Math.max(got.plan.size.w, got.plan.size.h);
        // Asked past the photo's own size, it is that size, and saved as that.
        if (given.capped) {
          expect(edge).toBeLessThan(given.scale.px);
          expect(got.plan.exportScale).toEqual({ mode: "native" });
        } else {
          expect(edge).toBe(given.scale.px);
          expect(got.plan.exportScale).toEqual(given.scale);
        }
      }
    });
  }

  // U2: a width or a long edge never makes the photo larger than its own pixels. What the
  // header says (exportPixelsOf, exportSize) and the file
  // (planDocument) are one size, and the plan says the scale it is saved at.
  describe("never past the photo's own size", () => {
    const NATIVE = { mode: "native" };
    const LONG = (px) => ({ mode: "long-edge", px });
    const of = (given) => {
      const got = caseOf(given);
      return { got, seen: { at: got.at, header: exportPixelsOf(got.doc, got.layout, given.s1), label: got.label, scale: got.plan.exportScale } };
    };
    // Asked past the photo's own size: as with no size asked, and saved at the photo's own.
    const asOwn = (given) => {
      const { got, seen } = of(given);
      expect(seen).toEqual({ ...of({ ...given, scale: null }).seen, scale: NATIVE });
      expect(seen.header).toEqual(got.plan.size);
      return got;
    };

    it("is the photo's own of a 1000 px photo asked for a long edge of 2048", () => {
      expect(asOwn({ s1: { w: 1000, h: 667 }, scale: LONG(2048) }).at).toBe("1000x667 photo 1000x667@0,0");
    });

    it("is the camera's limit of camera-screen asked for 4096, one size in all three places", () => {
      const got = asOwn({ s1: { w: 6000, h: 4000 }, tpl: "camera-screen", scale: LONG(4096) });
      expect(got.plan.size).toEqual({ w: 2545, h: 2156 });
      expect(got.label).toBe("2545 × 2156");
    });

    it("is exactly what is asked short of it: 6000 × 4000 at 2048 is 2048 × 1365", () => {
      const got = caseOf({ s1: { w: 6000, h: 4000 }, scale: LONG(2048) });
      expect(got.plan.size).toEqual({ w: 2048, h: 1365 });
      expect(got.plan.exportScale).toEqual(LONG(2048));
      expect(exportPixelsOf(got.doc, got.layout, { w: 6000, h: 4000 })).toEqual(got.plan.size);
      expect(got.label).toBe("2048 × 1365");
    });

    it("is the photo's own at its own long edge typed in: 3000 × 2000 with margins of 0.1 at 3400, saved by the main process", () => {
      const got = asOwn({ s1: { w: 3000, h: 2000 }, pad: u(0.1), scale: LONG(3400) });
      expect(got.plan.size).toEqual({ w: 3400, h: 2400 });
      const photoOnly = asOwn({ s1: { w: 3000, h: 2000 }, scale: LONG(3000) });
      expect(sharpArgsOf(photoOnly.plan, { api: { has: () => true }, pixelPath: "/p.jpg" })).not.toBeNull();
    });

    // The size the export size's chips go no further than (layers/exportSize, exportLimitOf).
    it("at the photo's own size is that of no size asked, whatever is", () => {
      for (const given of [
        { s1: { w: 6000, h: 4000 }, scale: LONG(2048) },
        { s1: { w: 6000, h: 4000 }, tpl: "camera-screen", scale: LONG(4096) },
        { s1: { w: 3000, h: 2000 }, pad: u(0.1), aspect: "4:5", scale: { mode: "width", px: 1080 } },
        { s1: { w: 4032, h: 3024 }, crop: FRAC, scale: { mode: "factor", k: 0.5 } },
      ]) {
        const { doc, layout } = caseOf(given);
        const own = caseOf({ ...given, scale: null }).plan.size;
        expect(exportPixelsOf(doc, layout, given.s1, { native: true })).toEqual(own);
        // The same without the photo's pixels in the layout.
        const bare = { ...layout, R3: null, pxPerR: null, exportScale: null };
        expect(exportPixelsOf(doc, bare, given.s1, { native: true })).toEqual(own);
      }
    });

    // In whole pixels, as the export sizes' chips are held to it (exportLimitOf): at the limit
    // and past it, the photo's own file; short of it, that many px, but where R and whole
    // pixels round apart and that would put the photo in a box larger than its own on the
    // file, or the file larger on a side, which is the photo's own file too. R alone left a
    // long edge at the limit not the photo's own (a cropped strip then not saved by the main
    // process), and a pixel past it a pixel larger than the photo's own file; the scale held to
    // its own made sizes a few pixels short of it the photo's own where they drew it in the
    // same box at a hair over that scale (the reviews of 2026-12-06).
    it("is decided in whole pixels, against the limit the chips have", () => {
      // What the size asked would draw, held to nothing.
      const asAsked = ({ doc, layout }, s1) => {
        const scale = boardOf(doc).export.scale;
        return latticeOf(makeFrames(photoOf(doc).geometry, { s1 }), layout, { board: boardOf(doc), pxPerR: exportPxPerR(scale, layout.size, null), scale });
      };
      for (const given of [
        { s1: { w: 6000, h: 4000 }, crop: PANO },
        { s1: { w: 6000, h: 4000 }, crop: PANO, q: 1 },
        { s1: { w: 6000, h: 4000 }, aspect: "16:9" },
        { s1: { w: 6000, h: 4000 }, q: 3, angle: 7 },
        { s1: { w: 6000, h: 4000 }, q: 3, angle: 7, pad: u(0.1), aspect: "4:5" },
        { s1: { w: 4032, h: 3024 }, crop: FRAC, pad: UNEVEN },
        { s1: { w: 6000, h: 4000 }, crop: PANO, q: 1, pad: u(0.05), tpl: "camera-screen" },
        { s1: { w: 1000, h: 667 }, crop: PANO, tpl: "camera-screen-stack-plain" },
        { s1: { w: 3000, h: 2000 }, crop: FRAC, pad: u(0.05), aspect: "16:9" },
      ]) {
        const own = caseOf(given);
        const ownPlace = imageOf(own.plan).place;
        const L = Math.max(own.plan.size.w, own.plan.size.h);
        expect(exportLimitOf(own.doc, own.layout, given.s1)).toBe(L);
        for (const px of [L - 4, L - 3, L - 2, L - 1, L, L + 1, 2048]) {
          const got = caseOf({ ...given, scale: LONG(px) });
          const at = `${JSON.stringify(given)} at ${px} (limit ${L})`;
          expect(exportPixelsOf(got.doc, got.layout, given.s1), at).toEqual(got.plan.size);
          expect(got.label, at).toBe(`${got.plan.size.w} × ${got.plan.size.h}`);
          expect(savedScaleOf(got.doc, got.layout, given.s1), at).toEqual(got.plan.exportScale);
          const capped = isNativeScale(got.plan.exportScale);
          if (px >= L) expect(capped, at).toBe(true);
          if (capped) {
            expect(got.plan.size, at).toEqual(own.plan.size);
            expect(imageOf(got.plan).k, at).toBe(imageOf(own.plan).k);
            // Short of the limit, only where what was asked would be larger in whole pixels.
            if (px < L) {
              const asked = asAsked(got, given.s1);
              const larger = asked.photo.w > ownPlace.w || asked.photo.h > ownPlace.h || asked.size.w > own.plan.size.w || asked.size.h > own.plan.size.h;
              expect(larger, at).toBe(true);
            }
          } else {
            const place = imageOf(got.plan).place;
            expect(Math.max(got.plan.size.w, got.plan.size.h), at).toBe(px);
            expect(got.plan.size.w <= own.plan.size.w && got.plan.size.h <= own.plan.size.h, at).toBe(true);
            expect(place.w <= ownPlace.w && place.h <= ownPlace.h, at).toBe(true);
          }
        }
      }
      // Two pixels short of it, that many px: its photo in the box of the photo's own file, at
      // a scale a hair over its own (1.0000014), which is not larger.
      const near = caseOf({ s1: { w: 3000, h: 2000 }, crop: FRAC, pad: u(0.05), aspect: "16:9", scale: LONG(3177) });
      expect([near.plan.size, near.label, near.plan.exportScale]).toEqual([{ w: 3177, h: 1787 }, "3177 × 1787", LONG(3177)]);
      expect(imageOf(near.plan).place).toMatchObject({ w: 2333, h: 1625 });
      expect(caseOf({ s1: { w: 3000, h: 2000 }, crop: FRAC, pad: u(0.05), aspect: "16:9" }).plan.size).toEqual({ w: 3179, h: 1788 });
      // A pixel short of it, that many px where nothing is drawn larger (R alone had it 3840).
      expect(caseOf({ s1: { w: 6000, h: 4000 }, crop: PANO, q: 1, scale: LONG(3839) }).plan.size).toEqual({ w: 3839, h: 740 });
      // A crop and nothing else, at the limit: the photo's own, which the main process saves.
      const strip = caseOf({ s1: { w: 6000, h: 4000 }, crop: PANO, scale: LONG(5760) });
      expect(strip.plan.exportScale).toEqual(NATIVE);
      expect(strip.plan.size).toEqual({ w: 5760, h: 494 });
      expect(sharpArgsOf(strip.plan, { api: { has: () => true }, pixelPath: "/p.jpg" })).not.toBeNull();
    });

    it("is the photo's own once cropped to a pixel short of what was asked: 4096, then a strip 4093 long", () => {
      const strip = { x: 0.1, y: 0.41, width: 0.6822, height: 0.1234 };
      const got = asOwn({ s1: { w: 6000, h: 4000 }, crop: strip, scale: LONG(4096) });
      expect(got.plan.size).toEqual({ w: 4093, h: 494 });
      expect(imageOf(got.plan).k).toBe(1);
    });

    it("is the photo's own once cropped below what was asked: 3000 wide at 2048, then half of it", () => {
      expect(caseOf({ s1: { w: 3000, h: 2000 }, scale: LONG(2048) }).plan.exportScale).toEqual(LONG(2048));
      const got = asOwn({ s1: { w: 3000, h: 2000 }, crop: { x: 0, y: 0, width: 0.5, height: 1 }, scale: LONG(2048) });
      expect(got.plan.size).toEqual({ w: 1500, h: 2000 });
    });
  });

  // D5 of R3: the slices are cut at the photo's own size, whatever size the artboard is
  // exported at. The layout the editor has knows the photo's pixels where anything but the
  // photo is on the artboard, and has the scale it was laid out at (layout.js scaleOf): the
  // document's scale made the photo's own would not do, the native target does.
  describe("of the photo's own size where the target asks for it", () => {
    const NATIVE = { mode: "native" };
    const LONG = (px) => ({ mode: "long-edge", px });
    const nativeOf = ({ doc, layout }, picture) => planDocument(doc, layout, { kind: "export", native: true }, {
      sources: { [photoOf(doc).source.sid]: { downsampled: false, ...picture } },
    });

    it("is the export's at the photo's own size, whatever size it is exported at", () => {
      for (const given of [
        { s1: { w: 6000, h: 4000 }, scale: LONG(2048) },
        { s1: { w: 6000, h: 4000 }, tpl: "bar-id", scale: LONG(2048) },
        { s1: { w: 6000, h: 4000 }, tpl: "camera-screen", scale: LONG(4096) },
        { s1: { w: 3000, h: 2000 }, pad: u(0.1), aspect: "4:5", scale: { mode: "width", px: 1080 } },
        { s1: { w: 4032, h: 3024 }, crop: FRAC, q: 1, angle: 3, scale: { mode: "factor", k: 0.5 } },
        { s1: { w: 4032, h: 3024 }, crop: FRAC },
      ]) {
        const label = JSON.stringify(given);
        const got = caseOf(given);
        const own = caseOf({ ...given, scale: null }).plan;
        const plan = nativeOf(got, given.s1);
        expect(plan.size, label).toEqual(own.size);
        expect(imageOf(plan).place, label).toEqual(imageOf(own).place);
        expect(imageOf(plan).k, label).toBe(imageOf(own).k);
        expect(plan.exportScale, label).toEqual(NATIVE);
        expect(plan.size, label).toEqual(exportPixelsOf(got.doc, got.layout, given.s1, { native: true }));
        expect(drawOrder(plan), label).toEqual(drawOrder(got.plan));
      }
    });

    // bar-id on 6000 × 4000 at a long edge of 2048, the document's scale then made the photo's
    // own: the layout still has 2048 in it.
    it("is not the scale the layout was laid out at", () => {
      const got = caseOf({ s1: { w: 6000, h: 4000 }, tpl: "bar-id", scale: LONG(2048) });
      const doc = patchBoard(got.doc, { export: { ...boardOf(got.doc).export, scale: NATIVE } });
      const sources = { [photoOf(doc).source.sid]: { w: 6000, h: 4000, downsampled: false } };
      expect(planDocument(doc, got.layout, EXPORT, { sources }).size).toEqual({ w: 2048, h: 1615 });
      expect(nativeOf({ doc, layout: got.layout }, { w: 6000, h: 4000 }).size).toEqual({ w: 6000, h: 4732 });
    });

    // Of a smaller picture of the photo (where the whole of it was not decoded): that
    // picture's own size, which the layout's pixels do not change.
    it("is of the picture it is drawn from, where that is smaller than the file", () => {
      const preview = { w: 2200, h: 1467, downsampled: true };
      for (const given of [{ s1: { w: 6000, h: 4000 } }, { s1: { w: 6000, h: 4000 }, tpl: "bar-id", scale: LONG(2048) }]) {
        const got = caseOf(given);
        const plan = nativeOf(got, preview);
        expect(plan.size, JSON.stringify(given)).toEqual(exportPixelsOf(got.doc, got.layout, preview, { native: true }));
        expect(imageOf(plan).source).toMatchObject({ tier: "preview", lattice: { expected: null } });
      }
      expect(nativeOf(caseOf({ s1: { w: 6000, h: 4000 } }), preview).size).toEqual({ w: 2200, h: 1467 });
    });

    it("is the size of no picture where the photo's is not known", () => {
      const got = caseOf({ s1: { w: 6000, h: 4000 }, scale: LONG(2048) });
      expect(planDocument(got.doc, got.layout, { kind: "export", native: true }, { sources: {} }).size).toBeNull();
    });
  });

  // R2's question 4: drawn smaller than its scale says, where a canvas is not that large
  // (saveDocument.js).
  it("drawn smaller are an export of a factor of the scale, its edge in px not held", () => {
    const sources = { [photoOf(caseOf({ s1: { w: 4032, h: 3024 } }).doc).source.sid]: { w: 4032, h: 3024, downsampled: false } };
    const smaller = ({ doc, layout }, shrink) => planDocument(doc, layout, EXPORT, { sources, shrink });
    const full = caseOf({ s1: { w: 4032, h: 3024 }, crop: FRAC, pad: u(0.0333) });
    const half = caseOf({ s1: { w: 4032, h: 3024 }, crop: FRAC, pad: u(0.0333), scale: { mode: "factor", k: 0.5 } });
    const shrunk = smaller(full, 0.5);
    expect([shrunk.size, imageOf(shrunk).place, imageOf(shrunk).k]).toEqual([half.plan.size, imageOf(half.plan).place, imageOf(half.plan).k]);
    expect([full.plan.shrink, shrunk.shrink]).toEqual([1, 0.5]);
    expect(shrunk.exportScale).toEqual({ mode: "native" });
    // 1600 wide, drawn at half: about 800, the same ratio.
    const wide = caseOf({ s1: { w: 4032, h: 3024 }, crop: FRAC, pad: u(0.05), scale: { mode: "width", px: 1600 } });
    const { size } = smaller(wide, 0.5);
    expect(Math.abs(size.w - 800)).toBeLessThanOrEqual(1);
    expect(Math.abs(size.w - (size.h * wide.plan.size.w) / wide.plan.size.h)).toBeLessThanOrEqual(1);
  });

  // Past what a canvas draws at the photo's own pixels, the photo is drawn into its place in
  // one go by its matrix (executors/canvas2d.js): M(S1 → target px) must put every pixel of it
  // where renderContent and composeArtboard put it otherwise. That is: the photo turned and
  // mirrored whole (buildTransformedCanvas, by d4Matrix), the cut out of it straightened about
  // the cut's centre, or without an angle out of its whole pixels (cutRotatedCrop), and the
  // cut scaled into its place.
  it("place the photo by its matrix where it is turned, cut, straightened and scaled into its place, smaller or not", () => {
    const cutOut = ({ x, y, width, height }, angle) => {
      const [w, h] = [Math.max(1, Math.round(width)), Math.max(1, Math.round(height))];
      const turn = angle
        ? affine.mul(affine.translate(w / 2, h / 2), affine.rotateDeg(angle), affine.translate(-(x + width / 2), -(y + height / 2)))
        : affine.translate(-Math.round(x), -Math.round(y));
      return { w, h, turn };
    };
    let checked = 0;
    const off = [];
    for (const entry of Object.values(GROUPS).flatMap((make) => make())) {
      for (const shrink of [1, 0.37]) {
        const layouts = layoutsOf(entry);
        const image = imageOf(planDocument(entry.doc, layouts.layoutOf(entry.doc), EXPORT, { sources: sourcesOf(entry), shrink }));
        const { quarterTurns, flipX, flipY, freeAngle } = image.source.edit;
        const { w: W, h: H } = image.s1;
        const cut = cutOut(image.source.cut, freeAngle);
        const { place } = image;
        const expected = affine.mul(
          affine.translate(place.x, place.y), affine.scale(place.w / cut.w, place.h / cut.h), cut.turn,
          d4Matrix(d4FromLegacy({ quarterTurns, flipX, flipY }), W, H),
        );
        for (const point of [[0, 0], [W, 0], [0, H], [W, H], [W / 3, H / 7]]) {
          const [ax, ay] = affine.apply(image.source.matrix, point);
          const [bx, by] = affine.apply(expected, point);
          if (!(Math.hypot(ax - bx, ay - by) < 1e-6 * Math.max(W, H))) off.push(`${entry.name} at ${shrink}: ${point} to ${ax}, ${ay}, not ${bx}, ${by}`);
        }
        checked += 1;
      }
    }
    expect(off).toEqual([]);
    expect(checked).toBeGreaterThan(300);
  });

  it("keep a box out past the photo (an agent's) as it is: its size, not moved, not cut short", () => {
    const s1 = { w: 1200, h: 800 };
    const geometry = { ...geometryFromLegacy({ normalizedCrop: { x: -0.1, y: 0.2, width: 0.7, height: 0.9 } }), overflow: true };
    const doc = photoDoc({ s1, photo: { geometry } });
    const sid = photoOf(doc).source.sid;
    const layout = resolveArtboard(doc, { ...envOf(EXIF["Canon R5"]), renditions: { [sid]: s1 }, version: 1 });
    const plan = planDocument(doc, layout, EXPORT, { sources: { [sid]: { ...s1, downsampled: false } } });
    const image = imageOf(plan);
    expect(plan.size).toEqual({ w: 840, h: 720 });
    expect(image.place).toEqual({ x: 0, y: 0, w: 840, h: 720 });
    expect(image.source.cut).toEqual({ x: -120, y: 160, width: 840, height: 720 });
    // The main process is not told integers it would move back inside.
    expect(image.source.lattice).toBeNull();
  });

  it("are given to the main process as the integers it cuts, but of a picture smaller than the file", () => {
    const inside = imageOf(planOf(named("source/changed-text")));
    expect(inside.source.lattice.expected).toEqual({ extract: expect.any(Object), bounds: expect.any(Object) });
    expect(imageOf(planOf(named("source/downsampled-text"))).source.lattice).toEqual({ expected: null });
    // A photo straightened and not cropped (an agent's): the size of the photo all the same.
    const s1 = { w: 1200, h: 800 };
    const doc = photoDoc({ s1, photo: { geometry: geometryFromLegacy({ freeAngle: 4 }) } });
    const sid = photoOf(doc).source.sid;
    const layout = resolveArtboard(doc, { ...envOf(EXIF["Canon R5"]), renditions: { [sid]: s1 }, version: 1 });
    const straight = imageOf(planDocument(doc, layout, EXPORT, { sources: { [sid]: { ...s1, downsampled: false } } }));
    expect(straight.source.lattice.expected.extract).toMatchObject({ width: straight.place.w, height: straight.place.h });
  });

  it("are the photo's own on a bare artboard, and never a side less than nothing", () => {
    const frames = makeFrames(geometryFromLegacy({}), { s1: { w: 30, h: 20 } });
    const none = { top: 0, right: 0, bottom: 0, left: 0 };
    const board = { size: { pad: none, aspect: null }, export: { scale: { mode: "native" } } };
    expect(latticeOf(frames, { pad: none, bands: none }, { board, pxPerR: 20 })).toMatchObject({
      size: { w: 30, h: 20 }, photo: { x: 0, y: 0, w: 30, h: 20 }, k: 1, cut: { x: 0, y: 0, width: 30, height: 20 }, short: 20,
    });
    const inward = { ...none, left: -1 };
    expect(() => latticeOf(frames, { pad: inward, bands: none }, { board: { ...board, size: { pad: none } }, pxPerR: 20 })).toThrow(/not inside/);
  });
});
