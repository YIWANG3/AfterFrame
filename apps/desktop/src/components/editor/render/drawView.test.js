// How a view is drawn (drawView.js, R4's 丙 6): the artboard in the backing's px, the
// turned picture 1:1, the photo through one matrix.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { affine, d4Matrix } from "../../../../shared/editGeometry.mjs";
import { createBoardLayout } from "../doc/boardLayout";
import { photoOf } from "../doc/commands";
import { composeArtboard } from "./composeArtboard";
import { drawFramed, drawPhotoBacking, paintPhoto } from "./drawView";
import { imageOf, planDocument } from "./renderPlan";
import { recorder } from "./testing/recordingContext";
import { corpusEnv, corpusGroups } from "./testing/saveCorpus";

let r;
beforeEach(() => {
  r = recorder();
  vi.stubGlobal("document", r.document);
});
afterEach(() => vi.unstubAllGlobals());

const entries = Object.values(corpusGroups()).flatMap((make) => make());
const named = (name) => entries.find((entry) => entry.name === name);

function viewOf(name, scale = 1) {
  const entry = named(name);
  const layout = createBoardLayout({ s1: entry.s1, blobs: entry.blobs, env: () => corpusEnv(entry.exif) }).layoutOf(entry.doc);
  return planDocument(entry.doc, layout, { kind: "view", scale }, { sources: { [photoOf(entry.doc).source.sid]: entry.s1 } });
}

// The calls made on each context, by the name it has.
const callsOn = (on) => r.log.filter(([of]) => of === on).map(([, ...call]) => call);

describe("drawFramed", () => {
  it("draws the artboard in the backing's px: the photo's place and short edge stretched with it", () => {
    for (const name of ["layers/lut-margins", "frame/bar-id/3x2", "frame/camera-screen-stack/3x2/stack"]) {
      const plan = viewOf(name, 0.5);
      expect(plan.fill.drawn, name).toBe(true);
      const backing = { W: 1203, H: Math.round((1203 * plan.size.h) / plan.size.w) };
      const draft = r.picture("draft", 300, 200);
      const camera = plan.ops.find(({ op }) => op === "camera");
      const mockup = camera ? { asset: camera.asset, spec: { ...camera.spec, rotation: 0 }, image: r.picture("camera", 1000, 800) } : null;
      const palette = { top: "#112233", bottom: "#445566" };
      const drawn = r.document.createElement("canvas");
      drawFramed(drawn.getContext("2d"), { plan, draft, palette, camera: mockup, backing });

      const { place, style } = imageOf(plan);
      const k = [backing.W / plan.size.w, backing.H / plan.size.h];
      const contentRect = { x: place.x * k[0], y: place.y * k[1], width: place.w * k[0], height: place.h * k[1] };
      const byHand = r.document.createElement("canvas");
      composeArtboard(byHand.getContext("2d"), {
        W: backing.W, H: backing.H, contentRect, short: Math.min(contentRect.width, contentRect.height), photo: draft,
        fill: plan.fill.fill, photoStyle: style, mockup, palette,
      });
      const [first, second] = [r.nameOf(drawn), r.nameOf(byHand)].map((canvas) => callsOn(`${canvas}.ctx`));
      expect(first.length, name).toBeGreaterThan(2);
      expect(first, name).toEqual(second);
      // The photo where the plan puts it, in the backing's px (last: a stacked camera's
      // display shows it too), unless a camera's screen is all that shows it.
      if (!camera || camera.spec.layout === "stack") {
        expect(first.filter(([method, what]) => method === "drawImage" && what === "draft").at(-1).slice(-4), name)
          .toEqual([contentRect.x, contentRect.y, contentRect.width, contentRect.height]);
      }
      r.log.length = 0;
    }
  });

  it("makes no canvas past `limit` where one is given (the stage's window): the photo blurred behind a frame from a smaller copy; Chromium's where none is", () => {
    const plan = viewOf("frame/bar-id/3x2", 1);
    const blurred = { ...plan, fill: { ...plan.fill, fill: { kind: "derived", mode: "blur", blur: 2 } } };
    const backing = { W: 6000, H: 4000 };
    const limit = { area: 16e6, edge: 4096 };
    // The canvases drawFramed made, as large as they were made.
    const madeBy = (given) => {
      r.log.length = 0;
      const target = r.document.createElement("canvas");
      drawFramed(target.getContext("2d"), { plan: blurred, draft: r.picture("draft", 300, 200), backing, ...(given && { limit: given }) });
      const sizes = new Map();
      for (const [name, side, v] of r.log) if (name !== r.nameOf(target) && (side === "width" || side === "height")) sizes.set(name, { ...sizes.get(name), [side]: v });
      return [...sizes.values()];
    };
    const free = madeBy(null);
    expect(free.length).toBeGreaterThan(0);
    expect(Math.max(...free.map(({ width, height }) => width * height))).toBeGreaterThan(backing.W * backing.H);
    const capped = madeBy(limit);
    expect(capped.length).toBe(free.length);
    for (const { width, height } of capped) {
      expect(width * height).toBeLessThanOrEqual(limit.area);
      expect(Math.max(width, height)).toBeLessThanOrEqual(limit.edge);
    }
  });

  it("is in the plan's px where no backing is given", () => {
    const plan = viewOf("layers/lut-margins", 0.25);
    drawFramed(r.document.createElement("canvas").getContext("2d"), { plan, draft: r.picture("draft", 30, 20) });
    const { place } = imageOf(plan);
    expect(callsOn("c0.ctx").find(([method, what]) => method === "drawImage" && what === "draft").slice(-4)).toEqual([place.x, place.y, place.w, place.h]);
  });
});

