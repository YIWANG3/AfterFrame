// What the test backdoor says is on screen: the photo through its window, with the
// sharp raster over it or without, or the artboard, in a frame; and where the crop is.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { geometryFromLegacy, makeFrames } from "../../../shared/editGeometry.mjs";
import { buildEditorTestApi } from "./editorTestApi";
import { getBasePlacement } from "./imageMath";
import { roiRectInS2n } from "./render/roiRaster";
import { editOf, screenCrop } from "./state/cropGestures";
import { BASE_STATE } from "./state/editorStateModel";

// A canvas on the page that says which of its pixels is read: [its name, x, y].
let reads;
function canvasOf(name, width, height, style = {}) {
  return {
    name, width, height, isConnected: true,
    style: { display: "block", visibility: "visible", ...style },
    getBoundingClientRect: () => ({ width: 100, height: 100 }),
  };
}
beforeEach(() => {
  reads = [];
  vi.stubGlobal("getComputedStyle", ({ style }) => style);
  vi.stubGlobal("document", {
    createElement: () => ({
      getContext: () => ({
        drawImage: ({ name }, x, y, w, h) => {
          expect([w, h]).toEqual([1, 1]);
          reads.push([name, x, y]);
        },
        getImageData: () => ({ data: [1, 2, 3, 255] }),
      }),
    }),
  });
});
afterEach(() => vi.unstubAllGlobals());

const CROP = { x: 0.25, y: 0.5, width: 0.5, height: 0.25 };
const frames = (geometry = {}) => makeFrames(geometryFromLegacy({ normalizedCrop: CROP, ...geometry }), { s1: { w: 4000, h: 2000 } });
const BOX = { x: 800, y: 900, w: 2400, h: 700 };
const ref = (current = null) => ({ current });

// The editor with the photo through its window: the preview, and the raster over it.
const photo = (patch = {}) => buildEditorTestApi({
  lutTool: { testApi: {} }, stickerTool: { testApi: {} }, frames: frames(), roi: { key: "box", box: BOX, scale: 0.5 },
  imageCanvasRef: ref(canvasOf("preview", 2200, 1100)), roiCanvasRef: ref(canvasOf("raster", 1200, 350)),
  roiPaintedRef: ref({ gradedId: null }), artboardRef: ref(), ...patch,
});
// The editor with the artboard: there is no other canvas then.
const DRAWN = {
  key: "plain", tier: "preview", lutId: null, width: 1200, height: 1000,
  content: { x: 100.5, y: 50, width: 1000, height: 250 }, settled: true,
};
const artboard = (drawn = DRAWN, { style, ...patch } = {}) => photo({
  imageCanvasRef: ref(), roiCanvasRef: ref(), roiPaintedRef: ref(),
  artboardRef: ref({ canvas: canvasOf("artboard", 1200, 1000, style), drawn: () => drawn }), ...patch,
});

describe("getArtboard", () => {
  it("is what is drawn on it", () => {
    expect(artboard().getArtboard()).toEqual(DRAWN);
  });

  it("is null without a frame, before it is drawn, and while it is not seen", () => {
    expect(photo().getArtboard()).toBe(null);
    expect(artboard(null).getArtboard()).toBe(null);
    expect(artboard(DRAWN, { style: { display: "none" } }).getArtboard()).toBe(null);
    expect(artboard(DRAWN, { style: { visibility: "hidden" } }).getArtboard()).toBe(null);
  });
});

describe("getRoi", () => {
  const MADE = { key: "box", box: BOX, scale: 0.5 };

  it("goes by the raster's canvas without a frame", () => {
    expect(photo().getRoi()).toEqual({ shown: true, gradedId: null, ...MADE });
    expect(photo({ roiPaintedRef: ref({ gradedId: "lut" }) }).getRoi()).toEqual({ shown: true, gradedId: "lut", ...MADE });
    const hidden = photo({ roiCanvasRef: ref(canvasOf("raster", 1200, 350, { visibility: "hidden" })), roiPaintedRef: ref({ gradedId: "lut" }) });
    expect(hidden.getRoi()).toEqual({ shown: false, gradedId: null, ...MADE });
    expect(photo({ roi: null, roiCanvasRef: ref(), roiPaintedRef: ref() }).getRoi())
      .toEqual({ shown: false, gradedId: null, key: null, box: null, scale: null });
  });

  it("in a frame goes by what the artboard is drawn from", () => {
    expect(artboard().getRoi()).toEqual({ shown: false, gradedId: null, ...MADE });
    expect(artboard({ ...DRAWN, lutId: "lut" }).getRoi()).toEqual({ shown: false, gradedId: null, ...MADE });
    expect(artboard({ ...DRAWN, tier: "roi" }).getRoi()).toEqual({ shown: true, gradedId: null, ...MADE });
    expect(artboard({ ...DRAWN, tier: "roi", lutId: "lut" }).getRoi()).toEqual({ shown: true, gradedId: "lut", ...MADE });
  });

  it("in a frame is not shown before the artboard is drawn, whatever was painted without one", () => {
    const painted = { roiPaintedRef: ref({ gradedId: "lut" }) };
    expect(artboard(null, painted).getRoi()).toMatchObject({ shown: false, gradedId: null });
    const unseen = artboard({ ...DRAWN, tier: "roi" }, { ...painted, style: { display: "none" } });
    expect(unseen.getRoi()).toMatchObject({ shown: false, gradedId: null });
  });
});

