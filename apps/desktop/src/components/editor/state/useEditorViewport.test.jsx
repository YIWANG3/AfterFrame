// Where the crop and the photo are on the stage, for each tool, and what of it is made
// anew when.

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getBasePlacement, layersInsetFor } from "../imageMath";
import { laidOut } from "../render/testing/legacyCuts";
import { BASE_STATE } from "./editorStateModel";
import { placeEdit } from "./editorView";
import { useEditorViewport } from "./useEditorViewport";

const SIZE = { width: 1440, height: 860 };
const PREVIEW = { width: 2200, height: 1467 };
const STATE = { ...BASE_STATE, crop: { cx: 0.4, cy: 0.5, w: 0.3, h: 0.6 } };
const PAD = { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 };

let root, result, measure, corner;
beforeEach(() => {
  corner = { left: 0, top: 0 };
  const on = { addEventListener: () => {}, removeEventListener: () => {}, appendChild: () => {}, removeChild: () => {}, insertBefore: () => {} };
  const node = { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", style: {}, getBoundingClientRect: () => corner };
  const document = { ...on, nodeType: 9, createElement: () => ({ ...node, ownerDocument: document, setAttribute: () => {} }) };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class {
    constructor(run) { measure = (size) => act(() => run([{ contentRect: size }])); }
    observe() {}
    disconnect() {}
  });
  root = createRoot({ ...node, ownerDocument: document });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

function Viewport(props) {
  result = useEditorViewport(props);
  return <div ref={result.viewportRef} />;
}
const show = (props = {}) => act(() => root.render(
  <Viewport open transformedPreview={PREVIEW} editorState={STATE} kind="workspace" cropZoom={1} {...props} />,
));

it("has nothing before the stage is measured, nor without a photo", () => {
  show();
  const nothing = { placement: null, cropRect: null, imageRect: null, outputView: null, normalizedCrop: null };
  expect(result).toMatchObject(nothing);
  measure(SIZE);
  expect(result.normalizedCrop).toEqual({ x: 0.25, y: expect.closeTo(0.2, 12), width: 0.3, height: 0.6 });
  show({ transformedPreview: null });
  expect(result).toMatchObject(nothing);
});

it("is at the crop tool's zoom in the tools that show the whole photo, and at 1 in the others", () => {
  show();
  measure(SIZE);
  const placement = getBasePlacement(SIZE, PREVIEW);
  for (const [kind, zoom] of [["workspace", 2.2], ["browse", 2.2], ["split", 2.2], ["artboard", 1]]) {
    show({ kind, cropZoom: 2.2 });
    expect(result).toMatchObject(placeEdit(STATE, zoom, PREVIEW, placement));
  }
  // So the output is the very same at any zoom of it.
  const { outputView } = result;
  show({ kind: "artboard", cropZoom: 7 });
  expect(result.outputView).toBe(outputView);
});

it("has where the stage's corner is on the page, the same one until it moves", () => {
  show();
  corner = { left: 0.5, top: 56 };
  measure(SIZE);
  const { viewportCorner } = result;
  expect(viewportCorner).toEqual({ left: 0.5, top: 56 });
  corner = { ...corner };
  measure({ width: 1000, height: 600 });
  expect(result.viewportCorner).toBe(viewportCorner);
});

it("another window moves it on the stage, and none of the crop", () => {
  show();
  measure(SIZE);
  const { normalizedCrop, imageRect } = result;
  measure({ width: 1000, height: 600 });
  expect(result.imageRect.width).toBeLessThan(imageRect.width);
  expect(result.normalizedCrop).toBe(normalizedCrop);
});

it("the layers panel opened moves it on the stage as a narrower window would, and none of the crop", () => {
  show();
  measure(SIZE);
  expect(result.viewportSize).toEqual({ ...SIZE, left: 0 });
  const { normalizedCrop, placement } = result;
  expect(placement).toEqual(getBasePlacement(SIZE, PREVIEW));
  show({ inset: 264 });
  expect(result.viewportSize).toEqual({ ...SIZE, left: 264 });
  expect(result.placement).toEqual(getBasePlacement({ ...SIZE, left: 264 }, PREVIEW));
  expect(result.placement.centerX - placement.centerX).toBeCloseTo(132, 9);
  expect(result.placement.fitScale).toBeLessThan(placement.fitScale);
  expect(result).toMatchObject(placeEdit(STATE, 1, PREVIEW, result.placement));
  expect(result.normalizedCrop).toBe(normalizedCrop);
  // Closed again: as it was.
  show({ inset: 0 });
  expect(result.placement).toEqual(placement);
});

it("what the panel takes may be of the size measured: it is asked again for another", () => {
  const asked = [];
  const inset = (size) => {
    asked.push(size);
    return layersInsetFor(size, { open: true });
  };
  show({ inset });
  expect(result.viewportSize).toEqual({ width: 0, height: 0, left: 264 });
  measure(SIZE);
  expect(result.viewportSize).toEqual({ ...SIZE, left: 264 });
  measure({ width: 864, height: 576 });
  expect(result.viewportSize).toEqual({ width: 864, height: 576, left: 0 });
  expect(result.placement).toEqual(getBasePlacement({ width: 864, height: 576, left: 0 }, PREVIEW));
  expect(asked.at(-1)).toEqual({ width: 864, height: 576 });
});

it("another margin, ratio, angle or crop moves what is shown of it", () => {
  show({ kind: "artboard" });
  measure(SIZE);
  const placement = getBasePlacement(SIZE, PREVIEW);
  let state = STATE;
  for (const patch of [
    { canvas: { ...STATE.canvas, pad: PAD } }, { canvas: { ...STATE.canvas, aspect: "9:16" } },
    // At an angle a long box may be longer than the photo is wide, upright it is not.
    { crop: { cx: 0.5, cy: 0.5, w: 1.1, h: 0.1 } }, { freeAngle: 30 }, { crop: STATE.crop },
  ]) {
    const before = placeEdit(laidOut(state, PREVIEW), 1, PREVIEW, placement);
    state = { ...state, ...patch };
    const laid = laidOut(state, PREVIEW);
    show({ kind: "artboard", editorState: state, pad: laid.pad });
    const { cropRect, imageRect, outputView } = result;
    expect({ cropRect, imageRect, outputView }).toEqual(placeEdit(laid, 1, PREVIEW, placement));
    expect(outputView).not.toEqual(before.outputView);
  }
});

it("has the output in the margins it is given, as laid out, whatever the state's are", () => {
  const ratio = { ...STATE, canvas: { ...STATE.canvas, aspect: "9:16" } };
  show({ kind: "artboard", editorState: ratio });
  measure(SIZE);
  show({ kind: "artboard", editorState: ratio, pad: PAD });
  const { cropRect, outputView } = result;
  const short = Math.min(cropRect.width, cropRect.height);
  expect(outputView.rect).toEqual({
    x: cropRect.x - 0.1 * short, y: cropRect.y - 0.1 * short, width: cropRect.width + 0.2 * short, height: cropRect.height + 0.2 * short,
  });
  // Another background, in the same margins: the very same.
  show({ kind: "artboard", editorState: { ...ratio, canvas: { ...ratio.canvas, bg: { color: "#123456" } } }, pad: PAD });
  expect(result.outputView).toBe(outputView);
  show({ kind: "artboard", editorState: ratio, pad: null });
  expect(result.outputView.rect).toEqual(result.cropRect);
});

describe("the crop's fractions are the same ones", () => {
  it("for another margin, LUT or turn with the same crop; and others for another crop or angle", () => {
    show();
    measure(SIZE);
    const { normalizedCrop } = result;
    const copy = { ...STATE, crop: { ...STATE.crop } };
    for (const patch of [{ canvas: { ...STATE.canvas, pad: PAD } }, { lut: { id: "a", strength: 1 } }, { flipX: true }]) {
      show({ editorState: { ...copy, ...patch } });
      expect(result.normalizedCrop).toBe(normalizedCrop);
    }
    show({ editorState: { ...copy, freeAngle: 2 } });
    expect(result.normalizedCrop).not.toBe(normalizedCrop);
    show({ editorState: { ...copy, crop: { ...copy.crop, cx: 0.41 } } });
    expect(result.normalizedCrop.x).toBeCloseTo(0.26, 12);
  });
});
