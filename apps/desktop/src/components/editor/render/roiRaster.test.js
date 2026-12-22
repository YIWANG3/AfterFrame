import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createRoiStore, drawnWhole, paintRoi, planRoi, renderRoi, roiContentRect, roiCovers, roiDense, roiGradeKey, roiPaint,
  roiRectInS2n, roiServes,
} from "./roiRaster";
import { pictureCutOf } from "./renderPlan";
import {
  affine, cropFits, d4Dims, d4MapNorm, geometryFromLegacy, makeFrames, mirrorGeometry, turnGeometry,
} from "../../../../shared/editGeometry.mjs";

const MB = 1024 * 1024;
const D4 = [0, 1, 2, 3].flatMap((q) => [false, true].map((flop) => ({ q, flop })));
const ANGLES = [0, 12.5, -30];

// Off-centre on both axes and not square, so a mixed-up axis or sign shows. The
// first is drawn smaller than the photo, the second pixel for pixel, the third
// reaches the photo's corner.
const CROPS = {
  wide: { cx: 0.4375, cy: 0.5625, w: 0.5, h: 0.4 },
  tight: { cx: 0.41, cy: 0.6, w: 0.2, h: 0.17 },
  corner: { cx: 0.8, cy: 0.775, w: 0.4, h: 0.45 },
};

// 24 MP, odd on both sides, so that no size comes out even by luck.
const S1 = { w: 6007, h: 4001 };
const PREVIEW_SCALE = 2200 / S1.w;

// No DOM here: the photo is whatever stands in for an <img>.
class Photo {
  constructor({ w, h } = S1) {
    this.naturalWidth = w;
    this.naturalHeight = h;
  }
}

// A canvas that draws nothing and keeps what it was told.
function recordingCanvas() {
  const draws = [];
  const context = { draws, drawImage(...args) { draws.push({ args, quality: context.imageSmoothingQuality }); } };
  return { width: 0, height: 0, draws, getContext: () => context };
}

beforeEach(() => {
  vi.stubGlobal("HTMLImageElement", Photo);
  vi.stubGlobal("document", { createElement: recordingCanvas });
});
afterEach(() => vi.unstubAllGlobals());

const geometry = (patch = {}) => ({ ...geometryFromLegacy(), ...patch });
const framesOf = (patch, s1 = S1) => makeFrames(geometry(patch), { s1 });

function plan(patch, options = {}) {
  return planRoi({ source: options.source ?? new Photo(), frames: framesOf(patch), previewScale: PREVIEW_SCALE, ...options });
}

// Every orientation × angle × the crops that stay inside the photo there.
const CASES = D4.flatMap((orient) => ANGLES.flatMap((angle) => Object.entries(CROPS).map(([name, crop]) => {
  const patch = { orient, angle, crop };
  return { patch, name, label: `q${orient.q}${orient.flop ? " mirrored" : ""} ${angle}° ${name}` };
}))).filter(({ patch }) => cropFits(geometry(patch), d4Dims(patch.orient, S1.w, S1.h)));

function expectPoint([x, y], [ex, ey], label) {
  expect(Math.abs(x - ex), `${label}: x ${x} for ${ex}`).toBeLessThan(1e-9);
  expect(Math.abs(y - ey), `${label}: y ${y} for ${ey}`).toBeLessThan(1e-9);
}

// The same numbers every run.
function randomPoints(count, box) {
  let seed = 20261202;
  const next = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  return Array.from({ length: count }, () => [box.x + next() * box.w, box.y + next() * box.h]);
}

describe("planRoi: is a raster worth it", () => {
  it("not for the whole photo, which the preview shows as sharp as a raster would", () => {
    expect(plan()).toBe(null);
    for (const orient of D4) expect(plan({ orient })).toBe(null);
  });

  it("for half of it, yes", () => {
    const roi = plan({ crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 } });
    expect(roi.scale / PREVIEW_SCALE).toBeGreaterThan(1.9);
    // As sharp as a preview made from the cropped photo, to a step of rounding.
    expect(roi.scale * S1.w * 0.5).toBeGreaterThanOrEqual(2200);
    expect(roi.scale * S1.w * 0.5).toBeLessThan(2200 * 1.03);
  });

  it("from a tenth sharper than the preview on", () => {
    const at = (gain) => plan({ crop: { cx: 0.5, cy: 0.5, w: 1 / gain, h: 1 / gain } });
    expect(at(1.09)).toBe(null);
    expect(at(1.11)).not.toBe(null);
  });

  it("never for a photo the preview already has every pixel of, however tight the crop", () => {
    const frames = framesOf({ crop: CROPS.tight }, { w: 1600, h: 1000 });
    expect(planRoi({ source: new Photo(frames.s1), frames, previewScale: 1 })).toBe(null);
  });

  it("never upscales the photo", () => {
    expect(plan({ crop: CROPS.tight }).scale).toBe(1);
  });

  it("only from the photo itself: not from what it was downsampled to, nor any other canvas", () => {
    const crop = CROPS.wide;
    expect(plan({ crop }, { source: new Photo() })).not.toBe(null);
    expect(plan({ crop }, { source: Object.assign(new Photo(), { downsampled: true }) })).toBe(null);
    // The editor's canvases carry their size as a photo does (useEditorImage).
    const canvas = { ...recordingCanvas(), naturalWidth: S1.w, naturalHeight: S1.h };
    expect(plan({ crop }, { source: { ...canvas, downsampled: true } })).toBe(null);
    expect(plan({ crop }, { source: canvas })).toBe(null);
    vi.stubGlobal("HTMLImageElement", undefined);
    expect(plan({ crop }, { source: new Photo() })).toBe(null);
  });

  it("not with frames of another size than the photo's: they name another part of it", () => {
    const s1 = { w: 6000, h: 4000 };
    const at = (size) => planRoi({
      source: new Photo(s1), frames: framesOf({ crop: CROPS.wide }, size), previewScale: 2200 / s1.w,
    });
    expect(at(s1)).not.toBe(null);
    expect(at({ w: 2200, h: 1467 })).toBe(null); // the preview's
    expect(at({ w: 9504, h: 6336 })).toBe(null); // another photo's
    expect(at({ w: 6000, h: 4500 })).toBe(null);
    expect(at({ w: 5400, h: 4000 })).toBe(null);
  });

  it("not for a crop off the photo altogether", () => {
    expect(plan({ crop: { cx: 1.6, cy: 0.5, w: 0.2, h: 0.2 } })).toBe(null);
  });
});

