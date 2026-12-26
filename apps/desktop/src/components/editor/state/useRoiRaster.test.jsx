// When the sharp raster is made, kept, shown again and let go of. What it holds and
// where it goes is render/roiRaster.test.js.

import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cropOfBox } from "../../../testing/cropOfBox";
import { UPRIGHT } from "../doc/photoDoc";
import { useRoiRaster } from "./useRoiRaster";

const S1 = { w: 6000, h: 4000 };

// The photo: an <img> whose decode ends when the test says so.
class Photo {
  constructor() {
    this.naturalWidth = S1.w;
    this.naturalHeight = S1.h;
    this.decodes = [];
  }

  decode() {
    return new Promise((resolve) => this.decodes.push(resolve));
  }
}
const preview = () => ({ width: 2200, height: 1467 });

// Just enough of a document for a component that draws nothing; every raster drawn
// is in `drawn`.
const drawn = [];
function stubDocument() {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = {
    ...on,
    nodeType: 9,
    createElement: () => {
      const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: (photo) => drawn.push({ canvas, photo }) }) };
      return canvas;
    },
  };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("HTMLImageElement", Photo);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}

// The photo cropped to a box of it.
const cropped = (x, y, width, height, more) => ({ ...UPRIGHT, crop: cropOfBox({ x, y, width, height }), ...more });
const LEFT = cropped(0.05, 0.1, 0.4, 0.6);
const RIGHT = cropped(0.55, 0.1, 0.4, 0.6);

let root;
let container;
let result; // what the hook returned last
let props;
let strict = false;
function Host(hookProps) {
  result = useRoiRaster(hookProps);
  return null;
}
const show = (patch = {}) => {
  props = { ...props, ...patch };
  const host = <Host {...props} />;
  return act(async () => root.render(strict ? <StrictMode>{host}</StrictMode> : host));
};
const wait = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const decode = (photo = props.source) => act(async () => { photo.decodes.splice(0).forEach((done) => done()); });
// Still for long enough, and decoded.
async function settle() {
  await wait(150);
  await decode();
}
const released = (canvas) => canvas.width === 0 && canvas.height === 0;

