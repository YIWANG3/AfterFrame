import { describe, expect, it } from "vitest";
import { createCenteredCrop } from "./cropMath";
import {
  aspectRatioOf, CANVAS_ASPECTS, canvasShapeEquals, clampImagePlacement, displayScale, fitViewTransformToStage,
  foldDisplayEdits, getBasePlacement, getContentDims, getImageRect, getNormalizedCrop, getOutputDimensions, getOutputView,
  getStageBounds, IDENTITY_VIEW_TRANSFORM, layersFromDisplay, layersToDisplay, outputShapeEquals, padEquals,
  resolveCanvasPad, transformOutputView,
} from "./imageMath";
import { LAYER_SIZE_FIELDS } from "./layerSizeFields";
import { contentRect } from "./render/renderContent";

// 2000×1000, cropped to 1200×600: the composed output with these margins is
// 1200 + 0.4 × 600 = 1440 px wide, so a stored size is 2000 / 1440 as big there.
const preview = { width: 2000, height: 1000 };
const crop = { x: 0.2, y: 0.2, width: 0.6, height: 0.6 };
const pad = { top: 0.1, right: 0.2, bottom: 0.1, left: 0.2 };
const K = 2000 / 1440;

const text = {
  id: "t", type: "text", text: "Tokyo", x: 0.5, y: 0.5, tracking: 0.05, opacity: 90,
  fontSize: 100, strokeWidth: 2, shadowX: 3, shadowY: 4, shadowBlur: 8, glow: true, glowBlur: 24, glowIntensity: 2,
};
const sticker = {
  id: "s", type: "sticker", x: 0.4, y: 0.6, scale: 0.2, outlineWidth: 6, opacity: 100,
  shadowX: 1, shadowY: 8, shadowBlur: 20, glow: true, glowBlur: 30,
};
const overlay = { id: "o", type: "overlay", mode: "solid", opacity: 40 };