describe("planRoi: what is cut", () => {
  it("has cases to speak of", () => {
    for (const orient of D4) {
      for (const angle of ANGLES) {
        const names = CASES.filter(({ patch }) => patch.orient === orient && patch.angle === angle).map(({ name }) => name);
        expect(names).toEqual(angle ? ["wide", "tight"] : ["wide", "tight", "corner"]);
      }
    }
  });

  it("the content and 5% around it, out to whole steps of 64 px", () => {
    const frames = framesOf({ crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 } }, { w: 6000, h: 4000 });
    const roi = planRoi({ source: new Photo(frames.s1), frames, previewScale: 2200 / 6000 });
    // 1500…4500 × 1000…3000 → 1350…4650 × 900…3100
    expect(roi.box).toEqual({ x: 21 * 64, y: 14 * 64, w: (73 - 21) * 64, h: (49 - 14) * 64 });
    expect(roi.scale).toBe(2200 / (46 * 64));
    expect(roi.size).toEqual({ w: Math.round(3328 * roi.scale), h: Math.round(2240 * roi.scale) });
  });

  it("covers the content's four corners at every orientation and angle, with room to spare, and no more than it needs", () => {
    for (const { patch, label } of CASES) {
      const frames = framesOf(patch);
      const { box } = plan(patch);
      const quad = affine.quad(frames.M("S3", "S1"), { x: 0, y: 0, w: frames.s3.w, h: frames.s3.h });
      const need = affine.bbox(quad);
      for (const [start, length, needStart, needLength, limit] of [
        [box.x, box.w, need.x, need.w, S1.w], [box.y, box.h, need.y, need.h, S1.h],
      ]) {
        const [low, high] = [needStart - needLength * 0.05, needStart + needLength * 1.05];
        expect(start, label).toBeLessThanOrEqual(Math.max(0, low) + 1e-3);
        expect(start + length, label).toBeGreaterThanOrEqual(Math.min(limit, high) - 1e-3);
        expect(start, label).toBeGreaterThan(low - 64.001);
        expect(start + length, label).toBeLessThan(high + 64.001);
        expect(start, label).toBeGreaterThanOrEqual(0);
        expect(start + length, label).toBeLessThanOrEqual(limit);
        expect(Number.isInteger(start) && Number.isInteger(length), label).toBe(true);
      }
    }
  });

  it("ends at the photo's edge, not at a step past it", () => {
    const { box } = plan({ crop: CROPS.corner });
    expect([box.x + box.w, box.y + box.h]).toEqual([S1.w, S1.h]);
    // A straightened one whose corners stick out of the photo, too.
    const over = plan({ angle: 12.5, crop: { cx: 0.2, cy: 0.2, w: 0.4, h: 0.4 } }).box;
    expect([over.x, over.y]).toEqual([0, 0]);
  });
});

