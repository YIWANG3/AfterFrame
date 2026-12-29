// The stage's layer canvas (R5's C4, plan 丙1, 4.1, 4.2): where it puts the output on its
// canvas, what it holds while a size changes, and what it does when a sticker's picture or
// a font comes. The compositor is a stand-in that writes down what it is asked.

import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const loads = vi.hoisted(() => []);
vi.mock("../render/stickerPictures", () => ({
  loadStickers: (layers, pictures) => new Promise((resolve) => { loads.push({ layers, pictures, resolve }); }),
}));

import { affine } from "../../../../shared/editGeometry.mjs";
import { lutsReplaced } from "../render/editedPicture";
import { recorder } from "../render/testing/recordingContext";
import { LAYER_TRACE_MOST } from "../../../testing/createTestHooks";
import { testHooksInPlace } from "../../../testing/testHooksInPlace";
import { LAYER_CANVAS_FALLBACKS, LayerCanvas } from "./PlanCanvas";

const hooks = testHooksInPlace();

// Both fallbacks are on (R5's C4 bench); a case of what they replace gives the canvas others.
const NO_ZOOM_TRANSFORM = { ...LAYER_CANVAS_FALLBACKS, zoomTransform: false };
const NO_TEXT_HOLD = { ...LAYER_CANVAS_FALLBACKS, holdTextResize: false };

let r;
let parentAt; // the stage's corner on the page
class FakeNode {
  constructor(tag, document) {
    Object.assign(this, { nodeType: 1, nodeName: tag, tagName: tag, ownerDocument: document, style: {} });
    this.namespaceURI = "http://www.w3.org/1999/xhtml";
  }
}
const inert = Object.fromEntries(
  ["addEventListener", "removeEventListener", "appendChild", "insertBefore", "removeChild", "setAttribute", "removeAttribute"].map((name) => [name, () => {}]),
);
let fonts;
function stubDocument() {
  r = recorder();
  const listeners = new Map();
  fonts = {
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener: (name) => listeners.delete(name),
    fire: (name) => listeners.get(name)?.(),
    listening: (name) => listeners.has(name),
    // The page's faces (fontFaces' fontLoaded reads them): none but a case's.
    faces: [],
    forEach: (fn) => fonts.faces.forEach(fn),
  };
  const document = { nodeType: 9, ...inert, fonts };
  const parentElement = { getBoundingClientRect: () => ({ left: parentAt.x, top: parentAt.y }) };
  document.createElement = (tag) => (tag === "canvas"
    ? Object.assign(r.document.createElement("canvas"), new FakeNode("CANVAS", document), inert, { parentElement })
    : Object.assign(new FakeNode(tag.toUpperCase(), document), inert));
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { document, devicePixelRatio: 2, HTMLIFrameElement: class {}, ...inert });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestAnimationFrame", (fn) => setTimeout(fn, 16));
  vi.stubGlobal("cancelAnimationFrame", (id) => clearTimeout(id));
  return Object.assign(new FakeNode("DIV", document), inert);
}

// A compositor that writes down each compose's view and says what it is told to.
function fakeCompositor() {
  const calls = { compose: [], fontsLoaded: 0, pictureLoaded: [], order: [], drafts: [] };
  let next = { waiting: [], queued: 0, nodes: [] };
  return {
    calls,
    answer: (stats) => { next = { ...next, ...stats }; },
    compose: (ctx, nodes, view) => {
      calls.compose.push({ nodes, view });
      calls.order.push("compose");
      const answer = next;
      next = { ...next, waiting: [], queued: 0 };
      Object.assign(calls, { last: answer });
      return { draws: 0, rasters: 0, settled: true };
    },
    stats: () => ({ draws: 0, rasters: 0, occlusionBuilds: 0, bytes: 0, settled: true, overBudget: false, drafts: {}, ...calls.last }),
    fontsLoaded: () => { calls.fontsLoaded += 1; calls.order.push("fontsLoaded"); },
    pictureLoaded: (path) => { calls.pictureLoaded.push(path); },
    setDraft: (...args) => { calls.drafts.push(["set", ...args]); },
    clearDraft: (id) => { calls.drafts.push(["clear", id]); calls.order.push("clearDraft"); },
  };
}

const text = { id: "t", type: "text", text: "Hi", fontSize: 40, x: 0.5, y: 0.5 };
const glowing = { ...text, glow: true, glowBlur: 16 };
const outlined = (scale) => ({ id: "s", type: "image", src: "/s.png", scale, outlineWidth: 16, x: 0.3, y: 0.3 });
const plain = (scale) => ({ id: "p", type: "image", src: "/p.png", scale, x: 0.7, y: 0.3 });