describe("a layer's sizes against the output it is laid out on", () => {
  it("a margin and a crop rescale every size together, the glow and a sticker's shadow too", () => {
    const [t, s, o] = layersToDisplay([text, sticker, overlay], preview, crop, pad);
    for (const field of LAYER_SIZE_FIELDS.text) expect(t[field], field).toBeCloseTo(text[field] * K, 9);
    for (const field of LAYER_SIZE_FIELDS.sticker) expect(s[field], field).toBeCloseTo(sticker[field] * K, 9);
    expect(s.scale).toBeCloseTo(sticker.scale * K, 9);
    // Nothing else is a size: not a share of the font size, not the outline
    // (in pixels of the sticker's picture).
    expect(t).toMatchObject({ tracking: 0.05, opacity: 90, glowIntensity: 2, text: "Tokyo" });
    expect(s).toMatchObject({ outlineWidth: 6, opacity: 100 });
    expect(s).not.toHaveProperty("fontSize");
    expect(o).toEqual(overlay);
  });

  it("what the panels edit comes back to storage as it was", () => {
    const back = layersFromDisplay(layersToDisplay([text, sticker, overlay], preview, crop, pad), preview, crop, pad);
    [text, sticker].forEach((layer, i) => {
      for (const [key, value] of Object.entries(layer)) {
        if (typeof value === "number") expect(back[i][key], key).toBeCloseTo(value, 9);
        else expect(back[i][key], key).toBe(value);
      }
    });
    expect(back[2]).toEqual(overlay);
  });

  it("without margins or a crop the output is the photo: layers stay as they are", () => {
    for (const c of [null, { x: 0, y: 0, width: 1, height: 1 }]) {
      const [t, s] = layersToDisplay([text, sticker], preview, c, null);
      expect(t).toEqual(text);
      expect(s).toEqual(sticker);
    }
  });

  it("without margins the output is the crop: sizes are against its width, places within it, there and back", () => {
    const [t, s, o] = layersToDisplay([text, sticker, overlay], preview, crop, null);
    for (const field of LAYER_SIZE_FIELDS.text) expect(t[field], field).toBeCloseTo(text[field] / 0.6, 9);
    for (const field of LAYER_SIZE_FIELDS.sticker) expect(s[field], field).toBeCloseTo(sticker[field] / 0.6, 9);
    expect(s.scale).toBeCloseTo(sticker.scale / 0.6, 9);
    // (0.5, 0.5) and (0.4, 0.6) of the photo, in a crop from (0.2, 0.2).
    expect([t.x, t.y]).toEqual([expect.closeTo(0.5, 9), expect.closeTo(0.5, 9)]);
    expect([s.x, s.y]).toEqual([expect.closeTo(1 / 3, 9), expect.closeTo(2 / 3, 9)]);
    expect(o).toEqual(overlay);
    const back = layersFromDisplay([t, s, o], preview, crop, null);
    [text, sticker].forEach((layer, i) => {
      for (const [key, value] of Object.entries(layer)) {
        if (typeof value === "number") expect(back[i][key], key).toBeCloseTo(value, 9);
        else expect(back[i][key], key).toBe(value);
      }
    });
  });

  it("a layer off the crop is off the output", () => {
    const [left, below] = layersToDisplay([{ ...text, x: 0.1 }, { ...text, y: 0.9 }], preview, crop, null);
    expect(left.x).toBeLessThan(0);
    expect(below.y).toBeGreaterThan(1);
  });

  it("without margins a layer has its place and its size against the crop", () => {
    const [t] = layersToDisplay([text], preview, { x: 0.2, y: 0, width: 0.5, height: 1 }, null);
    expect(t.x).toBeCloseTo(0.6, 9);
    expect(t.fontSize).toBeCloseTo(200, 9);
  });

  it("displayScale is what every size is multiplied by", () => {
    for (const [c, p] of [[null, null], [crop, null], [null, pad], [crop, pad]]) {
      const [t] = layersToDisplay([text], preview, c, p);
      expect(displayScale(preview, c, p)).toBeCloseTo(t.fontSize / text.fontSize, 9);
    }
    expect(displayScale(preview, crop, pad)).toBeCloseTo(K, 9);
    expect(displayScale(preview, { x: 0, y: 0, width: 0.5, height: 1 }, null)).toBe(2);
    expect(displayScale(null, crop, pad)).toBe(1);
  });

  it("a layer without a glow radius gets the one it is drawn with", () => {
    const { glowBlur: _t, ...bareText } = text;
    const { glowBlur: _s, shadowBlur: _b, scale: _c, ...bareSticker } = sticker;
    const [t, s] = layersToDisplay([bareText, bareSticker], preview, crop, pad);
    expect(t.glowBlur).toBeCloseTo(24 * K, 9);
    expect(s.glowBlur).toBeCloseTo(24 * K, 9);
    expect(s.shadowBlur).toBe(0);
    expect(s.scale).toBeCloseTo(0.4 * K, 9);
  });
});

describe("layers in the basis they are stored in", () => {
  it("come back as the array they are, no conversion", () => {
    const layers = [text, sticker, overlay];
    // The last box is the whole photo as the crop tool has it after a resize.
    for (const c of [null, { x: 0, y: 0, width: 1, height: 1 }, { x: 2e-16, y: -1e-13, width: 1 - 1e-12, height: 1 }]) {
      for (const p of [null, {}, { top: 0, right: 0, bottom: 0, left: 0 }]) {
        expect(layersToDisplay(layers, preview, c, p)).toBe(layers);
        expect(layersFromDisplay(layers, preview, c, p)).toBe(layers);
      }
    }
  });

  it("a crop is a basis of its own, however small", () => {
    const [t] = layersToDisplay([text], preview, { x: 0, y: 0, width: 1 - 1e-6, height: 1 }, null);
    expect(t).not.toBe(text);
    expect(t.fontSize).toBeGreaterThan(text.fontSize);
  });

  it("a margin too small to see is a basis of its own", () => {
    const layers = [text];
    const [t] = layersToDisplay(layers, preview, null, { left: 1e-6 });
    expect(t).not.toBe(text);
    expect(t.x).not.toBe(text.x);
  });
});

