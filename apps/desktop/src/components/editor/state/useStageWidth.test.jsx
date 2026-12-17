// The width the framed stage's plan is made at (useStageWidth.js, R5's C5b): at once where
// the lattice turns on, the photo, the layout or the density changes; else once the box's
// width has been still RESIZE_SETTLE_MS. StrictMode-safe.

import { act, StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RESIZE_SETTLE_MS } from "../render/stageLattice";
import { useStageWidth } from "./useStageWidth";

// Just enough of a document for a component that draws nothing.
function stubDocument() {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = { ...on, nodeType: 9 };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}

let root;
let got; // what the hook returned last
let props;
let strict;
let renders;
function Host({ on, width, dpr, item, layout }) {
  renders += 1;
  got = useStageWidth({ on, rect: { x: 10, y: 20, width, height: width * 0.7 }, dpr, scene: [item, layout, dpr] });
  return null;
}
const show = (patch = {}) => {
  props = { ...props, ...patch };
  const host = <Host {...props} />;
  return act(async () => root.render(strict ? <StrictMode>{host}</StrictMode> : host));
};
const wait = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const LAYOUT = { size: { w: 1, h: 0.7 } };

// A view fitted as it renders (useArtboardFit, called before the stage's width): the render
// that turns the lattice on has the box the last view left (the crop's), and is rendered
// again with the box fitted to the new one before it is committed.
function FittedHost({ on, from, to, dpr }) {
  const [fittedFor, setFittedFor] = useState(on);
  const [width, setWidth] = useState(on ? to : from);
  if (fittedFor !== on) {
    setFittedFor(on);
    setWidth(on ? to : from);
  }
  got = useStageWidth({ on, rect: { x: 10, y: 20, width, height: width * 0.7 }, dpr, scene: ["a", LAYOUT, dpr] });
  return null;
}
const fitted = (on) => {
  const host = <FittedHost on={on} from={1043} to={848.05} dpr={2} />;
  return act(async () => root.render(strict ? <StrictMode>{host}</StrictMode> : host));
};

beforeEach(() => {
  vi.useFakeTimers();
  strict = false;
  renders = 0;
  root = createRoot(stubDocument());
  props = { on: true, width: 935.5, dpr: 2, item: "a", layout: LAYOUT };
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the stage's width", () => {
  it("is none while the lattice is off", async () => {
    await show({ on: false });
    expect(got).toEqual({ width: null, settled: undefined });
  });

  it("is the box's at once where the lattice turns on", async () => {
    await show({ on: false });
    await show({ on: true });
    expect(got).toEqual({ width: 1871, settled: true });
    // Off and on again: at once again, at the width the box has now.
    await show({ on: false, width: 600 });
    expect(got).toEqual({ width: null, settled: undefined });
    await show({ on: true });
    expect(got).toEqual({ width: 1200, settled: true });
  });

  it("is the fitted box's at once where the lattice turns on with a view fitted as it renders (crop to text), in StrictMode too", async () => {
    for (const mode of [false, true]) {
      strict = mode;
      await fitted(false);
      expect(got).toEqual({ width: null, settled: undefined });
      await fitted(true);
      expect(got, `strict ${mode}`).toEqual({ width: 1696, settled: true });
      await wait(1000);
      expect(got, `strict ${mode}`).toEqual({ width: 1696, settled: true });
    }
  });

  it("follows a zoom once it has been still RESIZE_SETTLE_MS, from its last change", async () => {
    expect(RESIZE_SETTLE_MS).toBe(150);
    await show();
    await show({ width: 1000 });
    expect(got).toEqual({ width: 1871, settled: false });
    await wait(100);
    await show({ width: 1100 });
    await wait(149);
    expect(got).toEqual({ width: 1871, settled: false });
    await wait(1);
    expect(got).toEqual({ width: 2200, settled: true });
    // A pan moves the box but not its width: nothing to settle.
    await show({ width: 1100 });
    expect(got).toEqual({ width: 2200, settled: true });
  });

  it("is the box's at once for another photo, another layout or another density", async () => {
    await show();
    await show({ width: 1000 });
    expect(got.settled).toBe(false);
    await show({ layout: { ...LAYOUT } });
    expect(got).toEqual({ width: 2000, settled: true });
    await show({ width: 700 });
    await show({ item: "b" });
    expect(got).toEqual({ width: 1400, settled: true });
    await show({ dpr: 1 });
    expect(got).toEqual({ width: 700, settled: true });
    // Nothing waiting after them.
    await wait(400);
    expect(got).toEqual({ width: 700, settled: true });
  });

  it("is not applied at once for a new array of the same photo, layout and density", async () => {
    await show();
    await show({ width: 1000 });
    await show({ width: 1000 }); // a render with a fresh scene array, its elements the same
    expect(got).toEqual({ width: 1871, settled: false });
    await wait(150);
    expect(got).toEqual({ width: 2000, settled: true });
  });

  // A change of the document that leaves the width (a drag): no state of its own, so no
  // render of the overlay again for it.
  it("renders once for a change of the layout that leaves the width as it was", async () => {
    await show();
    const before = renders;
    await show({ layout: { ...LAYOUT } });
    expect(renders - before).toBe(1);
    expect(got).toEqual({ width: 1871, settled: true });
  });

  it("settles once under StrictMode, and leaves no timer behind once unmounted", async () => {
    strict = true;
    await show();
    expect(got).toEqual({ width: 1871, settled: true });
    await show({ width: 1000 });
    await wait(150);
    expect(got).toEqual({ width: 2000, settled: true });
    await show({ width: 1200 });
    await act(async () => root.unmount());
    root = createRoot(stubDocument());
    const was = got;
    await wait(400);
    expect(vi.getTimerCount()).toBe(0);
    expect(got).toBe(was);
  });
});
