import { afterEach, describe, expect, it, vi } from "vitest";
import { IN_MEMORY, angledLinearGradient, drawScrim, releaseCanvasImage } from "./canvasHelpers";
import {
  averageBlocks, bgBlurPx, clipToPhoto, drawBlurredCover, drawPhotoShadow, paletteFromPixels, paletteGradient,
} from "./frameBackdrop";
import { composeArtboard } from "./composeArtboard";
import { renderContent } from "./renderContent";
import { mockupHidesPhoto, mockupOutputScale } from "./mockupLayout";
import { drawMockup } from "./mockupRender";
import { canvasMockupAsset, getOutputDimensions, resolveCanvasPad } from "../imageMath";
import { recorder } from "./testing/recordingContext";

// Nothing here can load a picture: a camera's is this one.
const camera = vi.hoisted(() => ({ image: null }));
vi.mock("../mockups", async (original) => ({
  ...(await original()),
  loadMockupImage: async () => camera.image,
  mockupImageIfLoaded: () => camera.image,
}));
// A save ends where its picture would be encoded and written.
vi.mock("../../../api", () => ({ default: { has: () => false, saveImage: async () => {}, quickRegister: async () => null } }));
const saved = vi.hoisted(() => ({ encode: null }));
vi.mock("./encodeCanvas", () => ({ encodeCanvas: async (canvas) => saved.encode(canvas) }));

const { saveEditedImage } = await import("./saveImage");
const { mockupById } = await import("../mockups");

afterEach(() => vi.unstubAllGlobals());

// ── As it was drawn before composeArtboard, frozen ──────────────────────────

function paletteAsDrawn(source) {
  const r = { x: 0, y: 0, width: source.naturalWidth || source.width, height: source.naturalHeight || source.height };
  const c = document.createElement("canvas");
  c.width = 280;
  c.height = 280;
  const x = c.getContext("2d", IN_MEMORY);
  x.imageSmoothingQuality = "high";
  x.drawImage(source, r.x, r.y, r.width, r.height, 0, 0, 280, 280);
  return paletteFromPixels(averageBlocks(x.getImageData(0, 0, 280, 280).data, 28, 10), 28);
}

function backgroundAsDrawn(ctx, bg, { W, H, source, short }) {
  const mode = bg?.mode;
  if (mode === "palette" && source) {
    ctx.fillStyle = angledLinearGradient(ctx, paletteGradient(paletteAsDrawn(source), bg.angle ?? 180), W, H);
    ctx.fillRect(0, 0, W, H);
    return;
  }
  if (mode === "blur" && source) {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);
    drawBlurredCover(ctx, source, undefined, W, H, bgBlurPx(bg, short), { brightness: 0.94 });
    return;
  }
  ctx.fillStyle = bg?.mode === "gradient" && bg.gradient
    ? angledLinearGradient(ctx, bg.gradient, W, H, { fromDefault: "#ffffff", toDefault: "#000000" })
    : bg?.color || "#ffffff";
  ctx.fillRect(0, 0, W, H);
}

// saveImage.js, the output with margins.
function savedArtboard(outCtx, { compW, compH, contentRect, outShort, content, canvasBg, canvasPhoto, canvasMockup, mockupAsset, image }) {
  backgroundAsDrawn(outCtx, canvasBg, { W: compW, H: compH, source: content, short: outShort });
  if (mockupAsset) {
    drawMockup(outCtx, { asset: mockupAsset, spec: canvasMockup, contentRect, photo: content, image });
  }
  if (!mockupAsset || !mockupHidesPhoto(canvasMockup)) {
    drawPhotoShadow(outCtx, contentRect, canvasPhoto, outShort);
    outCtx.save();
    clipToPhoto(outCtx, contentRect, canvasPhoto, outShort);
    outCtx.drawImage(
      content,
      0, 0, content.width, content.height,
      contentRect.x, contentRect.y, contentRect.width, contentRect.height,
    );
    outCtx.restore();
  }
}

