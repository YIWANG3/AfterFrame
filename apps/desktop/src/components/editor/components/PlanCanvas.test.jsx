// When the stage's picture of the photo is drawn, and of what: the real component on
// react-dom. In a frame with composeArtboard written down instead of drawn
// (render/composeArtboard.test.js has what it draws); without one with what is drawn on
// the canvas written down.

import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { affine } from "../../../../shared/editGeometry.mjs";
import { stageBoxOf } from "../render/stageLattice";
import { framedViewOf, photoKeyOf } from "../state/usePlanView";
import PlanCanvas, { PlanDepthMap } from "./PlanCanvas";

const composed = vi.hoisted(() => []);
vi.mock("../render/composeArtboard", () => ({
  composeArtboard: (ctx, options) => {
    composed.push(options);
    ctx.canvas.ops?.push(["compose", options.W, options.H]);
  },
}));
// The depth map's draws: [the field, where it is placed, the matrix, the canvas's size].
const depthDraws = vi.hoisted(() => []);
vi.mock("../render/depthProjection", () => ({
  depthPlacement: (field, s1) => ({ field: field.name, s1 }),
  drawDepthField: (ctx, field, placement, m) => depthDraws.push([field.name, placement, m, [ctx.canvas.width, ctx.canvas.height]]),
}));

// Two cameras, with wide displays, whose pictures load when the test says so.
const cameras = vi.hoisted(() => ({ assets: {}, loaded: {}, waiting: {} }));
vi.mock("../mockups", async (importOriginal) => ({
  ...(await importOriginal()),
  mockupById: (id) => cameras.assets[id] || null,
  mockupImageIfLoaded: (id) => cameras.loaded[id] || null,
  loadMockupImage: (id) => new Promise((resolve) => { (cameras.waiting[id] ||= []).push(resolve); }),
}));
const load = (id) => act(async () => {
  cameras.loaded[id] ||= { picture: id };
  (cameras.waiting[id] || []).splice(0).forEach((resolve) => resolve(cameras.loaded[id]));
});

// Just enough of a document for react-dom to build a canvas in; `canvas` is it (the last
// built: `canvases` are all), and `sizes` the ones it was given. `parentAt`, the page corner
// of the canvas's parent, or null for none; `parentReads`, how often it was read.
let canvas;
let canvases;
let sizes;
let parentAt;
let parentReads;
// The screen's pixel density, as matchMedia says when it changes; `queries` are the ones
// listened to.
let queries;
// The frames: requestAnimationFrame's callbacks wait for the next `frame()`, as a browser's for
// its next frame (one asked for in a frame's callback, for the one after), so a test says when
// a frame comes: at once on a fast machine, late on a slow one.
let frames;
let frameIds;
const frame = (count = 1) => act(async () => {
  for (let i = 0; i < count; i++) {
    const now = [...frames.values()];
    frames.clear();
    for (const callback of now) callback(performance.now());
  }
});
const density = (dpr) => act(async () => {
  window.devicePixelRatio = dpr;
  for (const { media, changed } of [...queries]) if (media !== `(resolution: ${dpr}dppx)`) changed();
});
class FakeNode {
  constructor(tag, document) {
    Object.assign(this, { nodeType: 1, nodeName: tag, tagName: tag, ownerDocument: document, style: {}, attributes: {}, dataset: {} });
    this.namespaceURI = "http://www.w3.org/1999/xhtml";
  }

  addEventListener() {}
  removeEventListener() {}
  appendChild() {}
  insertBefore() {}
  removeChild() {}
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
}
function fakeCanvas(document) {
  const node = new FakeNode("CANVAS", document);
  const size = { width: 300, height: 150 };
  for (const side of ["width", "height"]) {
    Object.defineProperty(node, side, {
      get: () => size[side],
      set(v) {
        size[side] = v;
        sizes.push([side, v]);
      },
    });
  }
  // What is drawn on it: the pictures, with the alpha and the compositing of each; and its
  // transforms, clears and compositions (`ops`), in order.
  node.drawn = [];
  node.ops = [];
  const ctx = {
    canvas: node, globalAlpha: 1, globalCompositeOperation: "source-over",
    setTransform(...m) { node.ops.push(["setTransform", ...m]); },
    clearRect(...r) {
      node.drawn = [];
      node.ops.push(["clearRect", ...r]);
    },
    drawImage(picture) { node.drawn.push([picture.of, ctx.globalAlpha, ctx.globalCompositeOperation]); },
  };
  node.getContext = () => ctx;
  if (parentAt) {
    node.parentElement = { getBoundingClientRect: () => { parentReads += 1; return { left: parentAt.x, top: parentAt.y }; } };
  }
  canvas = node;
  canvases.push(node);
  return node;
}
function stubDocument() {
  const document = { nodeType: 9, addEventListener: () => {}, removeEventListener: () => {} };
  document.createElement = (tag) => (tag === "canvas" ? fakeCanvas(document) : new FakeNode(tag.toUpperCase(), document));
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", {
    document, devicePixelRatio: 2, addEventListener: () => {}, removeEventListener: () => {}, HTMLIFrameElement: class {},
    matchMedia: (media) => ({
      addEventListener: (_, changed) => queries.push({ media, changed }),
      removeEventListener: (_, changed) => { queries = queries.filter((query) => query.changed !== changed); },
    }),
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  frames = new Map();
  frameIds = 0;
  vi.stubGlobal("requestAnimationFrame", (callback) => {
    frameIds += 1;
    frames.set(frameIds, callback);
    return frameIds;
  });
  vi.stubGlobal("cancelAnimationFrame", (id) => frames.delete(id));
  return new FakeNode("DIV", document);
}

// The artboard as the view shows it, 600×500 at a zoom of 1, its photo laid out as
// 2000×1200.
const view = (scale = 1, x = 0, y = 0) => ({
  rect: { x, y, width: 600 * scale, height: 500 * scale },
  contentRect: { x: x + 50 * scale, y: y + 50 * scale, width: 500 * scale, height: 300 * scale },
});
const PALETTE = { top: "#112233", bottom: "#445566" };
let paletteAsked;
const plainOf = (key, photo = { width: 1000, height: 600, of: key }) => ({
  key, tier: "preview", lutId: null, get: () => photo, palette: () => { paletteAsked += 1; return PALETTE; },
});

// The view plan of an artboard of the shape `rect` shows, the photo where `contentRect`
// has it on it (not their size on screen: a plan is the same for any zoom), with the
// background, the photo's style and the camera given; at `w` px across, 2400 (the photo's own
// size) unless said. `drawn` false: nothing around the photo (the split tool's stand-in of a
// photo without a frame).
const near = (v) => Math.round(v * 1e6) / 1e6;
function planOf({ rect, contentRect, fill, photoStyle, mockup, drawn = true, w = 2400 }) {
  const k = w / rect.width;
  const asset = mockup ? cameras.assets[mockup.id] : null;
  return {
    size: { w, h: near(rect.height * k) },
    fill: { drawn, fill },
    ops: [
      ...(asset ? [{ op: "camera", spec: mockup, asset }] : []),
      {
        op: "image", style: photoStyle,
        place: { x: near((contentRect.x - rect.x) * k), y: near((contentRect.y - rect.y) * k), w: near(contentRect.width * k), h: near(contentRect.height * k) },
      },
    ],
  };
}