describe("folding an edit made on the shown layers into the stored ones", () => {
  // Sizes and places whose conversion there and back is off in the last bit.
  const stored = [
    { ...text, x: 0.88, y: 0.93, fontSize: 70, strokeWidth: 8, shadowBlur: 7, glowBlur: 11 },
    { ...sticker, x: 0.23, y: 0.61, scale: 0.37, shadowBlur: 13 },
    overlay,
  ];
  const convert = (layers) => layersFromDisplay(layers, preview, crop, pad);
  const shown = layersToDisplay(stored, preview, crop, pad);
  const fold = (next) => foldDisplayEdits(next, shown, stored, convert);
  const edited = (id, patch) => shown.map((l) => (l.id === id ? { ...l, ...patch } : l));

  it("the conversion alone is not exact here", () => {
    const [t] = convert(shown);
    for (const field of ["x", "y", "fontSize", "strokeWidth"]) expect(t[field], field).not.toBe(stored[0][field]);
  });

  it("nothing edited: every layer is the stored one", () => {
    fold(shown).forEach((layer, i) => expect(layer).toBe(stored[i]));
    // Rebuilt, as the panels do with the layer they edit, but not changed.
    expect(JSON.stringify(fold(shown.map((l) => ({ ...l }))))).toBe(JSON.stringify(stored));
    expect(JSON.stringify(fold(edited("t", { text: stored[0].text })))).toBe(JSON.stringify(stored));
  });

  it("a new text leaves every other field, and their order, as they were", () => {
    const next = fold(edited("t", { text: "Kyoto" }));
    expect(JSON.stringify(next)).toBe(JSON.stringify([{ ...stored[0], text: "Kyoto" }, stored[1], stored[2]]));
    expect(next[1]).toBe(stored[1]);
    expect(next[2]).toBe(stored[2]);
  });

  it("only the fields that were edited are converted", () => {
    const [t] = fold(edited("t", { x: 0.5, fontSize: 100 * K }));
    expect(t.x).toBeCloseTo((0.2 * 2000 - 0.2 * 600 + 0.5 * 1440) / 2000, 9);
    expect(t.fontSize).toBeCloseTo(100, 9);
    expect({ ...t, x: stored[0].x, fontSize: stored[0].fontSize }).toEqual(stored[0]);
    const [, s] = fold(edited("s", { scale: 0.2 * K, shadowX: 5 * K }));
    expect(s.scale).toBeCloseTo(0.2, 9);
    expect(s.shadowX).toBeCloseTo(5, 9);
    expect({ ...s, scale: stored[1].scale, shadowX: stored[1].shadowX }).toEqual(stored[1]);
    const [, , o] = fold(edited("o", { opacity: 70 }));
    expect(o).toEqual({ ...overlay, opacity: 70 });
  });

  it("a size the layer never had is not written into it, unless it is edited", () => {
    const { glowBlur: _g, ...bare } = stored[0];
    const bareShown = layersToDisplay([bare], preview, crop, pad);
    expect(bareShown[0].glowBlur).toBeCloseTo(24 * K, 9);
    const [renamed] = foldDisplayEdits([{ ...bareShown[0], text: "Kyoto" }], bareShown, [bare], convert);
    expect(renamed).toEqual({ ...bare, text: "Kyoto" });
    const [glowing] = foldDisplayEdits([{ ...bareShown[0], glowBlur: 10 * K }], bareShown, [bare], convert);
    expect(glowing.glowBlur).toBeCloseTo(10, 9);
  });

  it("a field taken off the layer goes, a new one comes", () => {
    const { tracking: _t, ...rest } = shown[0];
    const [t] = fold([{ ...rest, preset: "Noir" }, shown[1], shown[2]]);
    const { tracking: _s, ...expected } = stored[0];
    expect(t).toEqual({ ...expected, preset: "Noir" });
  });

  it("follows added, removed and reordered layers", () => {
    const added = { ...shown[0], id: "n", text: "New" };
    const next = fold([shown[2], added, shown[0]]);
    expect(next.map((l) => l.id)).toEqual(["o", "n", "t"]);
    expect(next[0]).toBe(stored[2]);
    expect(next[2]).toBe(stored[0]);
    expect(next[1]).toEqual(convert([added])[0]);
  });

  it("in the basis they are stored in, an edit is taken as it is", () => {
    const [t] = foldDisplayEdits([{ ...stored[0], x: 0.5 }], [stored[0]], [stored[0]], (l) => layersFromDisplay(l, preview, null, null));
    expect(t).toEqual({ ...stored[0], x: 0.5 });
  });
});

