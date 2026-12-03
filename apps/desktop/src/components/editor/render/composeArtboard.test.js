import { afterEach, describe, expect, it, vi } from "vitest";
import { IN_MEMORY, angledLinearGradient, drawScrim, releaseCanvasImage } from "./canvasHelpers";
import {
  averageBlocks, bgBlurPx, clipToPhoto, drawBlurredCover, drawPhotoShadow, paletteFromPixels, paletteGradient,
} from "./frameBackdrop";
import { composeArtboard } from "./composeArtboard";
import { renderContent } from "./renderContent";
import { mockupHidesPhoto, mockupOutputScale } from "./mockupLayout";
import { drawMockup, photoForMockup, withMockupFor } from "./mockupRender";
import { drawFrameBase, geometry, renderFrame } from "./frameRender";
import { outputGeometry, renderUserTemplate } from "../frameUserTemplates";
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

const { saveEditedImage, traceNextSave } = await import("./saveImage");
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

// frameRender.js, the canvas of a built-in template.
function frameBaseAsDrawn(ctx, template, photo, g) {
  const short = Math.min(g.photoW, g.href);
  const rect = { x: g.padPx.left, y: g.padPx.top, width: g.photoW, height: g.href };
  const photoStyle = template.canvas?.photo;
  backgroundAsDrawn(ctx, template.canvas?.bg, { W: g.outW, H: g.outH, source: photo, short });
  const mockup = template.canvas?.mockup;
  const asset = mockup ? mockupById(mockup.id) : null;
  if (asset) {
    drawMockup(ctx, { asset, spec: mockup, contentRect: rect, photo, image: camera.image });
    if (mockupHidesPhoto(mockup)) return;
  }
  drawPhotoShadow(ctx, rect, photoStyle, short);
  ctx.save();
  clipToPhoto(ctx, rect, photoStyle, short);
  ctx.drawImage(photo, rect.x, rect.y, rect.width, rect.height);
  ctx.restore();
  drawScrim(ctx, template.canvas?.scrim, rect);
}

