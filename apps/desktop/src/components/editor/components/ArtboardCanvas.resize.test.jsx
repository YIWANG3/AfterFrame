// The window made another size in a frame: the artboard with the editor's own hooks
// around it, the crop's remap into the new stage among them.

import { act, StrictMode, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const composed = vi.hoisted(() => []);
vi.mock("../render/composeArtboard", () => ({ composeArtboard: (ctx, options) => composed.push(options) }));
vi.mock("../state/useViewportWheel", () => ({ useViewportWheel: () => ({ flushCommit() {}, cancelCommit() {} }) }));

import { getBasePlacement, getContentDims, getImageRect, getNormalizedCrop, getOutputView, transformOutputView } from "../imageMath";
import { recorder } from "../render/testing/recordingContext";
import { BASE_STATE } from "../state/editorStateModel";
import { fitTransformFor } from "../state/editorView";
import { useCropTool } from "../state/useCropTool";
import { useEditorHistory } from "../state/useEditorHistory";
import { useEditorView } from "../state/useEditorView";
import { usePlainPreview } from "../state/usePlainPreview";
import ArtboardCanvas from "./ArtboardCanvas";

// Just enough of a document for react-dom to build a canvas in, and canvases that log
// what they are told.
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
let editor;
function Editor({ size, base }) {
  const history = useEditorHistory(useEditorView());
  const { editorState, editorStateRef, apply, record, mapHistory, layersRef, commitCurrent } = history;
  const placement = useMemo(() => getBasePlacement(size, base), [size, base]);
  const imageRect = getImageRect(editorState, base, placement);
  const crop = getNormalizedCrop(editorState, imageRect);
  const { cropPlaced } = useCropTool({
    open: true, previewSource: base, transformedPreview: base, viewportSize: size, placement, imageRect, viewportRef: { current: null },
    editorState, editorStateRef, pointFromClient: (x, y) => ({ x, y }), apply, record, commitCurrent, mapHistory, layersRef,
  });
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 });
  const fit = () => setView(fitTransformFor("artboard", editorStateRef.current, { transformedPreview: base, viewportSize: size, placement }));
  useEffect(fit, [size]); // eslint-disable-line react-hooks/exhaustive-deps
  const plain = usePlainPreview({ open: true, base, gradeCurrent: true, crop, freeAngle: 0 });
  editor = { apply, fit, placement };
  if (!editorState.cropRect) return null;
  const { rect, contentRect } = transformOutputView(getOutputView(editorState, base, crop, imageRect), view);
  return (
    <ArtboardCanvas
      rect={rect} contentRect={contentRect} contentDims={getContentDims(base, crop)} bg={{ color: "#fff" }} photoStyle={null}
      mockup={null} plain={plain} hold={!cropPlaced} ref={null}
    />
  );
}

let root;
let size;
let base;
let strict;
const show = (next) => {
  size = next;
  const stage = <Editor size={size} base={base} />;
  return act(async () => root.render(strict ? <StrictMode>{stage}</StrictMode> : stage));
};
const wait = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const cuts = () => r.log.filter(([, method, of]) => method === "drawImage" && of === "base");

beforeEach(() => {
  vi.useFakeTimers();
  composed.length = 0;
  root = createRoot(stubDocument());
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
    await show({ width: 1440, height: 900 });
    const whole = getImageRect(BASE_STATE, base, editor.placement);
    await act(async () => editor.apply({
      ...BASE_STATE, canvas: { ...BASE_STATE.canvas, pad: PAD },
      cropRect: { x: whole.x + x * whole.width, y: whole.y + y * whole.height, width: width * whole.width, height: height * whole.height },
    }));
    await act(async () => editor.fit());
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