let root;
let container;
let strict;
let handle;
let props;
// The background of the plan at the photo's own size under the lattice's past the caps: the
// same, marked, so that what is drawn of which is seen.
const under = (fill) => fill && { ...fill, under: true };
// The props of before the plan (a background, a style, a camera and the draft given
// one by one), as usePlanView makes them into a view. `lattice`: on the export's lattice
// (R5's C5b), the plan at the box's width in the screen's px and the box exact
// (stageBoxOf's), `taller` px more high than the box (a lattice's roundings); past the caps
// (C6b-2) with the plan at the photo's own size `under` it, 6000 px across.
const show = (patch = {}) => {
  props = { ...props, ...patch };
  const { contentDims, fill, photoStyle, mockup, plain, drawn, paletteRead = true, lattice = false, taller = 0, rect, ...rest } = props;
  const dpr = window.devicePixelRatio;
  const plan = planOf({ ...props, ...(lattice && { w: Math.round(rect.width * dpr) }) });
  if (lattice) plan.size.h += taller;
  const box = lattice ? stageBoxOf(rect, plan, dpr, { on: true }) : rect;
  const view = framedViewOf(plan, { draft: plain, contentDims, underPlan: box?.windowed ? planOf({ ...props, fill: under(fill), w: 6000 }) : null });
  const palette = { key: `palette:${plain.key}:${paletteRead}`, ready: paletteRead, get: paletteRead ? plain.palette : () => null };
  const artboard = <PlanCanvas ref={handle} mode="artboard" view={view} palette={palette} rect={box} {...rest} />;
  return act(async () => root.render(strict ? <StrictMode>{artboard}</StrictMode> : artboard));
};
const wait = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const last = () => composed.at(-1);

