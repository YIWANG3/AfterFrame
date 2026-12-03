// What the hook adds to render/plainPreview.js: whose functions stay the same ones
// and go by the latest render, and what is let go of when.

import { act, StrictMode, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { planRoi } from "../render/roiRaster";
import { recorder } from "../render/testing/recordingContext";
import { usePlainPreview } from "./usePlainPreview";

const CROP = { x: 0.1, y: 0.1, width: 0.5, height: 0.6 };
const GRADED = { gradedId: "lut", gradedBytes: 1000, lutShown: true, strength: 0.5 };

// Just enough of a document for a component that draws nothing, with canvases that
// log what they are told.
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

const draws = () => r.log.filter(([, method]) => method === "drawImage");
const drawn = () => draws().map(([, , of]) => of);
const picture = (name, width = 2200, height = 1467) => r.picture(name, width, height);

let root;
let container;
let plain; // what the hook returned last
let props;
let strict = false;
let inChild = null; // called in a child's layout effect, as the frame's canvas draws
function Child({ plain: given }) {
  useLayoutEffect(() => { inChild?.(given); }, [given.key]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
function Host(hookProps) {
  plain = usePlainPreview(hookProps);
  return <Child plain={plain} />;
}
const show = (patch = {}) => {
  props = { ...props, ...patch };
  const host = <Host {...props} />;
  return act(async () => root.render(strict ? <StrictMode>{host}</StrictMode> : host));
};

beforeEach(() => {
  container = stubDocument();
  strict = false;
  inChild = null;
  root = createRoot(container);
  props = { open: true, base: picture("base"), gradeCurrent: true, crop: CROP };
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

describe("what there is", () => {
  it("is nothing without a picture, nor closed", async () => {
    await show({ base: null });
    expect(plain).toMatchObject({ key: null, layoutKey: null, tier: null, lutId: null, ready: false });
    expect([plain.get(), plain.palette(), plain.layoutPlain(null, CROP, 0)]).toEqual([null, null, null]);
    await show({ base: picture("base"), open: false });
    expect(plain).toMatchObject({ key: null, ready: false });
    expect(plain.get()).toBe(null);
    expect(draws()).toEqual([]);
  });

  it("is made when asked for and not before, and once", async () => {
    await show();
    expect(plain).toMatchObject({ key: expect.any(String), tier: "preview", ready: true });
    expect(draws()).toEqual([]);
    const canvas = plain.get();
    await show();
    expect(plain.get()).toBe(canvas);
    expect(drawn()).toEqual(["base"]);
  });

  it("is not ready while the LUT chosen is not the one it is under", async () => {
    await show({ gradeCurrent: false });
    expect(plain.ready).toBe(false);
    expect(plain.key).not.toBe(null);
    await show({ gradeCurrent: true });
    expect(plain.ready).toBe(true);
  });

  it("is from the sharp raster while there is one, and the layout key stays", async () => {
    vi.stubGlobal("HTMLImageElement", class { naturalWidth = 6000; naturalHeight = 4000; });
    const frames = makeFrames(geometryFromLegacy({ normalizedCrop: CROP }), { s1: { w: 6000, h: 4000 } });
    const plan = planRoi({ source: new HTMLImageElement(), frames, previewScale: 2200 / 6000 });
    const roi = { ...plan, canvas: picture("roi", plan.size.w, plan.size.h) };
    await show();
    const { key, layoutKey } = plain;
    await show({ roi, frames });
    expect(plain.tier).toBe("roi");
    expect(plain.key).not.toBe(key);
    expect(plain.layoutKey).toBe(layoutKey);
    expect(plain.get().width).toBeGreaterThan(1.8 * CROP.width * 2200);
    expect(plain.layoutPlain(props.base, CROP, 0).width).toBe(CROP.width * 2200);
    await show({ roi: null });
    expect(plain.key).toBe(key);
  });
});

describe("its functions", () => {
  it("stay the same ones and go by the latest render, as after an await", async () => {
    await show();
    const { get, palette, layoutPlain } = plain;
    await show({ graded: picture("graded"), ...GRADED });
    expect(plain.lutId).toBe("lut");
    expect([plain.get, plain.palette, plain.layoutPlain]).toEqual([get, palette, layoutPlain]);
    get();
    expect(drawn().slice(0, 2)).toEqual(["base", "graded"]);
    layoutPlain(props.base, CROP, 0);
    expect(drawn().slice(-4).filter((of) => of === "base" || of === "graded").sort()).toEqual(["base", "graded"]);
  });

  it("have what a child draws in its layout effect, in StrictMode too", async () => {
    const seen = [];
    inChild = (given) => seen.push([given.key, given.get()]);
    strict = true;
    await show();
    expect(seen.length).toBeGreaterThan(1); // the effects ran, were cleaned up and ran again
    expect(seen.at(-1)[1].width).toBe(CROP.width * 2200);
    expect(plain.get()).toBe(seen.at(-1)[1]);
    await show({ crop: { ...CROP, x: 0.2 } });
    expect(seen.at(-1)[0]).toBe(plain.key);
    expect(seen.at(-1)[1].width).toBe(CROP.width * 2200);
  });
});

describe("layoutPlain", () => {
  it("has the size the frame's layout counts on, at every crop, and is a new canvas each time", async () => {
    await show();
    for (const crop of [null, CROP, { x: 0.1313, y: 0.0777, width: 0.613, height: 0.557 }, { x: 0.5, y: 0.5, width: 0.0001, height: 0.0001 }]) {
      const [first, second] = [plain.layoutPlain(props.base, crop, 0), plain.layoutPlain(props.base, crop, 0)];
      const { width, height } = crop || { width: 1, height: 1 };
      expect([first.width, first.height]).toEqual([Math.max(1, Math.round(width * 2200)), Math.max(1, Math.round(height * 1467))]);
      expect(second).not.toBe(first);
    }
  });

  it("is cut inside the preview, as get() is", async () => {
    await show();
    // To the right edge: its start and its length are both rounded up.
    plain.layoutPlain(props.base, { x: 1100.5 / 2200, y: 0, width: 1099.5 / 2200, height: 1 }, 0);
    expect(draws()[0].slice(2, 7)).toEqual(["base", 1100, 0, 1100, 1467]);
  });

  it("is the caller's: not let go of with the rest", async () => {
    await show();
    const own = plain.layoutPlain(props.base, CROP, 0);
    const kept = plain.get();
    await show({ base: picture("another") });
    expect([own.width > 0, kept.width]).toEqual([true, 0]);
  });

  it("is graded only when what is graded is the preview it is asked of", async () => {
    await show({ graded: picture("graded"), ...GRADED, strength: 1 });
    plain.layoutPlain(props.base, CROP, 0);
    expect(drawn()).toEqual(["graded"]);
    plain.layoutPlain(picture("turned since"), CROP, 0);
    expect(drawn()).toEqual(["graded", "turned since"]);
  });

  it("is not graded by a LUT that is not shown, nor by a copy of another size, as get() is not", async () => {
    await show({ graded: picture("graded"), ...GRADED, lutShown: false });
    plain.layoutPlain(props.base, CROP, 0);
    await show({ graded: picture("graded", 1467, 2200), lutShown: true });
    plain.layoutPlain(props.base, CROP, 0);
    expect(drawn()).toEqual(["base", "base"]);
  });

  it("is straightened by the angle it is asked for", async () => {
    await show();
    plain.layoutPlain(props.base, CROP, 12);
    expect(r.log.filter(([, method]) => method === "rotate").map(([, , by]) => by)).toEqual([(12 * Math.PI) / 180]);
  });
});

describe("what it keeps", () => {
  it.each([
    ["the picture", { base: "another" }],
    ["the editor", { open: false }],
  ])("goes with %s", async (_, patch) => {
    await show({ graded: picture("graded"), ...GRADED });
    const canvas = plain.get();
    await show(patch.base ? { base: picture(patch.base), graded: null, lutShown: false } : patch);
    expect(canvas.width).toBe(0);
    expect(r.log.filter(([, key, v]) => key === "width" && v === 0)).toHaveLength(3); // two cuts and their mix
  });

  it("goes when it is unmounted, and stays through another crop, LUT or strength", async () => {
    await show();
    const canvas = plain.get();
    await show({ crop: { ...CROP, x: 0.2 } });
    plain.get();
    await show({ graded: picture("graded"), ...GRADED });
    plain.get();
    expect(canvas.width).toBeGreaterThan(0);
    await act(async () => root.unmount());
    expect(canvas.width).toBe(0);
    root = createRoot(container);
  });
});