beforeEach(() => {
  vi.useFakeTimers();
  container = stubDocument();
  drawn.length = 0;
  strict = false;
  root = createRoot(container);
  props = {
    open: true, active: true, busy: false, source: new Photo(), previewSource: preview(), viewTransform: { scale: 1, x: 0, y: 0 },
    geometry: LEFT,
  };
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("making it", () => {
  it("once the crop has been still for 150 ms, and the photo has decoded", async () => {
    await show();
    await wait(149);
    expect(props.source.decodes).toHaveLength(0);
    await wait(1);
    expect(props.source.decodes).toHaveLength(1);
    expect(drawn).toHaveLength(0);
    expect(result.roi).toBe(null);
    await decode();
    expect(drawn).toHaveLength(1);
    expect(drawn[0].photo).toBe(props.source);
    expect(result.roi.canvas).toBe(drawn[0].canvas);
    expect([result.roi.canvas.width, result.roi.canvas.height]).toEqual([result.roi.size.w, result.roi.size.h]);
  });

  // The split tool draws from it where it covers the content and is dense enough (R4's C5).
  it("keeps the last one made for whoever asks, in a tool that shows the whole photo too", async () => {
    await show();
    await settle();
    await decode();
    const made = result.roi;
    expect(result.kept).toBe(made);
    await show({ active: false });
    expect([result.roi, result.kept]).toEqual([null, made]);
    await show({ open: false });
    expect(result.kept).toBe(null);
  });

  it("not in a tool that shows the whole photo, not for the whole photo, not from a canvas", async () => {
    await show({ active: false });
    await settle();
    expect(result).toEqual({ roi: null, frames: null, kept: null });
    await show({ active: true, geometry: UPRIGHT });
    await settle();
    expect(result.roi).toBe(null);
    expect(result.frames.s1).toEqual(S1);
    const canvas = { width: S1.w, height: S1.h, naturalWidth: S1.w, naturalHeight: S1.h, decode: () => { throw new Error("not a photo"); } };
    await show({ source: canvas, geometry: LEFT });
    await wait(150);
    expect(result.roi).toBe(null);
    expect(drawn).toHaveLength(0);
  });

  it("waits again with every change of the crop and every move of the view, and draws once", async () => {
    await show();
    for (let k = 1; k <= 5; k += 1) {
      await wait(100);
      await show(k % 2 ? { geometry: cropped(0.05, 0.1, 0.4 + k / 50, 0.6) } : { viewTransform: { scale: 1, x: k, y: 0 } });
    }
    expect(props.source.decodes).toHaveLength(0);
    await settle();
    expect(drawn).toHaveLength(1);
  });

  it("waits for the pointer to let go", async () => {
    await show({ busy: true });
    await wait(1000);
    expect(props.source.decodes).toHaveLength(0);
    await show({ busy: false });
    await settle();
    expect(drawn).toHaveLength(1);
  });

  it("the pointer taking hold while the photo decodes puts it off until it lets go", async () => {
    await show();
    await wait(150);
    await show({ busy: true });
    await decode();
    expect(drawn).toHaveLength(0);
    await show({ busy: false });
    await settle();
    expect(drawn).toHaveLength(1);
    expect(result.roi).not.toBe(null);
  });

  it("a rounding error in the crop while it decodes is a change too: what both ask for is drawn once", async () => {
    await show();
    await wait(150);
    await show({ geometry: cropped(0.05 + 1e-12, 0.1, 0.4, 0.6) });
    await wait(150);
    await decode();
    expect(drawn).toHaveLength(1);
    expect(result.roi.canvas).toBe(drawn[0].canvas);
  });

  // By the wheel, with no pointer held: the view panned, and an upright crop zoomed,
  // whose box is the same but for a rounding error.
  it.each([
    ["the view", (k) => ({ viewTransform: { scale: 1, x: k, y: 0 } })],
    ["the crop", (k) => ({ geometry: cropped(0.05 + k * 1e-12, 0.1, 0.4, 0.6) })],
  ])("%s moving while the photo decodes puts it off until it rests", async (_, moved) => {
    await show();
    await wait(150);
    expect(props.source.decodes).toHaveLength(1);
    for (let k = 1; k <= 10; k += 1) {
      await show(moved(k));
      if (k === 5) await decode();
      await wait(16);
      expect(drawn).toHaveLength(0);
    }
    await settle();
    expect(drawn).toHaveLength(1);
    expect(result.roi.canvas).toBe(drawn[0].canvas);
  });

  it("a crop gone by the time the photo has decoded is not drawn", async () => {
    await show();
    await wait(150);
    await show({ geometry: RIGHT });
    await decode();
    expect(drawn).toHaveLength(0);
    await settle();
    expect(drawn).toHaveLength(1);
    expect(result.roi.box.x).toBeGreaterThan(S1.w / 2);
  });

  it("nor is one when the tool was left by then", async () => {
    await show();
    await wait(150);
    await show({ active: false });
    await decode();
    expect(drawn).toHaveLength(0);
    await show({ active: true });
    await settle();
    expect(drawn).toHaveLength(1);
  });

  it("nor when the editor was closed by then, and nothing is left behind", async () => {
    await show();
    await wait(150);
    await show({ open: false });
    await decode();
    expect(drawn).toHaveLength(0);
    expect(result.roi).toBe(null);
  });

  it("is of the photo straightened: all that is in the crop then", async () => {
    const inMiddle = cropped(0.3, 0.3, 0.4, 0.4); // 2400 × 1600 of it
    await show({ geometry: inMiddle });
    await settle();
    const upright = result.roi;
    expect(upright.box.w).toBeLessThan(2400 * 1.1 + 128);
    await show({ geometry: { ...inMiddle, angle: 30 } });
    expect(result.roi).toBe(null);
    await settle();
    const { box } = result.roi;
    const [cos, sin] = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)];
    const [halfW, halfH] = [(2400 * cos + 1600 * sin) / 2, (2400 * sin + 1600 * cos) / 2];
    expect(box.x).toBeLessThan(S1.w / 2 - halfW);
    expect(box.x + box.w).toBeGreaterThan(S1.w / 2 + halfW);
    expect(box.y).toBeLessThan(S1.h / 2 - halfH);
    expect(box.y + box.h).toBeGreaterThan(S1.h / 2 + halfH);
  });

  it("goes on without one where the draw fails, and tries again with the next change", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { createElement } = document;
    document.createElement = () => ({ getContext: () => null });
    await show();
    await settle();
    expect(result.roi).toBe(null);
    expect(warn).toHaveBeenCalledTimes(1);
    document.createElement = createElement;
    await show({ geometry: RIGHT });
    await settle();
    expect(result.roi).not.toBe(null);
    warn.mockRestore();
  });

  it("says in the log whose draw a decode that does not end held up, and draws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await show();
    await wait(150 + 3000);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^\[roi\] the picture had not decoded/));
    expect(result.roi).not.toBe(null);
    warn.mockRestore();
  });
});

