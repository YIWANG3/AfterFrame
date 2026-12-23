import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  affine, d4FromLegacy, geometryFromLegacy, makeFrames, rasterize,
} from "../../../../shared/editGeometry.mjs";
import { DECODE_DEADLINE_MS } from "./canvasHelpers";
import {
  MIN_REGION_EDGE, REGION_MAX_EDGE, photoRegionPng, planRegion, regionPlanOf, renderPhotoRegion,
} from "./renderPhotoRegion";

// The encoder is the test's: it says what it was given, or fails.
const encoder = vi.hoisted(() => ({ encodeCanvas: null }));
vi.mock("./encodeCanvas", () => ({ encodeCanvas: (...args) => encoder.encodeCanvas(...args) }));

const FLAGS = [false, true];
const LEGACY = [0, 1, 2, 3].flatMap((quarterTurns) => FLAGS.flatMap(
  (flipX) => FLAGS.map((flipY) => ({ quarterTurns, flipX, flipY })),
));
// The eight of them (the other eight are the same ones again).
const D4 = LEGACY.filter(({ flipY }) => !flipY);

const geometry = (patch = {}) => geometryFromLegacy({ normalizedCrop: { x: 0.1, y: 0.2, width: 0.7, height: 0.6 }, ...patch });
const WHOLE = { cx: 0.5, cy: 0.5, w: 1, h: 1 };
// Off centre, each in its own corner; inside the photo at 30° too.
const REGIONS = [
  { cx: 0.3, cy: 0.35, w: 0.22, h: 0.16 },
  { cx: 0.68, cy: 0.4, w: 0.1, h: 0.31 },
  { cx: 0.47, cy: 0.66, w: 0.3, h: 0.083 },
];
const S1 = { w: 6007, h: 4001 };

// Where the plan puts a photo point, and where it belongs: at its place in the
// content, about the content's middle (which is the raster's).
function misplaced(plan, s1) {
  const frames = makeFrames(plan.geometry, { s1 });
  const { size, scale } = plan;
  let worst = 0;
  for (const u of [0, 0.31, 0.77, 1]) {
    for (const v of [0, 0.18, 0.64, 1]) {
      const point = [u * s1.w, v * s1.h];
      const [x, y] = frames.P("S1", "S3")(point);
      const [px, py] = affine.apply(plan.matrix, point);
      worst = Math.max(
        worst,
        Math.abs(px - size.w / 2 - (x - frames.s3.w / 2) * scale),
        Math.abs(py - size.h / 2 - (y - frames.s3.h / 2) * scale),
      );
    }
  }
  return worst;
}

