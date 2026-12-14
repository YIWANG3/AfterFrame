// A sticker's outline on the stage, on React itself: when it is drawn, at what size, and
// where it goes about the sticker.

import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { outlineBacking } from "../render/stickerOutline";
import { recorder } from "../render/testing/recordingContext";
import StickerOutlineCanvas, { SETTLE_MS, outlineFrames } from "./StickerOutlineCanvas";

// Just enough of a document for react-dom to build canvases in, which log what they are told.
let r;
class FakeNode {
  constructor(tag, document) {
    Object.assign(this, { nodeType: 1, nodeName: tag, tagName: tag, ownerDocument: document, style: {} });
    this.namespaceURI = "http://www.w3.org/1999/xhtml";
  }
}
const inert = Object.fromEntries(
  ["addEventListener", "removeEventListener", "appendChild", "insertBefore", "removeChild", "setAttribute", "removeAttribute"].map((name) => [name, () => {}]),
);
let frames; // what asked for the next animation frame
let canvases; // made, in order: c0, c1, …
let root;
beforeEach(() => {
  r = recorder();
  frames = [];
  canvases = [];
  const document = { nodeType: 9, ...inert };
  const canvas = () => {
    const made = Object.assign(r.document.createElement("canvas"), new FakeNode("CANVAS", document), inert);
    canvases.push(made);
    return made;
  };
  document.createElement = (tag) => (tag === "canvas" ? canvas() : Object.assign(new FakeNode(tag.toUpperCase(), document), inert));
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { document, devicePixelRatio: 2, HTMLIFrameElement: class {}, ...inert });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("requestAnimationFrame", (run) => frames.push(run));
  root = createRoot(Object.assign(new FakeNode("DIV", document), inert));
});
afterEach(() => {
  act(() => root.unmount());
  while (frames.length) frames.shift()();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const PICTURE = () => r.picture("sticker", 600, 600);
const show = (stickers, strict = false) => act(() => {
  const all = stickers.map((props, i) => <StickerOutlineCanvas key={i} color="#ffffff" outlineWidth={64} {...props} />);
  root.render(strict ? <StrictMode>{all}</StrictMode> : all);
});
const nextFrame = () => act(() => frames.shift()());
const wait = (ms) => act(() => { vi.advanceTimersByTime(ms); });
// The draws so far, of each canvas: the sizes it was made.
const draws = () => r.log.filter(([, method]) => method === "fillRect").map(([on]) => on.replace(".ctx", ""));
const canvasOf = (name) => r.log.findLast(([on, key]) => on === name && key === "width")?.[2];

describe("when an outline is drawn", () => {
  it("is as the sticker is shown, at the screen's pixels, before it is seen", () => {
    const picture = PICTURE();
    show([{ picture, width: 120, height: 120 }]);
    expect(draws()).toEqual(["c0"]);
    const made = outlineBacking({ width: 120, height: 120, outlineWidth: 64, pictureWidth: 600, dpr: 2 });
    expect(canvasOf("c0")).toBe(made.W);
    expect(r.log.filter(([on, method]) => on === "c0.ctx" && method === "drawImage")).toHaveLength(24);
  });

  it("is not again when nothing it shows has changed, as when the sticker is moved", () => {
    const picture = PICTURE();
    show([{ picture, width: 120, height: 120 }]);
    show([{ picture, width: 120, height: 120 }]);
    expect(draws()).toEqual(["c0"]);
  });

  it("is again at once for another width of outline, colour or picture", () => {
    const picture = PICTURE();
    show([{ picture, width: 120, height: 120 }]);
    show([{ picture, width: 120, height: 120, outlineWidth: 32 }]);
    show([{ picture, width: 120, height: 120, outlineWidth: 32, color: "#000000" }]);
    show([{ picture: r.picture("other", 300, 300), width: 120, height: 120, outlineWidth: 32, color: "#000000" }]);
    expect(draws()).toEqual(["c0", "c0", "c0", "c0"]);
  });

  it("goes through in StrictMode", () => {
    show([{ picture: PICTURE(), width: 120, height: 120 }], true);
    expect(draws().length).toBeGreaterThan(0);
    expect(new Set(draws())).toEqual(new Set(["c0"]));
    expect(frames).toEqual([]);
  });
});

describe("made larger or smaller", () => {
  it("a little, it is stretched, and drawn again once the size is still", () => {
    const picture = PICTURE();
    show([{ picture, width: 120, height: 120 }]);
    const before = canvasOf("c0");
    show([{ picture, width: 130, height: 130 }]);
    wait(SETTLE_MS - 10);
    show([{ picture, width: 140, height: 140 }]);
    wait(SETTLE_MS - 10);
    expect([draws(), frames.length]).toEqual([["c0"], 0]);
    expect(canvasOf("c0")).toBe(before);
    wait(10);
    expect([draws(), frames.length]).toEqual([["c0"], 1]);
    nextFrame();
    expect(draws()).toEqual(["c0", "c0"]);
    expect(canvasOf("c0")).toBe(outlineBacking({ width: 140, height: 140, outlineWidth: 64, pictureWidth: 600, dpr: 2 }).W);
    expect(frames).toEqual([]);
  });

  it("a little, several at once, they are drawn again one a frame once still", () => {
    const pictures = [PICTURE(), PICTURE(), PICTURE()];
    show(pictures.map((picture) => ({ picture, width: 120, height: 120 })));
    show(pictures.map((picture) => ({ picture, width: 130, height: 130 })));
    wait(SETTLE_MS);
    expect(draws()).toEqual(["c0", "c1", "c2"]);
    nextFrame();
    expect(draws()).toEqual(["c0", "c1", "c2", "c0"]);
    nextFrame();
    nextFrame();
    expect(draws()).toEqual(["c0", "c1", "c2", "c0", "c1", "c2"]);
    expect(frames).toEqual([]);
  });

  // 3000 px at a DPR of 2 is past artboardBacking's 4096 px: the canvas is as large at
  // 3100, its pixels the same, and only stretched.
  it("past the cap of its pixels, it is placed again and not drawn", () => {
    const picture = PICTURE();
    show([{ picture, width: 3000, height: 3000 }]);
    const capped = outlineBacking({ width: 3000, height: 3000, outlineWidth: 64, pictureWidth: 600, dpr: 2 });
    expect(capped.scale).toBeLessThan(2);
    expect(outlineBacking({ width: 3100, height: 3100, outlineWidth: 64, pictureWidth: 600, dpr: 2 }).W).toBe(capped.W);
    show([{ picture, width: 3100, height: 3100 }]);
    wait(SETTLE_MS);
    while (frames.length) nextFrame();
    expect(draws()).toEqual(["c0"]);
    // Stretched about the sticker as it is now: the picture's box is 3100 CSS px.
    expect(parseFloat(canvases[0].style.width)).toBeCloseTo(capped.W * (3100 / capped.box.width), 3);
  });

  it("much, it waits for the size to be still all the same, then is drawn one sticker a frame", () => {
    const pictures = [PICTURE(), PICTURE(), PICTURE()];
    show(pictures.map((picture) => ({ picture, width: 120, height: 120 })));
    expect(draws()).toEqual(["c0", "c1", "c2"]);
    show(pictures.map((picture) => ({ picture, width: 600, height: 600 })));
    wait(SETTLE_MS - 1);
    expect([draws().length, frames.length]).toEqual([3, 0]);
    wait(1);
    expect(frames).toHaveLength(1);
    nextFrame();
    nextFrame();
    expect(draws()).toEqual(["c0", "c1", "c2", "c0", "c1"]);
    nextFrame();
    expect(draws()).toEqual(["c0", "c1", "c2", "c0", "c1", "c2"]);
    expect([frames, outlineFrames.size]).toEqual([[], 0]);
    expect(canvasOf("c2")).toBe(outlineBacking({ width: 600, height: 600, outlineWidth: 64, pictureWidth: 600, dpr: 2 }).W);
  });

  // The picture is the sticker's box, and the canvas reaches past it by the outline's room,
  // in proportion: drawn for 120 px, it is 2 × its pixels at 120, and 2.5 × at 150.
  it("is stretched about the sticker, the picture on its box", () => {
    const picture = PICTURE();
    show([{ picture, width: 120, height: 120 }]);
    const { W, pad } = outlineBacking({ width: 120, height: 120, outlineWidth: 64, pictureWidth: 600, dpr: 2 });
    const placed = (k) => ({ left: `${-pad * k}px`, top: `${-pad * k}px`, width: `${W * k}px`, height: `${W * k}px` });
    expect(canvases[0].style).toMatchObject({ position: "absolute", pointerEvents: "none", ...placed(1 / 2) });
    show([{ picture, width: 150, height: 150 }]);
    expect(canvases[0].style).toMatchObject(placed(150 / 120 / 2));
  });

  it("taken away before its frame, is not drawn", () => {
    const picture = PICTURE();
    show([{ picture, width: 120, height: 120 }]);
    show([{ picture, width: 300, height: 300 }]);
    wait(SETTLE_MS);
    expect(outlineFrames.size).toBe(1);
    show([]);
    expect(outlineFrames.size).toBe(0);
    while (frames.length) nextFrame();
    wait(SETTLE_MS);
    expect(draws()).toEqual(["c0"]);
  });
});
