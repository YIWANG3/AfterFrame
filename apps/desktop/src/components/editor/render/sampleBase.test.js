import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Nothing here can load a picture: a camera's is this one.
const camera = vi.hoisted(() => ({ image: null }));
vi.mock("../mockups", async (original) => ({ ...(await original()), mockupImageIfLoaded: () => camera.image }));
// The worker's, where a test has canvases to read.
const worker = vi.hoisted(() => ({ copy: null }));
vi.mock("./inMemoryCopy", () => ({ inMemoryCopy: (canvas) => worker.copy(canvas) }));

import { createImageLayer, createInstance, createTextLayer } from "../../../../shared/editDocument.mjs";
import { componentFromBuiltin, componentFromUserTemplate, componentId } from "../doc/components";
import { fillOfBg } from "../doc/frameCommands";
import { resolveArtboard } from "../doc/layout";
import { PHOTO_ID, photoDoc } from "../doc/photoDoc";
import { sampledBoard } from "../doc/sampledBoard";
import { drawFrameBase, onPhotoPixels } from "../doc/testing/frozenFrameRender";
import { EXIF, MOCKUP_CHOICES, differences, envOf, savedTemplate, stubbedDocument, todaysBuiltin, withMockup } from "../doc/testing/todaysFrame";
import { FRAME_TEMPLATES } from "../frameTemplates";
import { geometry } from "./frameRender";
import { withMockupFor } from "./mockupRender";
import { createSampleBase, drawSampledBoard, marginLightOn, marginLightness, sampledSize } from "./sampleBase";
import { recorder } from "./testing/recordingContext";

const CANON = EXIF["Canon R5"];
const template = (id) => FRAME_TEMPLATES.find((tpl) => tpl.id === id);
const WHITE = { mode: "solid", color: "#ffffff" };
const BLUR = { mode: "blur", blur: 40 };
const COLORS = { mode: "palette" };

beforeEach(() => { vi.stubGlobal("document", stubbedDocument()); });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  camera.image = null;
});

/** A template on a photo of this size, as a document. */
function framed(tpl, { width, height }, { bg = tpl.canvas.bg, aspect, pad, instance, component = componentFromBuiltin(tpl), children = [], photo = {} } = {}) {
  const canvas = tpl.elements ? todaysBuiltin(tpl, { view: { width, height, crop: null }, base: { width, height }, exif: CANON }).canvas : tpl.canvas;
  const cid = componentId(component.def);
  const mockup = tpl.canvas.mockup ?? null;
  return photoDoc({
    s1: { w: width, h: height },
    photo: { style: canvas.photo ?? null, ...photo },
    artboard: {
      fill: fillOfBg(bg ?? { color: "#ffffff" }),
      children: [createInstance({ id: "frame", component: cid, slots: { photo: PHOTO_ID }, params: mockup ? { mockup } : {}, ...instance }), ...children],
    },
    size: { pad: pad ?? canvas.pad, aspect: aspect ?? canvas.aspect ?? null, target: mockup ? "frame" : PHOTO_ID },
    components: { [cid]: component },
  });
}
const env = envOf(CANON);
const boardOf = (doc) => sampledBoard(doc, resolveArtboard(doc, env));

const WITH_TEXT = FRAME_TEMPLATES.filter((tpl) => onPhotoPixels(tpl) && tpl.elements.some(({ type }) => type !== "logo")).map((tpl) => [tpl.id, tpl]);

// ── The picture ──────────────────────────────────────────────────────────────

describe.each(WITH_TEXT)("the artboard under the text of %s", (_id, tpl) => {
  it.each(Object.keys(MOCKUP_CHOICES))("is drawn as it is today, camera: %s", (choice) => {
    const given = withMockup(tpl, choice);
    for (const [width, height] of [[1500, 1000], [733, 1100], [2200, 1467]]) {
      const board = boardOf(framed(given, { width, height }));
      const ready = withMockupFor(given, CANON, width, height);
      const logOf = (draw) => {
        const r = recorder();
        vi.stubGlobal("document", r.document);
        camera.image = r.picture("camera", 1143, 849);
        const canvas = document.createElement("canvas");
        draw(canvas.getContext("2d"), r.picture("photo", width, height));
        return r.log;
      };
      const ours = logOf((ctx, photo) => drawSampledBoard(ctx, board, photo));
      const theirs = logOf((ctx, photo) => drawFrameBase(ctx, ready, photo, geometry({ width, height }, ready, { text: 1, margin: 1 })));
      expect(theirs.some(([, method]) => method === "drawImage")).toBe(true);
      expect(differences(ours, theirs), `${width} × ${height}`).toEqual([]);
      const g = geometry({ width, height }, ready, { text: 1, margin: 1 });
      expect(sampledSize(board, { width, height })).toMatchObject({ W: g.outW, H: g.outH });
      vi.stubGlobal("document", stubbedDocument());
    }
  });
});

