// The photo's plain layer for the editor: what it is drawn of, and its colours, read in a
// worker as two samples and mixed at the strength.

import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeFrames } from "../../../../shared/editGeometry.mjs";
import { cropOfBox } from "../../../testing/cropOfBox";
import { UPRIGHT } from "../doc/photoDoc";
import { recorder } from "../render/testing/recordingContext";
import { usePlainLayer } from "./usePlainLayer";

// The worker's copy: a canvas in memory of the same size, made at once (`asked`: how many
// were asked for, made or not).
const copies = vi.hoisted(() => ({ made: [], hold: null, asked: 0, fails: false }));
vi.mock("../render/inMemoryCopy", () => ({
  inMemoryCopy: async (source) => {
    copies.asked += 1;
    if (copies.hold) await copies.hold;
    if (copies.fails) throw new Error("no worker");
    const copy = document.createElement("canvas");
    copy.width = source.width;
    copy.height = source.height;
    copy.getContext("2d", { willReadFrequently: true });
    copies.made.push(source);
    return copy;
  },
}));

const S1 = { w: 6000, h: 4000 };
const CROP = { x: 0.1, y: 0.1, width: 0.5, height: 0.6 };
const CROPPED = { ...UPRIGHT, crop: cropOfBox(CROP) };

let r;
function stubDocument() {
  r = recorder();
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = { ...on, nodeType: 9, createElement: r.document.createElement };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}
const reads = () => r.log.filter(([, method]) => method === "getImageData").length;

let root;
let plain; // what the hook returned last
let props;
let strict;
const readiness = []; // whether the colours were there, in each render
function Host(hookProps) {
  plain = usePlainLayer(hookProps);
  readiness.push(plain.palette.ready);
  return null;
}
const show = (patch = {}) => {
  props = { ...props, ...patch };
  const host = <Host {...props} />;
  return act(async () => root.render(strict ? <StrictMode>{host}</StrictMode> : host));
};
const cut = (width) => ({ ...UPRIGHT, crop: cropOfBox({ ...CROP, width }) });
const picturesOf = ({ lut = false } = {}) => ({
  preview: r.picture("preview", 2200, 1467),
  transformedPreview: r.picture("turned", 2200, 1467),
  gradedPreview: lut ? r.picture("graded preview", 2200, 1467) : null,
  gradedTransformed: lut ? r.picture("graded turned", 2200, 1467) : null,
  gradedId: lut ? "lut" : null,
  lutShown: lut,
  frames: makeFrames(CROPPED, { s1: S1 }),
  s1: S1,
});