describe("planRoi: how many pixels", () => {
  it("takes about 16 MB for a 3:2 crop, 33 MB at 45°, and 50 MB for a square one there, the worst", () => {
    const s1 = { w: 9504, h: 6336 };
    const bytes = (angle, crop) => {
      const frames = framesOf({ angle, crop }, s1);
      const { size } = planRoi({ source: new Photo(s1), frames, previewScale: 2200 / s1.w });
      return (size.w * size.h * 4) / MB;
    };
    const half = { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 };
    expect(bytes(0, half)).toBeGreaterThan(14);
    expect(bytes(0, half)).toBeLessThan(18);
    expect(bytes(45, half)).toBeGreaterThan(29);
    expect(bytes(45, half)).toBeLessThan(35);
    // How far the steps reach depends on where the box lies and how long it is.
    const squares = [];
    for (let edge = 2200; edge <= 2500; edge += 4) {
      for (let off = 0; off < 64; off += 4) {
        squares.push(bytes(45, { cx: 0.5 + off / s1.w, cy: 0.5 + off / s1.h, w: edge / s1.w, h: edge / s1.h }));
      }
    }
    expect(Math.max(...squares)).toBeGreaterThan(48);
    expect(Math.max(...squares)).toBeLessThan(52);
  });

  it("goes down a tier when one raster would be over the limit, in bytes or on an edge", () => {
    const patch = { crop: CROPS.wide };
    const full = plan(patch, { previewScale: 0.05 });
    const bytes = ({ size }) => size.w * size.h * 4;

    const small = plan(patch, { previewScale: 0.05, maxEntryBytes: bytes(full) - 1 });
    expect(small.scale).toBe(full.scale / Math.SQRT2);
    expect(bytes(small)).toBeLessThan(bytes(full) * 0.51);
    expect(small.box).toEqual(full.box);
    expect(small.key).not.toBe(full.key);

    const short = plan(patch, { previewScale: 0.05, maxEdge: full.size.w / 3 });
    expect(short.size.w).toBeLessThanOrEqual(full.size.w / 3);
    expect(short.size.w).toBeGreaterThan(full.size.w / 3 / Math.SQRT2 - 1);

    expect(plan(patch, { previewScale: 0.05, maxEntryBytes: bytes(full), maxEdge: full.size.w })).toEqual(
      { ...full, key: expect.any(String) },
    );
  });

  it("is under the limits by default whatever is asked for, and gives up when what is left is no sharper than the preview", () => {
    const s1 = { w: 40000, h: 30000 };
    const frames = framesOf({ crop: CROPS.wide }, s1);
    const ask = (previewScale) => planRoi({ source: new Photo(s1), frames, previewScale, targetEdge: 20000 });
    const { scale, size } = ask(0.05);
    expect(size.w * size.h * 4).toBeLessThanOrEqual(96 * MB);
    expect(size.w * size.h * 4).toBeGreaterThan(48 * MB);
    expect(Math.max(size.w, size.h)).toBeLessThanOrEqual(8192);
    expect(ask(0.6)).toBe(null);
    expect(ask(scale / 1.05)).toBe(null); // what is left is sharper, but not by a tenth
    // A strip's bytes are few: its long edge is what is limited, whichever way it lies.
    for (const [w, h, long] of [[40000, 2000, "w"], [2000, 40000, "h"]]) {
      const crop = { cx: 0.5, cy: 0.5, w: long === "w" ? 0.5 : 0.2, h: long === "w" ? 0.2 : 0.5 };
      const roi = planRoi({
        source: new Photo({ w, h }), frames: framesOf({ crop }, { w, h }), previewScale: 0.05, targetEdge: 20000,
      });
      expect(roi.size[long]).toBeLessThanOrEqual(8192);
      expect(roi.size[long]).toBeGreaterThan(8192 / Math.SQRT2);
    }
  });
});

describe("planRoi: the key", () => {
  const source = new Photo();
  const key = (patch, options) => plan(patch, { source, ...options }).key;
  const base = { angle: 0, crop: CROPS.wide };

  it("is the same for the same plan", () => {
    expect(key(base)).toBe(key({ ...base, crop: { ...CROPS.wide } }));
  });

  it("changes with the source, as an object", () => {
    expect(key(base, { source: new Photo() })).not.toBe(key(base));
  });

  it("changes with the box and with the scale", () => {
    expect(key({ crop: { ...CROPS.wide, cx: 0.45 } })).not.toBe(key(base));
    expect(key(base, { targetEdge: 1800 })).not.toBe(key(base));
  });

  it("does not change with a turn or a mirror of what is on screen: the photo's pixels are the same", () => {
    for (const angle of ANGLES) {
      for (const crop of [CROPS.wide, CROPS.tight, { cx: 0.4, cy: 0.5, w: 0.512, h: 0.4 }]) {
        let turned = geometry({ angle, crop });
        const expected = planRoi({ source, frames: makeFrames(turned, { s1: S1 }), previewScale: PREVIEW_SCALE }).key;
        const seen = new Set();
        for (const step of ["turn", "turn", "turn", "turn", "mirror", "turn", "turn", "turn"]) {
          turned = step === "turn" ? turnGeometry(turned, 1) : mirrorGeometry(turned, "h");
          seen.add(`${turned.orient.q}${turned.orient.flop}`);
          expect(planRoi({ source, frames: makeFrames(turned, { s1: S1 }), previewScale: PREVIEW_SCALE }).key).toBe(expected);
        }
        expect(seen.size).toBe(8);
      }
    }
  });

  it("does not change with rounding errors where an edge lies on a step", () => {
    // The content is 384…2944 × 960…2240, so every edge 5% out is on a step, and
    // 2560 px long, which is 40.
    const s1 = { w: 4800, h: 3200 };
    const photo = new Photo(s1);
    const planAt = (crop) => planRoi({ source: photo, frames: framesOf({ crop }, s1), previewScale: 2200 / 4800 });
    const at = (crop) => planAt(crop).key;
    const exact = { cx: 1664 / 4800, cy: 0.5, w: 2560 / 4800, h: 0.4 };
    expect(planAt(exact)).toMatchObject({ box: { x: 256, y: 896, w: 2816, h: 1408 }, scale: 2200 / 2560 });
    // Every edge and the scale, in full: a key that leaves one out shows another crop's pixels.
    expect(at(exact)).toMatch(/^\d+\|256,896,2816,1408\|0\.859375$/);
    for (const off of [1e-13, -1e-13]) {
      for (const field of ["cx", "cy", "w", "h"]) expect(at({ ...exact, [field]: exact[field] + off })).toBe(at(exact));
    }
  });

  it("stays while the crop drifts by a few pixels, as it does in a drag", () => {
    const keys = new Set();
    for (let k = 0; k < 8; k += 1) keys.add(key({ angle: 12.5, crop: { ...CROPS.wide, w: 0.5 + (k * 4) / S1.w } }));
    expect(keys.size).toBeLessThanOrEqual(3);
  });

  it("a graded copy's names the raster, the LUT and the version of its file", () => {
    const roiKey = key(base);
    const graded = roiGradeKey(roiKey, { id: "pack/Film.cube", revision: "1" });
    expect(graded).toBe(`${roiKey}|pack/Film.cube:1`);
    expect(roiGradeKey(roiKey, { id: "pack/Film.cube", revision: "2" })).not.toBe(graded);
    expect(roiGradeKey(key(base, { targetEdge: 1800 }), { id: "pack/Film.cube", revision: "1" })).not.toBe(graded);
  });
});

