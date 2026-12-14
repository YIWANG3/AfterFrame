// The canvas executor (canvas2d.js) drawing a plan in memory: a template's thumbnail is
// read back (toDataURL) on the main thread, and every canvas it is drawn on is kept in
// memory for that (R2's C9). A save's canvases are as they were.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { affine, geometryFromLegacy, legacyFromGeometry, makeFrames } from "../../../../../shared/editGeometry.mjs";
import { SoftCanvas } from "../../../../testing/softCanvas";
import { boardOf, patchBoard, patchFeather, photoOf } from "../../doc/commands";
import { resolveArtboard } from "../../doc/layout";
import { openBoard, ownText } from "../../doc/testing/boardEdit";
import { EXIF, envOf } from "../../doc/testing/todaysFrame";
import { thumbnailBase, thumbnailDepth } from "../../doc/thumbnailDoc";
import { createTransition } from "../../doc/transition";
import { getNormalizedCrop } from "../../imageMath";
import { layerDrawer } from "../drawLayers";
import { pickPicture } from "../pickPicture";
import { previewContent, previewContentRect } from "../renderContent";
import { imageOf, planDocument } from "../renderPlan";
import { corpusEnv, corpusGroups, layerGroups } from "../testing/saveCorpus";
import { recorder } from "../testing/recordingContext";
import { cutPicture, gradingInMemory, paint, prepare, run } from "./canvas2d";
import { canvas2d } from ".";

let r;
beforeEach(() => {
  r = recorder();
  vi.stubGlobal("document", r.document);
});
afterEach(() => vi.unstubAllGlobals());

// A text on the photo in a margin.
const entry = Object.values(layerGroups()).flatMap((make) => make()).find(({ name }) => name === "layers/margin-text");

async function drawn(target, { inMemory } = {}) {
  const transition = createTransition({ s1: entry.s1, blobs: entry.blobs, env: () => corpusEnv(entry.exif) });
  const plan = planDocument(entry.doc, transition.layoutOf(entry.doc), target, { sources: { [photoOf(entry.doc).source.sid]: entry.s1 } });
  const picture = r.picture("photo", entry.s1.w, entry.s1.h);
  await run(plan, { picture, pictures: layerDrawer(new Map()), mockupImage: async () => null, blobs: entry.blobs, inMemory }, { kind: "raster" });
  // A canvas's context is the one it is first asked for: [canvas, its options].
  const first = new Map();
  for (const [canvas, method, , options] of r.log) if (method === "getContext" && !first.has(canvas)) first.set(canvas, options);
  return [...first];
}

describe("a plan drawn in memory", () => {
  it("is drawn on canvases kept in memory, every one", async () => {
    const contexts = await drawn({ kind: "thumbnail" }, { inMemory: true });
    expect(contexts.length).toBeGreaterThan(1);
    expect(contexts.filter(([, options]) => options !== JSON.stringify({ willReadFrequently: true }))).toEqual([]);
  });

  it("is not, where it is not asked to be: a save's are as they were", async () => {
    const contexts = await drawn({ kind: "export" });
    expect(contexts.length).toBeGreaterThan(1);
    expect(contexts.filter(([, options]) => options !== null)).toEqual([]);
  });
});

// ── R4's C3: the two halves ─────────────────────────────────────────────────

const ALL = Object.values(corpusGroups()).flatMap((make) => make());
const byName = (name) => ALL.find((each) => each.name === name);
const layoutOf = (doc, of) => createTransition({ s1: of.s1, blobs: of.blobs, env: () => corpusEnv(of.exif) }).layoutOf(doc);
const planOf = (of, target, sources = { [photoOf(of.doc).source.sid]: of.s1 }) => planDocument(of.doc, layoutOf(of.doc, of), target, { sources });
// The same with margins: drawn in a frame.
const framedOf = (of) => ({ ...of, doc: patchBoard(of.doc, { size: { ...boardOf(of.doc).size, pad: { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 } } }) });
// The calls made on a context, by its canvas's name.
const callsOn = (on) => r.log.filter(([of]) => of === `${on}.ctx`).map(([, ...call]) => call);