// saveImage.js from the cut content to the encoded file, with margins.
async function savedWithMargins({
  sourceImage, quarterTurns, freeAngle, flipX, flipY, normalizedCrop, gradeContent,
  canvasPad, canvasBg, canvasScrim, canvasAspect, canvasPhoto, canvasMockup,
}) {
  const { canvas: content, rect: contentSrc, fullW, fullH } = await renderContent({
    sourceImage, quarterTurns, flipX, flipY, freeAngle, normalizedCrop, gradeContent,
  });
  const mockupAsset = canvasMockupAsset({ mockup: canvasMockup });
  let outScale = 1;
  const short = Math.min(contentSrc.width, contentSrc.height);
  const userPad = { top: 0, right: 0, bottom: 0, left: 0, ...(canvasPad || {}) };
  const pad = resolveCanvasPad({ pad: userPad, aspect: canvasAspect, mockup: canvasMockup }, contentSrc.width, contentSrc.height);
  const dims = getOutputDimensions({ width: fullW, height: fullH }, pad, normalizedCrop);
  if (mockupAsset) outScale = mockupOutputScale(mockupAsset, canvasMockup, contentSrc.width, contentSrc.height);
  const compW = Math.max(1, Math.round(dims.width * outScale));
  const compH = Math.max(1, Math.round(dims.height * outScale));
  const contentRect = {
    x: pad.left * short * outScale,
    y: pad.top * short * outScale,
    width: contentSrc.width * outScale,
    height: contentSrc.height * outScale,
  };
  const outputCanvas = document.createElement("canvas");
  outputCanvas.width = compW;
  outputCanvas.height = compH;
  const outCtx = outputCanvas.getContext("2d");
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = "high";
  savedArtboard(outCtx, {
    compW, compH, contentRect, outShort: short * outScale, content, canvasBg, canvasPhoto, canvasMockup, mockupAsset, image: camera.image,
  });
  releaseCanvasImage(content);
  drawScrim(outCtx, canvasScrim, contentRect);
  saved.encode(outputCanvas);
  releaseCanvasImage(content);
  releaseCanvasImage(outputCanvas);
}

// ── What there is to draw ───────────────────────────────────────────────────

const BACKGROUNDS = {
  "a colour": { mode: "solid", color: "#d8c7a1" },
  "a gradient": { mode: "gradient", gradient: { angle: 37, stops: [{ pos: 0, color: "#112233", opacity: 1 }, { pos: 1, color: "#ffffff", opacity: 0.5 }] } },
  "the photo blurred": { mode: "blur", blur: 63 },
  "the photo's colours": { mode: "palette", angle: 120 },
  "no background": undefined,
};
const screen = { id: "hasselblad-x2d-ii", fit: "fill", rotation: "auto", layout: "screen", reflection: true, exposure: 20, radius: 0 };
const stack = { id: "leica-m11-p", fit: "contain", rotation: "auto", layout: "stack", reflection: false, exposure: 0, radius: 30 };
const CAMERAS = { "no camera": null, "on its screen": screen, "stacked": stack };
const STYLES = { "plain": null, "rounded, with a shadow": { radius: 35, shadow: 60 } };

const EVERY = Object.entries(BACKGROUNDS).flatMap(([b, bg]) => Object.entries(CAMERAS).flatMap(([c, mockup]) => (
  Object.entries(STYLES).map(([s, photoStyle]) => ({ name: `${b}, ${c}, ${s}`, bg, mockup, photoStyle })))));

// One run on fresh recording canvases.
function record(size = [601, 399]) {
  const r = recorder();
  vi.stubGlobal("document", r.document);
  camera.image = r.picture("camera", 1143, 849);
  return { ...r, photo: r.picture("photo", ...size) };
}
function artboard(r) {
  const canvas = document.createElement("canvas");
  canvas.width = 900;
  canvas.height = 700;
  return { canvas, ctx: canvas.getContext("2d"), log: r.log };
}