describe("renderRoi", () => {
  it("cuts the box out of the decoded photo in one draw, onto a canvas of the plan's size", () => {
    const source = new Photo();
    const roi = plan({ crop: CROPS.wide }, { source });
    const canvas = renderRoi(source, roi);
    expect([canvas.width, canvas.height]).toEqual([roi.size.w, roi.size.h]);
    expect(canvas.draws).toEqual([{
      args: [source, roi.box.x, roi.box.y, roi.box.w, roi.box.h, 0, 0, roi.size.w, roi.size.h], quality: "high",
    }]);
    expect(canvas.draws[0].args[0]).toBe(source);
  });

  it("draws a plan of scale 1 pixel for pixel", () => {
    const source = new Photo();
    const [, , , sw, sh, , , dw, dh] = renderRoi(source, plan({ crop: CROPS.tight }, { source })).draws[0].args;
    expect([dw, dh]).toEqual([sw, sh]);
  });

  // R4's P1: a block of a photo drawn at its own pixels once is cut in a few ms after;
  // before, the first decodes and uploads all of it (the split tool decodes that one of
  // the file off the main thread instead).
  it("says the photo has been drawn whole since", () => {
    const source = new Photo();
    expect(drawnWhole(source)).toBe(false);
    renderRoi(source, plan({ crop: CROPS.wide }, { source }));
    expect(drawnWhole(source)).toBe(true);
    expect(drawnWhole(new Photo())).toBe(false);
  });
});

// The raster's px → S2n, where on the turned photo a pixel of it is shown: the canvas
// roiPaint turns it into, in the place roiRectInS2n gives that.
function displayOf(frames, roi) {
  const { size, matrix } = roiPaint(frames, roi);
  const rect = roiRectInS2n(frames, roi.box);
  return affine.mul(affine.translate(rect.x, rect.y), affine.scale(rect.w / size.w, rect.h / size.h), matrix);
}

// What catches a raster shown turned the wrong way, mirrored, shifted or off in
// size: a pixel of the photo, followed through what renderRoi drew and where the
// raster is shown, lands where the photo's own geometry puts it.
describe("roiPaint in the place roiRectInS2n gives it", () => {
  it("puts every pixel of the raster where the turned photo has it", () => {
    let uneven = 0;
    for (const { patch, label } of CASES) {
      const source = new Photo();
      const frames = framesOf(patch);
      const roi = plan(patch, { source });
      const [, sx, sy, sw, sh, dx, dy, dw, dh] = renderRoi(source, roi).draws[0].args;
      if (dw / sw !== dh / sh) uneven += 1; // the size is whole pixels, so the axes' scales differ a little
      const toRaster = ([x, y]) => [dx + ((x - sx) * dw) / sw, dy + ((y - sy) * dh) / sh];
      const display = displayOf(frames, roi);
      const photo = frames.M("S1", "S2n");
      for (const point of [...randomPoints(40, roi.box), ...randomPoints(10, { x: 0, y: 0, ...S1 })]) {
        const shown = affine.apply(display, toRaster(point));
        expectPoint(shown, affine.apply(photo, point), label);
        // The same by the plain law of turns and mirrors, not by the matrices.
        expectPoint(shown, d4MapNorm(patch.orient, point[0] / S1.w, point[1] / S1.h), label);
      }
    }
    expect(uneven).toBeGreaterThan(0);
  });

  it("tells every wrong orientation, and a shift of a pixel, from the right one", () => {
    const far = (m, n, box) => Math.max(...randomPoints(20, box).map((point) => {
      const [a, b] = [affine.apply(m, point), affine.apply(n, point)];
      return Math.hypot(a[0] - b[0], a[1] - b[1]);
    }));
    for (const { patch, label } of CASES) {
      const frames = framesOf(patch);
      const roi = plan(patch);
      const raster = { x: 0, y: 0, ...roi.size };
      const right = displayOf(frames, roi);
      for (const orient of D4) {
        if (orient.q === patch.orient.q && orient.flop === patch.orient.flop) continue;
        expect(far(displayOf(framesOf({ ...patch, orient }), roi), right, raster), label).toBeGreaterThan(0.01);
      }
      const shifted = { ...roi, box: { ...roi.box, x: roi.box.x + 1 } };
      expect(far(displayOf(frames, shifted), right, raster), label).toBeGreaterThan(1e-4);
    }
  });

  it("is the canvas roiPaint turns the raster into, in the place roiRectInS2n gives it", () => {
    for (const { patch, label } of CASES) {
      const frames = framesOf(patch);
      const roi = plan(patch);
      const paint = roiPaint(frames, roi);
      // The turned raster fills the canvas and is not resampled.
      expect(paint.matrix.every(Number.isInteger), label).toBe(true);
      expect(affine.bbox(affine.quad(paint.matrix, { x: 0, y: 0, ...roi.size })), label).toEqual({ x: 0, y: 0, ...paint.size });
      const rect = roiRectInS2n(frames, roi.box);
      const shown = affine.bbox(affine.quad(displayOf(frames, roi), { x: 0, y: 0, ...roi.size }));
      for (const field of ["x", "y", "w", "h"]) expect(shown[field], label).toBeCloseTo(rect[field], 9);
      // Not squashed: the canvas has the shape of its place on the photo, to the
      // rounding of its size.
      const { s2 } = frames;
      expect((rect.w * s2.w) / (rect.h * s2.h) / (paint.size.w / paint.size.h), label).toBeCloseTo(1, 2);
    }
  });

  it("has the content inside the raster's place: the crop is covered", () => {
    for (const { patch, label } of CASES) {
      const frames = framesOf(patch);
      const rect = roiRectInS2n(frames, plan(patch).box);
      const content = affine.quad(frames.M("S3", "S2n"), { x: 0, y: 0, w: frames.s3.w, h: frames.s3.h });
      for (const [x, y] of content) {
        expect(x, label).toBeGreaterThanOrEqual(rect.x - 1e-9);
        expect(x, label).toBeLessThanOrEqual(rect.x + rect.w + 1e-9);
        expect(y, label).toBeGreaterThanOrEqual(rect.y - 1e-9);
        expect(y, label).toBeLessThanOrEqual(rect.y + rect.h + 1e-9);
      }
    }
  });
});