describe("prepare and paint", () => {
  // A LUT's step as the save's: a canvas of its own, as large.
  const grade = async (canvas) => {
    const graded = document.createElement("canvas");
    graded.width = canvas.width;
    graded.height = canvas.height;
    graded.getContext("2d").drawImage(canvas, 0, 0);
    return graded;
  };
  // Each layer drawn as a call that says which, on which context.
  const drawer = { loadLayerPictures: async () => {}, drawLayersToCtx: (ctx, w, h, layers) => layers.forEach(({ id }) => ctx.fillText(String(id), w, h)) };
  const resOf = (of, graded) => ({
    picture: r.picture("photo", of.s1.w, of.s1.h), grade: graded ? grade : null,
    pictures: drawer, mockupImage: async () => r.picture("camera", 1000, 800), blobs: of.blobs,
  });

  it("draw an export and a thumbnail as run does, call for call", async () => {
    for (const name of ["layers/margin-text", "layers/text-plain", "layers/lut-margins", "layers/camera-stack-sticker", "geometry/o1/q1-a7-fraction/text"]) {
      for (const [target, graded] of [[{ kind: "export" }, false], [{ kind: "export" }, true], [{ kind: "thumbnail", maxEdge: 300 }, false]]) {
        const of = byName(name);
        const at = `${name} ${target.kind}${graded ? " graded" : ""}`;
        const plan = planOf(of, target);
        r = recorder();
        vi.stubGlobal("document", r.document);
        const { canvas } = await run(plan, resOf(of, graded), { kind: "raster" });
        const ran = [r.log, r.nameOf(canvas)];

        r = recorder();
        vi.stubGlobal("document", r.document);
        const assets = await prepare(plan, resOf(of, graded));
        const { content } = assets;
        const asCut = !plan.fill.drawn && !graded && content.width === plan.size.w && content.height === plan.size.h;
        let output = content;
        if (!asCut) {
          output = document.createElement("canvas");
          output.width = plan.size.w;
          output.height = plan.size.h;
        }
        expect(paint(plan, assets, output.getContext("2d")), at).toEqual({ fallback: false });
        expect(ran[0].length, at).toBeGreaterThan(5);
        expect([r.log, r.nameOf(output)], at).toEqual(ran);
      }
    }
  });

  it("are the canvas executor's, beside run", () => {
    expect(canvas2d.prepare).toBe(prepare);
    expect(canvas2d.paint).toBe(paint);
    expect(canvas2d.run).toBe(run);
  });

  // R4's 丙 3: a view without a frame draws the photo in one draw, through the plan's
  // matrix after the picture's px to the photo's own.
  it("draw a view's photo from the picture given in one draw, through the plan's matrix", async () => {
    for (const name of ["layers/text-plain", "geometry/o1/q1-a7-fraction/text", "geometry/o8/q0-a7-centre"]) {
      r = recorder();
      vi.stubGlobal("document", r.document);
      const of = byName(name);
      const plan = planOf(of, { kind: "view", scale: 0.37 });
      expect(plan.fill.drawn, name).toBe(false);
      const preview = { w: Math.round(of.s1.w / 3), h: Math.round(of.s1.h / 3) };
      const toS1 = affine.scale(of.s1.w / preview.w, of.s1.h / preview.h);
      const picture = { base: r.picture("preview", preview.w, preview.h), graded: null, toS1, lower: null };
      const assets = await prepare(plan, {}, { layers: false });
      const canvas = document.createElement("canvas");
      expect(paint(plan, assets, canvas.getContext("2d"), { layers: false, picture }), name).toEqual({ fallback: false });
      const calls = callsOn("c0");
      expect(calls.filter(([method]) => method === "drawImage"), name).toEqual([["drawImage", "preview", 0, 0, preview.w, preview.h]]);
      const [set] = calls.filter(([method]) => method === "setTransform");
      affine.toCanvas(affine.mul(imageOf(plan).source.matrix, toS1)).forEach((v, i) => expect(set[i + 1], name).toBeCloseTo(v, 9));
      expect(calls.at(-1), name).toEqual(["setTransform", 1, 0, 0, 1, 0, 0]);
    }
  });

  it("draw a view in a frame: the photo onto its place, the artboard around it", async () => {
    const of = byName("layers/lut-margins");
    const plan = planOf(of, { kind: "view", scale: 0.5 });
    expect(plan.fill.drawn).toBe(true);
    const picture = { base: r.picture("preview", 600, 400), toS1: affine.scale(of.s1.w / 600, of.s1.h / 400) };
    const canvas = document.createElement("canvas");
    paint(plan, await prepare(plan, {}, { layers: false }), canvas.getContext("2d"), { layers: false, picture, strength: 0 });
    const { place } = imageOf(plan);
    // The photo on a canvas of its place, then that canvas where the plan puts it.
    expect(r.log.filter(([on, key]) => on === "c1" && (key === "width" || key === "height")).map(([, , v]) => v)).toEqual([place.w, place.h, 0, 0]);
    expect(callsOn("c1").filter(([method]) => method === "drawImage")).toEqual([["drawImage", "preview", 0, 0, 600, 400]]);
    const [set] = callsOn("c1").filter(([method]) => method === "setTransform");
    const m = affine.mul(affine.translate(-place.x, -place.y), imageOf(plan).source.matrix, picture.toS1);
    affine.toCanvas(m).forEach((v, i) => expect(set[i + 1]).toBeCloseTo(v, 9));
    expect(callsOn("c0").filter(([method, what]) => method === "drawImage" && what === "c1").at(-1).slice(-4)).toEqual([place.x, place.y, place.w, place.h]);
  });

  // R4's C5: the split tool's photo decoded whole, under a LUT, is cut and graded at its own
  // pixels as an export's is (cutContent), then drawn into its place as an export draws it:
  // not through the plan's matrix.
  it("draw a view from the photo cut and graded already into its place, as an export draws it", async () => {
    for (const name of ["layers/text-plain", "layers/lut-margins"]) {
      r = recorder();
      vi.stubGlobal("document", r.document);
      const of = byName(name);
      const plan = planOf(of, { kind: "view", scale: 0.25 });
      const { place, source } = imageOf(plan);
      const w = Math.round(source.cut.width);
      const h = Math.round(source.cut.height);
      const assets = await prepare(plan, {}, { layers: false });
      const canvas = document.createElement("canvas");
      const picture = { content: r.picture("content", w, h), place };
      expect(paint(plan, assets, canvas.getContext("2d"), { layers: false, picture, strength: 0.5 }), name).toEqual({ fallback: false });
      const drawn = r.log.filter(([, method, what]) => method === "drawImage" && what === "content").map(([, , , ...args]) => args);
      expect(drawn.length, name).toBeGreaterThan(0);
      // The content whole, into the photo's place: nothing turned under it.
      expect(drawn.at(-1).slice(-4), name).toEqual([place.x, place.y, place.w, place.h]);
      const turned = callsOn("c0").filter(([method]) => method === "setTransform").filter((call) => call.slice(1).join() !== "1,0,0,1,0,0");
      expect(turned, name).toEqual([]);
    }
  });

  it("refuse to draw a view from content that has been let go of", async () => {
    const of = byName("layers/text-plain");
    const plan = planOf(of, { kind: "view", scale: 0.25 });
    const ctx = document.createElement("canvas").getContext("2d");
    const picture = { content: r.picture("content", 0, 0), place: imageOf(plan).place };
    expect(paint(plan, await prepare(plan, {}, { layers: false }), ctx, { layers: false, picture })).toEqual({ fallback: true });
    expect(r.log.filter(([, method]) => method === "drawImage")).toEqual([]);
  });

  it("load nothing for a view whose layers are not drawn; for one whose are, what they are drawn with", async () => {
    const of = byName("layers/camera-stack-sticker");
    const plan = planOf(of, { kind: "view", scale: 0.5 });
    const fonts = { load: vi.fn(async () => []) };
    vi.stubGlobal("document", { ...r.document, fonts });
    const asked = () => ({ loadLayerPictures: vi.fn(async () => {}), drawLayersToCtx: vi.fn() });
    const mockupImage = vi.fn(async () => "camera");
    const none = asked();
    const assets = await prepare(plan, { pictures: none, mockupImage, blobs: of.blobs }, { layers: false });
    expect([none.loadLayerPictures.mock.calls.length, mockupImage.mock.calls.length, fonts.load.mock.calls.length]).toEqual([0, 0, 0]);
    expect(assets).toMatchObject({ layers: [], cameraImage: null, content: null });
    const some = asked();
    const loaded = await prepare(plan, { pictures: some, mockupImage, blobs: of.blobs }, { layers: true });
    expect(loaded.layers.length).toBeGreaterThan(0);
    expect(some.loadLayerPictures).toHaveBeenCalledWith(loaded.layers);
    expect(mockupImage).toHaveBeenCalledTimes(1);
    expect(loaded.cameraImage).toBe("camera");
    // A layer alone loads nothing, whatever is asked.
    const alone = asked();
    await prepare(planOf(of, { kind: "layer", stage: "geometry" }), { pictures: alone, mockupImage, blobs: of.blobs });
    expect([alone.loadLayerPictures.mock.calls.length, mockupImage.mock.calls.length]).toEqual([0, 1]);
  });

  it("draw from the picture under the one given where that has been let go of, and say so", async () => {
    const of = byName("layers/text-plain");
    const plan = planOf(of, { kind: "view", scale: 0.25 });
    const assets = await prepare(plan, {}, { layers: false });
    const lower = { base: r.picture("preview", 300, 200), toS1: affine.scale(of.s1.w / 300, of.s1.h / 200) };
    const ctx = document.createElement("canvas").getContext("2d");
    const gone = { base: r.picture("raster", 0, 0), toS1: affine.identity(), lower };
    expect(paint(plan, assets, ctx, { layers: false, picture: gone })).toEqual({ fallback: true });
    expect(callsOn("c0").filter(([method]) => method === "drawImage").map(([, what]) => what)).toEqual(["preview"]);
    r.log.length = 0;
    expect(paint(plan, assets, ctx, { layers: false, picture: { ...gone, lower: null } })).toEqual({ fallback: true });
    expect(callsOn("c0").filter(([method]) => method === "drawImage")).toEqual([]);
    const ungraded = { base: r.picture("raster", 10, 10), graded: r.picture("graded", 0, 0), toS1: affine.identity(), lower };
    expect(paint(plan, assets, ctx, { layers: false, picture: ungraded })).toEqual({ fallback: true });
  });

  it("draw a layer's geometry in one draw through the region's matrix", async () => {
    const of = byName("geometry/o1/q1-a7-fraction/text");
    const plan = planOf(of, { kind: "layer", stage: "geometry" });
    const canvas = document.createElement("canvas");
    paint(plan, await prepare(plan, {}), canvas.getContext("2d"), { picture: { base: r.picture("photo", of.s1.w, of.s1.h) } });
    const calls = callsOn("c0").filter(([method]) => method === "setTransform" || method === "drawImage");
    expect(calls).toEqual([
      ["setTransform", ...affine.toCanvas(imageOf(plan).source.matrix)], ["drawImage", "photo", 0, 0, of.s1.w, of.s1.h], ["setTransform", 1, 0, 0, 1, 0, 0],
    ]);
  });

  // R4's 丙 13: a layer as it is seen is the preview's cut of its turned picture, as
  // the preview made it before the plan (previewContent), with the LUT and without.
  it("draw a plain layer as the preview cuts it, graded or not, call for call", async () => {
    for (const name of ["layers/lut-margins", "geometry/o1/q1-a7-fraction/text", "geometry/o8/q0-a7-centre"]) {
      for (const strength of [null, 0.4, 1]) {
        const of = byName(name);
        const at = `${name} ${strength}`;
        const photo = photoOf(of.doc);
        const { freeAngle } = legacyFromGeometry(photo.geometry);
        const turnedSize = photo.geometry.orient.q % 2 ? { w: 400, h: 600 } : { w: 600, h: 400 };
        const plan = planOf(of, { kind: "layer", stage: "plain", tier: turnedSize });
        const rect = previewContentRect(getNormalizedCrop({ crop: photo.geometry.crop, freeAngle }), turnedSize.w, turnedSize.h, freeAngle);
        expect(plan.size, at).toEqual({ w: rect.width, h: rect.height });

        r = recorder();
        vi.stubGlobal("document", r.document);
        const turned = { base: r.picture("turned", turnedSize.w, turnedSize.h), graded: strength ? r.picture("gradedTurned", turnedSize.w, turnedSize.h) : null };
        const target = document.createElement("canvas");
        paint(plan, await prepare(plan, {}), target.getContext("2d"), { picture: { base: turned.base, turned }, strength: strength ?? 1 });
        const painted = r.log;

        r = recorder();
        vi.stubGlobal("document", r.document);
        const cutToday = previewContent({
          base: r.picture("turned", turnedSize.w, turnedSize.h), graded: strength ? r.picture("gradedTurned", turnedSize.w, turnedSize.h) : null,
          strength: strength ?? 1, rect, freeAngle,
        });
        // The same canvases, one on: the target is c0 there.
        const shifted = (name) => name.replace(/^c(\d+)/, (_, n) => `c${Number(n) + 1}`);
        const today = r.log.map(([on, ...call]) => [shifted(on), ...call.map((v) => (typeof v === "string" && /^c\d+$/.test(v) ? shifted(v) : v))]);
        const made = shifted(r.nameOf(cutToday));
        const cutting = painted.filter(([on]) => !on.startsWith("c0"));
        // The cut, as the preview made it, then let go of once it is drawn on the target.
        expect(cutting, at).toEqual([...today, [made, "width", 0], [made, "height", 0]]);
        expect(painted.filter(([on, method]) => on === "c0.ctx" && method === "drawImage"), at).toEqual([["c0.ctx", "drawImage", made, 0, 0]]);
      }
    }
  });

  // R4's 丙 13: a layer of the geometry and one before the LUT have no LUT in their plan, and
  // are not graded though the picture they are given has its graded copy (pickPicture's,
  // the LUT shown): the LUT thumbnails, the sticker tool's subject.
  it("draw a layer of the geometry and one before the LUT ungraded, from a picture that has its graded copy", async () => {
    const of = byName("layers/lut-margins");
    const frames = makeFrames(photoOf(of.doc).geometry, { s1: of.s1 });
    const turned = photoOf(of.doc).geometry.orient.q % 2 ? [400, 600] : [600, 400];
    const picture = pickPicture({
      preview: r.picture("preview", 600, 400), gradedPreview: r.picture("gradedPreview", 600, 400), gradedId: "lut-1",
      transformedPreview: r.picture("transformedPreview", ...turned), gradedTransformed: r.picture("gradedTransformed", ...turned),
      lutShown: true, frames,
    });
    expect(picture.graded).toBeTruthy();
    for (const target of [{ stage: "geometry" }, { stage: "before-lut", maxEdge: 280 }]) {
      r.log.length = 0;
      const plan = planOf(of, { kind: "layer", ...target });
      expect(imageOf(plan).adjust, target.stage).toEqual([]);
      const canvas = document.createElement("canvas");
      expect(paint(plan, await prepare(plan, {}), canvas.getContext("2d"), { picture }), target.stage).toEqual({ fallback: false });
      const drawn = r.log.filter(([, method]) => method === "drawImage").map(([on, , what]) => [on, what]);
      expect(drawn, target.stage).toEqual([[`${r.nameOf(canvas)}.ctx`, "preview"]]);
    }
  });

  // A plain layer's cut is in px of the turned preview of its tier's size: of the raster, or
  // of a preview of another size, it would be another part of the photo.
  it("refuse to cut a plain layer of the raster, or of a picture of another size than its tier", async () => {
    const of = byName("layers/text-plain");
    const plan = planOf(of, { kind: "layer", stage: "plain", tier: { w: 600, h: 400 } });
    const assets = await prepare(plan, {});
    const ctx = document.createElement("canvas").getContext("2d");
    const raster = r.picture("raster", 1800, 900);
    const asRoi = { base: raster, tier: "roi", turned: { base: raster, graded: null, size: { w: 1800, h: 900 } }, lower: null };
    expect(() => paint(plan, assets, ctx, { picture: asRoi })).toThrow(/plain layer/);
    const larger = r.picture("larger", 1200, 800);
    const otherSize = { base: larger, tier: "preview", turned: { base: larger, graded: null, size: { w: 1200, h: 800 } }, lower: null };
    expect(() => paint(plan, assets, ctx, { picture: otherSize })).toThrow(/plain layer/);
    expect(r.log.filter(([, method]) => method === "drawImage")).toEqual([]);
  });
});