describe("planRegion", () => {
  const cases = D4.flatMap((turn) => [0, 12.5, -30].flatMap((freeAngle) => REGIONS.map((region) => ({ turn, freeAngle, region }))));

  it("puts the photo where it is on screen, at its own size", () => {
    for (const { turn, freeAngle, region } of cases) {
      const plan = planRegion({ geometry: geometry({ ...turn, freeAngle }), region, s1: S1 });
      expect(plan.scale).toBe(1);
      if (freeAngle) {
        expect(misplaced(plan, S1)).toBeLessThan(1e-9);
      } else {
        // Whole pixels, so half a pixel off at the most and nothing resampled.
        expect(plan.matrix.every(Number.isInteger)).toBe(true);
        expect(misplaced(plan, S1)).toBeLessThanOrEqual(0.5 + 1e-9);
      }
    }
  });

  it("puts the box corner to corner on the picture when it is made smaller, the sides rounded", () => {
    // Thin ones, where half a pixel of the short side is much of it: what that
    // takes must not be taken of the long side too.
    const thin = [
      { s1: { w: 8256, h: 5504 }, freeAngle: 0, region: { cx: 0.5, cy: 0.4, w: 1, h: 251 / 5504 } }, // 4096 × 124.5
      { s1: { w: 8256, h: 5504 }, freeAngle: 0, region: { cx: 0.4, cy: 0.5, w: 102 / 8256, h: 1 } },
      { s1: { w: 4200, h: 40 }, freeAngle: 0, region: { cx: 0.5, cy: 0.5, w: 1, h: 0.99 } },
      { s1: { w: 9000, h: 6000 }, freeAngle: -12.5, region: { cx: 0.5, cy: 0.5, w: 0.8, h: 0.02 } },
    ].flatMap((box) => D4.map((turn) => ({ ...box, turn, maxEdge: REGION_MAX_EDGE })));
    for (const { turn, freeAngle, region, s1 = S1, maxEdge = 300 } of [...cases, ...thin]) {
      const plan = planRegion({ geometry: geometry({ ...turn, freeAngle }), region, s1, maxEdge });
      const frames = makeFrames(plan.geometry, { s1 });
      const { w, h } = frames.s3;
      expect(plan.scale).toBeLessThan(1);
      expect(Math.max(plan.size.w, plan.size.h)).toBe(maxEdge);
      expect(Math.abs(plan.size.w - w * plan.scale)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(plan.size.h - h * plan.scale)).toBeLessThanOrEqual(0.5);
      const corners = affine.quad(affine.mul(plan.matrix, frames.M("S3", "S1")), { x: 0, y: 0, w, h });
      const own = affine.quad(affine.identity(), { x: 0, y: 0, ...plan.size });
      corners.forEach(([x, y], i) => {
        expect(Math.abs(x - own[i][0])).toBeLessThan(1e-9);
        expect(Math.abs(y - own[i][1])).toBeLessThan(1e-9);
      });
    }
  });

  it("would not pass with the turn or the mirror gone wrong", () => {
    const region = REGIONS[0];
    const turned = geometry({ quarterTurns: 1, flipX: true, freeAngle: 12.5 });
    const plan = planRegion({ geometry: turned, region, s1: S1 });
    const wrongWays = [
      { quarterTurns: 3, flipX: true }, // turned the other way
      { quarterTurns: 1 }, // not mirrored
      { quarterTurns: 1, flipX: true, flipY: true }, // mirrored once too often
    ];
    for (const wrong of wrongWays) {
      const other = planRegion({ geometry: { ...turned, orient: d4FromLegacy(wrong) }, region, s1: S1 });
      expect(misplaced({ ...plan, matrix: other.matrix }, S1)).toBeGreaterThan(100);
    }
  });

  // Told apart from the geometry it is built on: the picture on screen made by
  // hand, row by row, and the box cut out of it.
  it("copies the very pixels that are in the box on screen, turned and mirrored like it", () => {
    const W = 60;
    const H = 40;
    const photo = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => y * W + x));
    const mirror = { x: (rows) => rows.map((row) => [...row].reverse()), y: (rows) => [...rows].reverse() };
    const turnRight = (rows) => rows[0].map((_, x) => rows.map((row) => row[x]).reverse());
    for (const { quarterTurns, flipX, flipY } of LEGACY) {
      let onScreen = photo;
      if (flipX) onScreen = mirror.x(onScreen);
      if (flipY) onScreen = mirror.y(onScreen);
      for (let i = 0; i < quarterTurns; i += 1) onScreen = turnRight(onScreen);
      const box = { x: 5, y: 3, w: 13, h: 21 };
      const s2 = { w: onScreen[0].length, h: onScreen.length };
      const plan = planRegion({
        geometry: geometry({ quarterTurns, flipX, flipY }),
        region: { cx: (box.x + box.w / 2) / s2.w, cy: (box.y + box.h / 2) / s2.h, w: box.w / s2.w, h: box.h / s2.h },
        s1: { w: W, h: H },
      });
      expect(plan.size).toEqual({ w: box.w, h: box.h });
      const back = affine.invert(plan.matrix);
      const drawn = Array.from({ length: box.h }, (_, y) => Array.from({ length: box.w }, (_, x) => {
        const [px, py] = affine.apply(back, [x + 0.5, y + 0.5]);
        return photo[Math.floor(py)][Math.floor(px)];
      }));
      expect(drawn).toEqual(onScreen.slice(box.y, box.y + box.h).map((row) => row.slice(box.x, box.x + box.w)));
    }
  });

  it("is the crop box without a region, at the size a save has", () => {
    for (const turn of D4) {
      for (const freeAngle of [0, 7]) {
        const cropped = geometry({ ...turn, freeAngle });
        const plan = planRegion({ geometry: cropped, s1: { w: 2400, h: 1700 } });
        expect(plan.size).toEqual(rasterize(makeFrames(cropped, { s1: { w: 2400, h: 1700 } }), 1).size);
      }
    }
    expect(planRegion({ geometry: geometry({ normalizedCrop: null }), s1: { w: 600, h: 400 } }))
      .toMatchObject({ size: { w: 600, h: 400 }, scale: 1, matrix: affine.identity() });
  });

  it("never enlarges, and keeps the long edge to 4096", () => {
    const whole = geometry({ normalizedCrop: null });
    expect(REGION_MAX_EDGE).toBe(4096);
    expect(planRegion({ geometry: whole, s1: { w: 8256, h: 5504 } }).size).toEqual({ w: 4096, h: 2731 });
    expect(planRegion({ geometry: whole, s1: { w: 5504, h: 8256 } }).size).toEqual({ w: 2731, h: 4096 });
    expect(planRegion({ geometry: whole, s1: { w: 4096, h: 4096 } }).scale).toBe(1);
    expect(planRegion({ geometry: whole, s1: { w: 600, h: 600 } })).toMatchObject({ size: { w: 600, h: 600 }, scale: 1 });
    // The region is what is measured, not the photo.
    expect(planRegion({ geometry: whole, region: { ...WHOLE, w: 0.25, h: 0.25 }, s1: { w: 8256, h: 5504 } }))
      .toMatchObject({ size: { w: 2064, h: 1376 }, scale: 1 });
  });

  it("leaves no edge half-transparent: the whole photo covers the whole raster", () => {
    for (const turn of D4) {
      for (const s1 of [{ w: 8256, h: 5504 }, { w: 4800, h: 3200 }, { w: 6007, h: 4001 }, { w: 4097, h: 2000 }]) {
        const plan = planRegion({ geometry: geometry({ ...turn, normalizedCrop: null }), s1 });
        const drawn = affine.bbox(affine.quad(plan.matrix, { x: 0, y: 0, w: s1.w, h: s1.h }));
        expect(drawn.x).toBeLessThan(1e-9);
        expect(drawn.y).toBeLessThan(1e-9);
        expect(drawn.x + drawn.w).toBeGreaterThan(plan.size.w - 1e-9);
        expect(drawn.y + drawn.h).toBeGreaterThan(plan.size.h - 1e-9);
      }
    }
  });

  it("calls a box too small by the pixels it has, on either side", () => {
    const s1 = { w: 1000, h: 1000 };
    const at = (w, h) => planRegion({ geometry: geometry(), region: { cx: 0.5, cy: 0.5, w: w / 1000, h: h / 1000 }, s1 }).tooSmall;
    expect(MIN_REGION_EDGE).toBe(32);
    expect(at(32, 32)).toBe(false);
    expect(at(31, 200)).toBe(true);
    expect(at(200, 31)).toBe(true);
    // Without a region it is the crop that counts.
    expect(planRegion({ geometry: geometry({ normalizedCrop: { x: 0, y: 0, width: 0.02, height: 1 } }), s1 }).tooSmall).toBe(true);
  });

  it("is the same for the same region whatever the crop box and the ratio", () => {
    for (const freeAngle of [0, 12.5]) {
      const before = planRegion({ geometry: geometry({ quarterTurns: 1, freeAngle }), region: REGIONS[0], s1: S1 });
      const after = planRegion({
        geometry: geometry({ quarterTurns: 1, freeAngle, normalizedCrop: { x: 0.4, y: 0.4, width: 0.2, height: 0.3 }, aspectKey: "3:2" }),
        region: REGIONS[0],
        s1: S1,
      });
      expect(after.matrix).toEqual(before.matrix);
      expect(after.size).toEqual(before.size);
    }
  });
});