// frameUserTemplates.js, a user template without its layers.
function userTemplateAsDrawn({ photo: given, template: asGiven, exif, inMemory }) {
  const template = withMockupFor(asGiven, exif, given.naturalWidth || given.width, given.naturalHeight || given.height);
  const photo = photoForMockup(template, given);
  const fullW = photo.naturalWidth || photo.width;
  const fullH = photo.naturalHeight || photo.height;
  const g = outputGeometry({ fullW, fullH, pad: resolveCanvasPad(template.canvas, fullW, fullH) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(g.outW);
  canvas.height = Math.round(g.outH);
  const ctx = canvas.getContext("2d", inMemory ? IN_MEMORY : undefined);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  const photoStyle = template.canvas?.photo || null;
  const contentRect = { x: g.left, y: g.top, width: g.contentW, height: g.contentH };
  backgroundAsDrawn(ctx, template.canvas?.bg, { W: canvas.width, H: canvas.height, source: photo, short: g.short });
  const mockup = template.canvas?.mockup;
  const asset = mockup ? mockupById(mockup.id) : null;
  if (asset) drawMockup(ctx, { asset, spec: mockup, contentRect, photo, image: camera.image });
  if (!asset || !mockupHidesPhoto(mockup)) {
    drawPhotoShadow(ctx, contentRect, photoStyle, g.short);
    ctx.save();
    clipToPhoto(ctx, contentRect, photoStyle, g.short);
    ctx.drawImage(photo, g.left, g.top, g.contentW, g.contentH);
    ctx.restore();
  }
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
const ON_A_CAMERA = Object.entries(CAMERAS).filter(([, mockup]) => mockup);
const STYLES = { "plain": null, "rounded, with a shadow": { radius: 35, shadow: 60 } };

const EVERY = Object.entries(BACKGROUNDS).flatMap(([b, bg]) => Object.entries(CAMERAS).flatMap(([c, mockup]) => (
  Object.entries(STYLES).map(([s, photoStyle]) => ({ name: `${b}, ${c}, ${s}`, bg, mockup, photoStyle })))));

// One run on fresh recording canvases. A camera's picture is null while it
// loads, and when it can't be.
function record(size = [601, 399], { cameraLoaded = true } = {}) {
  const r = recorder();
  vi.stubGlobal("document", r.document);
  camera.image = cameraLoaded ? r.picture("camera", 1143, 849) : null;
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

  it("reads no colours from the photo when it is given them", () => {
    const r = record();
    const { ctx } = artboard(r);
    composeArtboard(ctx, {
      W: 900, H: 700, contentRect: { x: 0, y: 0, width: 601, height: 399 }, short: 399, photo: r.photo,
      bg: BACKGROUNDS["the photo's colours"], palette: { top: "#112233", bottom: "#ddaa44" },
    });
    expect(r.log.filter(([, method]) => method === "drawImage" || method === "getImageData").map(([on, method]) => [on, method]))
      .toEqual([["c0.ctx", "drawImage"]]); // the photo itself
    expect(r.log.filter(([, method]) => method === "addColorStop").map(([, , , colour]) => colour))
      .toEqual(["rgba(17,34,51,1)", "rgba(221,170,68,1)"]);
  });

  for (const [name, mockup] of ON_A_CAMERA) {
    it(`draws the display and the photo without the camera's picture, as the save did: ${name}`, () => {
      const contentRect = { x: 61.7, y: 80.25, width: 601, height: 399 };
      const asset = mockupById(mockup.id);
      const logs = [true, false].map((now) => {
        const r = record(undefined, { cameraLoaded: false });
        const { ctx } = artboard(r);
        if (now) {
          composeArtboard(ctx, {
            W: 900, H: 700, contentRect, short: 399, photo: r.photo, bg: BACKGROUNDS["a colour"], photoStyle: null,
            mockup: { asset, spec: mockup, image: null },
          });
        } else {
          savedArtboard(ctx, {
            compW: 900, compH: 700, contentRect, outShort: 399, content: r.photo, canvasBg: BACKGROUNDS["a colour"], canvasPhoto: null,
            canvasMockup: mockup, mockupAsset: asset, image: null,
          });
        }
        return r.log;
      });
      expect(logs[0]).toEqual(logs[1]);
      // On the display, and in a stack in its own place as well.
      expect(logs[0].filter(([, method]) => method === "drawImage").map(([, , source]) => source))
        .toEqual(mockup === stack ? ["photo", "photo"] : ["photo"]);
    });
  }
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
    ...Object.fromEntries(ON_A_CAMERA.map(([name, mockup]) => [`${name}, its picture not loaded`, { canvasMockup: mockup, cameraLoaded: false }])),
  };
  for (const [name, { cameraLoaded, ...edit }] of Object.entries(edits)) {
    it(`makes the calls it made, and lets go of its canvases in the same order: ${name}`, async () => {
      // A photo big enough to be brought down to the camera's resolution too.
      for (const size of [[601, 399], [6000, 4000]]) {
        const logs = [];
        for (const now of [true, false]) {
          const r = record(size, { cameraLoaded });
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

  it("says each of its steps, the cut among them", async () => {
    const r = record();
    saved.encode = () => {};
    const steps = [];
    traceNextSave((step) => steps.push(step.replace(/ \+\d+ms$/, "")));
    await saveEditedImage({
      sourceImage: r.photo, ...still, ...none, canvasPad: pad, canvasBg: BACKGROUNDS["a colour"],
      savePath: "/out/photo.png", sourcePath: "/in/photo.jpg", transformedPreview: r.photo,
      layers: [], depthFieldCanvas: null, isLayerRenderable: () => true,
    });
    expect(steps).toEqual(["start", "fonts loaded", "decoded", "cut", "composed", "encoded", "written"]);
  });
});

// Both drew the photo with drawImage(photo, x, y, w, h): the whole of it, as
// composeArtboard draws it. The logs are compared with that call in full.
const PAD = { top: 0.07, right: 0.05, bottom: 0.13, left: 0.061 };
const SCRIM = { edge: "top", from: "rgba(0,0,0,0)", to: "rgba(10,20,30,0.7)", height: 0.3 };

describe("a built-in template", () => {
  for (const { name, bg, mockup, photoStyle } of EVERY) {
    it(`makes the calls it made: ${name}`, () => {
      const template = { family: "bar", canvas: { pad: PAD, bg, mockup, photo: photoStyle, scrim: SCRIM }, elements: [] };
      const logs = [drawFrameBase, frameBaseAsDrawn].map((draw) => {
        const r = record();
        draw(artboard(r).ctx, template, r.photo, geometry(r.photo, template, { text: 1, margin: 1 }));
        return r.inFull();
      });
      expect(logs[0]).toEqual(logs[1]);
      // No scrim on a camera's screen: the display is all there is of the photo.
      expect(logs[0].filter(([, key]) => key === "globalAlpha")).toHaveLength(mockup === screen ? 0 : 1);
    });
  }

  for (const [name, mockup] of ON_A_CAMERA) {
    it(`makes the calls it made without the camera's picture: ${name}`, () => {
      const template = { family: "bar", canvas: { pad: PAD, bg: BACKGROUNDS["a colour"], mockup, photo: null, scrim: SCRIM }, elements: [] };
      const logs = [drawFrameBase, frameBaseAsDrawn].map((draw) => {
        const r = record(undefined, { cameraLoaded: false });
        draw(artboard(r).ctx, template, r.photo, geometry(r.photo, template, { text: 1, margin: 1 }));
        return r.inFull();
      });
      expect(logs[0]).toEqual(logs[1]);
    });
  }

  it("is drawn on its canvas whole, a big photo brought down to the camera first", () => {
    const template = { family: "bar", canvas: { pad: PAD, bg: BACKGROUNDS["a colour"], mockup: stack, photo: null }, elements: [] };
    const registry = { byId: new Map() };
    const logs = [true, false].map((now) => {
      const r = record([6000, 4000]);
      if (now) {
        renderFrame({ photo: r.photo, template, registry });
      } else {
        const photo = photoForMockup(withMockupFor(template, {}, 6000, 4000), r.photo);
        expect(photo).not.toBe(r.photo);
        const g = geometry(photo, template, { text: 1, margin: 1 });
        const canvas = document.createElement("canvas");
        canvas.width = g.outW;
        canvas.height = g.outH;
        const ctx = canvas.getContext("2d", undefined);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        frameBaseAsDrawn(ctx, template, photo, g);
      }
      return r.inFull();
    });
    expect(logs[0]).toEqual(logs[1]);
  });
});

describe("a user template", () => {
  for (const { name, bg, mockup, photoStyle } of EVERY) {
    it(`makes the calls it made: ${name}`, () => {
      for (const inMemory of [false, true]) {
        for (const aspect of [null, "4:5"]) {
          for (const size of [[601, 399], [6000, 4000]]) {
            const template = { kind: "layers", canvas: { pad: PAD, bg, mockup, photo: photoStyle, aspect }, layers: [] };
            const logs = [renderUserTemplate, userTemplateAsDrawn].map((draw) => {
              const r = record(size);
              draw({ photo: r.photo, template, exif: {}, profile: {}, measure: () => 100, inMemory });
              return r.inFull();
            });
            expect(logs[0], `${size} ${aspect} ${inMemory}`).toEqual(logs[1]);
          }
        }
      }
    });
  }

  for (const [name, mockup] of ON_A_CAMERA) {
    it(`makes the calls it made without the camera's picture: ${name}`, () => {
      const template = { kind: "layers", canvas: { pad: PAD, bg: BACKGROUNDS["a colour"], mockup, photo: null }, layers: [] };
      const logs = [renderUserTemplate, userTemplateAsDrawn].map((draw) => {
        const r = record(undefined, { cameraLoaded: false });
        draw({ photo: r.photo, template, exif: {}, profile: {}, measure: () => 100 });
        return r.inFull();
      });
      expect(logs[0]).toEqual(logs[1]);
    });
  }
});
