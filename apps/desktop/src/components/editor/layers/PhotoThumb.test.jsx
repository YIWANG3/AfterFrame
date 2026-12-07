// The photo's row's picture: the row's icon until there is one; made once what the photo
// is as it is seen has settled, from the copy read in a worker, and not again for the
// same; whole and centred in its 20 px.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectHost } from "../../../testing/effectHost";
import { elementsOf } from "../../../testing/hookHost";
import PhotoThumb, { PHOTO_THUMB_PX, PHOTO_THUMB_SETTLE_MS, containRect } from "./PhotoThumb";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/effectHost")).hooks }));

// A canvas that says what was done with it.
function canvas(name, width = PHOTO_THUMB_PX, height = PHOTO_THUMB_PX) {
  const calls = [];
  const ctx = new Proxy({ calls }, {
    get: (target, key) => (key in target ? target[key] : (...args) => calls.push([key, ...args])),
    set: (target, key, value) => {
      calls.push([key, value]);
      return true;
    },
  });
  return { name, width, height, calls, getContext: () => ctx };
}

let copies; // the canvases inMemoryCopy was asked for
let reading; // resolves the copy being read
vi.mock("../render/inMemoryCopy", () => ({
  inMemoryCopy: (scaled) => {
    copies.push(scaled);
    return new Promise((resolve) => {
      reading = () => resolve(canvas(`copy of ${scaled.name}`, 260, 173));
    });
  },
}));
vi.mock("../render/thumbPhoto", () => ({ thumbPhoto: (content) => canvas(`small ${content.name}`, 260, 173) }));
const released = [];
vi.mock("../render/canvasHelpers", () => ({ releaseCanvasImage: (c) => released.push(c.name) }));

beforeEach(() => {
  vi.useFakeTimers();
  copies = [];
  reading = null;
  released.length = 0;
});
afterEach(() => vi.useRealTimers());

// The thumbnail on a photo of `key`, its canvas on the page.
function host(source, props = {}) {
  const made = [];
  const shown = canvas("row");
  const onDrawn = vi.fn();
  const thumb = effectHost(PhotoThumb, {
    source: { key: "a", ready: true, make: () => { made.push(source?.key ?? "a"); return canvas(`plain ${made.length}`, 4000, 2667); }, ...source },
    onDrawn, fallback: "icon", ...props,
  });
  const element = () => elementsOf(thumb.result).find((el) => el.type === "canvas");
  element().props.ref.current = shown;
  return { thumb, made, shown, onDrawn, element };
}
const drawnImages = (shown) => shown.calls.filter(([call]) => call === "drawImage");
async function settle() {
  await vi.advanceTimersByTimeAsync(PHOTO_THUMB_SETTLE_MS);
}
async function readBack() {
  reading();
  await vi.advanceTimersByTimeAsync(0);
}

describe("the photo's row's picture", () => {
  it("is the row's icon until it is drawn, the canvas 40 px for 20 hidden meanwhile", () => {
    const { thumb, element } = host();
    expect(thumb.result.props.children[1]).toBe("icon");
    expect(element().props).toMatchObject({ "data-testid": "layer-thumb", width: 40, height: 40 });
    expect(element().props.className).toMatch(/\bh-5 w-5\b.*\bhidden\b/);
  });

  it("is made once the photo has settled, from the copy read in a worker, and drawn whole in its square", async () => {
    const { thumb, made, shown, onDrawn, element } = host();
    await vi.advanceTimersByTimeAsync(PHOTO_THUMB_SETTLE_MS - 1);
    expect(made).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(made).toEqual(["a"]);
    expect(copies.map(({ name }) => name)).toEqual(["small plain 1"]);
    expect(drawnImages(shown)).toEqual([]);
    await readBack();
    const [[, from, ...rect]] = drawnImages(shown);
    expect([from.name, ...rect]).toEqual(["copy of small plain 1", 0, 6, 40, 27]);
    expect(onDrawn).toHaveBeenCalledTimes(1);
    expect(released).toEqual(["plain 1", "small plain 1", "copy of small plain 1"]);
    expect(element().props.className).not.toMatch(/\bhidden\b/);
    expect(thumb.result.props.children[1]).toBe(false);
  });

  it("is not made without a picture, nor before the LUT chosen is graded", async () => {
    const { thumb, made } = host({ key: null });
    await settle();
    thumb.render({ source: { ...thumb.props.source, key: "a", ready: false } });
    await settle();
    expect(made).toEqual([]);
    thumb.render({ source: { ...thumb.props.source, ready: true } });
    await settle();
    expect(made).toHaveLength(1);
  });

  it("changed again before it settles is made once, of the last; made again for another photo, not for the same", async () => {
    const { thumb, made, shown, onDrawn } = host();
    const source = (patch) => ({ source: { ...thumb.props.source, ...patch } });
    await vi.advanceTimersByTimeAsync(PHOTO_THUMB_SETTLE_MS / 2);
    thumb.render(source({ key: "b" }));
    await vi.advanceTimersByTimeAsync(PHOTO_THUMB_SETTLE_MS / 2);
    thumb.render(source({ key: "c" }));
    await settle();
    await readBack();
    expect([made.length, drawnImages(shown).length, onDrawn.mock.calls.length]).toEqual([1, 1, 1]);
    // The LUT graded again, a layer typed in: the same photo.
    thumb.render(source({ ready: false }));
    thumb.render(source({ ready: true }));
    await settle();
    expect(made).toHaveLength(1);
    thumb.render(source({ key: "d" }));
    await settle();
    await readBack();
    expect([made.length, drawnImages(shown).length, onDrawn.mock.calls.length]).toEqual([2, 2, 2]);
  });

  it("is not drawn for a photo that changed while its copy was read, nor once its row is gone", async () => {
    const { thumb, shown, onDrawn } = host();
    await settle();
    thumb.render({ source: { ...thumb.props.source, key: "b" } });
    await readBack();
    expect(drawnImages(shown)).toEqual([]);
    await settle();
    thumb.unmount();
    await readBack();
    expect([drawnImages(shown), onDrawn.mock.calls.length]).toEqual([[], 0]);
    expect(released.at(-1)).toBe("copy of small plain 2");
  });

  it("is dimmed as its row's name is", () => {
    expect(host({}, { dimmed: true }).element().props.className).toMatch(/\bopacity-40\b/);
  });
});

describe("where a picture goes in the square", () => {
  it("is all of it, centred, its long edge the square's", () => {
    expect(containRect(3000, 2000, 40)).toEqual({ x: 0, y: 6, w: 40, h: 27 });
    expect(containRect(2000, 3000, 40)).toEqual({ x: 6, y: 0, w: 27, h: 40 });
    expect(containRect(500, 500, 40)).toEqual({ x: 0, y: 0, w: 40, h: 40 });
    expect(containRect(8000, 10, 40)).toEqual({ x: 0, y: 19, w: 40, h: 1 });
  });
});