beforeEach(() => {
  vi.useFakeTimers();
  composed.length = 0;
  canvases = [];
  sizes = [];
  queries = [];
  parentAt = null;
  parentReads = 0;
  strict = false;
  paletteAsked = 0;
  handle = { current: null };
  const shape = { size: [1000, 700], screen: { x: 0.2, y: 0.2, w: 0.6, h: 0.6 } };
  Object.assign(cameras, { assets: { a: { id: "a", ...shape }, b: { id: "b", ...shape } }, loaded: {}, waiting: {} });
  container = stubDocument();
  root = createRoot(container);
  props = { ...view(), contentDims: { width: 2000, height: 1200 }, fill: { kind: "solid", color: "#fff" }, photoStyle: null, mockup: null, plain: plainOf("photo") };
  depthDraws.length = 0;
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("what is drawn", () => {
  it("is the save's own composition, at the screen's pixels", async () => {
    const photoStyle = { radius: 10, shadow: 20 };
    await show({ photoStyle });
    expect(composed).toHaveLength(1);
    expect(last()).toEqual({
      W: 1200, H: 1000, contentRect: { x: 100, y: 100, width: 1000, height: 600 }, short: 600,
      photo: expect.objectContaining({ of: "photo" }), fill: { kind: "solid", color: "#fff" }, photoStyle, mockup: null, palette: undefined,
    });
    expect([canvas.width, canvas.height]).toEqual([1200, 1000]);
  });

  it("asks for the photo's colours only for a background made of them", async () => {
    for (const fill of [{ kind: "solid", color: "#000" }, { kind: "gradient" }, { kind: "derived", mode: "blur" }]) await show({ fill });
    expect(paletteAsked).toBe(0);
    await show({ fill: { kind: "derived", mode: "palette" } });
    expect(last().palette).toBe(PALETTE);
    expect(paletteAsked).toBe(1);
  });

  // They are read in a worker (usePlainLayer): what is drawn changes in one step, once they
  // are there, and the page does not say there is a palette background before.
  it("waits for the photo's colours, keeping what it drew, and draws them once they are read", async () => {
    await show({ fill: { kind: "solid", color: "#000" } });
    expect(composed).toHaveLength(1);
    await show({ fill: { kind: "derived", mode: "palette" }, paletteRead: false });
    expect(composed).toHaveLength(1);
    expect(paletteAsked).toBe(0);
    expect(canvas.attributes).not.toHaveProperty("data-frame-background");
    expect(handle.current.drawn().settled).toBe(false);
    await show({ paletteRead: true });
    expect(composed).toHaveLength(2);
    expect(last().palette).toBe(PALETTE);
    expect(canvas.attributes).toMatchObject({ "data-frame-background": "palette" });
    expect(handle.current.drawn().settled).toBe(true);
  });

  it("says on the page what it shows", async () => {
    await show({ fill: null });
    expect(canvas.attributes).toMatchObject({ "data-frame-background": "solid" });
    expect(canvas.attributes).not.toHaveProperty("data-frame-mockup");
    expect(canvas.attributes).not.toHaveProperty("data-mockup-ready");
    expect(canvas.className || canvas.attributes.class).toContain("pointer-events-none");
    await show({ fill: { kind: "derived", mode: "blur" }, mockup: { id: "a" }, plain: { ...plainOf("photo"), tier: "roi" } });
    expect(canvas.attributes).toMatchObject({ "data-frame-background": "blur", "data-frame-mockup": "a", "data-mockup-ready": "false" });
  });

  it("says nothing of a frame where there is nothing around the photo (the split tool's stand-in)", async () => {
    await show({ drawn: false, mockup: { id: "a" } });
    expect(composed).toHaveLength(1);
    for (const name of ["data-frame-background", "data-frame-mockup", "data-mockup-ready", "data-plan-canvas", "data-plan-tier"]) {
      expect(canvas.attributes).not.toHaveProperty(name);
    }
  });

  it("as the stage's picture of the photo says so, and which tier it is drawn from, and tells of each draw", async () => {
    await show({ fill: null });
    expect(canvas.attributes).not.toHaveProperty("data-plan-canvas");
    expect(canvas.attributes).not.toHaveProperty("data-plan-tier");
    const draws = [];
    await show({ stage: true, onDraw: (ms) => draws.push(ms), plain: { ...plainOf("roi-photo"), tier: "roi" } });
    expect(canvas.attributes).toMatchObject({ "data-plan-canvas": "true", "data-plan-tier": "roi" });
    expect(draws).toHaveLength(1);
    expect(draws[0]).toBeGreaterThanOrEqual(0);
    await show({ plain: { ...plainOf(null, null), tier: null } });
    expect(canvas.attributes).not.toHaveProperty("data-plan-tier");
    expect(draws).toHaveLength(1); // nothing to draw
  });

  // The plan's place is on the file's whole px; the photo goes there, as its hit zone, the
  // depth map and the layers do (R5's C3): not where the layout has it on screen.
  it("puts the photo where the plan rounds it to, not where the layout has it on screen", async () => {
    const plan = planOf({ ...props });
    const rounded = { ...plan, ops: plan.ops.map((op) => (op.op === "image" ? { ...op, place: { ...op.place, y: op.place.y + 44, h: op.place.h - 30 } } : op)) };
    const { contentDims: _dims, fill: _fill, photoStyle: _style, mockup: _mockup, plain, drawn: _drawn, ...rest } = props;
    await act(async () => root.render(<PlanCanvas ref={handle} mode="artboard" view={framedViewOf(rounded, { draft: plain })} {...rest} />));
    const { place } = rounded.ops.find(({ op }) => op === "image");
    const k = 1200 / rounded.size.w;
    const there = { x: place.x * k, y: place.y * k, width: place.w * k, height: place.h * k };
    expect(there.y).toBeCloseTo(100 + 44 * k, 9);
    expect(last().contentRect).toEqual(there);
    expect(handle.current.drawn().content).toEqual(there);
  });

  // R4's 丙 18: a framed plan that threw with none before it to keep is the whole photo's
  // (usePlanView), nothing around it: the photo is drawn where the layout has it.
  it("draws the photo where the layout has it on a plan of the photo alone", async () => {
    const { contentDims: _dims, fill: _fill, photoStyle: _style, mockup: _mockup, plain, drawn: _drawn, ...rest } = props;
    const alone = planOf({ rect: props.contentRect, contentRect: props.contentRect, drawn: false, fill: null });
    await act(async () => root.render(<PlanCanvas ref={handle} mode="artboard" view={framedViewOf(alone, { draft: plain, alone: true })} stage {...rest} />));
    expect(composed).toHaveLength(1);
    // A canvas of the photo alone, where the layout has the photo on screen.
    const { x, y, width, height } = props.contentRect;
    expect(canvas.style).toMatchObject({ left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
    expect(last()).toMatchObject({ W: 1000, H: 600, contentRect: { x: 0, y: 0, width: 1000, height: 600 }, photo: expect.objectContaining({ of: "photo" }) });
    expect(canvas.attributes).toMatchObject({ "data-plan-canvas": "true" });
    expect(canvas.attributes).not.toHaveProperty("data-frame-background");
  });

  it("is nothing while there is no photo, and is there with it", async () => {
    await show({ plain: plainOf(null, null) });
    expect(composed).toEqual([]);
    expect(handle.current.drawn()).toBe(null);
    await show({ plain: plainOf("photo") });
    expect(composed).toHaveLength(1);
  });
});

describe("when it is drawn again", () => {
  beforeEach(() => show());

  it("at once with the photo, the background, the photo's style, the camera or the layout, once each", async () => {
    const changes = [
      { plain: plainOf("graded") }, { fill: { kind: "solid", color: "#eee" } }, { photoStyle: { radius: 5 } }, { mockup: { id: "a" } },
      { mockup: { id: "a", fit: "fill" } }, { contentRect: { ...view().contentRect, y: 80 } },
    ];
    for (const [k, patch] of changes.entries()) {
      await show(patch);
      expect(composed).toHaveLength(k + 2);
    }
    await wait(1000);
    expect(composed).toHaveLength(changes.length + 1);
    expect(sizes).toEqual([["width", 1200], ["height", 1000]]); // the canvas is not made anew for it
  });

  it("not by a render that changes nothing, nor by a pan, which moves it", async () => {
    await show({ fill: { ...props.fill }, plain: { ...props.plain } });
    await show(view(1, -340.5, 77.25));
    await wait(1000);
    expect(composed).toHaveLength(1);
    // To the screen's pixels, two of them for one.
    expect(canvas.style).toMatchObject({ left: "-340.5px", top: "77.5px", width: "600px", height: "500px" });
  });

  it("lies on as many of the screen's pixels as it has, from a whole one, however it is zoomed and moved", async () => {
    for (const dpr of [1, 1.25, 1.5, 2]) {
      await density(dpr);
      for (const scale of [0.3371, 0.777, 1.0049, 1.61]) {
        await show(view(scale, 13.37, -8.1));
        await wait(150);
        const at = Object.fromEntries(["left", "top", "width", "height"].map((side) => [side, parseFloat(canvas.style[side]) * dpr]));
        expect([at.width, at.height], `${scale} at ${dpr}`).toEqual([expect.closeTo(canvas.width, 9), expect.closeTo(canvas.height, 9)]);
        for (const side of ["left", "top"]) expect(at[side]).toBeCloseTo(Math.round(at[side]), 9);
        expect(Math.abs(at.left - 13.37 * dpr) <= 0.5 && Math.abs(at.top + 8.1 * dpr) <= 0.5).toBe(true);
      }
    }
  });

  it("on another display it is drawn by its pixels, once it has been there for 150 ms, though nothing else changes", async () => {
    for (const [dpr, width] of [[1, 600], [1.5, 900], [2, 1200]]) {
      const before = composed.length;
      await density(dpr);
      expect(composed).toHaveLength(before);
      expect(handle.current.drawn().settled).toBe(false);
      await wait(150);
      expect(composed).toHaveLength(before + 1);
      expect(canvas.width).toBe(width);
      expect(queries.map(({ media }) => media)).toEqual([`(resolution: ${dpr}dppx)`]);
    }
    await act(async () => root.unmount());
    expect(queries).toEqual([]);
    root = createRoot(container);
  });

  it("back on a display it was on, too, where another render knew of the one between first", async () => {
    window.devicePixelRatio = 1;
    await show(view(1, 3));
    await wait(150);
    expect(canvas.width).toBe(600);
    await density(2);
    await wait(150);
    expect(canvas.width).toBe(1200);
  });

  it("a zoom stretches it, and it is drawn once, at the new size, when that has been still for 150 ms", async () => {
    for (const scale of [1.1, 1.2, 1.3]) {
      await wait(100);
      await show(view(scale));
      expect([canvas.width, canvas.height]).toEqual([1200, 1000]);
      expect(canvas.style.width).toBe(`${600 * scale}px`);
      expect(handle.current.drawn().settled).toBe(false);
    }
    await wait(149);
    expect(composed).toHaveLength(1);
    await wait(1);
    expect(composed).toHaveLength(2);
    expect([canvas.width, canvas.height]).toEqual([1560, 1300]);
    expect(last()).toMatchObject({ W: 1560, H: 1300, contentRect: { x: 130, y: 130, width: 1300, height: 780 }, short: 780 });
    expect(handle.current.drawn().settled).toBe(true);
    await wait(1000);
    expect(composed).toHaveLength(2);
  });

  it("not at all when it comes back to the size it has", async () => {
    await show(view(1.2));
    await wait(100);
    await show(view());
    await wait(1000);
    expect(composed).toHaveLength(1);
  });

  it("with what is in it while a zoom is on: at the size it has by then, and not twice", async () => {
    await show(view(1.2));
    await wait(100);
    await show({ plain: plainOf("graded") });
    expect(composed).toHaveLength(2);
    expect(last()).toMatchObject({ W: 1440, H: 1200, photo: { of: "graded" } });
    await wait(1000);
    expect(composed).toHaveLength(2);
  });

  it("past the limit, a zoom draws nothing more", async () => {
    await show(view(8));
    await wait(150);
    const { width, height } = canvas;
    expect(Math.max(width, height)).toBeLessThanOrEqual(4096);
    const before = composed.length;
    await show(view(12));
    await wait(1000);
    expect(composed).toHaveLength(before);
    expect([canvas.width, canvas.height]).toEqual([width, height]);
  });

  it("not after it is gone", async () => {
    await show(view(1.2));
    await act(async () => root.unmount());
    await wait(1000);
    expect(composed).toHaveLength(1);
    root = createRoot(container);
  });

  it("takes the photo of now when the wait is over, not of when it began", async () => {
    await show(view(1.2));
    await wait(100);
    await show({ plain: { ...plainOf("photo"), get: () => ({ width: 1000, height: 600, of: "again" }) } });
    await wait(50);
    expect(last().photo.of).toBe("again");
  });
});

// The framed stage on the export's lattice (R5's C5b): the width the stage is planned at
// applied once a zoom has been still (useStageWidth), and the canvas drawn on its plan's px.
describe("on the stage's lattice", () => {
  beforeEach(() => show({ settled: true }));

  it("while it is not settled, is not drawn at a new size however long; settled, at once, once", async () => {
    await show({ ...view(1.1), settled: false });
    await wait(1000);
    expect(composed).toHaveLength(1);
    expect(handle.current.drawn().settled).toBe(false);
    // Stretched over the box meanwhile.
    expect([canvas.width, canvas.height]).toEqual([1200, 1000]);
    expect(canvas.style).toMatchObject({ width: "660px", height: "550px" });
    await show({ settled: true });
    expect(composed).toHaveLength(2);
    expect([canvas.width, canvas.height]).toEqual([1320, 1100]);
    expect(handle.current.drawn().settled).toBe(true);
    await wait(1000);
    expect(composed).toHaveLength(2);
  });

  // A settle that brings a new plan (the width's) draws it with its size: not twice.
  it("drawn once where what it shows and its size change together, settled", async () => {
    await show({ ...view(1.2), photoStyle: { radius: 4 } });
    expect(composed).toHaveLength(2);
    expect(last()).toMatchObject({ W: 1440, H: 1200 });
    await wait(1000);
    expect(composed).toHaveLength(2);
  });

  it("on an exact box, is its plan's px one to one, where the box is", async () => {
    const layout = { x: 10.3, y: 20.2, width: 600.1, height: 500.4 };
    const exact = stageBoxOf(layout, { size: { w: 1200, h: 999 } }, 2, { on: true });
    expect(exact).toMatchObject({ x: 10.5, y: 20, width: 600, height: 499.5, exact: true });
    await show({ rect: exact, contentRect: { x: 60.5, y: 70, width: 500, height: 299.5 } });
    // Not the layout's box at the screen's density, 1200 × 1001.
    expect([canvas.width, canvas.height]).toEqual([1200, 999]);
    expect(last()).toMatchObject({ W: 1200, H: 999 });
    expect(canvas.style).toMatchObject({ left: "10.5px", top: "20px", width: "600px", height: "499.5px" });
  });
});

// The framed artboard past its caps on the stage (R5's C6, the plan's 2.13): its canvas
// stretched (4096 px across at 4× here), what of it is on the stage and 256 px about it drawn
// over it on a canvas of its own at the screen's density, from its corner on the artboard as
// large as its box, by the same composition. A stage of 1000 × 700 css px at a density of 2.
describe("past its caps, on the stage", () => {
  const STAGE = { width: 1000, height: 700 };
  const underlay = () => canvases.find((c) => c.attributes["data-plan-canvas"]);
  const win = () => canvases.filter((c) => c.attributes["data-plan-window"]).at(-1) ?? null;
  const composedOn = (c) => c.ops.filter(([op]) => op === "compose");
  const cssOf = (c) => Object.fromEntries(["left", "top", "width", "height"].map((side) => [side, parseFloat(c.style[side])]));
  let draws;
  beforeEach(async () => {
    draws = [];
    await show({ stage: true, size: STAGE, onDraw: (ms, which) => draws.push(which ?? "artboard") });
  });

  it("is none where the artboard's canvas is not stretched, nor for the split tool's stand-in", async () => {
    expect(win()).toBe(null);
    await show({ ...view(4, -500, -300), stage: false });
    await wait(150);
    expect(win()).toBe(null);
    expect(canvas.width).toBe(4096);
    await show({ stage: true });
    expect(win()).not.toBe(null);
  });

  it("is drawn once still 150 ms: cleared at identity, then the plan from its corner on the artboard as large as its box", async () => {
    await show(view(4, -500, -300));
    expect(handle.current.drawn()).toMatchObject({ settled: false, window: { settled: false } });
    await wait(149);
    expect(composedOn(win())).toEqual([]);
    await wait(1);
    // The box at -1000, -600, 4800 × 4000 px; the stage from 0 to 2000 × 1400 on the canvas.
    expect([win().width, win().height]).toEqual([2512, 1912]);
    expect(win().ops).toEqual([
      ["setTransform", 1, 0, 0, 1, 0, 0], ["clearRect", 0, 0, 2512, 1912], ["setTransform", 1, 0, 0, 1, -744, -344],
      ["compose", 4800, 4000], ["setTransform", 1, 0, 0, 1, 0, 0],
    ]);
    expect(last()).toMatchObject({ W: 4800, H: 4000, contentRect: { x: 400, y: 400, width: 4000, height: 2400 }, short: 2400 });
    // Making no canvas past the caps of the one under it (the photo blurred behind a frame is
    // worked on a copy the box's size otherwise); that one, and a save, by Chromium's.
    expect(last().limit).toEqual({ area: 16e6, edge: 4096 });
    expect(composed.slice(0, -1).map(({ limit }) => limit)).toEqual(composed.slice(0, -1).map(() => undefined));
    expect(cssOf(win())).toEqual({ left: -128, top: -128, width: 1256, height: 956 });
    // Under it the canvas, drawn at its size as it was: stretched.
    expect([underlay().width, underlay().height]).toEqual([4096, 3413]);
    expect(composedOn(underlay()).map(([, W]) => W)).toEqual([1200, 4096]);
    expect(draws).toEqual(["artboard", "artboard", "window"]);
    expect(handle.current.drawn()).toMatchObject({
      settled: true, width: 4096, window: { x: -128, y: -128, width: 1256, height: 956, settled: true },
    });
    // The one stage's picture: the window says so of itself only.
    expect(canvases.filter((c) => c.attributes["data-plan-canvas"])).toHaveLength(1);
    expect(win().attributes).not.toHaveProperty("data-plan-canvas");
    expect(win().attributes).not.toHaveProperty("data-plan-tier");
    expect(win().className || win().attributes.class).toContain("pointer-events-none");
    await wait(1000);
    expect(draws).toHaveLength(3);
  });

  it("on the lattice, is not drawn at a new size while not settled, stretched with the canvas; settled, at once", async () => {
    await show({ ...view(4, -500, -300), settled: true });
    expect(composedOn(win())).toHaveLength(1);
    await show({ ...view(4.4, -550, -330), settled: false });
    await wait(1000);
    expect(composedOn(win())).toHaveLength(1);
    expect(handle.current.drawn()).toMatchObject({ settled: false, window: { settled: false } });
    // Its box 1.1 × as large: the window with it, each side by its own.
    expect(cssOf(win())).toEqual({ left: (-1100 + 744 * 1.1) / 2, top: (-660 + 344 * 1.1) / 2, width: (2512 * 1.1) / 2, height: (1912 * 1.1) / 2 });
    await show({ settled: true });
    expect(composedOn(win())).toHaveLength(2);
    expect(last()).toMatchObject({ W: 5280, H: 4400 });
    expect(handle.current.drawn()).toMatchObject({ settled: true, window: { settled: true } });
    await wait(1000);
    expect(composedOn(win())).toHaveLength(2);
    // Nor for a pan past its margin while not settled; once settled, when that has been still.
    await show({ ...view(4.4, -800, -330), settled: false });
    await wait(1000);
    expect(composedOn(win())).toHaveLength(2);
    await show({ settled: true });
    await wait(149);
    expect(composedOn(win())).toHaveLength(2);
    await wait(1);
    expect(composedOn(win())).toHaveLength(3);
  });

  it("again at once for what it shows; for a pan past its margin once still 150 ms; a pan within it moves it", async () => {
    await show(view(4, -500, -300));
    await wait(150);
    const [atFirst, under] = [composedOn(win()).length, composedOn(underlay()).length];
    await show({ fill: { kind: "solid", color: "#eee" } });
    expect(composedOn(win())).toHaveLength(atFirst + 1);
    expect(composedOn(underlay())).toHaveLength(under + 1);
    // 200 px of the screen: within the 256 about it.
    await show(view(4, -600, -300));
    await wait(1000);
    expect(composedOn(win())).toHaveLength(atFirst + 1);
    expect(cssOf(win())).toMatchObject({ left: -228, top: -128 });
    expect(handle.current.drawn().settled).toBe(true);
    // 400 px: past it.
    await show(view(4, -700, -300));
    expect(handle.current.drawn()).toMatchObject({ settled: false, window: { settled: false } });
    await wait(149);
    expect(composedOn(win())).toHaveLength(atFirst + 1);
    await wait(1);
    expect(composedOn(win())).toHaveLength(atFirst + 2);
    expect(win().ops.at(-3)).toEqual(["setTransform", 1, 0, 0, 1, -1144, -344]);
    expect(cssOf(win())).toMatchObject({ left: -128, top: -128 });
    expect(handle.current.drawn().settled).toBe(true);
    // The canvas under it: drawn for what it shows, not for a pan.
    expect(composedOn(underlay())).toHaveLength(under + 1);
  });

  // R5's C6b-2: the stage the file at its width past the caps too.
  it("on the lattice: the canvas under it the plan at the photo's own size, not drawn again for a zoom; it the lattice's", async () => {
    await show({ ...view(4, -500, -300), lattice: true, settled: true });
    // At its own px within the caps: 6000 × 5000 at 0.68.
    expect(composedOn(underlay())).toEqual([["compose", 1200, 1000], ["compose", 4096, 3413]]);
    expect(composed.at(-2)).toMatchObject({ W: 4096, H: 3413, fill: under({ kind: "solid", color: "#fff" }) });
    expect(composedOn(win())).toEqual([["compose", 4800, 4000]]);
    expect(last()).toMatchObject({ W: 4800, H: 4000, fill: { kind: "solid", color: "#fff" } });
    expect(handle.current.drawn()).toMatchObject({ settled: true, width: 4096, window: { settled: true } });
    // A zoom's settle: the lattice at 5280, the canvas under it as it was.
    await show({ ...view(4.4, -550, -330), settled: true });
    await wait(1000);
    expect(composedOn(underlay())).toHaveLength(2);
    expect(composedOn(win())).toEqual([["compose", 4800, 4000], ["compose", 5280, 4400]]);
    expect(last()).toMatchObject({ W: 5280, H: 4400, fill: { kind: "solid", color: "#fff" } });
    // The lattice a px higher, as from one width to the next: 3414 of the box's px at the
    // caps, the canvas under it still the plan at the photo's own size's 3413.
    await show({ taller: 1 });
    await wait(1000);
    expect(composedOn(win())).toEqual([["compose", 4800, 4000], ["compose", 5280, 4400], ["compose", 5280, 4401]]);
    expect(composedOn(underlay())).toHaveLength(2);
    expect([underlay().width, underlay().height]).toEqual([4096, 3413]);
    // For what it shows, both.
    await show({ fill: { kind: "solid", color: "#eee" } });
    expect(composedOn(underlay())).toHaveLength(3);
    expect(composedOn(win())).toHaveLength(4);
    expect(composed.slice(-2).map(({ fill }) => fill)).toEqual([under({ kind: "solid", color: "#eee" }), { kind: "solid", color: "#eee" }]);
  });

  it("on the lattice, is drawn where it would be no denser than the canvas under it", async () => {
    // 2060 css px across: the canvas at 4096 of 4120, 1.988 of its px a css px against the
    // window's 2, under 2 %.
    const rect = { x: -500, y: -300, width: 2060, height: 1716 };
    await show({ rect, contentRect: { x: -450, y: -250, width: 1700, height: 1000 } });
    await wait(1000);
    expect(win()).toBe(null);
    expect(canvas.width).toBe(4096);
    await show({ lattice: true });
    await wait(150);
    expect(composedOn(win())).toEqual([["compose", 4120, 3432]]);
    expect(composedOn(underlay()).at(-1)).toEqual(["compose", 4096, 3412]);
    expect(handle.current.drawn().window).toMatchObject({ settled: true });
  });

  // R5's C6d: while a change is on its way from the panel (a slider dragged, a number typed:
  // `onItsWay`), a window at most WINDOW_DEFER_GAIN denser than the canvas under it is put off.
  it("is put off while a change is on its way where it is little denser than the canvas under it: hidden while it moves, drawn once still or once it is a step", async () => {
    // On the lattice at 4120 px across, on a canvas of 4096: 1.006 × as dense.
    const rect = { x: -500, y: -300, width: 2060, height: 1716 };
    await show({ rect, contentRect: { x: -450, y: -250, width: 1700, height: 1000 }, lattice: true, settled: true });
    await wait(150);
    const [atFirst, under] = [composedOn(win()).length, composedOn(underlay()).length];
    expect(win().style.display).toBe("");
    expect(handle.current.drawn().window).toMatchObject({ settled: true, hidden: false });
    // On its way with nothing it shows changed (a layer dragged): as it was.
    await show({ onItsWay: true });
    await wait(1000);
    expect([composedOn(win()).length, win().style.display]).toEqual([atFirst, ""]);
    // A slider's steps, each on the screen two frames after it and within RESIZE_SETTLE_MS of
    // the last from there: the canvas under it drawn at each, the window at none, hidden.
    for (const radius of [10, 20, 30]) {
      await show({ photoStyle: { radius } });
      expect(composedOn(win())).toHaveLength(atFirst);
      expect(win().style.display).toBe("none");
      await frame(2);
      await wait(149);
    }
    expect(composedOn(win())).toHaveLength(atFirst);
    expect(composedOn(underlay())).toHaveLength(under + 3);
    expect(handle.current.drawn()).toMatchObject({ settled: false, window: { settled: false, hidden: true } });
    // Still RESIZE_SETTLE_MS on the screen, no step yet (a pointer held, a number typed in a
    // field kept): drawn once, shown, and no more while it stays so.
    await wait(1);
    expect(composedOn(win())).toHaveLength(atFirst + 1);
    expect(last()).toMatchObject({ W: 4120, photoStyle: { radius: 30 } });
    expect(win().style.display).toBe("");
    expect(handle.current.drawn()).toMatchObject({ settled: true, window: { settled: true, hidden: false } });
    await wait(1000);
    expect(composedOn(win())).toHaveLength(atFirst + 1);
    // Moved again: hidden, not drawn; its release, a step: drawn once, at once, shown.
    await show({ photoStyle: { radius: 40 } });
    expect([composedOn(win()).length, win().style.display]).toEqual([atFirst + 1, "none"]);
    await show({ onItsWay: false });
    expect(composedOn(win())).toHaveLength(atFirst + 2);
    expect(last()).toMatchObject({ W: 4120, photoStyle: { radius: 40 } });
    expect(win().style.display).toBe("");
    expect(handle.current.drawn()).toMatchObject({ settled: true, window: { settled: true, hidden: false } });
    await wait(1000);
    expect(composedOn(win())).toHaveLength(atFirst + 2);
    // Released after it was drawn still: nothing more to draw.
    await show({ onItsWay: true, photoStyle: { radius: 45 } });
    await frame(2);
    await wait(150);
    expect(composedOn(win())).toHaveLength(atFirst + 3);
    await show({ onItsWay: false });
    await wait(1000);
    expect([composedOn(win()).length, win().style.display]).toEqual([atFirst + 3, ""]);
    // A change made a step at once (a click, a preset, an undo): drawn at once.
    await show({ photoStyle: { radius: 50 } });
    expect(composedOn(win())).toHaveLength(atFirst + 4);
    expect(win().style.display).toBe("");
  });

  // R5's C6d, Windows CI (2026-12-18): put off, still is counted from two frames after a change,
  // once it is on the screen; a change slow to show (its frames late, as where it is composited
  // without the GPU) is not still for the time it takes, and a drag's next change, in the frame
  // after, keeps it from being counted at all.
  it("put off, is drawn once still on the screen: not while a change slow to show is shown, nor between a drag's changes a frame apart", async () => {
    const rect = { x: -500, y: -300, width: 2060, height: 1716 };
    await show({ rect, contentRect: { x: -450, y: -250, width: 1700, height: 1000 }, lattice: true, settled: true });
    await wait(150);
    const atFirst = composedOn(win()).length;
    // A drag's changes, each 1 s to show (no frame meanwhile), the next in the frame after it:
    // not drawn, hidden.
    for (const radius of [10, 20, 30]) {
      await show({ onItsWay: true, photoStyle: { radius } });
      await wait(1000);
      expect([composedOn(win()).length, win().style.display]).toEqual([atFirst, "none"]);
      await frame(1);
    }
    expect(handle.current.drawn()).toMatchObject({ settled: false, window: { settled: false, hidden: true } });
    // Held still: its second frame, then RESIZE_SETTLE_MS; drawn once, shown.
    await frame(1);
    await wait(149);
    expect(composedOn(win())).toHaveLength(atFirst);
    await wait(1);
    expect(composedOn(win())).toHaveLength(atFirst + 1);
    expect(last()).toMatchObject({ W: 4120, photoStyle: { radius: 30 } });
    expect(handle.current.drawn()).toMatchObject({ settled: true, window: { settled: true, hidden: false } });
    // Its release: nothing more; a step made at once (an undo): at once, no frame needed.
    await show({ onItsWay: false });
    await show({ photoStyle: { radius: 40 } });
    expect(composedOn(win())).toHaveLength(atFirst + 2);
    expect(frames.size).toBe(0);
  });

  it("is drawn at each change on its way where it is denser: zoomed in past the caps", async () => {
    // 1.17 × as dense at 4 × (2 px a css px over 4096 / 2400): put off; 2.34 × at 8 ×: not.
    await show({ ...view(4, -500, -300), settled: true });
    await wait(150);
    await show({ onItsWay: true, photoStyle: { radius: 10 } });
    expect(win().style.display).toBe("none");
    await show({ ...view(8, -1500, -1000), onItsWay: false, photoStyle: null });
    await wait(150);
    const atFirst = composedOn(win()).length;
    for (const [i, radius] of [10, 20, 30].entries()) {
      await show({ onItsWay: true, photoStyle: { radius } });
      expect(composedOn(win())).toHaveLength(atFirst + i + 1);
      expect(win().style.display).toBe("");
    }
    expect(handle.current.drawn()).toMatchObject({ settled: true, window: { settled: true, hidden: false } });
    await show({ onItsWay: false });
    expect(composedOn(win())).toHaveLength(atFirst + 3);
  });

  it("is taken down below its caps, and its backing let go of", async () => {
    await show(view(4, -500, -300));
    await wait(150);
    const was = win();
    await show(view(1));
    await wait(150);
    expect(canvases.filter((c) => c.attributes["data-plan-window"] && c.width > 0)).toEqual([]);
    expect([was.width, was.height]).toEqual([0, 0]);
    expect(handle.current.drawn()).not.toHaveProperty("window");
  });
});

// StrictMode's second mount keeps what is drawn, and the timer it set again draws it.
it.each([["plain", false], ["StrictMode", true]])("the window past its caps is drawn, and its backing let go of once it is unmounted (%s)", async (_, isStrict) => {
  strict = isStrict;
  await show({ ...view(4, -500, -300), stage: true, size: { width: 1000, height: 700 } });
  const win = canvases.find((c) => c.attributes["data-plan-window"]);
  await wait(150);
  expect(win.ops.filter(([op]) => op === "compose")).toHaveLength(1);
  expect([win.width, win.height]).toEqual([2512, 1912]);
  expect(handle.current.drawn().window.settled).toBe(true);
  await act(async () => root.render(null));
  await wait(1000);
  expect([win.width, win.height]).toEqual([0, 0]);
  expect(win.ops.filter(([op]) => op === "compose")).toHaveLength(1);
});

describe("its corner", () => {
  // The layer canvas's rule (LayerCanvas: its canvas at the parent's corner from the screen's
  // px before it, the output's box rounded from there): the two on the same px.
  it("is where the page has it rounded to the screen's px, from its parent's corner, exact or not", async () => {
    parentAt = { x: 37.3, y: 12.2 };
    await density(1.25);
    await show({ ...view(1, 13.37, -8.1), size: { width: 1000, height: 700 } });
    const page = (side, v) => (parentAt[side] + parseFloat(v)) * 1.25;
    expect(page("x", canvas.style.left)).toBeCloseTo(Math.round((37.3 + 13.37) * 1.25), 9);
    expect(page("y", canvas.style.top)).toBeCloseTo(Math.round((12.2 - 8.1) * 1.25), 9);
    // The parent's corner 0.3 and -0.2 css px from the screen's px: 63 and 5, not 37.3 × 1.25
    // + round(13.37 × 1.25) = 63.625.
    expect(parseFloat(canvas.style.left)).toBeCloseTo(13.1, 9);
    expect(parseFloat(canvas.style.top)).toBeCloseTo(-8.2, 9);
    // Exact: the box's corner, on the parent's grid, from the parent's.
    const exact = stageBoxOf({ x: 13.37, y: -8.1, width: 600, height: 500 }, { size: { w: 750, h: 625 } }, 1.25, { on: true });
    await show({ rect: exact });
    expect(page("x", canvas.style.left)).toBeCloseTo(47 + 17, 9);
    expect(page("y", canvas.style.top)).toBeCloseTo(15 - 10, 9);
    expect([canvas.width, canvas.height]).toEqual([750, 625]);
  });

  it("reads its parent's corner again only for another size of the stage or density", async () => {
    parentAt = { x: 0.25, y: 10 };
    await show({ size: { width: 1000, height: 700 } });
    expect(parentReads).toBe(1);
    expect(parseFloat(canvas.style.left)).toBe(0.25);
    for (const scale of [1.1, 1.2]) await show(view(scale, 3.3, 4.4));
    await show({ plain: plainOf("graded") });
    expect(parentReads).toBe(1);
    await show({ size: { width: 1000, height: 690 } });
    expect(parentReads).toBe(2);
    await density(1);
    expect(parentReads).toBe(3);
  });
});

describe("the camera's picture", () => {
  it("is not waited for, and goes in as soon as it has loaded", async () => {
    await show({ mockup: { id: "a", fit: "contain" } });
    expect(last().mockup).toEqual({ asset: cameras.assets.a, spec: { id: "a", fit: "contain", rotation: 0 }, image: null });
    expect(canvas.attributes["data-mockup-ready"]).toBe("false");
    await load("a");
    expect(composed).toHaveLength(2);
    expect(last().mockup.image).toEqual({ picture: "a" });
    expect(canvas.attributes["data-mockup-ready"]).toBe("true");
  });

  it("is in the first drawing when it has loaded before", async () => {
    await load("a");
    await show({ mockup: { id: "a" } });
    await load("a"); // the promise resolves all the same
    expect(composed).toHaveLength(1);
    expect(last().mockup.image).toEqual({ picture: "a" });
  });

  it("is never another camera's, in no drawing on the way from one to the other", async () => {
    await show({ mockup: { id: "a" } });
    await load("a");
    await show({ mockup: { id: "b" } });
    await load("b");
    await show({ mockup: { id: "a" } });
    expect(composed.filter(({ mockup }) => mockup.image && mockup.image.picture !== mockup.spec.id)).toEqual([]);
    expect(last().mockup.image).toEqual({ picture: "a" });
  });

  it("of a camera taken off while it loaded draws nothing again; a camera there is no longer is none", async () => {
    await show({ mockup: { id: "a" } });
    await show({ mockup: null });
    const before = composed.length;
    await load("a");
    expect(composed).toHaveLength(before);
    expect(last().mockup).toBe(null);
    await show({ mockup: { id: "gone" } });
    expect(last().mockup).toBe(null);
    expect(canvas.attributes).not.toHaveProperty("data-frame-mockup");
  });

  it("is turned as the margins were laid out for it, not by a size on screen a hair off that one", async () => {
    // Upright by 1.02 and as good as 1.02: turned from the one, not from the other.
    const onScreen = { contentRect: { x: 50, y: 50, width: 548.24, height: 558.85 } };
    for (const [contentDims, rotation] of [[{ width: 687, height: 701 }, -90], [{ width: 701, height: 715 }, 0]]) {
      await show({ ...onScreen, contentDims, mockup: { id: "a", rotation: "auto" } });
      expect(last().mockup.spec.rotation).toBe(rotation);
      await show({ mockup: { id: "a", rotation: 90 } });
      expect(last().mockup.spec.rotation).toBe(90);
    }
  });

  it("comes in StrictMode too, where the effects run, are cleaned up and run again", async () => {
    strict = true;
    await show({ mockup: { id: "a" } });
    await load("a");
    expect(last().mockup.image).toEqual({ picture: "a" });
    expect(canvas.attributes["data-mockup-ready"]).toBe("true");
    const before = composed.length;
    await show(view(1.3));
    await wait(150);
    expect(composed).toHaveLength(before + 1);
    expect([canvas.width, canvas.height]).toEqual([1560, 1300]);
  });
});

// The split tool's soft picture takes the stand-in's place while the photo is drawn whole
// (R4's C5): its backing goes then, not when it is collected; in StrictMode's second mount it
// stays, drawn once.
it.each([["plain", false], ["StrictMode", true]])("lets go of its backing once it is unmounted (%s)", async (_, isStrict) => {
  strict = isStrict;
  await show();
  await wait(0);
  expect([canvas.width, canvas.height]).toEqual([1200, 1000]);
  expect(composed).toHaveLength(1);
  const was = canvas;
  await act(async () => root.render(null));
  await wait(0);
  expect([was.width, was.height]).toEqual([0, 0]);
});

it("tells the tests what is on it", async () => {
  await show();
  expect(handle.current.canvas).toBe(canvas);
  expect(handle.current.mode).toBe("artboard");
  expect(handle.current.drawn()).toEqual({
    mode: "artboard", key: "photo", tier: "preview", lutId: null, width: 1200, height: 1000,
    content: { x: 100, y: 100, width: 1000, height: 600 }, settled: true,
  });
  await show({ plain: { ...plainOf("sharp"), tier: "roi", lutId: "lut" } });
  expect(handle.current.drawn()).toMatchObject({ key: "sharp", tier: "roi", lutId: "lut", settled: true });
  await show({ plain: plainOf("next", null) }); // with none to draw it has the last
  expect(handle.current.drawn()).toMatchObject({ key: "sharp", lutId: "lut", settled: false });
});

// ── Without a frame ──────────────────────────────────────────────────────────

// A picture of the photo turned (pickPicture's `turned`): `of` names it on the canvas.
const picture = (of, w, h) => ({ of, width: w, height: h });
const PREVIEW = picture("preview", 2200, 1467);
const GRADED = picture("graded", 2200, 1467);
const RASTER = picture("raster", 1200, 350);
const RASTER_GRADED = picture("raster-graded", 1200, 350);
const turnedOf = (base, graded = null) => ({ base, graded, matrix: affine.identity(), size: { w: base.width, h: base.height } });
const PREVIEW_PICTURE = { turned: turnedOf(PREVIEW), tier: "preview", key: "preview|1", box: { x: 0, y: 0, w: 1, h: 1 } };
const ROI_BOX = { x: 0.25, y: 0.5, w: 0.5, h: 0.25 };
// usePlanView's view of the photo without a frame: `photo` the picture to draw, with the
// LUT's id and strength, and the one under it.
function photoView({ turned = PREVIEW_PICTURE.turned, tier = "preview", key = "preview|1", box = PREVIEW_PICTURE.box, lutId = null, strength = 1, lower = null, turn = "q0" } = {}) {
  const photo = { turned, tier, key, box, lutId, strength, lower };
  return { mode: "photo", plan: null, draft: null, photo, camera: null, keys: { content: photoKeyOf(photo, turn) }, ready: true, failed: false };
}
const ROI_VIEW = (more = {}) => photoView({ turned: turnedOf(RASTER), tier: "roi", key: "roi|box", box: ROI_BOX, lower: PREVIEW_PICTURE, ...more });
// The whole photo turned, on screen: 1100×733.5 at (10, 20).
const PHOTO_RECT = { x: 10, y: 20, width: 1100, height: 733.5 };

describe("without a frame", () => {
  let draws;
  let photoProps;
  const showPhoto = (patch = {}) => {
    photoProps = { ...photoProps, ...patch };
    const photo = <PlanCanvas ref={handle} mode="photo" {...photoProps} />;
    return act(async () => root.render(strict ? <StrictMode>{photo}</StrictMode> : photo));
  };
  const boxOnScreen = () => ["left", "top", "width", "height"].map((side) => parseFloat(canvas.style[side]));
  beforeEach(() => {
    draws = 0;
    photoProps = { rect: PHOTO_RECT, view: photoView(), stage: true, onDraw: () => { draws += 1; } };
  });

  it("is the turned picture 1:1, where it is on the photo", async () => {
    await showPhoto();
    expect([canvas.width, canvas.height]).toEqual([2200, 1467]);
    expect(canvas.drawn).toEqual([["preview", 1, "source-over"]]);
    expect(boxOnScreen()).toEqual([10, 20, 1100, 733.5]);
    expect(draws).toBe(1);
    expect(handle.current.mode).toBe("photo");
    expect(handle.current.drawn()).toEqual({
      mode: "photo", key: "preview|1", tier: "preview", lutId: null, width: 2200, height: 1467,
      box: { x: 0, y: 0, w: 1, h: 1 }, settled: true, fallback: false,
    });
  });

  it("mixes in the LUT's graded copy by its strength", async () => {
    await showPhoto({ view: photoView({ turned: turnedOf(PREVIEW, GRADED), lutId: "lut", strength: 0.25 }) });
    expect(canvas.drawn).toEqual([["preview", 0.75, "source-over"], ["graded", 0.25, "lighter"]]);
    await showPhoto({ view: photoView({ turned: turnedOf(PREVIEW, GRADED), lutId: "lut", strength: 0.6 }) });
    expect(draws).toBe(2);
    expect(canvas.drawn).toEqual([["preview", 0.4, "source-over"], ["graded", 0.6, "lighter"]]);
  });

  it("the sharp raster in its own part of the photo, the picture and its box changed in one render", async () => {
    await showPhoto();
    await showPhoto({ view: ROI_VIEW() });
    expect([canvas.width, canvas.height]).toEqual([1200, 350]);
    expect(canvas.drawn).toEqual([["raster", 1, "source-over"]]);
    expect(boxOnScreen()).toEqual([10 + 0.25 * 1100, 20 + 0.5 * 733.5, 0.5 * 1100, 0.25 * 733.5]);
    expect(handle.current.drawn()).toMatchObject({ tier: "roi", key: "roi|box", box: ROI_BOX, settled: true });
    expect(canvas.dataset.planTier).toBe("roi");
    await showPhoto({ view: photoView() });
    expect(boxOnScreen()).toEqual([10, 20, 1100, 733.5]);
    expect(canvas.dataset.planTier).toBe("preview");
    expect(draws).toBe(3);
  });

  it("is not drawn again for a pan or a zoom, which move its box, nor for a render that changes nothing", async () => {
    await showPhoto({ view: ROI_VIEW() });
    await showPhoto({ rect: { x: -400.25, y: 3, width: 2200, height: 1467 } });
    expect(boxOnScreen()).toEqual([-400.25 + 550, 3 + 733.5, 1100, 366.75]);
    await showPhoto({ view: ROI_VIEW() });
    await wait(1000);
    expect(draws).toBe(1);
  });

  it("is drawn again for another picture, turn or mirror, LUT or strength", async () => {
    await showPhoto();
    const views = [
      photoView({ key: "preview|2" }), photoView({ key: "preview|2", turn: "q1" }),
      photoView({ key: "preview|2", turn: "q1", turned: turnedOf(PREVIEW, GRADED), lutId: "lut" }),
      photoView({ key: "preview|2", turn: "q1", turned: turnedOf(PREVIEW, GRADED), lutId: "lut", strength: 0.5 }),
      photoView({ key: "preview|2", turn: "q1", turned: turnedOf(PREVIEW, picture("graded", 2200, 1467)), lutId: "lut", strength: 0.5 }),
    ];
    for (const [k, view] of views.entries()) {
      await showPhoto({ view });
      expect(draws).toBe(k + 2);
    }
  });

  it("falls back on the preview under the raster where the raster has been let go of", async () => {
    await showPhoto({ view: ROI_VIEW({ turned: turnedOf(picture("raster", 0, 0)) }) });
    expect(canvas.drawn).toEqual([["preview", 1, "source-over"]]);
    expect(boxOnScreen()).toEqual([10, 20, 1100, 733.5]);
    expect(handle.current.drawn()).toMatchObject({ tier: "preview", key: "preview|1", fallback: true, settled: true });
    // Graded as the raster was to be.
    await showPhoto({
      view: ROI_VIEW({
        turned: turnedOf(picture("raster", 0, 0), RASTER_GRADED), lutId: "lut", strength: 0.5,
        lower: { ...PREVIEW_PICTURE, turned: turnedOf(PREVIEW, GRADED) },
      }),
    });
    expect(canvas.drawn).toEqual([["preview", 0.5, "source-over"], ["graded", 0.5, "lighter"]]);
  });

  it("is nothing before there is a picture, and keeps the last where none is given", async () => {
    await showPhoto({ view: { ...photoView(), photo: null, keys: { content: null } } });
    expect(draws).toBe(0);
    expect(handle.current.drawn()).toBe(null);
    await showPhoto({ view: photoView() });
    await showPhoto({ view: { ...photoView(), photo: null, keys: { content: null } } });
    expect(draws).toBe(1);
    expect(handle.current.drawn()).toMatchObject({ tier: "preview", settled: false });
  });

  it("lets the pointer through, unless it is what the photo is taken hold of by", async () => {
    await showPhoto();
    expect(canvas.className || canvas.attributes.class).toContain("pointer-events-none");
    const hit = { onPointerDown: () => {}, onDoubleClick: () => {}, cursor: "grab" };
    await showPhoto({ hit });
    expect(canvas.className || canvas.attributes.class).not.toContain("pointer-events-none");
    expect(canvas.style.cursor).toBe("grab");
    expect(boxOnScreen()).toEqual([10, 20, 1100, 733.5]); // React's style leaves the box alone
    await showPhoto({ hit: null });
    expect(canvas.className || canvas.attributes.class).toContain("pointer-events-none");
  });

  it("says nothing of a frame, and is the stage's picture only as it", async () => {
    await showPhoto({ view: ROI_VIEW() });
    for (const name of ["data-frame-background", "data-frame-mockup", "data-mockup-ready"]) expect(canvas.attributes).not.toHaveProperty(name);
    expect(canvas.attributes["data-plan-canvas"]).toBe("true");
    expect(canvas.dataset.planTier).toBe("roi");
    await showPhoto({ stage: false });
    expect(canvas.attributes).not.toHaveProperty("data-plan-canvas");
    expect(canvas.dataset).not.toHaveProperty("planTier");
  });

  it.each([["plain", false], ["StrictMode", true]])("a canvas mounted anew is drawn before it is seen, though it shows what the last one did (%s)", async (_, isStrict) => {
    strict = isStrict;
    // Back from another tool (Split → Crop): the same view, another canvas.
    await showPhoto();
    const first = canvas;
    await act(async () => root.unmount());
    root = createRoot(container);
    await showPhoto();
    expect(canvas).not.toBe(first);
    expect(draws).toBe(2);
    expect([canvas.width, canvas.height]).toEqual([2200, 1467]);
    expect(canvas.drawn).toEqual([["preview", 1, "source-over"]]);
    expect(boxOnScreen()).toEqual([10, 20, 1100, 733.5]);
    expect(handle.current.drawn()).toMatchObject({ settled: true });
  });
});

it.each([["plain", false], ["StrictMode", true]])("in a frame, a canvas mounted anew is drawn before it is seen (%s)", async (_, isStrict) => {
  strict = isStrict;
  await show();
  await act(async () => root.unmount());
  root = createRoot(container);
  await show();
  expect(composed).toHaveLength(2);
  expect([canvas.width, canvas.height]).toEqual([1200, 1000]);
  expect(handle.current.drawn()).toMatchObject({ settled: true });
});

describe("the depth map", () => {
  const FIELD = { name: "depth" };
  const NEXT = { name: "depth again" };
  const showDepth = (props) => act(async () => root.render(<PlanDepthMap {...props} />));

  it("is drawn by the field's pixels, turned and mirrored as the photo is, and again only for another field, turn or mirror", async () => {
    const preview = { w: 2200, h: 1467 };
    await showDepth({ field: FIELD, preview, orient: { q: 1, flop: false }, style: { left: "0px" } });
    expect(depthDraws).toHaveLength(1);
    const [name, placement, m, size] = depthDraws[0];
    expect([name, placement, size]).toEqual(["depth", { field: "depth", s1: preview }, [1467, 2200]]);
    // The photo's top left corner goes to the top right, turned a quarter clockwise.
    expect(affine.apply(m, [0, 0]).map((v) => Math.round(v))).toEqual([1467, 0]);
    await showDepth({ field: FIELD, preview: { ...preview }, orient: { q: 1, flop: false }, style: { left: "-30px", width: "4000px" } });
    expect(depthDraws).toHaveLength(1);
    await showDepth({ field: FIELD, preview, orient: { q: 1, flop: true }, style: {} });
    // Mirrored left to right before that, to the bottom right.
    expect(affine.apply(depthDraws[1][2], [0, 0]).map((v) => Math.round(v))).toEqual([1467, 2200]);
    await showDepth({ field: NEXT, preview, orient: { q: 1, flop: true }, style: {} });
    expect(depthDraws.map(([field, , , drawnSize]) => [field, drawnSize])).toEqual([
      ["depth", [1467, 2200]], ["depth", [1467, 2200]], ["depth again", [1467, 2200]],
    ]);
    expect(canvas.attributes["data-depth-map"]).toBe("true");
    expect(canvas.className || canvas.attributes.class).toContain("pointer-events-none");
  });
});