// ── #615: the split tool's picture under a LUT ─────────────────────────────

describe("cutPicture", () => {
  // The calls that cut the photo out of the picture turned: [the canvas cut on, its size, the
  // draw (its picture and where)], and what was graded.
  async function cutOf(of, plan, picture, k) {
    r = recorder();
    vi.stubGlobal("document", r.document);
    const base = r.picture("picture", Math.round(of.s1.w * k), Math.round(of.s1.h * k));
    const copied = [];
    const graded = [];
    const copy = vi.fn(async (canvas) => {
      copied.push(canvas);
      const inMemory = document.createElement("canvas");
      Object.assign(inMemory, { width: canvas.width, height: canvas.height });
      inMemory.getContext("2d", { willReadFrequently: true });
      return inMemory;
    });
    const grade = vi.fn(async (canvas) => {
      const out = document.createElement("canvas");
      Object.assign(out, { width: canvas.width, height: canvas.height });
      graded.push({ canvas, size: [canvas.width, canvas.height], out });
      return out;
    });
    const made = await cutPicture(plan, { base, toS1: picture(base) }, { grade, copy });
    const draws = r.log.filter(([, method]) => method === "drawImage");
    return { made, base, copied, graded, last: draws.at(-1), copy, grade };
  }

  // The crop of a photo turned a quarter and straightened, cut of a picture of it half its
  // size: the same part of it as of the photo itself, at half its pixels, turned by the angle
  // about the same middle; graded after, a copy of it in memory (read in a worker), which is
  // then let go of.
  it("cuts the plan's crop of a smaller picture of the photo at its pixels, turned and straightened, and grades a copy in memory", async () => {
    const of = byName("geometry/o1/q1-a7-fraction/text");
    const plan = planOf(of, { kind: "view", scale: 0.3 });
    const { cut, edit } = imageOf(plan).source;
    expect([edit.quarterTurns, edit.freeAngle]).toEqual([1, 7]);
    const whole = await cutOf(of, plan, () => null, 1);
    const half = await cutOf(of, plan, (base) => affine.scale(of.s1.w / base.width, of.s1.h / base.height), 0.5);
    expect(half.made.place).toEqual(imageOf(plan).place);
    expect(half.graded.map(({ size }) => size)).toEqual([[Math.round(cut.width / 2), Math.round(cut.height / 2)]]);
    expect(whole.graded.map(({ size }) => size)).toEqual([[Math.round(cut.width), Math.round(cut.height)]]);
    // Each draws the turned picture about the crop's middle: of the half one, half as far.
    const [wx, wy] = whole.last.slice(-2);
    const [hx, hy] = half.last.slice(-2);
    expect(hx).toBeCloseTo(wx / 2, 6);
    expect(hy).toBeCloseTo(wy / 2, 6);
    expect(wx).toBeCloseTo(-(cut.x + cut.width / 2), 6);
    // The cut is copied, the copy graded and let go of; what the step gives is the content.
    expect(half.copy).toHaveBeenCalledTimes(1);
    expect(half.graded[0].canvas).not.toBe(half.copied[0]);
    expect(half.graded[0].canvas.width).toBe(0);
    expect(half.made.content.width).toBe(Math.round(cut.width / 2));
  });

  // Not straightened, of a picture half the photo's size: the cut is at fractions of its
  // pixels. The whole pixels around it are cut as they are (nothing resampled before the
  // grade) and graded, and are the content; the cut is the part of them `rect` says, drawn
  // into its place by paint(): where the plan's cut is, not up to half a pixel off, and
  // nothing resampled on the main thread for it.
  it("grades the whole pixels around a straight cut of a smaller picture, the cut a part of them", async () => {
    const of = byName("geometry/o1/q1-a0-fraction/text");
    const plan = planOf(of, { kind: "view", scale: 0.3 });
    const { cut, edit } = imageOf(plan).source;
    expect([edit.quarterTurns, edit.freeAngle]).toEqual([1, 0]);
    const box = { x: cut.x / 2, y: cut.y / 2, w: cut.width / 2, h: cut.height / 2 };
    expect([box.x, box.y, box.w, box.h].some((v) => Math.abs(v - Math.round(v)) > 0.01)).toBe(true);
    const half = await cutOf(of, plan, (base) => affine.scale(of.s1.w / base.width, of.s1.h / base.height), 0.5);
    const [x, y] = [Math.floor(box.x), Math.floor(box.y)];
    const around = { x, y, w: Math.ceil(box.x + box.w) - x, h: Math.ceil(box.y + box.h) - y };
    expect(half.graded.map(({ size }) => size)).toEqual([[around.w, around.h]]);
    const draws = r.log.filter(([, method]) => method === "drawImage");
    const cutDraw = draws.find(([, , , ...args]) => args.length === 8 && args[2] === around.w && args[3] === around.h);
    expect(cutDraw.slice(3)).toEqual([around.x, around.y, around.w, around.h, 0, 0, around.w, around.h]);
    // The graded pixels are the content, kept; the cut is a part of them, nothing drawn of
    // them here.
    expect(half.made.content).toBe(half.graded[0].out);
    expect(half.made.content.width).toBe(around.w);
    expect(r.log.filter(([, method, what]) => method === "drawImage" && what === r.nameOf(half.made.content))).toEqual([]);
    const { rect } = half.made;
    [[rect.x, box.x - around.x], [rect.y, box.y - around.y], [rect.width, box.w], [rect.height, box.h]]
      .forEach(([v, want]) => expect(v).toBeCloseTo(want, 9));
    // Drawn into its place, framed or not: the part, at the place's px.
    for (const framed of [false, true]) {
      const view = framed ? planOf(framedOf(of), { kind: "view", scale: 0.3 }) : plan;
      if (framed) expect(view.fill.drawn).toBe(true);
      const canvas = document.createElement("canvas");
      paint(view, await prepare(view, {}), canvas.getContext("2d"), { picture: half.made, layers: false });
      const draw = r.log.filter(([on, method, what]) => on === `${r.nameOf(canvas)}.ctx` && method === "drawImage" && what === r.nameOf(half.made.content)).at(-1);
      const { place } = imageOf(view);
      [rect.x, rect.y, rect.width, rect.height, place.x, place.y, place.w, place.h]
        .forEach((v, i) => expect(draw[3 + i], `${framed ? "framed" : "alone"}, argument ${i}`).toBeCloseTo(v, 6));
    }
    // Of the photo itself the cut is of whole pixels: cut, graded and given as it is.
    const whole = await cutOf(of, plan, () => null, 1);
    expect(whole.made.content).toBe(whole.graded[0].out);
    expect(whole.made.rect).toBeNull();
    expect(whole.made.content.width).toBe(Math.round(cut.width));
  });

  it("grades nothing, and copies nothing, without a step", async () => {
    const of = byName("geometry/o1/q1-a7-fraction/text");
    const plan = planOf(of, { kind: "view", scale: 0.3 });
    r = recorder();
    vi.stubGlobal("document", r.document);
    const copy = vi.fn();
    const { content } = await cutPicture(plan, { base: r.picture("photo", of.s1.w, of.s1.h), toS1: null }, { copy });
    expect(copy).not.toHaveBeenCalled();
    expect(content.width).toBe(Math.round(imageOf(plan).source.cut.width));
  });
});