describe("a template's wash", () => {
  const washes = (instance) => boardOf(framed(template("overlay-exif"), { width: 1500, height: 1000 }, { instance })).washes.map(({ opacity, coverage }) => [opacity, coverage]);
  it("is under the text as the user has it", () => {
    const [[opacity, coverage]] = washes();
    expect(washes({ overrides: { scrim: { opacity: 40 } } })).toEqual([[40, coverage]]);
    expect(washes({ overrides: { scrim: { coverage: 0.9 } } })).toEqual([[opacity, 0.9]]);
    expect(washes({ overrides: { scrim: { visible: false } } })).toEqual([]);
    expect(washes({ hidden: ["scrim"] })).toEqual([]);
  });
});

describe("what is read of the pixels", () => {
  const SIZE = { width: 1500, height: 1000 };
  const own = (patch) => createTextLayer({
    id: "mine", text: "Mine", fontSize: 30, fillColor: "#1a1a1a", autoColor: true, place: { h: { edge: "center", d: 0 }, v: { edge: "bottom", d: 0.05 }, of: "parent" }, ...patch,
  });
  const readsOf = (id, options) => boardOf(framed(template(id), SIZE, options))?.reads ?? null;
  it("is the artboard for text over the photo's pixels, the photo for what is in a margin made from it, nothing for a flat one", () => {
    expect(readsOf("bar-id")).toBeNull();
    expect(readsOf("bar-id", { bg: BLUR })).toEqual({ picture: false, photo: true });
    expect(readsOf("overlay-exif")).toEqual({ picture: true, photo: false });
    expect(readsOf("overlay-exif", { bg: WHITE, pad: { top: 0, right: 0, bottom: 0.3, left: 0 } })).toEqual({ picture: true, photo: false });
    expect(readsOf("blur-card")).toEqual({ picture: true, photo: true });
    expect(readsOf("blur-card", { bg: WHITE })).toBeNull();
    expect(readsOf("palette-card", { bg: BLUR })).toEqual({ picture: true, photo: true });
  });
  it("is nothing for what is not there, or not seen", () => {
    expect(readsOf("overlay-exif", { instance: { hidden: ["scrim", "exif", "line"] } })).toBeNull();
    expect(readsOf("blur-card", { instance: { visible: false } })).toBeNull();
    const user = savedTemplate({ bg: BLUR });
    expect(boardOf(framed(user, SIZE, { component: componentFromUserTemplate(user) })).reads).toEqual({ picture: false, photo: true });
    const doc = framed(template("bar-id"), SIZE, { bg: BLUR, children: [own()] });
    doc.artboards[0].size = { mode: "fixed", aspect: "1:1" };
    expect(boardOf(doc)).toBeNull();
  });
  it("is also the photo for one's own text or camera's logo in such a margin", () => {
    const without = { bg: BLUR, instance: { hidden: ["model", "lens", "exif", "logo"] } };
    const readsWith = (...children) => readsOf("bar-id", { ...without, children });
    expect(readsWith()).toBeNull();
    expect(readsWith(own())).toEqual({ picture: false, photo: true });
    expect(readsWith(own({ autoColor: false }), own({ id: "hidden", visible: false }))).toBeNull();
    const logo = { id: "logo", natural: { w: 3, h: 1 }, height: 0.05, place: own().place };
    expect(readsWith(createImageLayer({ ...logo, source: { kind: "brand-logo", logoRef: { variant: "wordmark" }, bind: "driver" } }))).toEqual({ picture: false, photo: true });
    expect(readsWith(createImageLayer({ ...logo, source: { kind: "personal-logo", key: "me" } }))).toBeNull();
  });
});

// ── What is read off it ──────────────────────────────────────────────────────