describe("roiRectInS2n", () => {
  it("turns the photo's fractions with it", () => {
    const s1 = { w: 4000, h: 2000 };
    const box = { x: 400, y: 200, w: 800, h: 1000 }; // 0.1…0.3 × 0.1…0.6
    const rectOf = (orient) => roiRectInS2n(framesOf({ orient }, s1), box);
    const close = (rect, [x, y, w, h]) => ["x", "y", "w", "h"].forEach(
      (field, i) => expect(rect[field]).toBeCloseTo([x, y, w, h][i], 12),
    );
    close(rectOf({ q: 0, flop: false }), [0.1, 0.1, 0.2, 0.5]);
    close(rectOf({ q: 0, flop: true }), [0.7, 0.1, 0.2, 0.5]);
    close(rectOf({ q: 1, flop: false }), [0.4, 0.1, 0.5, 0.2]);
    close(rectOf({ q: 2, flop: false }), [0.7, 0.4, 0.2, 0.5]);
    close(rectOf({ q: 3, flop: false }), [0.1, 0.7, 0.5, 0.2]);
  });
});

// When a raster there is already does, and no other is made: it stays the picture
// while the crop drifts, and nothing is made with every move of a drag.
describe("roiContentRect", () => {
  // What the draft is cut of the raster (stageDraft.js): px of the canvas it is shown on.
  const cutOfRaster = (patch, frames, roi) => (
    pictureCutOf(geometry(patch), { s1: S1, size: roiPaint(frames, roi).size, whole: roiContentRect(frames, roi, null) })
  );
  // The crop as the editor has it: its top left corner, fractions of the turned photo.
  const normalized = ({ cx, cy, w, h }) => ({ x: cx - w / 2, y: cy - h / 2, width: w, height: h });

  it("is the crop where the raster is shown, put back on the canvas it is turned into", () => {
    for (const { patch, label } of CASES) {
      const roi = plan(patch);
      const frames = framesOf(patch);
      const crop = normalized(patch.crop);
      const rect = roiContentRect(frames, roi, crop);
      const { matrix } = roiPaint(frames, roi);
      const toPaint = affine.mul(matrix, affine.invert(displayOf(frames, roi)));
      const corner = (fx, fy) => affine.apply(toPaint, [crop.x + fx * crop.width, crop.y + fy * crop.height]);
      for (const [fx, fy] of [[0, 0], [1, 0], [1, 1], [0, 1], [0.5, 0.5]]) {
        // Fractions of the raster: its px run to thousands.
        const { w, h } = roiPaint(frames, roi).size;
        const [x, y] = corner(fx, fy);
        expectPoint([(rect.x + fx * rect.width) / w, (rect.y + fy * rect.height) / h], [x / w, y / h], `${label} ${fx},${fy}`);
      }
    }
  });

  it("lies inside the raster, where the crop is upright", () => {
    for (const { patch, label } of CASES.filter((c) => !c.patch.angle)) {
      const roi = plan(patch);
      const frames = framesOf(patch);
      const { w, h } = roiPaint(frames, roi).size;
      const r = cutOfRaster(patch, frames, roi);
      expect(r.x >= 0 && r.y >= 0 && r.x + r.width <= w && r.y + r.height <= h, label).toBe(true);
    }
  });

  it("of a raster with the photo's own pixels is what the save cuts", () => {
    let compared = 0;
    for (const { patch, label } of CASES) {
      const roi = plan(patch);
      if (roi.scale !== 1) continue;
      const frames = framesOf(patch);
      const { w: W, h: H } = frames.s2;
      const place = roiRectInS2n(frames, roi.box); // of the raster on the turned photo
      const r = cutOfRaster(patch, frames, roi);
      const saved = pictureCutOf(geometry(patch), { s1: S1, size: frames.s2 }); // pictureCut.test.js
      // Straightened, it begins on no whole pixel: the same to a thousandth of one.
      expect(Math.abs(r.x + Math.round(place.x * W) - saved.x), label).toBeLessThanOrEqual(patch.angle ? 1.1e-3 : 0);
      expect(Math.abs(r.y + Math.round(place.y * H) - saved.y), label).toBeLessThanOrEqual(patch.angle ? 1.1e-3 : 0);
      expect([r.width, r.height], label).toEqual([saved.width, saved.height]);
      compared += 1;
    }
    expect(compared).toBeGreaterThan(20);
  });

  it("is all of the canvas and more for the whole photo, which a raster of a part does not have", () => {
    const patch = { crop: CROPS.wide };
    const roi = plan(patch);
    const frames = framesOf(patch);
    const { w, h } = roiPaint(frames, roi).size;
    const r = roiContentRect(frames, roi, null);
    expect(r.x < 0 && r.y < 0 && r.x + r.width > w && r.y + r.height > h).toBe(true);
    expect(r).toEqual(roiContentRect(frames, roi, { x: 0, y: 0, width: 1, height: 1 }));
  });
});