// Canvases that write down what they are told.
let canvases;
function recordCanvases() {
  canvases = [];
  vi.stubGlobal("document", {
    createElement: (tag) => {
      const calls = [];
      const context = {
        setTransform: (...args) => calls.push(["setTransform", ...args]),
        drawImage: (...args) => calls.push(["drawImage", ...args]),
        set globalAlpha(v) { calls.push(["globalAlpha", v]); },
        set globalCompositeOperation(v) { calls.push(["globalCompositeOperation", v]); },
      };
      const canvas = { tag, width: 0, height: 0, calls, context, asked: [], getContext: (...args) => { canvas.asked.push(args); return context; } };
      canvases.push(canvas);
      return canvas;
    },
  });
}

describe("the region's plan", () => {
  // The layer of a document of the photo alone, at its geometry stage: planRegion's
  // numbers, so the very pixels the region had before it was a plan.
  it("is planRegion's size and matrix, for every turn, angle and region", () => {
    for (const turn of D4) {
      for (const freeAngle of [0, 12.5]) {
        for (const region of [null, ...REGIONS]) {
          const g = geometry({ ...turn, freeAngle });
          const { size, matrix, tooSmall } = planRegion({ geometry: g, region, s1: S1 });
          const plan = regionPlanOf({ geometry: g, region, s1: S1 });
          const [image] = plan.ops;
          expect(plan.ops).toHaveLength(1);
          expect(plan.size).toEqual(size);
          expect(image.source.matrix).toEqual(matrix);
          expect(image.tooSmall).toBe(tooSmall);
          expect(image.adjust).toEqual([]);
        }
      }
    }
  });

  it("is as long as it is asked for, 4096 px where nobody says", () => {
    const s1 = { w: 8256, h: 5504 };
    const whole = geometry({ normalizedCrop: null });
    expect(regionPlanOf({ geometry: whole, s1 }).size).toEqual({ w: 4096, h: 2731 });
    expect(regionPlanOf({ geometry: whole, s1, maxEdge: Infinity }).size).toEqual(s1);
  });
});