// Canvases that know whether they are on the GPU. What the main thread would wait for
// the GPU for is counted.
let gpuReads;
let made; // every canvas
function canvasStub(width = 300, height = 150, { inMemory = false, light = 0.5 } = {}) {
  let ctx = null;
  const canvas = {
    width, height, light, isOnGpu: !inMemory, asked: [],
    getContext(_type, options) {
      if (!ctx && options?.willReadFrequently) canvas.isOnGpu = false;
      const own = {
        canvas,
        drawImage: (source) => { if (!canvas.isOnGpu && source.isOnGpu) gpuReads += 1; canvas.light = source.light ?? canvas.light; },
        getImageData: (x, y, w, h) => {
          if (canvas.isOnGpu) gpuReads += 1;
          canvas.asked.push([x, y, w, h]);
          return { data: new Uint8ClampedArray(w * h * 4).fill(Math.round(canvas.light * 255)) };
        },
        createLinearGradient: () => ({ addColorStop: () => {} }),
        getContextAttributes: () => ({ willReadFrequently: !canvas.isOnGpu }),
      };
      ctx ??= new Proxy(own, { get: (target, key) => (key in target ? target[key] : () => {}), set: (target, key, value) => { target[key] = value; return true; } });
      return ctx;
    },
  };
  made.push(canvas);
  return canvas;
}
beforeEach(() => {
  gpuReads = 0;
  made = [];
});
const onStubs = () => vi.stubGlobal("document", { createElement: () => canvasStub() });

// createSampleBase, with what was copied for it and a photo as light as `light`.
function store({ width = 1500, height = 1000 } = {}) {
  onStubs();
  vi.useFakeTimers();
  const s = { light: 0.2, copied: [], cuts: [], changes: 0, fail: false, hold: null };
  s.base = createSampleBase({ onChange: () => { s.changes += 1; } });
  worker.copy = async (canvas) => {
    s.copied.push([canvas.width, canvas.height]);
    const copy = canvasStub(canvas.width, canvas.height, { inMemory: true, light: canvas.light });
    if (s.hold) await s.hold;
    if (s.fail) throw new Error("no pixels");
    s.last = copy;
    return copy;
  };
  s.cut = () => {
    const canvas = canvasStub(width, height, { light: s.light });
    s.cuts.push(canvas);
    return canvas;
  };
  s.update = (board, photoKey = "p1") => s.base.update(board && { board, photoKey, cut: s.cut });
  s.later = (ms) => vi.advanceTimersByTimeAsync(ms);
  return s;
}
const SIZE = { width: 1500, height: 1000 };
const withBar = (bottom, more) => framed(template("overlay-exif"), SIZE, { bg: WHITE, pad: { top: 0, right: 0, bottom, left: 0 }, ...more });
const overlay = (bottom = 0, more) => boardOf(withBar(bottom, more));
const onBlur = (bottom = 0.2) => boardOf(framed(template("bar-id"), SIZE, { bg: BLUR, pad: { top: 0, right: 0, bottom, left: 0 } }));
const RECT = { x: 0.1, y: 0.2, w: 0.51, h: 0.1 };

describe("how light the artboard is under a text", () => {
  it.each(WITH_TEXT)("is told by the pixels that are looked at today: %s", async (_id, tpl) => {
    const doc = framed(tpl, SIZE);
    const { samples } = todaysBuiltin(tpl, { view: { ...SIZE, crop: null }, base: SIZE, exif: CANON, luminance: 0.5 });
    const board = boardOf(doc);
    const s = store();
    s.update(board);
    await s.later(0);
    const picture = s.last;
    vi.stubGlobal("document", stubbedDocument());
    resolveArtboard(doc, { ...env, sampleBase: s.base.sampleBase });
    expect(picture.asked.length).toBe(samples.length);
    // Within the pixel a half may be rounded to.
    for (const [i, rect] of picture.asked.entries()) {
      for (const [k, side] of ["x", "y", "w", "h"].entries()) expect(Math.abs(rect[k] - samples[i][side])).toBeLessThanOrEqual(1);
    }
  });

  it("is the mean of what there is, as bright as it is seen", async () => {
    const s = store();
    s.update(overlay());
    await s.later(0);
    const at = (pixel) => {
      s.last.getContext("2d").getImageData = (_x, _y, w, h) => ({ data: Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) => pixel[i % 4]) });
      return s.base.sampleBase(RECT);
    };
    expect(at([255, 0, 0, 255])).toBeCloseTo(0.299, 9);
    expect(at([0, 255, 0, 255])).toBeCloseTo(0.587, 9);
    expect(at([0, 0, 255, 255])).toBeCloseTo(0.114, 9);
  });
});