describe("drawPhotoBacking", () => {
  it("draws the turned preview 1:1 on a canvas of its size, cleared", () => {
    const canvas = r.document.createElement("canvas");
    const turned = { base: r.picture("turned", 400, 600), graded: null, matrix: affine.identity(), size: { w: 400, h: 600 } };
    expect(drawPhotoBacking(canvas, { turned })).toBe(true);
    expect([canvas.width, canvas.height]).toEqual([400, 600]);
    const calls = callsOn("c0.ctx");
    expect(calls.filter(([method]) => method === "setTransform")).toEqual([["setTransform", 1, 0, 0, 1, 0, 0], ["setTransform", 1, 0, 0, 1, 0, 0]]);
    expect(calls).toContainEqual(["clearRect", 0, 0, 400, 600]);
    expect(calls.filter(([method]) => method === "drawImage")).toEqual([["drawImage", "turned", 0, 0]]);
  });

  it("turns the raster as roiPaint does, and mixes in its graded copy, added", () => {
    const canvas = r.document.createElement("canvas");
    const matrix = d4Matrix({ q: 1, flop: true }, 640, 480);
    const turned = { base: r.picture("raster", 640, 480), graded: r.picture("graded", 640, 480), matrix, size: { w: 480, h: 640 } };
    drawPhotoBacking(canvas, { turned, strength: 0.25 });
    const calls = callsOn("c0.ctx").filter(([method]) => ["setTransform", "drawImage", "globalAlpha", "globalCompositeOperation"].includes(method));
    expect(calls.slice(3)).toEqual([
      ["setTransform", ...affine.toCanvas(matrix)],
      ["globalAlpha", 0.75], ["drawImage", "raster", 0, 0],
      ["globalCompositeOperation", "lighter"], ["globalAlpha", 0.25], ["drawImage", "graded", 0, 0],
      ["setTransform", 1, 0, 0, 1, 0, 0], ["globalAlpha", 1], ["globalCompositeOperation", "source-over"],
    ]);
  });

  it("draws nothing of a picture that has been let go of", () => {
    const canvas = r.document.createElement("canvas");
    const gone = { base: r.picture("gone", 0, 0), graded: null, matrix: affine.identity(), size: { w: 1, h: 1 } };
    expect(drawPhotoBacking(canvas, { turned: gone })).toBe(false);
    expect(callsOn("c0.ctx")).toEqual([]);
  });
});

describe("paintPhoto", () => {
  const image = { source: { matrix: affine.mul(affine.translate(-120.5, -40), affine.rotateDeg(7), affine.scale(0.5)) } };

  it("draws the picture whole in one draw through at · the plan's matrix · its px to the photo's own", () => {
    const toS1 = affine.scale(6000 / 2200, 4000 / 1467);
    const at = affine.translate(-10, -20);
    const ctx = r.document.createElement("canvas").getContext("2d");
    paintPhoto(ctx, { base: r.picture("preview", 2200, 1467), toS1 }, image, { at });
    const m = affine.mul(at, image.source.matrix, toS1);
    expect(callsOn("c0.ctx")).toEqual([
      ["imageSmoothingEnabled", true], ["imageSmoothingQuality", "high"],
      ["setTransform", ...affine.toCanvas(m)], ["drawImage", "preview", 0, 0, 2200, 1467],
    ]);
  });

  it("draws the photo's own pixels at the size given, and its graded copy mixed in, added", () => {
    const ctx = r.document.createElement("canvas").getContext("2d");
    paintPhoto(ctx, { base: r.picture("photo", 6000, 4000), size: { w: 6000, h: 4000 } }, image);
    expect(callsOn("c0.ctx").at(-1)).toEqual(["drawImage", "photo", 0, 0, 6000, 4000]);
    r.log.length = 0;
    paintPhoto(ctx, { base: r.picture("p", 10, 10), graded: r.picture("g", 10, 10) }, image, { strength: 0.4 });
    expect(callsOn("c0.ctx").slice(3)).toEqual([
      ["globalAlpha", 0.6], ["drawImage", "p", 0, 0],
      ["globalCompositeOperation", "lighter"], ["globalAlpha", 0.4], ["drawImage", "g", 0, 0],
      ["globalAlpha", 1], ["globalCompositeOperation", "source-over"],
    ]);
    // At the whole strength, the copy alone; at none, the picture.
    for (const [strength, drawn] of [[1, "g"], [0, "p"]]) {
      r.log.length = 0;
      paintPhoto(ctx, { base: r.picture("p", 10, 10), graded: r.picture("g", 10, 10) }, image, { strength });
      expect(callsOn("c0.ctx").filter(([method]) => method === "drawImage").map(([, what]) => what)).toEqual([drawn]);
    }
  });

  it("draws through whole numbers where the matrix is within a billionth of them: a copy", () => {
    const ctx = r.document.createElement("canvas").getContext("2d");
    const near = { source: { matrix: [1e-13, -1 + 1e-12, 1467.0000000000002, 1, 4e-14, -3e-13, 0, 0, 1] } };
    paintPhoto(ctx, { base: r.picture("preview", 2200, 1467) }, near);
    expect(callsOn("c0.ctx")[2]).toEqual(["setTransform", 0, 1, -1, 0, 1467, 0]);
  });
});