// A straightened photo turns under an upright box, and what has to fit inside
// the photo is the box as the photo sees it, turned: a narrow box can be longer
// than the photo is high.
describe("the crop box as fractions of the photo", () => {
  const photo = { width: 3000, height: 1000 };
  const placement = getBasePlacement({ width: 1440, height: 900 }, photo);
  const full = getImageRect({ imageZoom: 1, imageOffsetX: 0, imageOffsetY: 0 }, photo, placement);

  // What the crop tool makes of a box `width` × `height` (shares of the photo's
  // height), the photo turned by `freeAngle`, pushed by (dx, dy) screen pixels
  // and its scale slider at the minimum, or at `zoom`.
  function boxOf({ width, height, freeAngle, dx = 0, dy = 0, zoom = 0 }) {
    const w = width * full.height;
    const h = height * full.height;
    const cropRect = { x: placement.centerX - w / 2, y: placement.centerY - h / 2, width: w, height: h };
    const state = clampImagePlacement(
      { cropRect, freeAngle, imageZoom: zoom, imageOffsetX: dx, imageOffsetY: dy }, photo, placement,
    );
    const imageRect = getImageRect(state, photo, placement);
    return { state, imageRect, box: getNormalizedCrop(state, imageRect) };
  }

  function expectBox(box, expected) {
    for (const [key, value] of Object.entries(expected)) expect(box[key], key).toBeCloseTo(value, 6);
  }

  it("a straightened photo's narrow box keeps its whole length", () => {
    // Full height × 1:5 at 45°: 234 × 1170 pixels of a photo 1000 high.
    // electron/ipc/saveFile.test.js saves this very box.
    const { box } = boxOf({ width: 0.2, height: 1, freeAngle: 45, dx: 150 });
    expectBox(box, { x: 0.274353, y: -0.084856, width: 0.077981, height: 1.169712 });
    expect(box.y + box.height / 2).toBeCloseTo(0.5, 9); // as much past the top as past the bottom
  });

  it("the same for a flat box on an upright photo, whichever way it is turned", () => {
    const upright = { width: 1000, height: 3000 };
    const at = getBasePlacement({ width: 1440, height: 900 }, upright);
    const rect = getImageRect({ imageZoom: 1, imageOffsetX: 0, imageOffsetY: 0 }, upright, at);
    const cropRect = { x: rect.x, y: at.centerY - rect.width / 10, width: rect.width, height: rect.width / 5 };
    for (const freeAngle of [45, -45]) {
      const state = clampImagePlacement(
        { cropRect, freeAngle, imageZoom: 0, imageOffsetX: 0, imageOffsetY: 0 }, upright, at,
      );
      const box = getNormalizedCrop(state, getImageRect(state, upright, at));
      expect(box.width, `${freeAngle}°`).toBeGreaterThan(1.1);
      expect(box.x, `${freeAngle}°`).toBeCloseTo((1 - box.width) / 2, 9);
    }
  });

  it("a straightened box past one edge of the photo stays where it is", () => {
    // Shorter than the photo, the photo pushed down until the turned box
    // touches its top: the upright box starts above it.
    const { box, state, imageRect } = boxOf({ width: 0.1, height: 0.8, freeAngle: 45, dy: 400, zoom: 1 });
    expect(box.y).toBeLessThan(-0.05);
    expect(box.height).toBeCloseTo(0.8, 9);
    expect(imageRect.y + box.y * imageRect.height).toBeCloseTo(state.cropRect.y, 9);
  });

  it("the same for a panorama's whole crop, panned to its left end", () => {
    // No handle touched: the box is the photo's own shape, and long enough to
    // start before the photo does.
    const { box, state, imageRect } = boxOf({ width: 3, height: 1, freeAngle: 45, dx: 1e4 });
    expect(box.x).toBeLessThan(-0.009);
    expect(box.width).toBeLessThan(1);
    expect(imageRect.x + box.x * imageRect.width).toBeCloseTo(state.cropRect.x, 9);
  });

  it("keeps a box reaching past the photo (a free angle) unclamped, as the crop is cut", () => {
    const imageRect = { x: 100, y: 100, width: 100, height: 100 };
    const cropRect = { x: 80, y: 90, width: 140, height: 120 };
    expect(getNormalizedCrop({ cropRect, freeAngle: 10 }, imageRect)).toEqual({ x: -0.2, y: -0.1, width: 1.4, height: 1.2 });
    expect(getNormalizedCrop({ cropRect, freeAngle: -0.1 }, imageRect)).toEqual({ x: -0.2, y: -0.1, width: 1.4, height: 1.2 });
  });

  it("without an angle the box stays inside the photo", () => {
    const imageRect = { x: 100, y: 100, width: 100, height: 100 };
    const cropRect = { x: 80, y: 90, width: 140, height: 120 };
    expect(getNormalizedCrop({ cropRect, freeAngle: 0 }, imageRect)).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    expect(getNormalizedCrop({ cropRect }, imageRect)).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    expect(getNormalizedCrop({ cropRect: { x: 120, y: 110, width: 50, height: 40 } }, imageRect))
      .toEqual({ x: 0.2, y: 0.1, width: 0.5, height: 0.4 });
  });

  it("no crop box, no fractions", () => {
    expect(getNormalizedCrop({ cropRect: null, freeAngle: 5 }, { x: 0, y: 0, width: 1, height: 1 })).toBe(null);
    expect(getNormalizedCrop({ cropRect: { x: 0, y: 0, width: 1, height: 1 }, freeAngle: 5 }, null)).toBe(null);
  });
});