describe("how light a margin made from the photo is", () => {
  it("is told by the photo, and by nothing of its artboard", async () => {
    const s = store();
    s.light = 0.8;
    const doc = framed(template("bar-id"), SIZE, { bg: BLUR });
    const layout = resolveArtboard(doc, env);
    const at = { fill: doc.artboards[0].fill, layout };
    s.update(sampledBoard(doc, layout));
    expect(s.base.marginLight(RECT, at)).toBeNull();
    await s.later(0);
    expect(s.copied).toEqual([[1500, 1000]]);
    expect(s.base.marginLight(RECT, at)).toBeCloseTo(0.8 * 0.94, 9);
    expect(gpuReads).toBe(0);
    expect(s.base.sampleBase(RECT)).toBeNull();
  });

  it("is told by the photo's colours by height, where it is made of them", () => {
    const layout = { size: { w: 1.7, h: 1.4 }, photo: { box: { x: 0.1, y: 0.1, w: 1.5, h: 1 } } };
    const of = { content: SIZE, palette: () => ({ top: "#ffffff", bottom: "#000000" }) };
    const at = (y) => marginLightOn(of, { x: 0.2, y, w: 0.3, h: 0.1 }, { fill: { kind: "derived", mode: "palette" }, layout });
    expect(at(-0.05)).toBeCloseTo(1, 9);
    expect(at(0.65)).toBeCloseTo(0.5, 9);
    expect(at(1.35)).toBeCloseTo(0, 9);
  });

  // A solid or a gradient one is told by the fill alone, none is white; one not given is a caller's slip.
  it("is told by a fill that is not made of it, and by none, but not by one that is not given", () => {
    const geom = { top: 0, left: 0, outW: 100, outH: 100, contentW: 100, contentH: 80 };
    const of = (fill) => marginLightness({ geom, layout: geom, fill, palette: () => null, photoLight: () => 0.5 }, { cx: 50, cy: 90, width: 10, height: 10 });
    const fromTo = (from, to) => ({ kind: "gradient", color: "#ffffff", gradient: { from, to, angle: 180 } });
    expect([of({ kind: "solid", color: "#000000" }), of(fromTo("#000000", "#000000")), of(null)]).toEqual([0, 0, expect.closeTo(1, 9)]);
    expect(of(fromTo("#000000", "#ffffff"))).toBeCloseTo(0.5, 9);
    expect(() => of(undefined)).toThrow("fill");
  });

  it("is of some pixels at least", () => {
    let taken;
    const content = { width: 150, height: 100, light: 0.5 };
    vi.stubGlobal("document", { createElement: () => {
      const canvas = canvasStub();
      canvas.getContext("2d", { willReadFrequently: true }).drawImage = (_source, ...rect) => { taken = rect; };
      return canvas;
    } });
    const layout = { size: { w: 1.5, h: 1.2 }, photo: { box: { x: 0, y: 0, w: 1.5, h: 1 } } };
    marginLightOn({ content, palette: () => null }, { x: 0.7, y: 0.5, w: 0, h: 0 }, { fill: { kind: "derived", mode: "blur" }, layout });
    const [, , w, h] = taken; // 4 px of the margin are 10 of the photo, three times as wide
    expect([w, h]).toEqual([expect.closeTo(10, 9), expect.closeTo(10, 9)]);
  });
});

// ── While the edit goes on ───────────────────────────────────────────────────

