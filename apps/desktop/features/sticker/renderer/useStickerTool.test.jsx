import { StrictMode, act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  affine, geometryFromLegacy, makeFrames, mirrorGeometry, turnGeometry,
} from "../../../shared/editGeometry.mjs";
import { selectionFromDrag } from "./selection";
import { useStickerTool } from "./useStickerTool";

const render = vi.hoisted(() => ({ photoRegionPng: null }));
vi.mock("../../../src/components/editor/render/renderPhotoRegion", () => ({
  photoRegionPng: (...args) => render.photoRegionPng(...args),
}));

// Just enough of a document for a component that draws nothing.
function stubDocument() {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = { ...on, nodeType: 9 };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}

// A decoded photo and its preview.
const decoded = (name, width = 4400, height = 2934) => ({ name, naturalWidth: width, naturalHeight: height });
const PREVIEW = { width: 2200, height: 1467 };
const geometry = (patch = {}) => geometryFromLegacy({ normalizedCrop: { x: 0.1, y: 0.2, width: 0.7, height: 0.6 }, ...patch });

const PHOTO = decoded("cat");
const CAT = { itemKey: 7, source: PHOTO, previewSource: PREVIEW, geometry: geometry({ freeAngle: 2.5 }) };
const REGION = { cx: 0.4, cy: 0.5, w: 0.3, h: 0.2 };
const DRAG = { start: [400, 300], current: [900, 700] };

let root;
let tool; // what the hook returned last, on screen
let drawn; // what it returned on each render that got to the screen
let strict;
function Host(props) {
  const returned = useStickerTool(props);
  return <Screen tool={returned} />;
}
// Rendered only with what Host settled on.
function Screen({ tool: settled }) {
  tool = settled;
  drawn.push({ region: settled.region, drag: settled.drag, picture: settled.picture });
  return null;
}
const show = (props) => act(async () => root.render(strict ? <StrictMode><Host {...props} /></StrictMode> : <Host {...props} />));
const select = (region = REGION) => act(async () => tool.commit(region));