// What Text, Frame and LUT show, and what a save with margins is.
describe("the output", () => {
  const photo = { width: 1600, height: 1000 };
  const VIEWPORTS = [{ width: 1440, height: 860 }, { width: 1024, height: 700 }, { width: 1728, height: 1060 }, { width: 900, height: 1200 }];
  const PHOTOS = [photo, { width: 1000, height: 1600 }, { width: 2200, height: 733 }, { width: 1467, height: 2200 }];
  const NO_CANVAS = { pad: { top: 0, right: 0, bottom: 0, left: 0 } };

  function opened(preview, viewport, box = { x: 0, y: 0, width: 1, height: 1 }, canvas = NO_CANVAS) {
    const placement = getBasePlacement(viewport, preview);
    const whole = getImageRect({ imageZoom: 1, imageOffsetX: 0, imageOffsetY: 0 }, preview, placement);
    const width = box.width * whole.width;
    const height = box.height * whole.height;
    // As the crop tool leaves it: the box in the middle, the photo moved under it.
    const state = {
      canvas, imageZoom: 1,
      imageOffsetX: (0.5 - box.x - box.width / 2) * whole.width,
      imageOffsetY: (0.5 - box.y - box.height / 2) * whole.height,
      cropRect: { x: placement.centerX - width / 2, y: placement.centerY - height / 2, width, height },
    };
    const imageRect = getImageRect(state, preview, placement);
    const crop = getNormalizedCrop(state, imageRect);
    return { state, placement, imageRect, crop, view: getOutputView(state, preview, crop, imageRect) };
  }

  it("without margins is the crop box, on the photo", () => {
    const { state, imageRect, view } = opened(photo, VIEWPORTS[0], { x: 0, y: 0, width: 0.5, height: 1 });
    expect(view.rect).toEqual(state.cropRect);
    expect(view.contentRect).toEqual(state.cropRect);
    expect(view.photoRect).toEqual(imageRect);
    expect(view.photoRect.width).toBeCloseTo(2 * view.rect.width, 9);
    expect(view.photoRect.x).toBeCloseTo(view.rect.x, 9);
  });

  it("is the photo when there is neither", () => {
    const { imageRect, view } = opened(photo, VIEWPORTS[0]);
    for (const key of ["x", "y", "width", "height"]) expect(view.rect[key], key).toBeCloseTo(imageRect[key], 9);
  });

  it("a square crop on a square canvas is the crop, not the photo with white beside it", () => {
    const dims = getOutputDimensions(photo, { top: 0, right: 0, bottom: 0, left: 0 }, { x: 0.1, y: 0, width: 0.625, height: 1 });
    expect(dims).toEqual({ width: 1000, height: 1000 });
    expect(resolveCanvasPad({ ...NO_CANVAS, aspect: "1:1" }, 1000, 1000)).toEqual(NO_CANVAS.pad);
    expect(getOutputDimensions(photo, null, null)).toEqual(photo);
    expect(getOutputDimensions(photo, { bottom: 0.1 }, { x: 0, y: 0, width: 0.5, height: 1 })).toEqual({ width: 800, height: 1080 });
  });

  it("goes by the whole pixels of the crop that is cut out of the photo", () => {
    expect(getContentDims(photo, null)).toEqual(photo);
    for (const crop of [
      { x: 0.1, y: 0, width: 0.625, height: 1 }, { x: 0.1313, y: 0.0777, width: 0.613, height: 0.557 }, { x: 0.5, y: 0.5, width: 1e-6, height: 1e-6 },
    ]) {
      const { width, height } = contentRect(crop, photo.width, photo.height);
      expect(getContentDims(photo, crop)).toEqual({ width, height });
      expect(getOutputDimensions(photo, null, crop)).toEqual({ width, height });
    }
  });

  it("a crop of a canvas's ratio has no margins, though it is a pixel off it", () => {
    for (const [width, height] of [[6000, 4000], [6240, 4160], [8256, 5504], [9504, 6336], [4000, 6000], [8192, 5464], [1600, 1000]]) {
      // The crop tool's, which is laid out on the 2200 px preview.
      const k = Math.min(1, 2200 / Math.max(width, height));
      const preview = { width: Math.round(width * k), height: Math.round(height * k) };
      for (const aspect of CANVAS_ASPECTS) {
        const box = createCenteredCrop(preview.width, preview.height, aspectRatioOf(aspect), 0, 0);
        const crop = { x: 0, y: 0, width: box.width / preview.width, height: box.height / preview.height };
        const content = { width: Math.round(crop.width * width), height: Math.round(crop.height * height) };
        const pad = resolveCanvasPad({ ...NO_CANVAS, aspect }, content.width, content.height);
        expect(pad, `${width}×${height} ${aspect}`).toEqual(NO_CANVAS.pad);
        expect(getOutputDimensions({ width, height }, pad, crop)).toEqual(content);
      }
    }
    expect(resolveCanvasPad({ aspect: "1:1" }, 4001, 4000)).toEqual(NO_CANVAS.pad);
  });

  it("a crop more than that off it is widened, and so is one with margins of its own", () => {
    const outputOf = (canvas, w, h) => {
      const pad = resolveCanvasPad(canvas, w, h);
      const short = Math.min(w, h);
      return [w + (pad.left + pad.right) * short, h + (pad.top + pad.bottom) * short];
    };
    for (const [w, h] of [[4003, 4000], [4000, 4003], [300, 200]]) {
      const [outW, outH] = outputOf({ aspect: "1:1" }, w, h);
      expect(outW).toBeCloseTo(Math.max(w, h), 6);
      expect(outH).toBeCloseTo(Math.max(w, h), 6);
    }
    const [outW, outH] = outputOf({ pad: { top: 0.08, right: 0.08, bottom: 0.08, left: 0.08 }, aspect: "1:1" }, 4001, 4000);
    expect([outW, outH]).toEqual([expect.closeTo(4641, 6), expect.closeTo(4641, 6)]);
    const camera = { aspect: "1:1", mockup: { id: "sony-a7-iv", fit: "fill", rotation: "auto", layout: "screen" } };
    const [camW, camH] = outputOf(camera, 4001, 4000);
    expect(camW).toBeCloseTo(camH, 6);
  });

  it("a whole photo is fitted by the identity, whatever the window and its shape", () => {
    for (const viewport of VIEWPORTS) {
      for (const preview of PHOTOS) {
        const { placement, view } = opened(preview, viewport);
        expect(fitViewTransformToStage(view.rect, viewport, placement)).toBe(IDENTITY_VIEW_TRANSFORM);
      }
    }
  });

  it("a small crop is blown up to the stage, in its middle", () => {
    for (const viewport of VIEWPORTS) {
      for (const box of [{ x: 0, y: 0, width: 0.5, height: 1 }, { x: 0.7, y: 0.1, width: 0.1, height: 0.2 }]) {
        const { placement, view } = opened(photo, viewport, box);
        const fit = fitViewTransformToStage(view.rect, viewport, placement);
        const shown = transformOutputView(view, fit).rect;
        const stage = getStageBounds(viewport);
        expect(Math.max(shown.width / stage.width, shown.height / stage.height)).toBeCloseTo(0.94, 9);
        expect(shown.x + shown.width / 2).toBeCloseTo(placement.centerX, 6);
        expect(shown.y + shown.height / 2).toBeCloseTo(placement.centerY, 6);
      }
    }
    const { placement, view } = opened(photo, VIEWPORTS[0], { x: 0.4, y: 0.4, width: 0.1, height: 0.1 });
    expect(fitViewTransformToStage(view.rect, VIEWPORTS[0], placement).scale).toBeCloseTo(10, 6);
  });

  it("with margins the output is what is fitted", () => {
    const canvas = { pad: { top: 0.1, right: 0.1, bottom: 0.4, left: 0.1 } };
    const { placement, view } = opened(photo, VIEWPORTS[0], { x: 0, y: 0, width: 0.3, height: 1 }, canvas);
    const fit = fitViewTransformToStage(view.rect, VIEWPORTS[0], placement);
    const shown = transformOutputView(view, fit);
    expect(shown.rect.height).toBeCloseTo(getStageBounds(VIEWPORTS[0]).height * 0.94, 6);
    expect(shown.contentRect.width / shown.rect.width).toBeCloseTo(1 / 1.2, 9);
  });

  it("the window's placement is the whole photo's, crop or margins or not", () => {
    for (const preview of PHOTOS) {
      const { fitScale } = getBasePlacement(VIEWPORTS[0], preview);
      const stage = getStageBounds(VIEWPORTS[0]);
      expect(fitScale).toBe(Math.min(stage.width / preview.width, stage.height / preview.height) * 0.94);
    }
    // Not rounded to whole pixels: refitFactor asks for a crop box's.
    const stage = getStageBounds(VIEWPORTS[0]);
    expect(getBasePlacement(VIEWPORTS[0], { width: 0.4, height: 0.2 }).fitScale).toBe(Math.min(stage.width / 0.4, stage.height / 0.2) * 0.94);
  });
});