describe("the pixels", () => {
  it("are read once there is something to be told by them, at once the first time", async () => {
    const s = store();
    expect(s.base.sampleBase(RECT)).toBeNull();
    s.update(null);
    await s.later(1000);
    expect(s.copied).toEqual([]);
    s.update(overlay());
    expect([s.copied, s.base.isBehind(), s.changes]).toEqual([[], true, 0]);
    await s.later(0);
    expect([s.copied, s.base.isBehind(), s.changes]).toEqual([[[1500, 1000]], false, 1]);
    expect(s.base.sampleBase(RECT)).toBeCloseTo(0.2, 2);
    s.update(overlay());
    await s.later(1000);
    expect([s.copied.length, s.cuts.length, s.changes]).toEqual([1, 1, 1]);
  });

  it("are read once when the edit is still; until then by what was read last", async () => {
    const s = store();
    s.update(overlay());
    await s.later(0);
    s.light = 0.9;
    for (let i = 1; i <= 20; i += 1) {
      s.update(overlay(i / 100));
      s.update(overlay(i / 100)); // drawn again for something else
      await s.later(50);
      expect(s.base.isBehind()).toBe(true);
      expect(s.base.sampleBase(RECT)).toBeCloseTo(0.2, 2);
    }
    expect([s.copied.length, s.changes]).toEqual([1, 1]);
    await s.later(99);
    expect(s.copied.length).toBe(1);
    await s.later(1);
    expect([s.copied, s.changes, s.base.isBehind()]).toEqual([[[1500, 1000], [1500, 1200]], 2, false]);
    expect(s.base.sampleBase(RECT)).toBeCloseTo(0.9, 2);
  });

  it("wait no longer because of what they do not depend on", async () => {
    const s = store();
    s.update(overlay());
    await s.later(0);
    s.update(overlay(0.2));
    for (let i = 0; i < 3; i += 1) {
      await s.later(50);
      s.update(overlay(0.2));
    }
    expect(s.copied.length).toBe(2);
  });

  it("of what is not asked for any more are gone by until there are those that are", async () => {
    const s = store();
    let go;
    s.hold = new Promise((resolve) => { go = resolve; });
    s.update(overlay());
    await s.later(0);
    s.update(overlay(0.3));
    s.hold = null;
    go();
    await s.later(0);
    expect([s.copied.length, s.changes, s.base.isBehind()]).toEqual([1, 1, true]);
    expect(s.base.sampleBase(RECT)).toBeCloseTo(0.2, 2);
    const first = s.last;
    await s.later(149);
    expect(s.copied.length).toBe(1);
    await s.later(1);
    expect([s.copied, s.changes, s.base.isBehind()]).toEqual([[[1500, 1000], [1500, 1300]], 2, false]);
    expect([first.width, s.last.width]).toEqual([0, 1500]);
  });

  it("of what is asked for are not put aside for others that come late", async () => {
    const s = store();
    s.update(overlay());
    await s.later(0);
    const kept = s.last;
    let go;
    s.hold = new Promise((resolve) => { go = resolve; });
    s.update(overlay(0.3));
    await s.later(150);
    s.update(overlay());
    go();
    await s.later(1000);
    expect([s.copied.length, s.changes, s.base.isBehind(), kept.width, s.last.width]).toEqual([2, 1, false, 1500, 0]);
  });

  it("are read one after the other, however long one takes", async () => {
    const s = store();
    let go;
    s.hold = new Promise((resolve) => { go = resolve; });
    s.update(overlay());
    await s.later(0);
    s.update(overlay(0.3));
    await s.later(1000);
    expect([s.copied.length, s.cuts.length]).toEqual([1, 1]);
    s.hold = null;
    go();
    await s.later(0);
    expect([s.copied.length, s.changes, s.base.isBehind()]).toEqual([2, 2, false]);
  });

  it("of what is asked for again by then are kept", async () => {
    const s = store();
    let go;
    s.hold = new Promise((resolve) => { go = resolve; });
    s.update(overlay());
    await s.later(0);
    s.update(overlay(0.3));
    s.update(overlay());
    go();
    await s.later(1000);
    expect([s.copied.length, s.changes, s.base.isBehind()]).toEqual([1, 1, false]);
  });

  it("of the photo are read again when it is another, not when the margins are", async () => {
    const s = store();
    s.update(onBlur(0.2));
    await s.later(0);
    s.update(onBlur(0.4));
    expect(s.base.isBehind()).toBe(false);
    await s.later(1000);
    expect([s.copied.length, s.cuts.length, s.changes]).toEqual([1, 1, 1]);
    s.update(onBlur(0.4), "p1 under a LUT");
    await s.later(150);
    expect([s.copied.length, s.changes]).toEqual([2, 2]);
    s.update(overlay());
    await s.later(150);
    s.update(overlay(), "p1 under a LUT");
    await s.later(150);
    expect([s.copied.length, s.changes]).toEqual([4, 4]);
  });

  it("of both the artboard and the photo are read together, and the photo's once", async () => {
    const s = store();
    const card = (bottom) => boardOf(framed(template("blur-card"), SIZE, { pad: { top: 0.1, right: 0.1, bottom, left: 0.1 } }));
    s.update(card(0.2));
    await s.later(0);
    expect([s.copied, s.cuts.length, s.changes]).toEqual([[[1500, 1000], [1700, 1300]], 1, 1]);
    s.update(card(0.3));
    await s.later(150);
    expect([s.copied.slice(2), s.cuts.length, s.changes]).toEqual([[[1700, 1400]], 2, 2]);
  });

  it.each([["overlay-exif", WHITE], ["palette-card", COLORS], ["blur-card", BLUR], ["bar-id", COLORS], ["bar-id", BLUR], ["palette-card", BLUR], ["overlay-exif", COLORS]])("are never read from the GPU here: %s on %o", async (id, bg) => {
    const s = store();
    vi.stubGlobal("document", stubbedDocument());
    const doc = framed(template(id), SIZE, { bg });
    const layout = resolveArtboard(doc, env);
    const board = sampledBoard(doc, layout);
    onStubs();
    s.update(board);
    await s.later(0);
    const fill = doc.artboards[0].fill;
    if (board.reads.photo) expect(s.base.marginLight(RECT, { fill, layout })).not.toBeNull();
    if (board.reads.picture) expect(s.base.sampleBase(RECT)).not.toBeNull();
    expect(gpuReads).toBe(0);
    // All that was made on the way is let go of.
    for (const cut of s.cuts) expect(cut.width).toBe(0);
    const left = made.filter((canvas) => canvas.isOnGpu && canvas.width >= 1500);
    expect(left).toEqual([]);
  });

  it("that could not be had are not asked for again", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = store();
    s.fail = true;
    s.update(overlay());
    await s.later(0);
    expect([s.base.isBehind(), s.base.sampleBase(RECT)]).toEqual([false, null]);
    s.update(overlay());
    await s.later(1000);
    expect(s.copied.length).toBe(1);
    // A photo whose colours are not known has none of them read off it.
    const card = boardOf(framed(template("palette-card"), SIZE));
    s.update(card);
    await s.later(150);
    expect([s.base.isBehind(), gpuReads]).toEqual([false, 0]);
    // Another photo can be.
    s.fail = false;
    s.update(overlay(), "p2");
    await s.later(150);
    expect(s.base.sampleBase(RECT)).not.toBeNull();
    console.warn.mockRestore();
  });

  it("are read again when the camera's picture has come", async () => {
    const s = store();
    const tpl = withMockup(template("overlay-exif"), "stack");
    vi.stubGlobal("document", stubbedDocument());
    const board = boardOf(framed(tpl, SIZE));
    onStubs();
    s.update(board);
    await s.later(0);
    s.update(board);
    expect(s.base.isBehind()).toBe(false);
    camera.image = canvasStub(1143, 849);
    s.update(board);
    await s.later(150);
    expect([s.copied.length, s.changes, s.base.isBehind()]).toEqual([2, 2, false]);
  });

  it("of another photo are not gone by", async () => {
    const s = store();
    s.update(overlay());
    await s.later(0);
    const old = s.last;
    s.base.clear();
    expect([s.base.sampleBase(RECT), s.base.isBehind(), old.width]).toEqual([null, false, 0]);
    // Nor when they are on their way.
    let go;
    s.hold = new Promise((resolve) => { go = resolve; });
    s.update(overlay(), "p2");
    await s.later(0);
    s.base.clear();
    go();
    await s.later(1000);
    expect([s.base.sampleBase(RECT), s.changes, s.last.width]).toEqual([null, 1, 0]);
    // Nor are they asked for.
    s.update(overlay(), "p3");
    s.base.clear();
    await s.later(1000);
    expect(s.copied.length).toBe(2);
  });

  it("are kept while nothing is told by them", async () => {
    const s = store();
    s.update(overlay());
    await s.later(0);
    s.update(overlay(0.2));
    s.update(null);
    await s.later(1000);
    expect([s.copied.length, s.base.isBehind()]).toEqual([1, false]);
    s.update(overlay());
    expect(s.base.isBehind()).toBe(false);
  });
});

