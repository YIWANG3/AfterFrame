// Where the grid is scrolled to as its photos change, over a stand-in for its pane, which scrolls
// no further than its photos go.
import { act, createElement, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildGalleryGridLayout, buildJustifiedGalleryLayout } from "./galleryLayout";
import { useGalleryZoom } from "./useGalleryZoom";

const HEIGHT = 820;
const photo = (id, width = 4, height = 3) => ({ asset_id: id, image_metadata: { width, height } });
const heightOf = (layout) => Math.ceil(layout.containerHeight ?? layout.totalHeight); // as the grid draws it

let root;
let pane;
function Host({ layout, items, place, selected }) {
  const containerRef = useRef(pane);
  const contentRef = useRef(null);
  const [scrollTop, setScrollTop] = useState(0);
  pane.scrollHeight = heightOf(layout);
  pane.onScroll = setScrollTop;
  useGalleryZoom({
    containerRef, contentRef, layout, items, place, thumbSize: 300, displayMode: "any", scrollTop, setScrollTop,
    headerHeight: 0, viewportHeight: HEIGHT, selectedAssetId: selected,
  });
  return null;
}
const show = (props) => act(async () => root.render(createElement(Host, props)));
const scrollTo = (top) => act(async () => { pane.scrollTop = top; pane.onScroll(pane.scrollTop); });
const topOf = (layout, id) => layout.positions.find((entry) => entry.item.asset_id === id).top;
const onScreen = (layout, id) => topOf(layout, id) - pane.scrollTop;

beforeEach(() => {
  const events = { addEventListener() {}, removeEventListener() {} };
  const document = { ...events, nodeType: 9 };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...events, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let top = 0;
  pane = {
    ...events, clientHeight: HEIGHT, scrollHeight: 0,
    // In whole pixels, rounded down, as on a screen that isn't a Retina one.
    get scrollTop() { top = Math.floor(Math.max(0, Math.min(top, this.scrollHeight - HEIGHT))); return top; },
    set scrollTop(to) { top = to; },
  };
  root = createRoot({ ...events, nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: document });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

describe("photos that come in ahead", () => {
  const place = { id: 1, answer: 0 };
  // Four wide ones and two tall ones, over and over.
  const items = Array.from({ length: 600 }, (_, i) => (i % 6 < 4 ? photo(`p${i}`) : photo(`p${i}`, 3, 4)));
  const more = [photo("new"), ...items];

  it("leave the selected one at its height at the end of a grid that they make shorter", async () => {
    const [before, after] = [items, more].map((list) => buildJustifiedGalleryLayout(list, 850, 300));
    expect(heightOf(after)).toBeLessThan(heightOf(before));
    await show({ layout: before, items, place, selected: "p594" });
    await scrollTo(Infinity);
    const was = onScreen(before, "p594");
    await show({ layout: after, items: more, place, selected: "p594" });
    expect(Math.abs(onScreen(after, "p594") - was)).toBeLessThanOrEqual(1);
  });

  it("leave a grid at its end that was there with the last one selected, to the pixel", async () => {
    // A width that gives the rows a height between two pixels.
    let [list, layout] = [items, buildGalleryGridLayout(items, 850, 160)];
    await show({ layout, items: list, place, selected: "p599" });
    await scrollTo(Infinity);
    for (let i = 0; i < 12; i += 1) {
      list = [photo(`n${i}`), ...list];
      layout = buildGalleryGridLayout(list, 850, 160);
      await show({ layout, items: list, place, selected: "p599" });
      expect(pane.scrollTop).toBe(heightOf(layout) - HEIGHT);
    }
  });

  it("leave a grid at its top there, unless the search put the selected one further on than the screen", async () => {
    const before = buildGalleryGridLayout(items, 850, 200);
    await show({ layout: before, items, place, selected: "p3" });
    const near = buildGalleryGridLayout(more, 850, 200);
    await show({ layout: near, items: more, place: { id: 1, answer: 1 }, selected: "p3" });
    expect(pane.scrollTop).toBe(0);
    const was = onScreen(near, "p3");
    const others = more.filter((item) => item.asset_id !== "p3");
    const list = [...others.slice(0, 260), photo("p3"), ...others.slice(260)];
    const far = buildGalleryGridLayout(list, 850, 200);
    await show({ layout: far, items: list, place: { id: 1, answer: 2 }, selected: "p3" });
    expect(Math.abs(onScreen(far, "p3") - was)).toBeLessThanOrEqual(1);
  });

  it.each([
    ["stay below the top", 0, place, 0],
    ["move no other place", 3000, { id: 2, answer: 0 }, 3000],
    ["move nothing while the box narrows the grid", 3000, null, 3000],
  ])("%s", async (_, top, next, expected) => {
    const [before, after] = [items, more].map((list) => buildGalleryGridLayout(list, 850, 200));
    const selected = before.positions.filter((entry, i) => entry.top >= top && before.positions[i + 1]?.top > entry.top)[0].item.asset_id;
    await show({ layout: before, items, place, selected });
    await scrollTo(top);
    await show({ layout: after, items: more, place: next, selected });
    expect(pane.scrollTop).toBe(expected);
  });
});
