// What the test backdoor says is on screen: the photo through its window, with the
// sharp raster over it or without, or the artboard, in a frame.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { geometryFromLegacy, makeFrames } from "../../../shared/editGeometry.mjs";
import { buildEditorTestApi } from "./editorTestApi";
import { roiRectInS2n } from "./render/roiRaster";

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