// A background made from the photo, about to be laid out: its margins are coloured for it
// from the first layout on.
describe("the photo read before it is asked for", () => {
  const BLUR_DOC = () => framed(template("bar-id"), SIZE, { bg: BLUR });
  it("is what a margin made from it is told by, and is not read again for that margin", async () => {
    const s = store();
    s.update(overlay());
    await s.later(0);
    s.light = 0.8;
    await s.base.readPhoto({ photoKey: "p1", cut: s.cut });
    expect([s.copied, s.changes]).toEqual([[[1500, 1000], [1500, 1000]], 2]);
    const doc = BLUR_DOC();
    const layout = resolveArtboard(doc, env);
    expect(s.base.marginLight(RECT, { fill: doc.artboards[0].fill, layout })).toBeCloseTo(0.8 * 0.94, 9);
    // The margin laid out on it asks for nothing more.
    s.update(sampledBoard(doc, layout));
    expect(s.base.isBehind()).toBe(false);
    await s.later(1000);
    expect(s.copied.length).toBe(2);
    // Nor is it read again for the same photo.
    await s.base.readPhoto({ photoKey: "p1", cut: s.cut });
    expect(s.copied.length).toBe(2);
  });

  it("is let go of where another photo is open by the time it is read", async () => {
    const s = store();
    let go;
    s.hold = new Promise((resolve) => { go = resolve; });
    const reading = s.base.readPhoto({ photoKey: "p1", cut: s.cut });
    await s.later(0);
    s.base.clear();
    go();
    await reading;
    const doc = BLUR_DOC();
    expect([s.base.marginLight(RECT, { fill: doc.artboards[0].fill, layout: resolveArtboard(doc, env) }), s.changes, s.last.width]).toEqual([null, 0, 0]);
  });
});