describe("roiCovers and roiServes", () => {
  const source = new Photo();
  const at = (patch) => ({ roi: plan(patch, { source }), frames: framesOf(patch) });

  it("a raster covers the crop it was made for, at every orientation and angle", () => {
    for (const { patch, label } of CASES) {
      const { roi, frames } = at(patch);
      expect(roiCovers(roi, frames), label).toBe(true);
      expect(roiServes(roi, roi), label).toBe(true);
    }
  });

  it("and a turn or a mirror of it, where the photo's own pixels are the same", () => {
    let turned = geometry({ angle: 12.5, crop: CROPS.wide });
    const { roi } = at(turned);
    for (const step of ["turn", "turn", "mirror", "turn", "mirror"]) {
      turned = step === "turn" ? turnGeometry(turned, 1) : mirrorGeometry(turned, "h");
      expect(roiCovers(roi, framesOf(turned))).toBe(true);
    }
  });

  it("covers a crop that moved or grew within its outset, not one that went past it on any side", () => {
    const { roi } = at({ crop: CROPS.wide });
    // The box reaches at least 5% of the content past it, and at most a step more.
    const room = { x: 0.05 * CROPS.wide.w, y: 0.05 * CROPS.wide.h };
    const past = { x: room.x + 130 / S1.w, y: room.y + 130 / S1.h };
    for (const sign of [1, -1]) {
      for (const [field, axis] of [["cx", "x"], ["cy", "y"]]) {
        const moved = (by) => framesOf({ crop: { ...CROPS.wide, [field]: CROPS.wide[field] + sign * by } });
        expect(roiCovers(roi, moved(room[axis] * 0.99))).toBe(true);
        expect(roiCovers(roi, moved(past[axis]))).toBe(false);
      }
    }
    expect(roiCovers(roi, framesOf({ crop: { ...CROPS.wide, w: 0.54, h: 0.43 } }))).toBe(true);
    expect(roiCovers(roi, framesOf({ crop: { ...CROPS.wide, w: 0.6 } }))).toBe(false);
    expect(roiCovers(roi, framesOf({ crop: { ...CROPS.wide, h: 0.5 } }))).toBe(false);
    expect(roiCovers(roi, framesOf({ crop: CROPS.tight }))).toBe(true);
    expect(roiCovers(roi, framesOf({}))).toBe(false);
  });

  it("asks for nothing past the photo's edge, where there is nothing to show", () => {
    const { roi, frames } = at({ crop: CROPS.corner });
    expect(roi.box.x + roi.box.w).toBe(S1.w);
    expect(roiCovers(roi, frames)).toBe(true);
    expect(roiCovers(roi, framesOf({ crop: { ...CROPS.corner, cx: CROPS.corner.cx + 1e-9, w: CROPS.corner.w + 0.02 } }))).toBe(true);
  });

  it("at the left and the top edge as well, which a straightened crop reaches past", () => {
    const { roi, frames } = at({ angle: 12.5, crop: { cx: 0.1, cy: 0.1, w: 0.3, h: 0.3 } });
    const { x, y } = affine.bbox(affine.quad(frames.M("S3n", "S1"), { x: 0, y: 0, w: 1, h: 1 }));
    expect(Math.max(x, y)).toBeLessThan(-100);
    expect([roi.box.x, roi.box.y]).toEqual([0, 0]);
    expect(roiCovers(roi, frames)).toBe(true);
  });

  it("serves until another would be a tenth sharper, as the preview does", () => {
    const { roi } = at({ crop: CROPS.wide });
    const narrower = (w) => at({ crop: { ...CROPS.wide, w, h: 0.3 } }).roi;
    expect(roiServes(roi, narrower(0.47))).toBe(true);
    expect(roiServes(roi, narrower(0.42))).toBe(false);
    expect(roiServes(roi, at({ crop: CROPS.tight }).roi)).toBe(false);
    // One that is sharper than it need be does all the more.
    expect(roiServes(at({ crop: CROPS.tight }).roi, roi)).toBe(true);
  });

  // The split tool's picture of a tight crop on a large stage wants more of the photo's
  // pixels than the window's raster has (R4's C5): one at 0.6 of them is not drawn from
  // where the stage wants them all, nor one that gives less than a tenth under what it wants.
  it("is dense enough for a picture drawn at a scale when it gives no less than a tenth under it", () => {
    expect(roiDense({ scale: 0.6 }, 2.1)).toBe(false);
    expect(roiDense({ scale: 0.6 }, 0.66)).toBe(true);
    expect(roiDense({ scale: 0.6 }, 0.67)).toBe(false);
    expect(roiDense({ scale: 0.91 }, 1.4)).toBe(true);
    expect(roiDense({ scale: 1 }, 7)).toBe(true);
  });

  it("one raster lasts a straightened crop through many small changes of it", () => {
    const crops = Array.from({ length: 12 }, (_, k) => ({ angle: 12.5, crop: { ...CROPS.wide, w: 0.5 + (k * 12) / S1.w, h: 0.4 + (k * 8) / S1.h } }));
    const first = at(crops[0]).roi;
    expect(new Set(crops.map((patch) => at(patch).roi.key)).size).toBeGreaterThan(3);
    for (const patch of crops) {
      const { roi, frames } = at(patch);
      expect(roiCovers(first, frames) && roiServes(first, roi)).toBe(true);
    }
  });
});

