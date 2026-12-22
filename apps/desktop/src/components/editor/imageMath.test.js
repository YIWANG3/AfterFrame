import { describe, expect, it } from "vitest";
import { createCenteredCrop } from "./cropMath";
import {
  aspectRatioOf, CANVAS_ASPECTS, canvasShapeEquals, fitViewTransformToStage,
  getBasePlacement, getNormalizedCrop, getStageBounds, IDENTITY_VIEW_TRANSFORM,
  layersInset, layersInsetFor, LAYERS_MIN_STAGE, outputShapeEquals, padEquals, resolveCanvasPad, stageCenterX,
  transformOutputView,
} from "./imageMath";
import { contentRect, getContentDims, getOutputDimensions, laidOut } from "./render/testing/legacyCuts";
import { aspectCrop, panCrop, straighten, zoomCrop } from "./state/cropGestures";
import { BASE_STATE } from "./state/editorStateModel";
import { placeEdit } from "./state/editorView";

// A straightened photo turns under an upright box, and what has to fit inside
// the photo is the box as the photo sees it, turned: a narrow box can be longer
// than the photo is high.
describe("the crop box as fractions of the photo", () => {
  const photo = { width: 3000, height: 1000 };
  const placement = getBasePlacement({ width: 1440, height: 900 }, photo);

  // What the crop tool makes of a box `width` × `height` (shares of the photo's
  // height), the photo turned by `freeAngle`, pushed by (dx, dy) screen pixels
  // and its scale slider at the minimum, or at `zoom`.
  function boxOf({ width, height, freeAngle, dx = 0, dy = 0, zoom = 0 }, of = photo) {
    const short = Math.min(of.width, of.height);
    const upright = { crop: { cx: 0.5, cy: 0.5, w: (width * short) / of.width, h: (height * short) / of.height }, zoom: 1, angle: 0 };
    const { crop } = panCrop(zoomCrop(straighten(upright, freeAngle, of), zoom, of), dx, dy, of, placement);
    const state = { crop, freeAngle };
    return { ...placeEdit(state, 1, of, placement), box: getNormalizedCrop(state) };
  }

  function expectBox(box, expected) {
    for (const [key, value] of Object.entries(expected)) expect(box[key], key).toBeCloseTo(value, 6);
  }

  it("a straightened photo's narrow box keeps its whole length", () => {
    // Full height × 1:5 at 45°: 235 × 1175 pixels of a photo 1000 high.
    // electron/ipc/saveFile.test.js saves this very box.
    const { box } = boxOf({ width: 0.2, height: 1, freeAngle: 45, dx: 150 });
    expectBox(box, { x: 0.273338, y: -0.087488, width: 0.078332, height: 1.174976 });
    expect(box.y + box.height / 2).toBeCloseTo(0.5, 9); // as much past the top as past the bottom
  });

  it("the same for a flat box on an upright photo, whichever way it is turned", () => {
    for (const freeAngle of [45, -45]) {
      const { box } = boxOf({ width: 1, height: 0.2, freeAngle }, { width: 1000, height: 3000 });
      expect(box.width, `${freeAngle}°`).toBeGreaterThan(1.1);
      expect(box.x, `${freeAngle}°`).toBeCloseTo((1 - box.width) / 2, 9);
    }
  });

  it("a straightened box past one edge of the photo stays where it is", () => {
    // Shorter than the photo, the photo pushed down until the turned box
    // touches its top: the upright box starts above it.
    const { box, cropRect, imageRect } = boxOf({ width: 0.1, height: 0.8, freeAngle: 45, dy: 400, zoom: 1 });
    expect(box.y).toBeLessThan(-0.05);
    expect(box.height).toBeCloseTo(0.8, 9);
    expect(imageRect.y + box.y * imageRect.height).toBeCloseTo(cropRect.y, 9);
  });

  it("the same for a panorama's whole crop, panned to its left end", () => {
    // No handle touched: the box is the photo's own shape, and long enough to
    // start before the photo does.
    const { box, cropRect, imageRect } = boxOf({ width: 3, height: 1, freeAngle: 45, dx: 1e4 });
    expect(box.x).toBeLessThan(-0.009);
    expect(box.width).toBeLessThan(1);
    expect(imageRect.x + box.x * imageRect.width).toBeCloseTo(cropRect.x, 9);
  });

  it("keeps a box reaching past the photo (a free angle) unclamped, as the crop is cut", () => {
    const crop = { cx: 0.5, cy: 0.5, w: 1.5, h: 1.25 };
    for (const freeAngle of [10, -0.1]) {
      expect(getNormalizedCrop({ crop, freeAngle })).toEqual({ x: -0.25, y: -0.125, width: 1.5, height: 1.25 });
    }
  });

  it("keeps one that may leave the photo (an agent's) where it is, upright too", () => {
    const crop = { cx: 0.25, cy: 0.5, w: 0.75, h: 1.25 };
    expect(getNormalizedCrop({ crop, freeAngle: 0, overflow: true })).toEqual({ x: -0.125, y: -0.125, width: 0.75, height: 1.25 });
  });

  it("without an angle the box stays inside the photo", () => {
    expect(getNormalizedCrop({ crop: { cx: 0.5, cy: 0.5, w: 1.5, h: 1.25 }, freeAngle: 0 })).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    expect(getNormalizedCrop({ crop: { cx: 0.375, cy: 0.5, w: 0.25, h: 0.5 }, freeAngle: 0 }))
      .toEqual({ x: 0.25, y: 0.25, width: 0.25, height: 0.5 });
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
    const crop = { cx: box.x + box.width / 2, cy: box.y + box.height / 2, w: box.width, h: box.height };
    const { outputView: view, ...on } = placeEdit(laidOut({ crop, freeAngle: 0, canvas }, preview), 1, preview, placement);
    return { ...on, placement, view };
  }

  it("without margins is the crop box, on the photo", () => {
    const { cropRect, imageRect, view } = opened(photo, VIEWPORTS[0], { x: 0, y: 0, width: 0.5, height: 1 });
    expect(view.rect).toEqual(cropRect);
    expect(view.contentRect).toEqual(cropRect);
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
    quarterTurns: 0, crop: { cx: 0.4, cy: 0.5, w: 0.6, h: 0.4 },
    canvas: { pad: { top: 0, right: 0, bottom: 0, left: 0 }, aspect: null, mockup: null },
  };
  const same = (patch) => outputShapeEquals(base, { ...base, ...patch });
  const box = (w, h) => same({ crop: { ...base.crop, w, h } });

  it("where the box is, its angle and what is done to the photo do not count", () => {
    expect(same({})).toBe(true);
    expect(same({ flipX: true, freeAngle: 4, lut: { id: "a" } })).toBe(true);
    expect(same({ crop: { ...base.crop, cx: 0.7, cy: 0.3 } })).toBe(true);
  });

  it("a smaller crop, or another ratio, does", () => {
    for (const [w, h] of [[0.3, 0.4], [0.6, 0.3], [0.4, 0.4], [0.3, 0.2]]) expect(box(w, h)).toBe(false);
  });

  it("one that is off by less than half a percent does not", () => {
    expect(box(0.6 * 1.0027, 0.4 * 1.0027)).toBe(true);
    expect(box(0.6 * 1.006, 0.4 * 1.006)).toBe(false);
    // A preview of 2200×1467, as a camera's 3:2 comes out: 3:2 is 1466.67 of it high.
    const photo = { width: 2200, height: 1467 };
    const whole = { ...base, crop: BASE_STATE.crop };
    const { crop } = aspectCrop({ crop: whole.crop, zoom: 1, angle: 0 }, "3:2", photo);
    expect(crop).not.toEqual(whole.crop);
    expect(outputShapeEquals(whole, { ...whole, crop })).toBe(true);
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

// The layers panel open on the stage's left: the stage is laid out as in a window that
// much narrower, moved right by as much.
describe("the stage, with what it gives up on its left", () => {
  const WINDOWS = [{ width: 1440, height: 889 }, { width: 1024, height: 684 }, { width: 1080, height: 720 }, { width: 1440.5, height: 900.25 }];
  const preview = { width: 2200, height: 1467 };

  it("gives up 264 px to the panel while it is open, none while it is closed", () => {
    expect([layersInset(true), layersInset(false)]).toEqual([264, 0]);
  });

  it("is to the bit what it was without a left, at 0", () => {
    for (const size of WINDOWS) {
      const at0 = { ...size, left: 0 };
      // As it was worked out before there was a left.
      const width = Math.max(200, size.width - 320 - 24 - 48 * 2);
      expect(getStageBounds(at0)).toEqual(getStageBounds(size));
      expect(getStageBounds(size).width).toBe(width);
      expect(getBasePlacement(at0, preview)).toEqual(getBasePlacement(size, preview));
      expect(getBasePlacement(size, preview).centerX).toBe(48 + width / 2 - 26);
      expect(stageCenterX(size)).toBe(getBasePlacement(size, preview).centerX);
    }
  });

  it("is 264 px narrower with the panel open, and its middle half that further right", () => {
    for (const size of WINDOWS) {
      const closed = { ...size, left: 0 };
      const opened = { ...size, left: layersInset(true) };
      expect(getStageBounds(closed).width - getStageBounds(opened).width).toBeCloseTo(264, 9);
      expect(getStageBounds(opened).height).toBe(getStageBounds(closed).height);
      const [a, b] = [getBasePlacement(closed, preview), getBasePlacement(opened, preview)];
      expect(b.centerX - a.centerX).toBeCloseTo(132, 9);
      expect(b.centerY).toBe(a.centerY);
      expect(stageCenterX(opened)).toBe(b.centerX);
      // Its right edge stays where it was: the stage gives up its left only.
      expect(b.centerX + getStageBounds(opened).width / 2).toBeCloseTo(a.centerX + getStageBounds(closed).width / 2, 9);
    }
  });

  it("is no narrower than 200 px however much it gives up, and begins where it is given up", () => {
    const narrow = { width: 700, height: 500 };
    expect(getStageBounds({ ...narrow, left: 0 }).width).toBe(260);
    expect(getStageBounds({ ...narrow, left: 264 }).width).toBe(200);
    expect(stageCenterX({ ...narrow, left: 264 })).toBe(264 + 48 + 100 - 26);
  });

  it("gives the panel its room where that leaves the stage 280 px, and none in a narrower window unless forced", () => {
    // CI's window keeps 320; 1080 pt at a UI scale of 1.25 is 864 px, which would keep 160.
    expect(LAYERS_MIN_STAGE).toBe(280);
    expect(layersInsetFor({ width: 1024, height: 684 }, { open: true })).toBe(264);
    expect(layersInsetFor({ width: 984, height: 684 }, { open: true })).toBe(264);
    expect(layersInsetFor({ width: 983.5, height: 684 }, { open: true })).toBe(0);
    expect(layersInsetFor({ width: 864, height: 576 }, { open: true })).toBe(0);
    expect(layersInsetFor({ width: 864, height: 576 }, { open: true, forced: true })).toBe(264);
    // Collapsed is collapsed in any window; before it is measured, open is open.
    expect(layersInsetFor({ width: 1440, height: 889 }, { open: false })).toBe(0);
    expect(layersInsetFor({ width: 1440, height: 889 })).toBe(0);
    expect(layersInsetFor({ width: 0, height: 0 }, { open: true })).toBe(264);
  });
});