describe("drawing the region", () => {
  const photo = { width: 1000, height: 800, naturalWidth: 1000, naturalHeight: 800, decode: vi.fn(async () => {}) };
  // One draw of the photo through the plan's matrix, as the canvas executor draws a layer
  // of the photo's own pixels (drawView.paintPhoto), and the transform left as it was.
  const drawnThrough = (matrix, source, { w, h }) => [
    ["setTransform", ...affine.toCanvas(matrix)], ["drawImage", source, 0, 0, w, h], ["setTransform", 1, 0, 0, 1, 0, 0],
  ];
  const rotated = geometry({ quarterTurns: 1, freeAngle: 12.5 });

  beforeEach(() => {
    recordCanvases();
    photo.decode.mockClear();
    encoder.encodeCanvas = vi.fn(async () => new ArrayBuffer(8));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is one transform and one drawImage on a canvas with transparency", () => {
    const plan = regionPlanOf({ geometry: rotated, region: REGIONS[0], s1: { w: 1000, h: 800 } });
    const canvas = renderPhotoRegion(photo, plan);
    expect(canvases).toEqual([canvas]);
    expect({ w: canvas.width, h: canvas.height }).toEqual(plan.size);
    expect(canvas.asked).toEqual([["2d"]]);
    expect(canvas.calls).toEqual(drawnThrough(plan.ops[0].source.matrix, photo, { w: 1000, h: 800 }));
    expect(canvas.context).toMatchObject({ imageSmoothingEnabled: true, imageSmoothingQuality: "high" });
  });

  it("gives the PNG's bytes, its size and its plan, the photo decoded first, and lets the canvas go", async () => {
    const order = [];
    photo.decode.mockImplementation(async () => { order.push("decode"); });
    encoder.encodeCanvas = vi.fn(async (canvas, type) => {
      order.push("encode");
      expect(type).toBe("image/png");
      expect(canvas.calls).toHaveLength(3);
      expect(canvas.width).toBeGreaterThan(0);
      return new ArrayBuffer(8);
    });
    const { size } = planRegion({ geometry: rotated, region: REGIONS[0], s1: { w: 1000, h: 800 } });
    const input = await photoRegionPng(photo, { geometry: rotated, region: REGIONS[0] });
    expect(order).toEqual(["decode", "encode"]);
    const plan = regionPlanOf({ geometry: rotated, region: REGIONS[0], s1: { w: 1000, h: 800 } });
    expect(input).toEqual({ pngBytes: expect.any(ArrayBuffer), width: size.w, height: size.h, plan });
    expect(canvases).toHaveLength(1);
    expect(canvases[0]).toMatchObject({ width: 0, height: 0 });
  });

  it("does not wait for ever for the decode: it says whose draw was late, and draws", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const late = { ...photo, decode: () => new Promise(() => {}) };
      const input = photoRegionPng(late, { geometry: rotated });
      await vi.advanceTimersByTimeAsync(DECODE_DEADLINE_MS);
      expect(await input).toMatchObject({ pngBytes: expect.any(ArrayBuffer) });
      expect(warn.mock.calls).toEqual([[expect.stringMatching(/^\[sticker\] /)]]);
      expect(canvases[0].calls.at(-2)).toEqual(["drawImage", late, 0, 0, 1000, 800]);
    } finally {
      warn.mockRestore();
      vi.useRealTimers();
    }
  });

  it("lets the canvas go when it cannot be encoded", async () => {
    encoder.encodeCanvas = vi.fn(async () => { throw new Error("Failed to encode canvas"); });
    await expect(photoRegionPng(photo, { geometry: rotated })).rejects.toThrow("Failed to encode canvas");
    expect(canvases).toHaveLength(1);
    expect(canvases[0]).toMatchObject({ width: 0, height: 0 });
  });

  it("draws a photo that is a canvas (too large to decode) at that canvas's size", async () => {
    const canvasPhoto = { width: 500, height: 400, naturalWidth: 500, naturalHeight: 400, downsampled: true };
    const input = await photoRegionPng(canvasPhoto, { geometry: geometry({ normalizedCrop: null }) });
    expect(input).toMatchObject({ width: 500, height: 400 });
    expect(canvases[0].calls).toEqual(drawnThrough(affine.identity(), canvasPhoto, { w: 500, h: 400 }));
  });

  it("draws nothing for a box that is too small", async () => {
    await expect(photoRegionPng(photo, { geometry: rotated, region: { ...REGIONS[0], w: 0.02 } })).resolves.toEqual({ tooSmall: true });
    expect(canvases).toEqual([]);
    expect(photo.decode).not.toHaveBeenCalled();
  });
});