describe("paintRoi", () => {
  // Where each draw puts the raster's corners, and how strongly.
  function paintedCanvas() {
    const draws = [];
    const clears = [];
    let transform = [1, 0, 0, 1, 0, 0];
    const context = {
      globalAlpha: 1,
      setTransform(...t) { transform = t; },
      clearRect(...rect) { clears.push({ rect, transform }); },
      drawImage(image, x, y) {
        const [a, b, c, d, e, f] = transform;
        const corner = (px, py) => [a * px + c * py + e, b * px + d * py + f];
        draws.push({ image, alpha: context.globalAlpha, from: corner(x, y), to: corner(x + image.width, y + image.height) });
      },
    };
    const canvas = { width: 0, height: 0, getContext: () => context };
    return { canvas, draws, clears, context };
  }
  const roiAt = (patch) => {
    const roi = plan(patch);
    return { ...roi, canvas: { width: roi.size.w, height: roi.size.h } };
  };

  it("draws the raster turned and mirrored as the photo is, corner to corner", () => {
    for (const orient of D4) {
      const patch = { orient, crop: CROPS.wide };
      const roi = roiAt(patch);
      const { canvas, draws } = paintedCanvas();
      expect(paintRoi(canvas, framesOf(patch), roi)).toBe(true);
      expect([canvas.width, canvas.height]).toEqual(orient.q % 2 ? [roi.size.h, roi.size.w] : [roi.size.w, roi.size.h]);
      expect(draws).toHaveLength(1);
      const [u0, v0] = d4MapNorm(orient, 0, 0);
      const [u1, v1] = d4MapNorm(orient, 1, 1);
      expect(draws[0]).toMatchObject({
        image: roi.canvas, alpha: 1,
        from: [u0 * canvas.width, v0 * canvas.height], to: [u1 * canvas.width, v1 * canvas.height],
      });
    }
  });

  it("draws it alone, over nothing of the one before", () => {
    const roi = roiAt({ crop: CROPS.wide });
    const frames = framesOf({ crop: CROPS.wide });
    const { canvas, draws, clears } = paintedCanvas();
    paintRoi(canvas, frames, roi);
    paintRoi(canvas, frames, roi);
    expect(draws.map((draw) => [draw.image, draw.alpha])).toEqual([[roi.canvas, 1], [roi.canvas, 1]]);
    expect(clears).toHaveLength(2); // what is part transparent is not drawn over the one before
  });

  it("clears all of the canvas, however the one before was turned", () => {
    const patch = { orient: { q: 1, flop: false }, crop: CROPS.wide };
    const roi = roiAt(patch);
    const { canvas, clears } = paintedCanvas();
    paintRoi(canvas, framesOf(patch), roi);
    paintRoi(canvas, framesOf(patch), roi);
    expect(canvas.width).not.toBe(canvas.height);
    expect(clears[1]).toEqual({ rect: [0, 0, canvas.width, canvas.height], transform: [1, 0, 0, 1, 0, 0] });
  });

  it("gives the canvas the raster's size, also where only one side is another", () => {
    const frames = framesOf({ crop: CROPS.wide });
    const { canvas } = paintedCanvas();
    for (const [w, h] of [[400, 300], [400, 200], [500, 200]]) {
      expect(paintRoi(canvas, frames, { size: { w, h }, canvas: { width: w, height: h } })).toBe(true);
      expect([canvas.width, canvas.height]).toEqual([w, h]);
    }
  });

  it("draws nothing of a raster that has been released", () => {
    const frames = framesOf({ crop: CROPS.wide });
    const gone = { width: 0, height: 0 };
    const { canvas, draws } = paintedCanvas();
    const roi = roiAt({ crop: CROPS.wide });
    expect(paintRoi(canvas, frames, { ...roi, canvas: gone })).toBe(false);
    expect(draws).toEqual([]);
  });
});