describe("sampleVisiblePixel", () => {
  it("is the raster's pixel where the raster is seen, and the preview's elsewhere", () => {
    expect(photo().sampleVisiblePixel(0.5, 0.5)).toEqual([1, 2, 3, 255]);
    const at = roiRectInS2n(frames(), BOX);
    const [u, v] = [0.5, 0.625]; // the crop's middle, on the photo
    expect(reads.pop()).toEqual(["raster", Math.floor(((u - at.x) / at.w) * 1200), Math.floor(((v - at.y) / at.h) * 350)]);
    photo({ roiCanvasRef: ref() }).sampleVisiblePixel(0.5, 0.5);
    expect(reads.pop()).toEqual(["preview", 1100, Math.floor(0.625 * 1100)]);
  });

  it("in a frame is the artboard's, across the photo on it, however the photo is turned or straightened", () => {
    for (const geometry of [{}, { quarterTurns: 1 }, { flipX: true, freeAngle: 12 }]) {
      expect(artboard(DRAWN, { frames: frames(geometry) }).sampleVisiblePixel(0.25, 0.5)).toEqual([1, 2, 3, 255]);
      expect(reads.pop()).toEqual(["artboard", 350, 175]);
    }
    artboard().sampleVisiblePixel(0, 1);
    expect(reads.pop()).toEqual(["artboard", 100, 300]);
  });

  it("in a frame is nothing before it is drawn, nor while it is not seen", () => {
    expect(artboard(null).sampleVisiblePixel()).toBe(null);
    expect(artboard(DRAWN, { style: { visibility: "hidden" } }).sampleVisiblePixel()).toBe(null);
    expect(reads).toEqual([]);
  });

  it("is nothing in the tools that show the whole photo", () => {
    expect(photo({ frames: null }).sampleVisiblePixel()).toBe(null);
    expect(reads).toEqual([]);
  });
});

it("sampleDisplayPixel is of the preview, which is not there in a frame", () => {
  expect(artboard().sampleDisplayPixel()).toBe(null);
});

describe("the crop", () => {
  const SIZE = { width: 1440, height: 860 };
  const STATE = { ...BASE_STATE, freeAngle: 3, crop: { cx: 0.4, cy: 0.55, w: 0.3, h: 0.5 } };
  const opened = (patch = {}) => {
    const handles = {
      lutTool: { testApi: {} }, stickerTool: { testApi: {} }, itemKey: 7, resetItemRef: ref(7),
      editorState: STATE, editorStateRef: ref(STATE), layers: [], layersRef: ref([]), displayLayers: [], selectedIds: [],
      cropView: { zoom: 1 }, cropViewRef: ref({ zoom: 1 }), baseSnapshotRef: ref(BASE_STATE), historyRef: ref([{}, {}]), historyIndexRef: ref(1),
      previewSource: { width: 2200, height: 1467 }, viewportSize: SIZE, ...patch,
    };
    handles.setCropView = (next) => { handles.cropViewRef.current = next; };
    return buildEditorTestApi(handles, () => handles);
  };
  const on = (state, zoom, preview) => screenCrop(editOf(state, { zoom }), preview, getBasePlacement(SIZE, preview));

  it("is of the state as it is now, not of the one last rendered", () => {
    const handles = { editorStateRef: ref(STATE), cropViewRef: ref({ zoom: 1 }) };
    const api = opened(handles);
    const { freeAngle, ...px } = on(STATE, 1, { width: 2200, height: 1467 });
    expect(api.getState()).toMatchObject({ ...px, freeAngle, crop: STATE.crop, hasCrop: true });
    const turned = { ...STATE, quarterTurns: 3, freeAngle: 0 };
    handles.editorStateRef.current = turned;
    api.setView({ zoom: 2.5 });
    const now = api.getState();
    expect(now).toMatchObject({ ...on(turned, 2.5, { width: 1467, height: 2200 }), crop: turned.crop, hasCrop: true, imageZoom: 2.5 });
    expect([now.historyIndex, now.historyLength]).toEqual([1, 2]);
  });

  it("is nowhere before the photo is opened and the stage measured", () => {
    for (const patch of [{ previewSource: null }, { viewportSize: { width: 0, height: 0 } }, { baseSnapshotRef: ref() }]) {
      expect(opened(patch).getState()).toMatchObject({ cropRect: null, hasCrop: false, imageZoom: 1, crop: STATE.crop });
    }
  });

  it("the preview is there when it is decoded, and is edited once the photo's first step is made", () => {
    expect([opened().getPreviewReady(), opened().getEditReady()]).toEqual([true, true]);
    expect([opened({ previewSource: null }).getPreviewReady(), opened({ previewSource: null }).getEditReady()]).toEqual([false, false]);
    const unseeded = opened({ baseSnapshotRef: ref() });
    expect([unseeded.getPreviewReady(), unseeded.getEditReady()]).toEqual([true, false]);
    expect(opened({ resetItemRef: ref(6) }).getEditReady()).toBe(false);
  });

  it("waitForRender waits for a zoom, as for an edit", async () => {
    const view = { zoom: 2 };
    const bag = { cropView: { zoom: 1 }, cropViewRef: ref(view) };
    let done = false;
    const api = buildEditorTestApi({ lutTool: { testApi: {} }, stickerTool: { testApi: {} } }, () => ({
      editorState: STATE, editorStateRef: ref(STATE), layers: [], layersRef: ref([]), ...bag,
    }));
    const waited = api.waitForRender().then(() => { done = true; });
    await new Promise((resolve) => { setTimeout(resolve, 30); });
    expect(done).toBe(false);
    bag.cropView = view;
    await waited;
    expect(done).toBe(true);
  });
});
