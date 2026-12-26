// When the swatch's colours are shown, with the plain layer they are of (usePlainLayer):
// read in a worker as two samples, and a strength mixes them.

import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeFrames } from "../../../../shared/editGeometry.mjs";
import { cropOfBox } from "../../../testing/cropOfBox";
import { UPRIGHT } from "../doc/photoDoc";
import { recorder } from "../render/testing/recordingContext";
import { usePlainLayer } from "./usePlainLayer";
import { useSettledPalette } from "./useSettledPalette";

const copies = vi.hoisted(() => ({ made: 0 }));
vi.mock("../render/inMemoryCopy", () => ({
  inMemoryCopy: async (source) => {
    copies.made += 1;
    const copy = document.createElement("canvas");
    copy.width = source.width;
    copy.height = source.height;
    copy.getContext("2d", { willReadFrequently: true });
    return copy;
  },
}));

const S1 = { w: 6000, h: 4000 };
const cut = (width, angle = 0) => ({ ...UPRIGHT, angle, crop: cropOfBox({ x: 0.1, y: 0.1, width, height: 0.6 }) });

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
let colors; // what the hook returned last
let props;
let strict;
function Host({ wanted, geometry, strength = 1, pictures }) {
  const plain = usePlainLayer({
    open: true, pictures, geometry,
    strength, gradedRevision: "1", gradeCurrent: true, paletteWanted: wanted,
  });
  colors = useSettledPalette(wanted, plain.palette);
  return null;
}
const show = (patch = {}) => {
  props = { ...props, ...patch };
  const host = <Host {...props} />;
  return act(async () => root.render(strict ? <StrictMode>{host}</StrictMode> : host));
};
const wait = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const picturesOf = (lut) => ({
  preview: r.picture("preview", 2200, 1467),
  transformedPreview: r.picture("turned", 2200, 1467),
  gradedPreview: lut ? r.picture("graded preview", 2200, 1467) : null,
  gradedTransformed: lut ? r.picture("graded turned", 2200, 1467) : null,
  gradedId: lut ? "lut" : null,
  lutShown: lut,
  frames: makeFrames(cut(0.5), { s1: S1 }),
  s1: S1,
});

beforeEach(() => {
  vi.useFakeTimers();
  strict = false;
  copies.made = 0;
  root = createRoot(stubDocument());
  props = { wanted: true, geometry: cut(0.5), pictures: picturesOf(false) };
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the swatch's colours", () => {
  it("are there once they are read where there were none, and not while they aren't wanted", async () => {
    await show({ wanted: false });
    await wait(1000);
    expect([colors, reads(), copies.made]).toEqual([null, 0, 0]);
    await show({ wanted: true });
    await wait(0);
    expect(colors).toEqual({ top: expect.stringMatching(/^#/), bottom: expect.stringMatching(/^#/) });
    await show({ wanted: false });
    expect(colors).toBe(null);
  });

  it("in StrictMode too", async () => {
    strict = true;
    await show();
    await wait(0);
    expect(colors).not.toBe(null);
  });

  it("stay through a zoom of a straightened photo, and follow it once it is still", async () => {
    await show({ geometry: cut(0.5, 5) });
    await wait(1000);
    const had = colors;
    for (let n = 1; n <= 10; n++) {
      await show({ geometry: cut(0.5 - n * 0.002, 5) });
      await wait(30);
      expect(colors).toBe(had);
    }
    // The samples of a cut that goes on changing are read once it has been still for 150 ms
    // (usePlainLayer, since the R4 review), and the swatch follows them 150 ms after that.
    await wait(150);
    await wait(150);
    expect(colors).not.toBe(had);
  });

  it("under a LUT are two samples, each read once: a step of the strength reads nothing back", async () => {
    await show({ pictures: picturesOf(true), strength: 0.2 });
    await wait(1000);
    const [made, read, at2] = [copies.made, reads(), colors];
    expect(made).toBe(2); // the plain layer at strength 0 and at 1
    for (let n = 3; n <= 9; n++) {
      await show({ strength: n / 10 });
      await wait(30);
    }
    await wait(150);
    expect([copies.made, reads()]).toEqual([made, read]);
    expect(colors).not.toBe(at2);
    await show({ strength: 0.2 });
    await wait(1000);
    expect(colors).toEqual(at2);
  });

  it("go with the picture", async () => {
    await show();
    await wait(1000);
    expect(colors).not.toBe(null);
    await show({ wanted: false });
    expect(colors).toBe(null);
  });
});
