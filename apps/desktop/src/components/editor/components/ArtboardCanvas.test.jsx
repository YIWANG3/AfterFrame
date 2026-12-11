// When the artboard is drawn, and of what: the real component on react-dom, with
// composeArtboard written down instead of drawn (render/composeArtboard.test.js has
// what it draws).

import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ArtboardCanvas from "./ArtboardCanvas";

const composed = vi.hoisted(() => []);
vi.mock("../render/composeArtboard", () => ({ composeArtboard: (ctx, options) => composed.push(options) }));

// Two cameras, with wide displays, whose pictures load when the test says so.
const cameras = vi.hoisted(() => ({ assets: {}, loaded: {}, waiting: {} }));
vi.mock("../mockups", () => ({
  mockupById: (id) => cameras.assets[id] || null,
  mockupImageIfLoaded: (id) => cameras.loaded[id] || null,
  loadMockupImage: (id) => new Promise((resolve) => { (cameras.waiting[id] ||= []).push(resolve); }),
}));
const load = (id) => act(async () => {
  cameras.loaded[id] ||= { picture: id };
  (cameras.waiting[id] || []).splice(0).forEach((resolve) => resolve(cameras.loaded[id]));
});

// Just enough of a document for react-dom to build a canvas in; `canvas` is it, and
// `sizes` the ones it was given.
let canvas;
let sizes;
// The screen's pixel density, as matchMedia says when it changes; `queries` are the ones
// listened to.
let queries;
const density = (dpr) => act(async () => {
  window.devicePixelRatio = dpr;
  for (const { media, changed } of [...queries]) if (media !== `(resolution: ${dpr}dppx)`) changed();
});
class FakeNode {
  constructor(tag, document) {
    Object.assign(this, { nodeType: 1, nodeName: tag, tagName: tag, ownerDocument: document, style: {}, attributes: {} });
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
  node.getContext = () => ({ setTransform() {}, clearRect() {} });
  canvas = node;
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

let root;
let container;
let strict;
let handle;
let props;
const show = (patch = {}) => {
  props = { ...props, ...patch };
  const artboard = <ArtboardCanvas ref={handle} {...props} />;
  return act(async () => root.render(strict ? <StrictMode>{artboard}</StrictMode> : artboard));
};
const wait = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const last = () => composed.at(-1);

beforeEach(() => {
  vi.useFakeTimers();
  composed.length = 0;
  sizes = [];
  queries = [];
  strict = false;
  paletteAsked = 0;
  handle = { current: null };
  const shape = { size: [1000, 700], screen: { x: 0.2, y: 0.2, w: 0.6, h: 0.6 } };
  Object.assign(cameras, { assets: { a: { id: "a", ...shape }, b: { id: "b", ...shape } }, loaded: {}, waiting: {} });
  container = stubDocument();
  root = createRoot(container);
  props = { ...view(), contentDims: { width: 2000, height: 1200 }, bg: { color: "#fff" }, photoStyle: null, mockup: null, plain: plainOf("photo") };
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
      photo: expect.objectContaining({ of: "photo" }), bg: { color: "#fff" }, photoStyle, mockup: null, palette: undefined,
    });
    expect([canvas.width, canvas.height]).toEqual([1200, 1000]);
  });

  it("asks for the photo's colours only for a background made of them", async () => {
    for (const bg of [{ color: "#000" }, { mode: "gradient" }, { mode: "blur" }]) await show({ bg });
    expect(paletteAsked).toBe(0);
    await show({ bg: { mode: "palette" } });
    expect(last().palette).toBe(PALETTE);
    expect(paletteAsked).toBe(1);
  });

  it("says on the page what it shows", async () => {
    await show({ bg: null });
    expect(canvas.attributes).toMatchObject({ "data-frame-background": "solid", "data-artboard-tier": "preview" });
    expect(canvas.attributes).not.toHaveProperty("data-frame-mockup");
    expect(canvas.attributes).not.toHaveProperty("data-mockup-ready");
    expect(canvas.className || canvas.attributes.class).toContain("pointer-events-none");
    await show({ bg: { mode: "blur" }, mockup: { id: "a" }, plain: { ...plainOf("photo"), tier: "roi" } });
    expect(canvas.attributes).toMatchObject({
      "data-frame-background": "blur", "data-artboard-tier": "roi", "data-frame-mockup": "a", "data-mockup-ready": "false",
    });
  });

  it("as the stage's picture of the photo says so, and which tier it is drawn from, and tells of each draw", async () => {
    await show({ bg: null });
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
      { plain: plainOf("graded") }, { bg: { color: "#eee" } }, { photoStyle: { radius: 5 } }, { mockup: { id: "a" } },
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
    await show({ bg: { ...props.bg }, plain: { ...props.plain } });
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

it("tells the tests what is on it", async () => {
  await show();
  expect(handle.current.canvas).toBe(canvas);
  expect(handle.current.drawn()).toEqual({
    key: "photo", tier: "preview", lutId: null, width: 1200, height: 1000, content: { x: 100, y: 100, width: 1000, height: 600 }, settled: true,
  });
  await show({ plain: { ...plainOf("sharp"), tier: "roi", lutId: "lut" } });
  expect(handle.current.drawn()).toMatchObject({ key: "sharp", tier: "roi", lutId: "lut", settled: true });
  await show({ plain: plainOf("next", null) }); // with none to draw it has the last
  expect(handle.current.drawn()).toMatchObject({ key: "sharp", lutId: "lut", settled: false });
});