let root;
let comp;
let handle;
const STAGE = { width: 1000, height: 700 };
const show = (props, strict = false) => {
  const canvas = (
    <LayerCanvas ref={(h) => { handle = h; }} compositor={comp} pictures={new Map()} size={STAGE} rect={{ x: 100.3, y: 50.2, width: 600.4, height: 400.3 }} nodes={[]} wholePx {...props} />
  );
  return act(async () => root.render(strict ? <StrictMode>{canvas}</StrictMode> : canvas));
};
const wait = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const views = () => comp.calls.compose.map(({ view }) => view);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "requestAnimationFrame", "cancelAnimationFrame"] });
  parentAt = { x: 0.25, y: 10 };
  loads.length = 0;
  comp = fakeCompositor();
  root = createRoot(stubDocument());
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("LayerCanvas", () => {
  it("puts its corner on a whole px of the screen and, in a frame, the output's corner and size, and draws all of its canvas", async () => {
    await show({ nodes: [{ id: "t", layer: text }] });
    const [view] = views();
    // The stage's corner is 0.25 css px (half a screen px) past a whole one: the canvas
    // goes 0.25 css px right of it, to the next.
    expect(r.log.find(([on, side]) => on === "c0" && side === "width")).toBeDefined();
    const { x, y, width, height, area, hold } = view;
    expect([x, y, width, height]).toEqual([Math.round((100.3 - 0.25) * 2), Math.round(50.2 * 2), Math.round(600.4 * 2), Math.round(400.3 * 2)]);
    expect(hold).toBe(null);
    expect(area).toEqual({ x: 0, y: 0, width: Math.ceil(1000 * 2 + 1), height: Math.ceil(700 * 2 + 1) });
  });

  it("puts the output where the photo is, a part of a px and all, with no frame", async () => {
    await show({ nodes: [{ id: "t", layer: text }], wholePx: false });
    const { x, y, width, height } = views()[0];
    for (const [got, want] of [[x, (100.3 - 0.25) * 2], [y, 50.2 * 2], [width, 600.4 * 2], [height, 400.3 * 2]]) expect(got).toBeCloseTo(want, 9);
  });

  // R5's C4b (audit R5H-18): what is behind the subject is drawn moved by whole px while the
  // output is panned, and made where it is once that has stopped.
  it("with no frame, says it pans while the output moves, and draws again 150 ms after, no longer panning; in a frame never", async () => {
    const nodes = [{ id: "t", layer: text }];
    const at = (x) => ({ x, y: 50.2, width: 600.4, height: 400.3 });
    await show({ nodes, rect: at(100.3), wholePx: false });
    await show({ nodes, rect: at(110.45), wholePx: false });
    await wait(50);
    await show({ nodes, rect: at(120.6), wholePx: false });
    expect(views().map(({ panning }) => panning)).toEqual([false, true, true]);
    expect(handle.stats().settled).toBe(false);
    await wait(149);
    expect(views()).toHaveLength(3);
    await wait(1);
    expect(views().map(({ panning, x }) => [panning, x])).toEqual([[false, (100.3 - 0.25) * 2], [true, (110.45 - 0.25) * 2], [true, (120.6 - 0.25) * 2], [false, (120.6 - 0.25) * 2]].map(([p, x]) => [p, expect.closeTo(x, 9)]));
    expect(handle.stats().settled).toBe(true);
    // In a frame: on whole px, a pan moves all by whole px.
    await show({ nodes, rect: at(130.3) });
    await wait(200);
    const framed = views().length;
    await show({ nodes, rect: at(140.3) });
    await show({ nodes, rect: at(150.3) });
    expect(views().slice(framed).map(({ panning }) => panning)).toEqual([false, false]);
    await wait(200);
    expect(views()).toHaveLength(framed + 2);
  });

  it("draws again when what it shows changes, and not when nothing it shows has", async () => {
    const nodes = [{ id: "t", layer: text }];
    await show({ nodes });
    await show({ nodes });
    expect(views()).toHaveLength(1);
    const moved = { x: 120.3, y: 50.2, width: 600.4, height: 400.3 };
    await show({ nodes, rect: moved });
    await show({ nodes, rect: moved, typed: "t" });
    expect(views().map(({ x }) => x)).toEqual([200, 240, 240]);
  });

  it("are both on, and cannot be turned off but by a canvas given others", () => {
    expect(LAYER_CANVAS_FALLBACKS).toEqual({ zoomTransform: true, holdTextResize: true });
    expect(Object.isFrozen(LAYER_CANVAS_FALLBACKS)).toBe(true);
  });

  it("writes down its own composes while traced, no more than it keeps, and says when there were more", async () => {
    const nodes = [{ id: "t", layer: text }];
    await show({ nodes });
    expect(hooks().layersTraced(handle.canvas)).toEqual({ composes: [], cut: false });
    // Panned: drawn again, at the same size.
    const at = (x) => ({ x, y: 50.2, width: 600.4, height: 400.3 });
    hooks().traceLayers(handle.canvas);
    const now = performance.now();
    await show({ nodes, rect: at(120) });
    expect(hooks().layersTraced(handle.canvas)).toEqual({ composes: [{ rasters: 0, held: null, sizes: { t: 40 }, texts: { t: "Hi" }, time: now }], cut: false });
    // The words typed in a text (its draft), and another's own.
    hooks().traceLayers(handle.canvas);
    comp.answer({ drafts: { t: "Hi there" } });
    await show({ nodes: [...nodes, { id: "u", layer: { ...text, id: "u", text: "Other" } }, { id: "p", layer: plain(0.2) }], rect: at(125) });
    expect(hooks().layersTraced(handle.canvas).composes.map(({ texts }) => texts)).toEqual([{ t: "Hi there", u: "Other" }]);
    comp.answer({ drafts: {} });
    // Not traced: nothing kept.
    await show({ nodes, rect: at(130) });
    expect(hooks().layersTraced(handle.canvas).composes).toEqual([]);
    hooks().traceLayers(handle.canvas);
    for (let i = 0; i <= LAYER_TRACE_MOST; i += 1) await show({ nodes, rect: at(140 + i) });
    const { composes, cut } = hooks().layersTraced(handle.canvas);
    expect([composes.length, cut]).toEqual([LAYER_TRACE_MOST, true]);
  });

  it("without risk 1's fallback, holds everything while the output's size changes, and draws it made at the new size once that has been still 150 ms", async () => {
    const nodes = [{ id: "t", layer: text }];
    await show({ nodes, fallbacks: NO_ZOOM_TRANSFORM });
    for (const width of [610, 620, 630]) {
      await show({ nodes, rect: { x: 100, y: 50, width, height: 400 }, fallbacks: NO_ZOOM_TRANSFORM });
      await wait(16);
    }
    expect(views().slice(1).map(({ hold }) => hold)).toEqual([true, true, true]);
    expect(handle.stats().settled).toBe(false);
    await wait(150);
    expect(views()).toHaveLength(5);
    expect(views().at(-1)).toMatchObject({ width: 1260, hold: null });
    expect(handle.stats().settled).toBe(true);
    // A pan is no change of size.
    await show({ nodes, rect: { x: 140, y: 50, width: 630, height: 400 }, fallbacks: NO_ZOOM_TRANSFORM });
    expect(views().at(-1).hold).toBe(null);
  });

  it("without risk 18's fallback, holds a sticker with an outline while it is resized, and draws it made at its size 150 ms after; a plain one, and a text with a glow resized by its handle, not", async () => {
    const at = (scale, fontSize) => [{ id: "s", layer: outlined(scale) }, { id: "p", layer: plain(scale) }, { id: "t", layer: { ...glowing, fontSize } }];
    await show({ nodes: at(0.2, 40), fallbacks: NO_TEXT_HOLD });
    await show({ nodes: at(0.25, 50), resizing: new Set(["t"]), fallbacks: NO_TEXT_HOLD });
    await wait(50);
    await show({ nodes: at(0.3, 60), resizing: new Set(["t"]), fallbacks: NO_TEXT_HOLD });
    expect(views().slice(1).map(({ hold }) => (hold === null ? null : [...hold]))).toEqual([["s"], ["s"]]);
    await wait(100);
    expect(views()).toHaveLength(3);
    await wait(50);
    expect(views()).toHaveLength(4);
    expect(views().at(-1).hold).toBe(null);
    // Risk 18's fallback: a text with effects resized by its handle too.
    await show({ nodes: at(0.3, 70), resizing: new Set(["t"]) });
    await show({ nodes: at(0.3, 80), resizing: new Set(["t"]) });
    expect([...views().at(-1).hold]).toEqual(["t"]);
  });

  it("loads a sticker's picture the compositor waits for, once, and draws again when it has come", async () => {
    const pictures = new Map();
    comp.answer({ waiting: ["/later.png"] });
    await show({ nodes: [{ id: "t", layer: text }], pictures });
    expect(loads).toHaveLength(1);
    expect(loads[0].pictures).toBe(pictures);
    expect(loads[0].layers).toEqual([{ type: "image", src: "/later.png" }]);
    comp.answer({ waiting: ["/later.png"] });
    await show({ nodes: [{ id: "t", layer: { ...text, x: 0.4 } }], pictures });
    expect(loads).toHaveLength(1);
    const drawn = views().length;
    await act(async () => { loads[0].resolve(); });
    expect(comp.calls.pictureLoaded).toEqual(["/later.png"]);
    expect(views()).toHaveLength(drawn + 1);
  });

  it("asks for a picture again once the file of its LUT was replaced, drawn as it is until that has come", async () => {
    await show({ nodes: [{ id: "p", layer: plain(0.2) }] });
    expect([loads.length, views().length]).toEqual([0, 1]);
    comp.answer({ waiting: ["/p.png"] });
    await act(async () => lutsReplaced());
    expect([views().length, loads.map(({ layers }) => layers)]).toEqual([2, [[{ type: "image", src: "/p.png" }]]]);
    await act(async () => { loads[0].resolve(); });
    expect([views().length, comp.calls.pictureLoaded]).toEqual([3, ["/p.png"]]);
    await act(async () => root.render(null));
    await act(async () => lutsReplaced());
    expect(views()).toHaveLength(3);
  });

  it("draws again in the next frame while there are pictures to make", async () => {
    comp.answer({ queued: 2 });
    await show({ nodes: [{ id: "t", layer: text }] });
    expect(views()).toHaveLength(1);
    await wait(20);
    expect(views()).toHaveLength(2);
    await wait(50);
    expect(views()).toHaveLength(2);
  });

  it("makes again what was made before its font had loaded when fonts load, and when it is put up: before it first draws", async () => {
    await show({ nodes: [{ id: "t", layer: text }] });
    expect(comp.calls.order).toEqual(["fontsLoaded", "compose"]);
    await act(async () => fonts.fire("loadingdone"));
    expect(comp.calls.order).toEqual(["fontsLoaded", "compose", "fontsLoaded", "compose"]);
    // Taken down (another tool) and put up again: a face that came meanwhile is let go of
    // before the first drawing, not after it with nothing drawn again.
    await act(async () => root.render(null));
    await show({ nodes: [{ id: "t", layer: text }] });
    expect(comp.calls.order.slice(4)).toEqual(["fontsLoaded", "compose"]);
  });

  // A face that comes after the first drawing and before React's passive effects run (a
  // later task) was not heard when the listener was put up in one: the picture made in the
  // face standing in was kept.
  it("listens for fonts from the commit it first draws in", async () => {
    const listening = [];
    const compose = comp.compose;
    comp.compose = (...args) => {
      listening.push(fonts.listening("loadingdone"));
      return compose(...args);
    };
    await show({ nodes: [{ id: "t", layer: text }] });
    expect(listening).toEqual([true]);
  });

  it("with risk 1's fallback, stretches the canvas by CSS while the output's size changes, and draws once it is still", async () => {
    const nodes = [{ id: "t", layer: text }];
    await show({ nodes, rect: { x: 100, y: 50, width: 600, height: 400 } });
    await show({ nodes, rect: { x: 80, y: 40, width: 660, height: 440 } });
    expect(views()).toHaveLength(1);
    const canvas = handle.canvas;
    // From (200, 100) 1200 wide to (160, 80) 1320 wide: 1.1 as large, moved.
    const k = 1320 / 1200;
    expect(canvas.style.transform).toBe(`translate(${(160 - 200 * k) / 2}px, ${(80 - 100 * k) / 2}px) scale(${k}, ${k})`);
    expect(handle.stats().settled).toBe(false);
    await wait(150);
    expect(views()).toHaveLength(2);
    expect(canvas.style.transform).toBe("");
  });

  // R5's C5b: in a frame the box is on whole px, each side rounded; the framed canvas's
  // backing is stretched over that box, and the layers' drawing is stretched onto it too.
  it("with risk 1's fallback, in a frame stretches each side by its own, onto the box the framed canvas is on", async () => {
    const nodes = [{ id: "t", layer: text }];
    await show({ nodes, rect: { x: 100, y: 50, width: 600, height: 400 } });
    // The output's box as it is drawn, on the page: the stage's corner (0.25, 10), the
    // canvas 0.25 css px right of it, the box at (200, 100) of its px.
    expect(handle.stats().view).toEqual({ x: 100.5, y: 60, width: 600, height: 400 });
    await show({ nodes, rect: { x: 80.3, y: 40.2, width: 660.2, height: 441.3 } });
    expect(views()).toHaveLength(1);
    // (160, 80) 1320 × 883 of its px: 1.1 as wide, 1.10375 as high.
    const [kx, ky] = [1320 / 1200, 883 / 800];
    expect(handle.canvas.style.transform).toBe(`translate(${(160 - 200 * kx) / 2}px, ${(80 - 100 * ky) / 2}px) scale(${kx}, ${ky})`);
    // Where FramedCanvas puts that rect: 0.25 + 0.25 + round((80.3 - 0.25) × 2) / 2, 10 +
    // round(40.2 × 2) / 2, round(660.2 × 2) / 2, round(441.3 × 2) / 2.
    const { view } = handle.stats();
    for (const [side, want] of Object.entries({ x: 80.5, y: 50, width: 660, height: 441.5 })) expect(view[side], side).toBeCloseTo(want, 9);
  });

  it("while the stage's width is not settled, holds all of it, stretched, made however long after; settled, made at once", async () => {
    const nodes = [{ id: "t", layer: text }];
    await show({ nodes, rect: { x: 100, y: 50, width: 600, height: 400 }, settled: true });
    await show({ nodes, rect: { x: 80, y: 40, width: 660, height: 440 }, settled: false });
    expect(views()).toHaveLength(1);
    expect(handle.canvas.style.transform).not.toBe("");
    expect(handle.stats().settled).toBe(false);
    await wait(1000);
    expect(views()).toHaveLength(1);
    // A layer put in meanwhile: drawn, held.
    const more = [...nodes, { id: "p", layer: plain(0.2) }];
    await show({ nodes: more, rect: { x: 80, y: 40, width: 660, height: 440 }, settled: false });
    expect(views()).toHaveLength(2);
    expect(views()[1].hold).toBe(true);
    await wait(1000);
    expect(views()).toHaveLength(2);
    // Settled (the stage's lattice: its own box, another width): made at once, not 150 ms on.
    await show({ nodes: more, rect: { x: 80, y: 40, width: 660.5, height: 440 }, settled: true });
    expect(views()).toHaveLength(3);
    expect(views()[2]).toMatchObject({ width: 1321, hold: null });
    expect(handle.canvas.style.transform).toBe("");
    expect(handle.stats().settled).toBe(true);
    await wait(1000);
    expect(views()).toHaveLength(3);
  });

  it("settled on a lattice whose sticker with an outline is a hair larger (a frame's margins rounding apart), makes it at once, not held; resized after, held", async () => {
    const at = (scale) => [{ id: "s", layer: outlined(scale) }, { id: "t", layer: text }];
    const nodes = at(0.2);
    await show({ nodes, rect: { x: 100, y: 50, width: 600, height: 400 }, settled: true });
    await show({ nodes, rect: { x: 80, y: 40, width: 660, height: 440 }, settled: false });
    expect(views()).toHaveLength(1);
    // The settle brings the plan at the new width: the sticker's scale a hair from what it was.
    await show({ nodes: at(0.20003), rect: { x: 80, y: 40, width: 660.5, height: 440 }, settled: true });
    expect(views()).toHaveLength(2);
    expect(views()[1].hold).toBe(null);
    await wait(1000);
    expect(views()).toHaveLength(2);
    // Risk 18's hold is still there for a sticker resized while the stage is settled.
    await show({ nodes: at(0.25), rect: { x: 80, y: 40, width: 660.5, height: 440 }, settled: true });
    expect([...views().at(-1).hold]).toEqual(["s"]);
  });

  it("with risk 1's fallback, does not stretch by CSS what the stage's own size changed with (the window): draws it held", async () => {
    const nodes = [{ id: "t", layer: text }];
    await show({ nodes, rect: { x: 100, y: 50, width: 600, height: 400 } });
    await show({ nodes, rect: { x: 80, y: 40, width: 660, height: 440 }, size: { width: 1100, height: 770 } });
    expect(views()).toHaveLength(2);
    expect(views()[1].hold).toBe(true);
    expect(handle.canvas.style.transform ?? "").toBe("");
    await wait(150);
    expect(views()).toHaveLength(3);
    expect(views().at(-1).hold).toBe(null);
  });

  it("with risk 1's fallback, draws held what changed with the output's size (a layer put in, a frame's slider), not stretched", async () => {
    const nodes = [{ id: "t", layer: text }];
    await show({ nodes, rect: { x: 100, y: 50, width: 600, height: 400 } });
    await show({ nodes, rect: { x: 90, y: 45, width: 620, height: 410 } });
    expect(views()).toHaveLength(1);
    const more = [...nodes, { id: "p", layer: plain(0.2) }];
    await show({ nodes: more, rect: { x: 80, y: 40, width: 640, height: 420 } });
    expect(views()).toHaveLength(2);
    expect(views()[1].hold).toBe(true);
    expect(comp.calls.compose[1].nodes).toBe(more);
    expect(handle.canvas.style.transform ?? "").toBe("");
    // The size going on: stretched from that drawing.
    await show({ nodes: more, rect: { x: 70, y: 35, width: 660, height: 430 } });
    expect(views()).toHaveLength(2);
    expect(handle.canvas.style.transform).not.toBe("");
  });

  // R5's 乙6: made at its size once it has been still 150 ms, the gesture over or not. A
  // pause in the middle of one (or a slow machine's gap between two moves: 184's 8) makes it
  // then, and the size after is held again; the trace says when each compose was.
  it("makes a sticker with an outline still 150 ms in the middle of a resize at its size then, and holds it again resized on; each compose traced with its time", async () => {
    const at = (scale) => [{ id: "s", layer: outlined(scale) }];
    await show({ nodes: at(0.2) });
    hooks().traceLayers(handle.canvas);
    const from = performance.now();
    await show({ nodes: at(0.25), resizing: new Set(["s"]) });
    await wait(149);
    await show({ nodes: at(0.3), resizing: new Set(["s"]) });
    await wait(150);
    await show({ nodes: at(0.35), resizing: new Set(["s"]) });
    expect(hooks().layersTraced(handle.canvas).composes.map(({ held, sizes, time }) => [held, sizes.s, time - from])).toEqual([
      [["s"], 0.25, 0], [["s"], 0.3, 149], [null, 0.3, 299], [["s"], 0.35, 299],
    ]);
  });

  it("with risk 18's fallback, holds a text with a shadow or a glow while its handle resizes it, and draws it made at its size 150 ms after", async () => {
    await show({ nodes: [{ id: "t", layer: { ...glowing, fontSize: 40 } }] });
    await show({ nodes: [{ id: "t", layer: { ...glowing, fontSize: 50 } }], resizing: new Set(["t"]) });
    await wait(50);
    await show({ nodes: [{ id: "t", layer: { ...glowing, fontSize: 60 } }], resizing: new Set(["t"]) });
    expect(views().slice(1).map(({ hold }) => (hold === null ? null : [...hold]))).toEqual([["t"], ["t"]]);
    await wait(150);
    expect(views()).toHaveLength(4);
    expect(views().at(-1).hold).toBe(null);
  });

  it("with risk 18's fallback, does not hold a plain text resized by its handle, nor one with effects whose size is set elsewhere (a panel)", async () => {
    await show({ nodes: [{ id: "t", layer: { ...text, fontSize: 40 } }, { id: "g", layer: { ...glowing, id: "g", fontSize: 40 } }] });
    await show({ nodes: [{ id: "t", layer: { ...text, fontSize: 50 } }, { id: "g", layer: { ...glowing, id: "g", fontSize: 40 } }], resizing: new Set(["t"]) });
    await show({ nodes: [{ id: "t", layer: { ...text, fontSize: 50 } }, { id: "g", layer: { ...glowing, id: "g", fontSize: 50 } }] });
    await show({ nodes: [{ id: "t", layer: { ...text, fontSize: 50 } }, { id: "g", layer: { ...glowing, id: "g", fontSize: 60 } }] });
    expect(views().map(({ hold }) => hold)).toEqual([null, null, null, null]);
  });

  it("holds each of several texts resized at once, plain ones too, from the first size on, and draws them made at theirs 150 ms after", async () => {
    const at = (k) => [["t", { ...text, fontSize: 40 * k }], ["g", { ...glowing, id: "g", fontSize: 30 * k }], ["other", { ...text, id: "other", fontSize: 20 }]].map(([id, layer]) => ({ id, layer }));
    const resizing = new Set(["t", "g"]);
    await show({ nodes: at(1) });
    await show({ nodes: at(1), resizing });
    await show({ nodes: at(1.2), resizing });
    await wait(50);
    await show({ nodes: at(1.4), resizing });
    expect(views().slice(-2).map(({ hold }) => hold && [...hold])).toEqual([["t", "g"], ["t", "g"]]);
    const drawn = views().length;
    await wait(150);
    expect(views()).toHaveLength(drawn + 1);
    expect(views().at(-1).hold).toBe(null);
  });

  it("says where each node's block is while the canvas is stretched by CSS (a zoom), and that it is", async () => {
    comp.answer({ nodes: [{ id: "t", drawn: true, occluded: false, density: 1200, box: { x: 400, y: 300, width: 80, height: 40 } }] });
    const nodes = [{ id: "t", layer: text }];
    await show({ nodes, rect: { x: 100, y: 50, width: 600, height: 400 } });
    const before = handle.stats();
    expect(before.transformed).toBe(false);
    await show({ nodes, rect: { x: 80, y: 40, width: 660, height: 440 } });
    const during = handle.stats();
    expect(during.transformed).toBe(true);
    // 1.1 as large about the canvas's corner, moved as the output's corner moved.
    const k = 1.1;
    const [tx, ty] = [(160 - 200 * k) / 2, (80 - 100 * k) / 2];
    const box = during.nodes[0].box;
    for (const [got, want] of [[box.x, 0.5 + tx + (k * 400) / 2], [box.y, 10 + ty + (k * 300) / 2], [box.width, (k * 80) / 2], [box.height, (k * 40) / 2]]) {
      expect(got).toBeCloseTo(want, 9);
    }
  });

  it("puts the depth's matrix and clip, of the plan's px, on the output's box on its canvas", async () => {
    const depth = {
      field: {}, feather: 0.1, placement: [1, 0, 0, 0, 1, 0, 0, 0, 1], planSize: { w: 300, h: 200 },
      matrix: affine.translate(10, 20), clip: { x: 30, y: 40, width: 150, height: 100 },
    };
    await show({ nodes: [{ id: "t", layer: text }], rect: { x: 100, y: 50, width: 600, height: 400 }, depth });
    const { width, height, depth: on } = views()[0];
    expect([width, height]).toEqual([1200, 800]);
    // The plan's (0, 0) at its (10, 20) px, on an output 4 times as large.
    expect(affine.apply(on.matrix, [0, 0])).toEqual([40, 80]);
    expect(affine.apply(on.matrix, [300, 200])).toEqual([1240, 880]);
    expect(on.clip).toEqual({ x: 120, y: 160, width: 600, height: 400 });
    expect([on.field, on.feather, on.placement]).toEqual([depth.field, 0.1, depth.placement]);
  });

  it("says where each node's block is in css px of the page; keeps drawing when mounted again at once (StrictMode)", async () => {
    comp.answer({ nodes: [{ id: "t", drawn: true, occluded: false, density: 1200, box: { x: 400, y: 300, width: 80, height: 40 } }] });
    await show({ nodes: [{ id: "t", layer: text }] }, true);
    // Past the task its first unmounting let the backing go in.
    await wait(1);
    const { nodes, width, height, dpr } = handle.stats();
    expect([width, height, dpr]).toEqual([2001, 1401, 2]);
    // The canvas's corner: the stage's (0.25, 10) moved to the next whole screen px (0.5, 10).
    expect(nodes).toEqual([{ id: "t", drawn: true, occluded: false, density: 1200, box: { x: 200.5, y: 160, width: 40, height: 20 } }]);
  });
  // R5's C6: a node past its cap is a piece made once what it needs has stood still; the
  // compositor says how long that is (stillIn), by the clock the canvas gives it (view.now).
  describe("a piece waiting to be still", () => {
    it("gives the compositor the draw's clock, draws again once stillIn has passed, not settled meanwhile", async () => {
      const nodes = [{ id: "t", layer: text }];
      const from = performance.now();
      await show({ nodes });
      expect(views()[0].now).toBe(from);
      comp.answer({ stillIn: 120 });
      await show({ nodes, rect: { x: 120.3, y: 50.2, width: 600.4, height: 400.3 } });
      expect(views()[1].now).toBe(from);
      expect(handle.stats().settled).toBe(false);
      comp.answer({ stillIn: 0 });
      await wait(119);
      expect(views()).toHaveLength(2);
      await wait(1);
      expect(views()).toHaveLength(3);
      expect(views()[2].now).toBe(from + 120);
      expect(handle.stats().settled).toBe(true);
      await wait(500);
      expect(views()).toHaveLength(3);
    });

    it("draws again at the later of stillIn and what is held, on one timer", async () => {
      const at = (scale) => [{ id: "s", layer: outlined(scale) }];
      await show({ nodes: at(0.2) });
      // Held 150 ms (a sticker with an outline resized), a piece waiting 60: once, at 150.
      comp.answer({ stillIn: 60 });
      await show({ nodes: at(0.25), resizing: new Set(["s"]) });
      comp.answer({ stillIn: 0 });
      await wait(149);
      expect(views()).toHaveLength(2);
      await wait(1);
      expect(views()).toHaveLength(3);
      expect(views()[2].hold).toBe(null);
      // A piece waiting 140 with nothing held for longer: at 140.
      comp.answer({ stillIn: 140 });
      await show({ nodes: at(0.25), rect: { x: 130.3, y: 50.2, width: 600.4, height: 400.3 } });
      comp.answer({ stillIn: 0 });
      await wait(139);
      expect(views()).toHaveLength(4);
      await wait(1);
      expect(views()).toHaveLength(5);
      await wait(300);
      expect(views()).toHaveLength(5);
    });

    it("mounted again at once (StrictMode), sets its timer again from the compose of the second mount", async () => {
      comp.answer({ stillIn: 100 });
      await show({ nodes: [{ id: "t", layer: text }] }, true);
      const composed = views().length;
      expect(handle.stats().settled).toBe(false);
      comp.answer({ stillIn: 0 });
      await wait(99);
      expect(views()).toHaveLength(composed);
      await wait(1);
      expect(views()).toHaveLength(composed + 1);
      expect(handle.stats().settled).toBe(true);
    });

    it("says each node's piece (where it is in css px of the page), whether drawn from one, covered, its stand-in and whether it fits; and the compositor's counts of them", async () => {
      comp.answer({
        nodes: [{
          id: "t", drawn: true, occluded: false, density: 1200, box: { x: 400, y: 300, width: 80, height: 40 },
          piece: { x: 100, y: 60, width: 1000, height: 600 }, cut: true, covered: false, standIn: "drawn", fits: false,
        }, { id: "u", drawn: true, occluded: false, density: 1200, box: { x: 0, y: 0, width: 10, height: 10 }, piece: null, cut: false, covered: null, standIn: null, fits: true }],
        pieces: 1, pieceBytes: 2.4e6, standIns: 1, standInBytes: 1e6, margin: 128, stillIn: 0, pieceRasters: 3, standInRasters: 1, groupComposes: 2,
      });
      await show({ nodes: [{ id: "t", layer: text }, { id: "u", layer: { ...text, id: "u" } }] });
      const stats = handle.stats();
      expect(stats.nodes).toEqual([
        {
          id: "t", drawn: true, occluded: false, density: 1200, box: { x: 200.5, y: 160, width: 40, height: 20 },
          piece: { x: 50.5, y: 40, width: 500, height: 300 }, cut: true, covered: false, standIn: "drawn", fits: false,
        },
        { id: "u", drawn: true, occluded: false, density: 1200, box: { x: 0.5, y: 10, width: 5, height: 5 }, piece: null, cut: false, covered: null, standIn: null, fits: true },
      ]);
      expect(stats).toMatchObject({ pieces: 1, pieceBytes: 2.4e6, standIns: 1, standInBytes: 1e6, margin: 128, stillIn: 0, pieceRasters: 3, standInRasters: 1, groupComposes: 2 });
      // The output's box as composed, in the canvas's px.
      expect(stats.target).toEqual({ x: 200, y: 100, width: 1201, height: 801 });
    });
  });

  // R5's C5: the text typed in.
  describe("the text typed in", () => {
    const translateOf = (el) => el.style.translate.split(" ").map((v) => Number.parseFloat(v));

    it("draws the words typed at once, a zoom's CSS stretch or not, and a draft let go of; and draws again when the text typed in changes", async () => {
      const nodes = [{ id: "t", layer: text }];
      await show({ nodes, rect: { x: 100, y: 50, width: 600, height: 400 } });
      await show({ nodes, rect: { x: 80, y: 40, width: 660, height: 440 } });
      expect(views()).toHaveLength(1);
      expect(handle.canvas.style.transform).not.toBe("");
      await act(async () => handle.draft("t", "Hi!", { dx: 0.2 }));
      expect(comp.calls.drafts).toEqual([["set", "t", "Hi!", { dx: 0.2 }]]);
      expect(views()).toHaveLength(2);
      expect(handle.canvas.style.transform).toBe("");
      await act(async () => handle.draft("t", null));
      expect(comp.calls.drafts.at(-1)).toEqual(["clear", "t"]);
      expect(views()).toHaveLength(3);
      await show({ nodes, rect: { x: 80, y: 40, width: 660, height: 440 }, typed: "t" });
      expect(views()).toHaveLength(4);
      // No longer typed in (Esc, or the editor taken down): its draft let go of before it is
      // drawn again; and once the canvas is.
      await show({ nodes, rect: { x: 80, y: 40, width: 660, height: 440 }, typed: null });
      expect(comp.calls.drafts.at(-1)).toEqual(["clear", "t"]);
      expect(comp.calls.order.slice(-2)).toEqual(["clearDraft", "compose"]);
      await show({ nodes, rect: { x: 80, y: 40, width: 660, height: 440 }, typed: "u" });
      const cleared = comp.calls.drafts.length;
      await act(async () => root.render(null));
      expect(comp.calls.drafts.slice(cleared)).toEqual([["clear", "u"]]);
    });

    // R5's C5c: the compositor draws it in its edited look (no shadow, glow or stroke).
    it("composes it as the text typed in (view.editing) in every drawing while it is: drawn at once, a draft, held, settled; none once it is not", async () => {
      const nodes = [{ id: "t", layer: glowing }, { id: "s", layer: outlined(0.3) }];
      await show({ nodes });
      expect(views().map(({ editing }) => editing)).toEqual([null]);
      await show({ nodes, typed: "t" });
      expect(views()).toHaveLength(2);
      await act(async () => handle.draft("t", "Hi!"));
      // The stage's width not settled (a zoom on the lattice): held; then settled.
      await show({ nodes, typed: "t", settled: false, rect: { x: 80, y: 40, width: 660, height: 440 } });
      await show({ nodes, typed: "t", settled: true, rect: { x: 80, y: 40, width: 660, height: 440 } });
      expect(views().at(-1).hold).toBe(null);
      expect(views().slice(1).map(({ editing }) => editing)).toEqual(views().slice(1).map(() => "t"));
      expect(views().length).toBeGreaterThanOrEqual(4);
      await show({ nodes, typed: null, settled: true, rect: { x: 80, y: 40, width: 660, height: 440 } });
      expect(views().at(-1).editing).toBe(null);
    });

    it("loads the face of letters typed that has not loaded, and has what was made in the one standing in made again once it has", async () => {
      fonts.faces = [{ family: "Late", style: "normal", weight: "400", unicodeRange: "U+0-10FFFF", status: "unloaded" }];
      const loaded = [];
      fonts.load = (font, words) => {
        loaded.push([font, words]);
        fonts.faces[0].status = "loaded";
        return Promise.resolve([]);
      };
      const nodes = [{ id: "t", layer: { ...text, fontFamily: "Late" } }];
      await show({ nodes });
      await act(async () => handle.draft("t", "Hi there"));
      expect(loaded).toEqual([['normal 400 16px "Late", sans-serif', "Hi there"]]);
      expect(comp.calls.order.slice(-3)).toEqual(["compose", "fontsLoaded", "compose"]);
      // Loaded: drawn, and nothing more.
      const before = comp.calls.order.length;
      await act(async () => handle.draft("t", "Hi there!"));
      expect(loaded).toHaveLength(1);
      expect(comp.calls.order.slice(before)).toEqual(["compose"]);
    });

    it("moves the editor by the part of a px the words were put on a whole px by", async () => {
      const typedBox = { current: { style: { translate: "" } } };
      // The block drawn 0.3 px right of its place and 0.2 px up (ctx px, 2 a css px).
      comp.answer({ nodes: [{ id: "t", drawn: true, box: { x: 960.3, y: 479.8, width: 80, height: 40 }, at: [1000, 500] }] });
      await show({ nodes: [{ id: "t", layer: text }], wholePx: false, typed: "t", typedBox });
      const [dx, dy] = translateOf(typedBox.current);
      expect(dx).toBeCloseTo(0.15, 9);
      expect(dy).toBeCloseTo(-0.1, 9);
      // None drawn (no place it was put about): where it is.
      comp.answer({ nodes: [{ id: "t", drawn: true, box: { x: 960.3, y: 479.8, width: 80, height: 40 } }] });
      await show({ nodes: [{ id: "t", layer: text }], wholePx: false, typed: "t", typedBox, rect: { x: 100.3, y: 50.2, width: 600.4, height: 400.4 } });
      expect(typedBox.current.style.translate).toBe("");
    });

    it("moves it by as much as the output's box was put on whole px by, in a frame", async () => {
      const typedBox = { current: { style: { translate: "" } } };
      // The output's box (100.3, 50.2) 600.4 × 400.3 on the canvas (its corner 0.25 css px on)
      // at (200, 100) 1201 × 801. A node a quarter across and half down, drawn on its place:
      // 250.375 css px across and 250.25 down, the layout's 250.4 and 250.35.
      comp.answer({ nodes: [{ id: "t", drawn: true, box: { x: 460.25, y: 480.5, width: 80, height: 40 }, at: [500.25, 500.5] }] });
      await show({ nodes: [{ id: "t", layer: text }], typed: "t", typedBox });
      const [dx, dy] = translateOf(typedBox.current);
      expect(dx).toBeCloseTo(-0.025, 9);
      expect(dy).toBeCloseTo(-0.1, 9);
    });
  });
});