beforeEach(() => {
  strict = false;
  copies.made = [];
  copies.hold = null;
  copies.asked = 0;
  copies.fails = false;
  root = createRoot(stubDocument());
  props = { open: true, pictures: picturesOf(), geometry: CROPPED, gradeCurrent: true, strength: 1, gradedRevision: "1" };
});
afterEach(async () => {
  vi.useRealTimers();
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

describe("the plain layer", () => {
  it("is nothing without a picture, nor closed", async () => {
    await show({ open: false });
    expect([plain.key, plain.ready, plain.draw()]).toEqual([null, false, null]);
    await show({ open: true, pictures: { ...picturesOf(), transformedPreview: null } });
    expect([plain.key, plain.draw()]).toEqual([null, null]);
  });

  it("is drawn when asked for, a new canvas each time, of the plan's cut of the turned preview", async () => {
    await show();
    expect(r.log).toEqual([]);
    const a = plain.draw();
    const b = plain.draw();
    expect(a).not.toBe(b);
    // 0.5 × 2200 by 0.6 × 1467, whole px
    expect([a.width, a.height]).toEqual([1100, 880]);
    expect(r.log.filter(([, method, of]) => method === "drawImage" && of === "turned")).toHaveLength(2);
  });

  it("is not ready while the LUT chosen is not the one it is under", async () => {
    await show({ gradeCurrent: false });
    expect(plain.ready).toBe(false);
    await show({ gradeCurrent: true });
    expect(plain.ready).toBe(true);
  });

  it("has a key that goes by the picture, the cut, the angle, and the LUT and its strength where it is seen", async () => {
    const pictures = picturesOf({ lut: true });
    await show({ pictures, strength: 0.5 });
    const key = plain.key;
    const draw = plain.draw;
    const changed = [{ strength: 0.6 }, { geometry: { ...CROPPED, angle: 1 } }, { geometry: { ...UPRIGHT, crop: cropOfBox({ ...CROP, x: 0.2 }) } }, { gradedRevision: "2" }];
    for (const patch of changed) {
      await show(patch);
      expect(plain.key).not.toBe(key);
      await show({ strength: 0.5, geometry: CROPPED, gradedRevision: "1" });
      expect(plain.key).toBe(key);
    }
    expect(plain.draw).toBe(draw); // the same function, of the latest render
    await show({ pictures: { ...pictures, lutShown: false } });
    expect(plain.key).not.toBe(key);
  });
});

describe("its colours", () => {
  it("are none until they are read, never another picture's, and read only where wanted", async () => {
    await show({ paletteWanted: false });
    await act(async () => {});
    expect([plain.palette.ready, plain.palette.get(), copies.made.length]).toEqual([false, null, 0]);
    let let_;
    copies.hold = new Promise((resolve) => { let_ = resolve; });
    await show({ paletteWanted: true });
    const reading = plain.palette.key;
    expect([plain.palette.ready, plain.palette.get()]).toEqual([false, null]);
    await act(async () => { let_(); });
    expect(plain.palette.ready).toBe(true);
    expect(plain.palette.key).not.toBe(reading);
    expect(plain.palette.get()).toEqual({ top: expect.stringMatching(/^#/), bottom: expect.stringMatching(/^#/) });
    copies.hold = new Promise((resolve) => { let_ = resolve; });
    await show({ pictures: picturesOf() }); // another picture of the photo
    expect([plain.palette.ready, plain.palette.get()]).toEqual([false, null]);
    await act(async () => { let_(); });
    expect(plain.palette.ready).toBe(true);
  });

  it("under a LUT are two samples, at 0 and at 1, each read once in the worker: a strength reads nothing", async () => {
    await show({ pictures: picturesOf({ lut: true }), strength: 0.3, paletteWanted: true });
    await act(async () => {});
    expect(copies.made).toHaveLength(2);
    const [read, at3] = [reads(), plain.palette.get()];
    for (const strength of [0.4, 0.8, 1, 0.3]) {
      await show({ strength });
      await act(async () => {});
      expect(plain.palette.ready).toBe(true);
      expect(plain.palette.get()).toBeTruthy();
    }
    expect([copies.made.length, reads()]).toEqual([2, read]);
    expect(plain.palette.get()).toEqual(at3);
    // Nothing of the GPU is read on the main thread: the samples are of the copies in memory.
    const onGpu = r.log.filter(([on, method]) => method === "getImageData" && !r.log.some(
      ([of, asked, , options]) => of === on.replace(".ctx", "") && asked === "getContext" && /willReadFrequently/.test(options ?? ""),
    ));
    expect(onGpu).toEqual([]);
  });

  // R4 review: Compare held, or the strength dragged through 0, hides the LUT; the sample
  // without it is read already, and the graded one is kept for when it is seen again.
  it("are not read again as the LUT is hidden and seen again: Compare, a strength of 0", async () => {
    const pictures = picturesOf({ lut: true });
    await show({ pictures, strength: 0.6, paletteWanted: true });
    await act(async () => {});
    expect([copies.asked, plain.palette.ready]).toEqual([2, true]);
    const seen = plain.palette.get();
    copies.hold = new Promise(() => {}); // a read now would never end
    const hidden = { ...pictures, lutShown: false };
    for (const patch of [{ pictures: hidden }, { pictures }, { pictures: hidden, strength: 0 }, { pictures: hidden, strength: 0.6 }, { pictures }]) {
      await show(patch);
      expect(plain.palette.ready).toBe(true);
      expect(plain.palette.get()).toBeTruthy();
    }
    expect(copies.asked).toBe(2);
    expect(plain.palette.get()).toEqual(seen);
  });

  // R4 review: the crop's box or the ruler dragged changes the cut at every step, where
  // nothing shows the colours (the crop tool); they are read once it is still.
  it("of a cut that goes on changing are read once it has been still; of one on its own, at once", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
      await show({ paletteWanted: true });
      await act(async () => {});
      expect([copies.asked, plain.palette.ready]).toEqual([1, true]);
      await act(async () => vi.advanceTimersByTime(1000));
      for (let i = 1; i <= 30; i += 1) {
        await show({ geometry: cut(0.5 - i * 0.005) });
        await act(async () => vi.advanceTimersByTime(8));
      }
      // The first step was one on its own, as far as could be told; none of the others yet.
      expect([copies.asked, plain.palette.ready]).toEqual([2, false]);
      await act(async () => vi.advanceTimersByTime(150));
      await act(async () => {});
      expect([copies.asked, plain.palette.ready]).toEqual([3, true]);
      // Back to a cut read before (an undo): nothing to read. Another on its own: at once.
      await act(async () => vi.advanceTimersByTime(1000));
      await show({ geometry: CROPPED });
      expect([copies.asked, plain.palette.ready]).toEqual([3, true]);
      await act(async () => vi.advanceTimersByTime(1000));
      await show({ geometry: cut(0.3) });
      expect(copies.asked).toBe(4);
      await act(async () => {});
      expect(plain.palette.ready).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  // R4 second review: a cut dragged while the colours were not wanted (the crop tool, no
  // palette background), wanted a while later (a frame's panel shown), has long been still.
  it("of a cut dragged before they were wanted are read at once when they are", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
      await show({ paletteWanted: false });
      await act(async () => vi.advanceTimersByTime(1000));
      for (let i = 1; i <= 30; i += 1) {
        await show({ geometry: cut(0.5 - i * 0.005) });
        await act(async () => vi.advanceTimersByTime(8));
      }
      await act(async () => vi.advanceTimersByTime(10_000));
      expect(copies.asked).toBe(0);
      await show({ paletteWanted: true });
      expect(copies.asked).toBe(1);
      await act(async () => {});
      expect(plain.palette.ready).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("are read in StrictMode too", async () => {
    strict = true;
    await show({ paletteWanted: true });
    await act(async () => {});
    expect(plain.palette.get()).toBeTruthy();
  });
});

// The photo goes from one picture to another and back: a repaint taken, undone, done again.
describe("the colours of pictures that come and go", () => {
  // Three of the photo, each turned and graded, as whoever shows them keeps them.
  const three = ({ lut = false } = {}) => [1, 2, 3].map(() => ({ ...picturesOf({ lut }), gradedId: lut ? "lut" : null }));
  // What prepare takes of one.
  const turnedOf = ({ transformedPreview, gradedTransformed, gradedId }) => ({
    base: transformedPreview, s1: S1, grade: gradedTransformed && { canvas: gradedTransformed, id: gradedId, revision: "1" },
  });
  // Shows one: whether its first render had its colours.
  async function first(pictures, patch = {}) {
    readiness.length = 0;
    await show({ pictures, paletteWanted: true, ...patch });
    return readiness[0];
  }

  it.each([["without a LUT", false, 1], ["under one", true, 2]])("%s are read once each, and there in the first render of one that is back", async (_, lut, each) => {
    const all = three({ lut });
    for (const pictures of all) expect(await first(pictures)).toBe(false);
    expect(copies.asked).toBe(3 * each);
    for (const i of [1, 0, 1, 2, 0]) expect(await first(all[i])).toBe(true);
    expect(copies.asked).toBe(3 * each);
  });

  it("are still there with two cuts and two LUTs of each of four pictures", async () => {
    const all = [...three({ lut: true }), ...three({ lut: true })].slice(0, 4);
    const looks = [CROPPED, cut(0.3)].flatMap((geometry) => [{ geometry, gradedRevision: "1" }, { geometry, gradedRevision: "2" }]);
    vi.useFakeTimers({ toFake: ["performance"] });
    for (const pictures of all) {
      for (const look of looks) {
        vi.advanceTimersByTime(1000); // each a step on its own, not a drag
        await first(pictures, look);
      }
    }
    expect(copies.asked).toBe(4 * 6);
    for (const pictures of all) for (const look of looks) expect(await first(pictures, look)).toBe(true);
    expect(copies.asked).toBe(4 * 6);
  });

  it("of one that is left while they are read are kept for when it is back", async () => {
    const [one, two] = three({ lut: true });
    let go;
    copies.hold = new Promise((resolve) => { go = resolve; });
    await first(one);
    await first(two);
    await act(async () => go());
    expect(await first(one)).toBe(true);
    expect(copies.asked).toBe(4);
  });

  it("of one are not let go of for another's, however many LUTs are gone through on that", async () => {
    const [one, two] = three({ lut: true });
    await first(one);
    for (let n = 0; n < 25; n += 1) await first(two, { gradedRevision: `lut ${n}` });
    expect(await first(one, { gradedRevision: "1" })).toBe(true);
  });

  it("are all there of one prepared again and again, as the LUT goes on changing", async () => {
    const [one, two] = three({ lut: true });
    await first(one);
    await act(async () => {
      for (let n = 0; n < 25; n += 1) {
        const under = { ...turnedOf(two), grade: { ...turnedOf(two).grade, revision: `lut ${n}` } };
        await plain.prepare(under, CROPPED);
        expect(plain.isReady(under, CROPPED)).toBe(true);
      }
    });
    expect(copies.asked).toBe(2 + 26); // the one without the LUT once
  });

  it("are read before it is shown, and there as it comes, the same as if read then", async () => {
    const [one, two] = three({ lut: true });
    await first(one, { strength: 0.5 });
    expect([plain.isReady(turnedOf(one), CROPPED), plain.isReady(turnedOf(two), CROPPED)]).toEqual([true, false]);
    await act(async () => { await plain.prepare(turnedOf(two), CROPPED); });
    expect(copies.asked).toBe(4);
    expect(plain.isReady(turnedOf(two), CROPPED)).toBe(true);
    expect(plain.isReady(turnedOf(two), cut(0.3))).toBe(false); // another cut of it is another
    expect(await first(two)).toBe(true);
    expect(copies.asked).toBe(4);
    const prepared = plain.palette.get();
    await act(async () => root.unmount());
    root = createRoot(stubDocument());
    await first(two);
    expect(plain.palette.get()).toEqual(prepared);
  });

  // A save asks for those of the edit it saves, which the stage may not have yet.
  it("are handed out by what they are of, as the stage has them, and none that were not read", async () => {
    const [one, two] = three({ lut: true });
    await first(one, { strength: 0.6 });
    const turned = turnedOf(one);
    const asked = copies.asked;
    expect(plain.colorsOf(turned, CROPPED, 0.6)).toEqual(plain.palette.get());
    expect(plain.colorsOf({ ...turned, grade: null }, CROPPED, 0)).toEqual({ top: expect.stringMatching(/^#/), bottom: expect.stringMatching(/^#/) });
    for (const [pictures, geometry, grade] of [
      [two, CROPPED, turned.grade],
      [one, cut(0.3), turned.grade],
      [one, { ...CROPPED, angle: 2 }, turned.grade],
      [one, CROPPED, { ...turned.grade, id: "another" }],
      [one, CROPPED, { ...turned.grade, revision: "2" }],
    ]) expect(plain.colorsOf({ ...turnedOf(pictures), grade }, geometry, 0.6)).toBe(null);
    expect(copies.asked).toBe(asked);
    await show({ strength: 0 });
    expect(plain.colorsOf({ ...turned, grade: null }, CROPPED, 0)).toEqual(plain.palette.get());
    // Not while they are read, nor where they can't be.
    let go;
    copies.hold = new Promise((resolve) => { go = resolve; });
    copies.fails = true;
    await first(two);
    expect(plain.colorsOf(turnedOf(two), CROPPED, 1)).toBe(null);
    await act(async () => go());
    expect(plain.colorsOf(turnedOf(two), CROPPED, 1)).toBe(null);
  });

  it("are ready the moment they are prepared, asked in the render of before", async () => {
    const [one, two] = three();
    await first(one);
    const { prepare, isReady } = plain;
    await act(async () => {
      await prepare(turnedOf(two), CROPPED);
      expect(isReady(turnedOf(two), CROPPED)).toBe(true);
    });
  });

  it("only what is missing is read: the LUT put on since", async () => {
    const [one, two] = three({ lut: true });
    await first(one);
    const without = { ...turnedOf(two), grade: null };
    await act(async () => { await plain.prepare(without, CROPPED); });
    expect(copies.asked).toBe(3);
    expect(plain.isReady(turnedOf(two), CROPPED)).toBe(false);
    await act(async () => { await plain.prepare(turnedOf(two), CROPPED); });
    expect(copies.asked).toBe(4);
  });

  it("that can't be read, or of no picture, are not waited for", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const [one, two] = three();
    await first(one);
    copies.fails = true;
    await act(async () => { await plain.prepare(turnedOf(two), CROPPED); });
    expect(plain.isReady(turnedOf(two), CROPPED)).toBe(true);
    const none = { base: { width: 0, height: 0 }, s1: S1, grade: null }; // let go of
    await plain.prepare(none, CROPPED);
    expect(plain.isReady(none, CROPPED)).toBe(true);
    vi.restoreAllMocks();
  });
});