beforeEach(() => {
  const container = stubDocument();
  drawn = [];
  strict = false;
  render.photoRegionPng = vi.fn(async () => ({ pngBytes: new ArrayBuffer(4), width: 10, height: 10 }));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

describe("a selection lasts as long as the picture it is on", () => {
  const ends = {
    "a turn": { geometry: turnGeometry(CAT.geometry, 1) },
    "a turn the other way": { geometry: turnGeometry(CAT.geometry, -1) },
    "a mirror": { geometry: mirrorGeometry(CAT.geometry, "h") },
    "a mirror top to bottom": { geometry: mirrorGeometry(CAT.geometry, "v") },
    "another angle": { geometry: { ...CAT.geometry, angle: 2.6 } },
    "the photo loading again": { source: null, previewSource: null },
    "a RAW's other render": { source: decoded("cat, neutral") },
    "another photo": { itemKey: 8, source: decoded("dog") },
    "another photo, before its picture is there": { itemKey: 8 },
    "the editor closed": { itemKey: null },
  };
  for (const [what, change] of Object.entries(ends)) {
    it(`ends with ${what}, and with it the drag`, async () => {
      await show(CAT);
      await select();
      await act(async () => tool.setDrag(DRAG));
      expect(tool).toMatchObject({ region: REGION, drag: DRAG });
      const { picture } = tool;
      drawn = [];
      await show({ ...CAT, ...change });
      expect(tool).toMatchObject({ region: null, drag: null });
      // Not for one frame on the new picture, nor what was found in the old one.
      expect(drawn.every((on) => on.region === null && on.drag === null && on.picture !== picture)).toBe(true);
    });
  }

  it("stays through another crop box, however little another, and another ratio", async () => {
    await show(CAT);
    const { picture } = tool;
    await select();
    for (let i = 0; i < 12; i += 1) {
      const k = 1 - i * 1e-3;
      const box = { cx: 0.45 + i * 1e-4, cy: 0.5, w: 0.7 * k, h: 0.6 * k };
      await show({ ...CAT, geometry: { ...CAT.geometry, crop: box } });
      expect(tool.region).toEqual(REGION);
    }
    await show({ ...CAT, geometry: { ...CAT.geometry, aspect: "3:2", crop: { cx: 0.5, cy: 0.5, w: 0.3, h: 0.2 } } });
    expect(tool.region).toEqual(REGION);
    // The same geometry again as a new object, and the same photo's preview made again.
    await show({ ...CAT, geometry: geometry({ freeAngle: 2.5 }), previewSource: { ...PREVIEW } });
    expect(tool.region).toEqual(REGION);
    expect(tool.picture).toBe(picture);
  });

  it("does not come back when the turn is undone", async () => {
    await show(CAT);
    await select();
    await show({ ...CAT, geometry: turnGeometry(CAT.geometry, 1) });
    await show(CAT);
    expect(tool.region).toBeNull();
    expect(new Set(drawn.map(({ picture }) => picture)).size).toBe(3); // each another picture
  });

  it("is told apart by the picture for a photo the catalog does not know (no asset id)", async () => {
    const unknown = { ...CAT, itemKey: null };
    await show(unknown);
    await select();
    expect(tool.region).toEqual(REGION);
    await show({ ...unknown, source: null });
    await show({ ...unknown, source: decoded("cat") }); // reopened: decoded again
    expect(tool.region).toBeNull();
  });

  it("can be made again after it ended", async () => {
    await show(CAT);
    await select();
    const next = { ...CAT, geometry: turnGeometry(CAT.geometry, 1) };
    await show(next);
    await select({ cx: 0.2, cy: 0.2, w: 0.1, h: 0.1 });
    expect(tool.region).toEqual({ cx: 0.2, cy: 0.2, w: 0.1, h: 0.1 });
    await show(next);
    expect(tool.region).toEqual({ cx: 0.2, cy: 0.2, w: 0.1, h: 0.1 });
  });

  it("lasts no less in StrictMode, and ends no later", async () => {
    strict = true;
    await show(CAT);
    await select();
    await show({ ...CAT, geometry: { ...CAT.geometry, crop: { cx: 0.5, cy: 0.5, w: 0.3, h: 0.3 } } });
    expect(tool.region).toEqual(REGION);
    drawn = [];
    await show({ ...CAT, geometry: mirrorGeometry(CAT.geometry, "h") });
    expect(drawn.every(({ region }) => region === null)).toBe(true);
    await select();
    await show({ ...CAT, geometry: mirrorGeometry(CAT.geometry, "h") });
    expect(tool.region).toEqual(REGION);
  });
});

describe("making one", () => {
  it("ends the drag; a click clears, and so does Clear", async () => {
    await show(CAT);
    await act(async () => tool.setDrag(DRAG));
    expect(tool).toMatchObject({ region: null, drag: DRAG });
    await select();
    expect(tool).toMatchObject({ region: REGION, drag: null });
    for (const click of [{ cx: 0.5, cy: 0.5, w: 0, h: 0 }, { ...REGION, w: 0.02 }, { ...REGION, h: 0.01 }, null]) {
      await select();
      await act(async () => tool.commit(click));
      expect(tool.region).toBeNull();
    }
    await select({ ...REGION, w: 0.021, h: 0.021 });
    expect(tool.region).toMatchObject({ w: 0.021 });
    await act(async () => tool.clear());
    expect(tool.region).toBeNull();
  });

  it("is in the preview's spaces: what the overlay draws with", async () => {
    await show(CAT);
    expect(tool.frames).toBe(makeFrames(CAT.geometry, { s1: { w: 2200, h: 1467 } }));
    await select(selectionFromDrag(tool.frames, DRAG));
    const [cx, cy] = affine.apply(tool.frames.M("W", "S2n"), [650, 500]);
    expect(tool.region).toEqual({ cx, cy, w: 500 / 2200, h: 400 / 1467 });
  });
});

describe("what detection is given", () => {
  it("is drawn from the photo at its own size, with the geometry and the selection as they are", async () => {
    await show(CAT);
    await tool.renderInput();
    expect(render.photoRegionPng).toHaveBeenLastCalledWith(PHOTO, { geometry: CAT.geometry, region: null });
    await select();
    const cropped = { ...CAT, geometry: { ...CAT.geometry, crop: { cx: 0.5, cy: 0.5, w: 0.3, h: 0.3 } } };
    await show(cropped);
    // With what it is of: where what is found in it is on the photo goes by that.
    await expect(tool.renderInput()).resolves.toMatchObject({ width: 10, height: 10, source: PHOTO, geometry: cropped.geometry });
    expect(render.photoRegionPng).toHaveBeenLastCalledWith(PHOTO, { geometry: cropped.geometry, region: REGION });
  });

  it("is there once the photo is", async () => {
    await show({ itemKey: 7 });
    expect(tool).toMatchObject({ ready: false, cropped: false, frames: null, region: null });
    await show({ ...CAT, source: null, previewSource: null });
    expect(tool).toMatchObject({ ready: false, frames: null });
    // Decoded, and how it is held not known yet.
    await show({ ...CAT, geometry: null });
    expect(tool).toMatchObject({ ready: false, cropped: false, frames: null, region: null });
    await show(CAT);
    expect(tool.ready).toBe(true);
  });

  it("is the cropped photo, when it is", async () => {
    await show(CAT);
    expect(tool.cropped).toBe(true);
    await show({ ...CAT, geometry: geometry({ normalizedCrop: null }) });
    expect(tool.cropped).toBe(false);
  });
});