// How light the photo is where something is put on it (useFramePlacement, R4's C6): of the
// photo read then, in the worker, whatever the board reads; never of what was read before.
describe("how light the photo is under what is put on it", () => {
  const GEOM = { left: 0, top: 0, contentW: 1500, contentH: 1000, fullW: 1500, fullH: 1000, outW: 1500, outH: 1000 };
  const SPOT = { cx: 750, cy: 500, width: 100, height: 40 };

  it("reads the photo where the board reads nothing (a logo on a white board), in the worker", async () => {
    const s = store();
    s.update({ ...overlay(), reads: { picture: false, photo: false } });
    await s.later(1000);
    expect(s.copied).toEqual([]);
    s.light = 0.8;
    const light = await s.base.photoLight({ photoKey: "p1", cut: s.cut }, GEOM);
    expect(light(SPOT)).toBeCloseTo(0.8, 2);
    expect([s.copied, gpuReads]).toEqual([[[1500, 1000]], 0]);
    // Asked again of the same photo, it is not read again.
    await s.base.photoLight({ photoKey: "p1", cut: s.cut }, GEOM);
    expect(s.copied).toHaveLength(1);
  });

  it("is of the photo as it is when asked: another photo key reads it again", async () => {
    const s = store();
    s.light = 0.2;
    expect((await s.base.photoLight({ photoKey: "p1", cut: s.cut }, GEOM))(SPOT)).toBeCloseTo(0.2, 2);
    s.light = 0.9; // under a LUT now
    expect((await s.base.photoLight({ photoKey: "p2", cut: s.cut }, GEOM))(SPOT)).toBeCloseTo(0.9, 2);
  });

  it("is nothing where another photo is open by the time it is read", async () => {
    const s = store();
    let go;
    s.hold = new Promise((resolve) => { go = resolve; });
    const reading = s.base.photoLight({ photoKey: "p1", cut: s.cut }, GEOM);
    await s.later(0);
    s.base.clear();
    go();
    expect(await reading).toBe(null);
  });
});