// Which steps an undo or redo fits the view anew for (viewAfterStep in
// state/editorView.js).
describe("outputs of one shape", () => {
  const base = {
    quarterTurns: 0, imageZoom: 1, cropRect: { x: 10, y: 10, width: 600, height: 400 },
    canvas: { pad: { top: 0, right: 0, bottom: 0, left: 0 }, aspect: null, mockup: null },
  };
  const box = (width, height) => ({ ...base.cropRect, width, height });
  const same = (patch) => outputShapeEquals(base, { ...base, ...patch });

  it("where the box is, and how far the crop tool is zoomed in, do not count", () => {
    expect(same({})).toBe(true);
    expect(same({ imageOffsetX: 120, imageOffsetY: -40, flipX: true, lut: { id: "a" } })).toBe(true);
    expect(same({ cropRect: { ...base.cropRect, x: 300 } })).toBe(true);
    expect(same({ imageZoom: 2.5, cropRect: box(1500, 1000) })).toBe(true);
  });

  it("a smaller crop, or another ratio, does", () => {
    expect(same({ cropRect: box(300, 400) })).toBe(false);
    expect(same({ cropRect: box(600, 300) })).toBe(false);
    expect(same({ cropRect: box(400, 400) })).toBe(false);
    expect(same({ imageZoom: 2 })).toBe(false); // the same box over half the photo
    expect(same({ cropRect: null })).toBe(false);
    expect(outputShapeEquals({ ...base, cropRect: null }, { ...base, cropRect: null })).toBe(true);
  });

  it("what a notch of the wheel does to a straightened photo's crop does not", () => {
    expect(same({ cropRect: box(600 * 1.0027, 400 * 1.0027) })).toBe(true);
    expect(same({ cropRect: box(600 * 1.006, 400 * 1.006) })).toBe(false);
  });

  it("a turn onto its side does, half a turn does not", () => {
    for (const [quarterTurns, equal] of [[1, false], [-1, false], [2, true], [-2, true], [3, false]]) {
      expect(same({ quarterTurns }), `${quarterTurns}`).toBe(equal);
    }
    expect(outputShapeEquals({ ...base, quarterTurns: 1 }, { ...base, quarterTurns: -1 })).toBe(true);
  });

  it("margins, a ratio and a camera do; its colours do not", () => {
    const canvas = (patch) => same({ canvas: { ...base.canvas, ...patch } });
    expect(canvas({ pad: { bottom: 0.1 } })).toBe(false);
    expect(canvas({ aspect: "1:1" })).toBe(false);
    expect(canvas({ mockup: { id: "sony-a7-iv", fit: "fill", rotation: "auto", layout: "screen" } })).toBe(false);
    expect(canvas({ bg: { color: "#000000" }, photo: { radius: 10, shadow: 10 } })).toBe(true);
    expect(canvasShapeEquals(undefined, base.canvas)).toBe(true);
    expect(padEquals(null, { top: 0 })).toBe(true);
    expect(padEquals({ top: 0.1 }, {})).toBe(false);
  });
});