describe("composeArtboard", () => {
  for (const { name, bg, mockup, photoStyle } of EVERY) {
    it(`makes the calls the save made: ${name}`, () => {
      const contentRect = { x: 61.7, y: 80.25, width: 601, height: 399 };
      const asset = mockup && mockupById(mockup.id);
      const logs = [true, false].map((now) => {
        const r = record();
        const { ctx } = artboard(r);
        if (now) {
          composeArtboard(ctx, {
            W: 900, H: 700, contentRect, short: 399, photo: r.photo, bg, photoStyle,
            mockup: asset && { asset, spec: mockup, image: camera.image },
          });
        } else {
          savedArtboard(ctx, {
            compW: 900, compH: 700, contentRect, outShort: 399, content: r.photo, canvasBg: bg, canvasPhoto: photoStyle,
            canvasMockup: mockup, mockupAsset: asset, image: camera.image,
          });
        }
        return r.log;
      });
      expect(logs[0]).toEqual(logs[1]);
      expect(logs[0].length).toBeGreaterThan(3);
    });
  }

  it("draws a camera without its picture while that loads", () => {
    const r = record();
    const { ctx } = artboard(r);
    composeArtboard(ctx, {
      W: 900, H: 700, contentRect: { x: 0, y: 0, width: 601, height: 399 }, short: 399, photo: r.photo,
      bg: BACKGROUNDS["a colour"], mockup: { asset: mockupById(screen.id), spec: screen, image: null },
    });
    const drawn = r.log.filter(([, method]) => method === "drawImage").map(([, , source]) => source);
    expect(drawn).toEqual(["photo"]);
  });
});

describe("a save with margins", () => {
  const still = { quarterTurns: 0, flipX: false, flipY: false, freeAngle: 0, normalizedCrop: null };
  const none = { canvasScrim: null, canvasAspect: null, canvasPhoto: null, canvasMockup: null, gradeContent: null };
  const pad = { top: 0.07, right: 0.05, bottom: 0.13, left: 0.061 };
  const graded = async (canvas) => {
    const c = document.createElement("canvas");
    c.width = canvas.width;
    c.height = canvas.height;
    c.getContext("2d").drawImage(canvas, 0, 0);
    return c;
  };
  const edits = {
    ...Object.fromEntries(EVERY.map(({ name, bg, mockup, photoStyle }) => [name, { canvasBg: bg, canvasMockup: mockup, canvasPhoto: photoStyle }])),
    "a crop, a LUT and a scrim": {
      normalizedCrop: { x: 0.13, y: 0.07, width: 0.61, height: 0.55 }, gradeContent: graded, canvasBg: BACKGROUNDS["the photo's colours"],
      canvasScrim: { edge: "bottom", from: "rgba(0,0,0,0)", to: "rgba(0,0,0,0.6)", height: 0.4 },
    },
    // The scrim is drawn over a camera that stands in for the photo too.
    "a scrim on a camera's screen": { canvasMockup: screen, canvasScrim: { mode: "solid", color: "#003300", opacity: 40 } },
    "turned and straightened, 9:16": {
      quarterTurns: 1, flipY: true, freeAngle: 7.3, normalizedCrop: { x: 0.2, y: 0.2, width: 0.6, height: 0.5 },
      canvasAspect: "9:16", canvasBg: BACKGROUNDS["the photo blurred"], canvasPhoto: STYLES["rounded, with a shadow"],
    },
  };
  for (const [name, edit] of Object.entries(edits)) {
    it(`makes the calls it made, and lets go of its canvases in the same order: ${name}`, async () => {
      // A photo big enough to be brought down to the camera's resolution too.
      for (const size of [[601, 399], [6000, 4000]]) {
        const logs = [];
        for (const now of [true, false]) {
          const r = record(size);
          saved.encode = (canvas) => { r.log.push(["encoded", r.nameOf(canvas)]); };
          const state = { sourceImage: r.photo, ...still, ...none, canvasPad: pad, canvasBg: BACKGROUNDS["a colour"], ...edit };
          if (now) {
            await saveEditedImage({
              ...state, savePath: "/out/photo.png", sourcePath: "/in/photo.jpg", transformedPreview: r.photo,
              layers: [], depthFieldCanvas: null, isLayerRenderable: () => true,
            });
          } else {
            await savedWithMargins(state);
          }
          logs.push(r.log);
        }
        expect(logs[0]).toEqual(logs[1]);
        expect(logs[0].some(([what]) => what === "encoded")).toBe(true);
      }
    });
  }
});