describe("gradingInMemory", () => {
  const sized = (width) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = 10;
    return canvas;
  };

  it("grades a copy in memory and lets the copy go once graded", async () => {
    const source = sized(40);
    const inMemory = sized(40);
    const graded = sized(40);
    const out = await gradingInMemory(async (canvas) => (canvas === inMemory ? graded : null), async () => inMemory)(source);
    expect(out).toBe(graded);
    expect([inMemory.width, source.width, graded.width]).toEqual([0, 40, 40]);
  });

  // A step that grades in place gives back what it was given: that is the content, kept.
  it("keeps the copy where the step gives it back", async () => {
    const inMemory = sized(40);
    const out = await gradingInMemory(async (canvas) => canvas, async () => inMemory)(sized(40));
    expect(out).toBe(inMemory);
    expect(out.width).toBe(40);
  });

  it("lets the copy go where the step fails", async () => {
    const inMemory = sized(40);
    await expect(gradingInMemory(async () => { throw new Error("no table"); }, async () => inMemory)(sized(40))).rejects.toThrow("no table");
    expect(inMemory.width).toBe(0);
  });
});

// ── R4's 乙 15: a template's thumbnail, a layer behind the subject ───────────

// On canvases with real pixels: where a red layer over everything shows on a blue photo,
// the red is the mask. The thumbnail is drawn from the small picture of what is seen, the
// depth field of the photo's own pixels.
describe("a thumbnail with a layer behind the subject", () => {
  // Four depths, one to a quarter of the photo, and the red (of 255) each leaves of a
  // layer at 0.5 whose ramp goes from 0.25 to 0.75.
  const DEPTHS = [10, 100, 160, 250];
  const RED = [255, 183, 63, 0];
  const quarter = (u, v) => (v < 0.5 ? 0 : 2) + (u < 0.5 ? 0 : 1);
  const SMALL = { width: 65, height: 117 };

  beforeEach(() => vi.stubGlobal("document", { createElement: () => new SoftCanvas() }));

  function field() {
    const [fw, fh] = [52, 40];
    const canvas = new SoftCanvas(fw, fh);
    for (let i = 0; i < fw * fh; i += 1) {
      const depth = DEPTHS[quarter((i % fw + 0.5) / fw, (Math.floor(i / fw) + 0.5) / fh)];
      canvas.pixels.set([depth, depth, depth, 255], i * 4);
    }
    return { canvas, fw, fh };
  }

  it("hides it where the photo's own depth is near, on what is seen of the photo: turned, straightened and cut", async () => {
    const geometry = geometryFromLegacy({ quarterTurns: 1, flipX: true, freeAngle: 9, normalizedCrop: { x: 0.1, y: 0.2, width: 0.5, height: 0.6 } });
    const { doc } = openBoard().geometry(geometry).run((given) => patchFeather(given, 0.5)).attach(ownText({ zPosition: 0.5 }));
    const small = new SoftCanvas(SMALL.width, SMALL.height);
    const ctx = small.getContext("2d");
    ctx.fillStyle = "#0000ff";
    ctx.fillRect(0, 0, SMALL.width, SMALL.height);
    const base = thumbnailBase(doc, SMALL);
    const seen = thumbnailDepth(doc, SMALL);
    const sources = { [photoOf(base).source.sid]: { w: SMALL.width, h: SMALL.height } };
    const plan = planDocument(base, resolveArtboard(base, envOf(EXIF["Canon R5"])), { kind: "thumbnail", maxEdge: 200 }, { sources, depth: seen });
    const red = (on, width, height) => {
      on.fillStyle = "#ff0000";
      on.fillRect(0, 0, width, height);
    };
    const { canvas } = await run(plan, {
      picture: small, depth: field(), pictures: { loadLayerPictures: async () => {}, drawLayersToCtx: red }, mockupImage: async () => null, inMemory: true,
    }, { kind: "raster" });
    const { place } = imageOf(plan);
    const back = affine.invert(seen.toS1);
    const seenOf = [0, 0, 0, 0];
    for (let y = 0; y < canvas.height; y += 1) {
      for (let x = 0; x < canvas.width; x += 1) {
        const [inX, inY] = [x + 0.5 - place.x, y + 0.5 - place.y];
        if (Math.min(inX, place.w - inX, inY, place.h - inY) < 1.5) continue;
        const [px, py] = affine.apply(back, [(inX * SMALL.width) / place.w, (inY * SMALL.height) / place.h]);
        const [u, v] = [px / seen.s1.w, py / seen.s1.h];
        if (Math.abs(u - 0.5) < 0.04 || Math.abs(v - 0.5) < 0.04) continue;
        const [r, , b] = canvas.at(x, y);
        const q = quarter(u, v);
        expect(Math.abs(r - RED[q]), `${r} at ${x},${y}, not ${RED[q]}`).toBeLessThanOrEqual(2);
        expect(Math.abs(r + b - 255), `${canvas.at(x, y)} at ${x},${y}`).toBeLessThanOrEqual(2);
        seenOf[q] += 1;
      }
    }
    expect(Math.min(...seenOf)).toBeGreaterThan(40);
  });
});
