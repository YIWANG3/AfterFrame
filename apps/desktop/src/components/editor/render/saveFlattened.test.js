// A photo saved with what is on it as a new version of itself, and the edit that goes on over
// that file (doc/flattened.js), by what a save writes of each (saveDocument), on canvases that
// have pixels: the file of the edit as it was, and of the edit after, whose photo is the new
// version's own pixels.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { geometryFromLegacy } from "../../../../shared/editGeometry.mjs";
import { SoftCanvas } from "../../../testing/softCanvas";
import { patchPhoto, photoOf } from "../doc/commands";
import { componentFromBuiltin } from "../doc/components";
import { createEditHistory } from "../doc/editHistory";
import { flattenedPart, onFlattened } from "../doc/flattened";
import { ORIGINAL, sourceIdOf, switchSource } from "../doc/photoSources";
import { EXIF, envOf } from "../doc/testing/todaysFrame";
import { BASE_STATE } from "../state/editorStateModel";
import { createStickerLayer } from "../textState";
import { saveDocument } from "./saveDocument";

let file = null;
vi.mock("./encodeCanvas", () => ({
  encodeCanvas: async (canvas) => {
    file = new SoftCanvas(canvas.width, canvas.height);
    file.pixels.set(canvas.pixels);
    return new Uint8Array();
  },
}));
const api = { has: () => false, saveImage: async () => ({}), quickRegister: async () => ({ asset_id: 2 }) };

beforeAll(() => vi.stubGlobal("document", { createElement: () => new SoftCanvas() }));
afterAll(() => vi.unstubAllGlobals());

const S1 = { w: 120, h: 80 };
const ENV = { ...envOf(EXIF["Canon R5"]), version: 1 };
const PAD = { top: 0.1, right: 0.05, bottom: 0.3, left: 0.15 };

// A ramp each way and a mark: a pixel moved, mirrored or turned shows.
function photo() {
  const canvas = new SoftCanvas(S1.w, S1.h);
  for (let i = 0; i < S1.w * S1.h; i += 1) {
    const [x, y] = [i % S1.w, Math.floor(i / S1.w)];
    const isMark = Math.hypot(x - 40, y - 30) < 5;
    canvas.pixels.set([Math.round((x / (S1.w - 1)) * 255), Math.round((y / (S1.h - 1)) * 255), isMark ? 255 : 60, 255], i * 4);
  }
  return canvas;
}

// Each layer a box of its own colour, at its place.
const COLOURS = { a: "#ff0000", b: "#00ff00", over: "#ffff00", top: "#ff00ff" };
const pictures = {
  drawLayersToCtx(ctx, width, height, layers) {
    for (const { id, x, y, scale } of layers) {
      if (!COLOURS[id]) continue; // a template's words
      const side = scale * width;
      ctx.fillStyle = COLOURS[id];
      ctx.fillRect(x * width - side / 2, y * height - side / 2, side, side);
    }
  },
};
const box = (id, x, y) => createStickerLayer({ stickerPath: `/${id}.png`, naturalWidth: 9, naturalHeight: 9 }, { id, x, y, scale: 0.1 });

// The LUT, the colours turned over.
const grade = (given) => given && (async (canvas) => {
  const out = new SoftCanvas(canvas.width, canvas.height);
  out.pixels.set(canvas.pixels.map((v, i) => (i % 4 === 3 ? v : 255 - v)));
  return out;
});

function opened({ geometry = {}, state = {}, layers = [], template = null }) {
  const h = createEditHistory({ get: () => ({ zoom: 1 }), set: () => {} }, { env: () => ENV });
  h.setPhoto({ s1: S1, source: { assetId: 1, path: "/photos/photo.jpg" } });
  h.setBaseline(BASE_STATE);
  h.record({ ...BASE_STATE, ...state, canvas: { ...BASE_STATE.canvas, ...state.canvas } });
  h.command((doc) => patchPhoto(doc, { geometry: { ...photoOf(doc).geometry, ...geometryFromLegacy({ ...BASE_STATE, ...geometry }) } }));
  if (layers.length) h.commitLayers(layers);
  if (template) h.applyTemplate(componentFromBuiltin({ id: template }));
  return h;
}