describe("keeping it", () => {
  beforeEach(async () => {
    await show();
    await settle();
  });

  it("stays the same object whatever moves: the view, a turn, a mirror, a gesture", async () => {
    const { roi } = result;
    await show({ viewTransform: { scale: 2, x: 40, y: 10 } });
    await show({ busy: true });
    await show({ busy: false });
    // As a turn and a mirror of the crop tool carry the box with them.
    await show({ geometry: cropped(1 - 0.1 - 0.6, 0.05, 0.6, 0.4, { orient: { q: 1, flop: false } }) });
    expect(result.roi).toBe(roi);
    expect(result.frames.orient).toEqual({ q: 1, flop: false });
    await show({ geometry: cropped(1 - 0.05 - 0.4, 0.1, 0.4, 0.6, { orient: { q: 0, flop: true } }) });
    expect(result.roi).toBe(roi);
    await wait(1000);
    expect(drawn).toHaveLength(1);
  });

  it("stays while the crop drifts inside it, and nothing is made", async () => {
    const { roi } = result;
    for (let k = 1; k <= 10; k += 1) {
      await show({ geometry: cropped(0.05, 0.1, 0.4 + k * 0.001, 0.6 + k * 0.001) });
      await settle();
    }
    expect(result.roi).toBe(roi);
    expect(drawn).toHaveLength(1);
  });

  it("is there until a sharper one is, of a tighter crop", async () => {
    await show({ geometry: cropped(0.05, 0.1, 0.7, 0.7) });
    await settle();
    const { roi } = result;
    expect(drawn).toHaveLength(2);
    await show({ geometry: cropped(0.1, 0.2, 0.2, 0.3) });
    expect(result.roi).toBe(roi);
    await settle();
    expect(drawn).toHaveLength(3);
    expect(result.roi.canvas).toBe(drawn[2].canvas);
    expect(result.roi.scale).toBeGreaterThan(roi.scale);
  });

  it("is not shown for a crop past it; back at the first, it is, at once and without a draw", async () => {
    const { canvas } = result.roi;
    await show({ geometry: RIGHT });
    expect(result.roi).toBe(null);
    await settle();
    expect(drawn).toHaveLength(2);
    await show({ geometry: LEFT });
    expect(result.roi.canvas).toBe(canvas);
    await wait(1000);
    expect(drawn).toHaveLength(2);
  });

  it("is not shown for the whole photo, nor in another tool; back in this one it is at once", async () => {
    const { roi } = result;
    await show({ geometry: UPRIGHT });
    expect(result.roi).toBe(null);
    await show({ active: false, geometry: LEFT });
    expect(result.roi).toBe(null);
    await show({ active: true });
    expect(result.roi).toBe(roi);
    expect(drawn).toHaveLength(1);
  });

  it("goes with the photo: released, with what else is in its store", async () => {
    const { canvas, store } = result.roi;
    const copy = store.put("a copy", { width: 10, height: 10 });
    const next = new Photo();
    await show({ source: next, previewSource: preview() });
    expect(result.roi).toBe(null);
    expect(released(canvas) && released(copy)).toBe(true);
    expect(store.bytes).toBe(0);
    await settle();
    expect(result.roi.source).toBe(next);
    expect(drawn.at(-1).photo).toBe(next);
  });

  it("goes with the editor, closed or unmounted; opened again on the same picture it is made again", async () => {
    const { canvas } = result.roi;
    await show({ open: false, active: false });
    expect(released(canvas)).toBe(true);
    await show({ open: true, active: true });
    expect(result.roi).toBe(null);
    await settle();
    expect(result.roi.canvas).toBe(drawn[1].canvas);
    await act(async () => root.unmount());
    expect(released(drawn[1].canvas)).toBe(true);
    root = createRoot(container);
  });

  it("one whose photo is gone by the time it has decoded is not drawn", async () => {
    const { source } = props;
    await show({ geometry: RIGHT });
    await wait(150);
    const next = new Photo();
    await show({ source: next });
    await decode(source);
    expect(drawn).toHaveLength(1);
    expect(result.roi).toBe(null);
    await settle();
    expect(result.roi.source).toBe(next);
  });
});

it("works in StrictMode, where the effects run, are cleaned up and run again", async () => {
  strict = true;
  await show();
  await settle();
  expect(result.roi).not.toBe(null);
  expect(released(result.roi.canvas)).toBe(false);
  const before = drawn.length;
  await show({ geometry: RIGHT });
  await settle();
  expect(drawn).toHaveLength(before + 1);
  expect(result.roi.box.x).toBeGreaterThan(S1.w / 2);
});