// A template with text over the photo's pixels, about to be put on: its text is coloured
// for them from the first layout on.
describe("the artboard read before it is asked for", () => {
  it("is what text over the photo's pixels is told by, and is not read again for that board", async () => {
    const s = store();
    s.light = 0.9;
    expect(s.base.sampleBase(RECT)).toBeNull();
    await s.base.readPicture({ board: overlay(), photoKey: "p1", cut: s.cut });
    expect([s.copied, s.changes]).toEqual([[[1500, 1000]], 1]);
    expect(s.base.sampleBase(RECT)).toBeCloseTo(0.9, 2);
    // The board laid out asks for nothing more, nor is it read again.
    s.update(overlay());
    expect(s.base.isBehind()).toBe(false);
    await s.later(1000);
    await s.base.readPicture({ board: overlay(), photoKey: "p1", cut: s.cut });
    expect(s.copied.length).toBe(1);
    // Another board is.
    await s.base.readPicture({ board: overlay(0.3), photoKey: "p1", cut: s.cut });
    expect(s.copied.map(([, h]) => h)).toEqual([1000, 1300]);
  });

  // A template's thumbnail (R2's C9) is laid out on a small photo kept in memory.
  it("of a photo kept in memory, is drawn in memory and read without the worker, and is as light", async () => {
    const viaWorker = store();
    viaWorker.light = 0.9;
    await viaWorker.base.readPicture({ board: overlay(), photoKey: "p1", cut: viaWorker.cut });
    const s = store();
    const inMemory = () => canvasStub(1500, 1000, { inMemory: true, light: 0.9 });
    await s.base.readPicture({ board: overlay(), photoKey: "p1", cut: inMemory });
    await s.base.readPhoto({ photoKey: "p1", cut: inMemory });
    expect([s.copied, gpuReads, s.changes]).toEqual([[], 0, 2]);
    expect(s.base.sampleBase(RECT)).toBe(viaWorker.base.sampleBase(RECT));
    const doc = framed(template("bar-id"), SIZE, { bg: BLUR });
    expect(s.base.marginLight(RECT, { fill: doc.artboards[0].fill, layout: resolveArtboard(doc, env) })).toBeCloseTo(0.9 * 0.94, 2);
  });

  it("of a background of the photo's colours, reads the photo for them first, and is drawn with what was read", async () => {
    const s = store();
    const board = boardOf(framed(template("overlay-exif"), SIZE, { bg: COLORS }));
    expect(board.reads.picture).toBe(true);
    await s.base.readPicture({ board, photoKey: "p1", cut: s.cut });
    expect([s.copied.length, s.changes]).toEqual([2, 2]);
    // Drawn without them, it would have them read off the photo there, which is on the GPU.
    expect(gpuReads).toBe(0);
    s.update(board);
    expect(s.base.isBehind()).toBe(false);
  });

  it("is let go of where another photo is open by the time it is read", async () => {
    const s = store();
    let go;
    s.hold = new Promise((resolve) => { go = resolve; });
    const reading = s.base.readPicture({ board: overlay(), photoKey: "p1", cut: s.cut });
    await s.later(0);
    s.base.clear();
    go();
    await reading;
    expect([s.base.sampleBase(RECT), s.changes, s.last.width]).toEqual([null, 0, 0]);
  });
});

describe("what waits for them", () => {
  it("has them read at once", async () => {
    const s = store();
    s.update(overlay());
    await s.later(0);
    s.light = 0.9;
    s.update(overlay(0.3));
    await s.base.settle();
    expect([s.base.isBehind(), s.copied.length, s.changes]).toEqual([false, 2, 2]);
    expect(s.base.sampleBase(RECT)).toBeCloseTo(0.9, 2);
    await s.later(1000);
    expect(s.copied.length).toBe(2);
    await s.base.settle();
    expect(s.copied.length).toBe(2);
  });

  it("waits for the last of them", async () => {
    const s = store();
    let go;
    s.hold = new Promise((resolve) => { go = resolve; });
    s.update(overlay());
    const settled = vi.fn();
    const done = s.base.settle().then(settled);
    await s.later(0);
    s.update(overlay(0.3));
    s.light = 0.9;
    expect(settled).not.toHaveBeenCalled();
    go();
    await done;
    expect([s.base.isBehind(), s.copied.map(([, h]) => h)]).toEqual([false, [1000, 1300]]);
    expect(s.base.sampleBase(RECT)).toBeCloseTo(0.9, 2);
  });

  it("waits no more when the photo is another", async () => {
    const s = store();
    let go;
    s.hold = new Promise((resolve) => { go = resolve; });
    s.update(overlay());
    const done = s.base.settle();
    s.base.clear();
    go();
    await done;
    expect(s.base.sampleBase(RECT)).toBeNull();
  });
});