// What a save of `doc` writes, its photo drawn from `picture`.
async function saved(h, doc, picture) {
  file = null;
  await saveDocument(doc, {
    layout: h.layoutOf(doc), sources: { [sourceIdOf(doc)]: { picture, pixelPath: "/photos/one.png", version: null } }, pictures, grade, api,
  }, { savePath: "/out/one_edited.png" });
  return file;
}

// Saved as a new version, and gone on with: the file before, the version, and the file after.
async function flattened(h) {
  const { doc } = h.live;
  const before = await saved(h, doc, photo());
  const part = flattenedPart(doc, h.contextOf(doc));
  const version = await saved(h, part.doc, photo());
  const source = { assetId: 2, path: "/photos/photo_edited.png", s1Aspect: version.width / version.height };
  h.changeSource((from) => onFlattened(from, { sid: "s2", source, at: "2026-12-23T09:00:00.000Z", ...part }));
  return { before, version, after: await saved(h, h.live.doc, version), part };
}

// How many px of the two are more than `levels` apart, and how far the furthest is.
function apart(a, b, levels) {
  expect([a.width, a.height]).toEqual([b.width, b.height]);
  return a.pixels.reduce((n, value, i) => n + (Math.abs(value - b.pixels[i]) > levels), 0);
}

const LAYERS = [box("a", 0.3, 0.4), box("b", 0.35, 0.45)];
const OVER = [...LAYERS, box("over", 0.7, 0.98), box("top", 0.72, 0.93)];
const CROP = { crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.6 } };
const LUT = { lut: { id: "L", name: "Look", strength: 1 } };

describe("the edit after a new version of its photo, saved", () => {
  it.each([
    ["layers on it alone", { layers: LAYERS }, []],
    ["layers that hang over its edge, with nothing around it", { layers: OVER }, []],
    ["cut", { geometry: CROP, layers: LAYERS }, []],
    ["turned, mirrored and graded", { geometry: { ...CROP, quarterTurns: 1, flipX: true }, state: LUT, layers: LAYERS }, []],
    ["straightened", { geometry: { ...CROP, freeAngle: 9 }, layers: LAYERS }, []],
    ["in margins", { geometry: CROP, state: { ...LUT, canvas: { pad: PAD } }, layers: LAYERS }, []],
    ["in margins, with layers that reach onto them", { geometry: CROP, state: { ...LUT, canvas: { pad: PAD } }, layers: OVER }, ["over", "top"]],
    ["in a template's margins", { geometry: { quarterTurns: 3 }, layers: OVER, template: "bar-id" }, ["over", "top"]],
  ])("is the file there was: %s", async (_, edit, live) => {
    const h = opened(edit);
    const { before, version, after, part } = await flattened(h);
    expect(part.live).toEqual(live);
    // Not one level: the version's pixels are the file's own, each on its own place.
    expect(apart(before, after, 0)).toBe(0);
    // It is the photo alone, and there is something of it to tell.
    const { photo: { box: at }, size } = h.layoutOf(h.live.doc);
    expect(version.width / after.width).toBeCloseTo(at.w / size.w, 1);
    expect(new Set(version.pixels).size).toBeGreaterThan(40);
  });

  it("has what stayed over what went in, as it was, and the version has not", async () => {
    const h = opened({ state: { canvas: { pad: PAD } }, layers: OVER });
    const { version, after } = await flattened(h);
    const has = (canvas, [r, g, b]) => canvas.pixels.some((_, i) => i % 4 === 0 && canvas.pixels[i] === r && canvas.pixels[i + 1] === g && canvas.pixels[i + 2] === b);
    const [red, yellow] = [[255, 0, 0], [255, 255, 0]];
    expect([has(version, red), has(version, yellow), has(after, red), has(after, yellow)]).toEqual([true, false, true, true]);
  });

  it("is the original as it is where that is gone back to, the frame around it", async () => {
    const h = opened({ geometry: CROP, state: { ...LUT, canvas: { pad: PAD } }, layers: LAYERS });
    await flattened(h);
    h.changeSource((doc) => switchSource(doc, ORIGINAL));
    const plain = opened({ state: { canvas: { pad: PAD } } });
    expect(apart(await saved(h, h.live.doc, photo()), await saved(plain, plain.live.doc, photo()), 0)).toBe(0);
  });
});