describe("createRoiStore", () => {
  const canvasOf = (bytes, name) => ({ name, width: bytes / 4, height: 1 });
  function store(maxBytes = 100) {
    const released = [];
    const roi = createRoiStore({ maxBytes, release: (canvas) => released.push(canvas.name) });
    const put = (name, bytes = 40) => roi.put(name, canvasOf(bytes, name));
    return { roi, put, released };
  }

  it("keeps canvases by key and counts their bytes", () => {
    const { roi, put, released } = store();
    const a = put("a", 40);
    expect(a.name).toBe("a");
    expect(roi.get("a")).toBe(a);
    expect(roi.get("b")).toBe(null);
    put("b", 60);
    expect(roi.bytes).toBe(100);
    expect(released).toEqual([]);
  });

  it("drops the least recently used until it is within its bytes, and releases each once", () => {
    const { roi, put, released } = store();
    put("a");
    put("b");
    roi.get("a"); // b is now the older one
    put("c");
    expect(released).toEqual(["b"]);
    expect(roi.bytes).toBe(80);
    put("d", 100);
    expect(released).toEqual(["b", "a", "c"]);
    expect(roi.bytes).toBe(100);
    expect(["a", "b", "c", "d"].map((key) => !!roi.get(key))).toEqual([false, false, false, true]);
  });

  it("counts a canvas by the size it was put with, not by what is left of it", () => {
    const { roi, put } = store();
    const a = put("a");
    a.width = 0;
    put("b", 100);
    expect(roi.bytes).toBe(100);
  });

  it("leaves alone what is pinned, until the pin moves on", () => {
    const { roi, put, released } = store();
    roi.pin("a", "a graded"); // before they exist
    put("a");
    put("a graded");
    put("b");
    put("c");
    expect(released).toEqual(["b"]); // the older of the two that may go
    expect(roi.bytes).toBe(120); // c, just put, stays though it is over
    roi.pin("c");
    expect(released).toEqual(["b", "a"]);
    expect(roi.bytes).toBe(80);
    roi.pin();
    put("d", 100);
    expect(released).toEqual(["b", "a", "a graded", "c"]);
  });

  it("evicts to a limit when told to, but nothing pinned", () => {
    const { roi, put, released } = store();
    put("a");
    put("b");
    roi.pin("a");
    roi.evict();
    expect(released).toEqual([]);
    roi.evict(0);
    expect(released).toEqual(["b"]);
    expect(roi.bytes).toBe(40);
  });

  it("a raster made twice: the first one stays, as someone may be reading it", () => {
    const { roi, put, released } = store();
    const first = put("a");
    expect(roi.put("a", canvasOf(40, "again"))).toBe(first);
    expect(released).toEqual(["again"]);
    expect(roi.put("a", first)).toBe(first);
    expect(released).toEqual(["again"]);
    expect(roi.bytes).toBe(40);
    // Made again counts as used.
    put("b");
    put("a");
    put("c");
    expect(released).toEqual(["again", "a", "b"]); // the canvas just put for "a", then the older of the two
  });

  it("drops a result that comes after a clear, and takes one begun since", () => {
    const { roi, put, released } = store();
    const before = roi.generation;
    expect(roi.put("a", canvasOf(40, "a"), before).name).toBe("a");
    roi.clear();
    expect(roi.put("b", canvasOf(40, "late"), before)).toBe(null);
    expect(released).toEqual(["a", "late"]);
    expect(roi.get("b")).toBe(null);
    expect(roi.bytes).toBe(0);
    expect(roi.put("b", canvasOf(40, "b"), roi.generation).name).toBe("b");
    // Late for a key that has been made again since: the new one is untouched.
    expect(roi.put("b", canvasOf(40, "later"), before)).toBe(null);
    expect(roi.get("b").name).toBe("b");
    expect(released).toEqual(["a", "late", "later"]);
    expect(put("c").name).toBe("c");
  });

  it("clears the pinned too, and works on afterwards (StrictMode runs the cleanup and then the effect again)", () => {
    const { roi, put, released } = store();
    roi.pin("a");
    put("a");
    put("b");
    roi.clear();
    expect(released).toEqual(["a", "b"]);
    expect(roi.bytes).toBe(0);
    roi.clear();
    expect(released).toEqual(["a", "b"]);
    put("a"); // no longer pinned
    put("c", 100);
    expect(released).toEqual(["a", "b", "a"]);
  });

  it("gives a released canvas's memory back by default, and holds 256 MB", () => {
    const roi = createRoiStore();
    const canvases = Array.from({ length: 9 }, (_, i) => roi.put(`${i}`, { width: 4096, height: 2048 })); // 32 MB each
    expect(roi.bytes).toBe(256 * MB);
    expect(canvases.map((canvas) => canvas.width)).toEqual([0, ...Array(8).fill(4096)]);
    roi.clear();
    expect(canvases.every((canvas) => canvas.width === 0 && canvas.height === 0)).toBe(true);
  });
});
