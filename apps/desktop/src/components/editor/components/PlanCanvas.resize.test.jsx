// The window made another size in a frame: the artboard as the editor places it.

import { act, StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const composed = vi.hoisted(() => []);
vi.mock("../render/composeArtboard", () => ({ composeArtboard: (ctx, options) => composed.push(options) }));

import { transformOutputView } from "../imageMath";
import { plainCutOf } from "../render/plainLayer";
import { recorder } from "../render/testing/recordingContext";
import { BASE_STATE } from "../state/editorStateModel";
import { fitTransformFor } from "../state/editorView";
import { useArtboardFit } from "../state/useArtboardFit";
import { useEditorViewport } from "../state/useEditorViewport";
import { framedViewOf } from "../state/usePlanView";
import { useStageDraft } from "../state/useStageDraft";
import PlanCanvas from "./PlanCanvas";

// Just enough of a document for react-dom to build a canvas in, and canvases that log
// what they are told.
let r;
class FakeNode {
  constructor(tag, document) {
    Object.assign(this, { nodeType: 1, nodeName: tag, tagName: tag, ownerDocument: document, style: {} });
    this.namespaceURI = "http://www.w3.org/1999/xhtml";
  }
  getBoundingClientRect() { return { left: 0, top: 0 }; }
}
const inert = Object.fromEntries(
  ["addEventListener", "removeEventListener", "appendChild", "insertBefore", "removeChild", "setAttribute", "removeAttribute"].map((name) => [name, () => {}]),
);
function stubDocument() {
  r = recorder();
  const document = { nodeType: 9, ...inert };
  document.createElement = (tag) => (tag === "canvas"
    ? Object.assign(r.document.createElement("canvas"), new FakeNode("CANVAS", document), inert)
    : Object.assign(new FakeNode(tag.toUpperCase(), document), inert));
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { document, devicePixelRatio: 2, HTMLIFrameElement: class {}, ...inert });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return Object.assign(new FakeNode("DIV", document), inert);
}

const PAD = { top: 0.055, right: 0.055, bottom: 0.15, left: 0.055 };
// The view plan of the artboard the output view shows: its shape and where the photo is on
// it, at 2400 px across, as the layout has them (not by the window: the same at any size).
function planOf({ rect, contentRect }) {
  const k = 2400 / rect.width;
  const near = (v) => Math.round(v * 1e3) / 1e3;
  return {
    size: { w: 2400, h: near(rect.height * k) },
    fill: { drawn: true, bg: { color: "#fff" } },
    ops: [{ op: "image", style: null, place: { x: near((contentRect.x - rect.x) * k), y: near((contentRect.y - rect.y) * k), w: near(contentRect.width * k), h: near(contentRect.height * k) } }],
  };
}
let resized; // the stage's ResizeObserver
function Editor({ size, base, state }) {
  const { viewportRef, viewportSize, placement, normalizedCrop: crop, outputView } = useEditorViewport({
    open: true, transformedPreview: base, editorState: state, kind: "artboard", cropZoom: 1, pad: PAD,
  });
  useEffect(() => resized([{ contentRect: size }]), [size]);
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 });
  useArtboardFit({
    kind: "artboard", picture: { sid: "s1", preview: base }, rect: null, viewportSize, turned: false,
    fit: () => setView(fitTransformFor("artboard", { ...state, pad: PAD }, { transformedPreview: base, viewportSize, placement })),
  });
  const s1 = { w: 6000, h: 4000 };
  const edit = { quarterTurns: 0, flipX: false, flipY: false, freeAngle: 0, normalizedCrop: crop };
  const plain = useStageDraft({
    open: true, gradeCurrent: true, pictures: { preview: base, transformedPreview: base, s1 }, edit,
  });
  const shown = outputView && transformOutputView(outputView, view);
  const planView = outputView && framedViewOf(planOf(outputView), { draft: plain, contentDims: plainCutOf(edit, { s1, base }) });
  return (
    <div ref={viewportRef}>
      {shown && (
        <PlanCanvas mode="artboard" rect={shown.rect} contentRect={shown.contentRect} view={planView} ref={null} />
      )}
    </div>
  );
}

let root;
let size;
let base;
let state;
let strict;
const show = (next) => {
  size = next;
  const stage = <Editor size={size} base={base} state={state} />;
  return act(async () => root.render(strict ? <StrictMode>{stage}</StrictMode> : stage));
};
const wait = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const cuts = () => r.log.filter(([, method, of]) => method === "drawImage" && of === "base");

beforeEach(() => {
  vi.useFakeTimers();
  composed.length = 0;
  root = createRoot(stubDocument());
  vi.stubGlobal("ResizeObserver", class {
    constructor(run) { resized = run; }
    observe() {}
    disconnect() {}
  });
  base = r.picture("base", 2200, 1467);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe.each([["plain", false], ["StrictMode", true]])("a window dragged larger or smaller (%s)", (_, isStrict) => {
  it.each([
    ["the whole photo, larger", [0, 0, 1, 1], 6],
    ["the whole photo, smaller", [0, 0, 1, 1], -6],
    ["a part of it, larger", [0.2, 0.2, 0.6, 0.6], 6],
    ["a part of it, smaller", [0.2, 0.2, 0.6, 0.6], -6],
  ])("draws the artboard once, at its new size, when it is still: %s", async (name, [x, y, width, height], by) => {
    strict = isStrict;
    state = {
      ...BASE_STATE, canvas: { ...BASE_STATE.canvas, pad: PAD },
      crop: { cx: x + width / 2, cy: y + height / 2, w: width, h: height },
    };
    await show({ width: 1440, height: 900 });
    await wait(1000);
    const [drawings, cutsMade] = [composed.length, cuts().length];
    expect(drawings).toBeGreaterThan(0);
    const before = composed.at(-1);
    for (let step = 0; step < 10; step++) {
      await show({ width: size.width + by, height: size.height + by });
      await wait(16);
    }
    expect(composed).toHaveLength(drawings);
    await wait(1000);
    expect(composed).toHaveLength(drawings + 1);
    expect(Math.sign(composed.at(-1).W - before.W)).toBe(Math.sign(by));
    // Of the same cut: none was made of another part of the photo on the way.
    expect(cuts()).toHaveLength(cutsMade);
    expect(composed.at(-1).photo).toBe(before.photo);
  });
});
