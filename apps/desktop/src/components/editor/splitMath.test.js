import { describe, expect, it } from "vitest";

import {
  CROP_COUNT_SLACK,
  fitSplitRect,
  moveSplitRect,
  panelBoundaries,
  resizeSplitRect,
  resolveSplitCount,
  splitCountOfRegion,
  normalizeSplitRect,
  denormalizeSplitRect,
} from "./splitMath";

// The artboard's box on screen. (The region on it, its count and its panels in pixels:
// doc/slices.test.js.)
const bounds = { x: 100, y: 50, width: 1200, height: 400 };

describe("splitMath", () => {
  it("picks as many panels as fit across the photo, clamped to 2..10", () => {
    expect(resolveSplitCount(3000, 1000, 3 / 4, null)).toBe(4);
    expect(resolveSplitCount(1000, 1000, 3 / 4, null)).toBe(2);
    expect(resolveSplitCount(30000, 1000, 3 / 4, null)).toBe(10);
    expect(resolveSplitCount(3000, 1000, 3 / 4, 7)).toBe(7);
    expect(resolveSplitCount(3000, 1000, 3 / 4, 99)).toBe(10);
  });
  it("clamps moves to the artboard", () => {
    const rect = { x: 200, y: 100, width: 300, height: 200 };
    const moved = moveSplitRect(rect, bounds, -5000, 5000);
    expect(moved.x).toBeCloseTo(100);
    expect(moved.y).toBeCloseTo(50 + 400 - 200);
    expect(moved.width).toBeCloseTo(300);
  });
  it("resizes from a corner with the aspect locked and stays inside the artboard", () => {
    const rect = { x: 400, y: 100, width: 300, height: 100 };
    const grown = resizeSplitRect(rect, "se", { x: 1500, y: 900 }, bounds, 3);
    expect(grown.x).toBeCloseTo(400);
    expect(grown.y).toBeCloseTo(100);
    expect(grown.width / grown.height).toBeCloseTo(3);
    expect(grown.x + grown.width).toBeLessThanOrEqual(1300 + 1e-6);
    expect(grown.y + grown.height).toBeLessThanOrEqual(450 + 1e-6);
  });
  // A region made in a small crop may be under the crop tool's 48 px minimum, and
  // its minimum, 432 px wide here, wider than the photo.
  it("resizes a small region without a jump, keeping its aspect", () => {
    const photo = { x: 20, y: 10, width: 351, height: 526 };
    const strip = { x: 20, y: 200, width: 351, height: 39 };
    const small = { x: 150, y: 200, width: 90, height: 10 };
    const corners = (rect) => ({
      nw: { x: rect.x, y: rect.y },
      ne: { x: rect.x + rect.width, y: rect.y },
      sw: { x: rect.x, y: rect.y + rect.height },
      se: { x: rect.x + rect.width, y: rect.y + rect.height },
    });
    const near = (rect) => Object.fromEntries(Object.entries(rect).map(([side, value]) => [side, expect.closeTo(value, 9)]));
    for (const rect of [strip, small]) {
      for (const [handle, corner] of Object.entries(corners(rect))) {
        expect(resizeSplitRect(rect, handle, corner, photo, 9), handle).toEqual(near(rect));
      }
    }
    expect(resizeSplitRect(small, "se", { x: 168, y: 212 }, photo, 9)).toEqual(near(small));
    expect(resizeSplitRect(small, "se", { x: 285, y: 260 }, photo, 9)).toEqual(near({ ...small, width: 135, height: 15 }));
    expect(resizeSplitRect(small, "nw", { x: -500, y: -500 }, photo, 9)).toEqual(near({ x: 20, y: 210 - 220 / 9, width: 220, height: 220 / 9 }));
  });
  it("round-trips normalized rects", () => {
    const rect = { x: 400, y: 150, width: 300, height: 100 };
    const n = normalizeSplitRect(rect, bounds);
    expect(n).toEqual({ x: 0.25, y: 0.25, width: 0.25, height: 0.25 });
    expect(denormalizeSplitRect(n, bounds)).toEqual(rect);
  });
  it("counts the panels of a crop that is all but as wide as them", () => {
    expect(resolveSplitCount(2995, 1000, 3 / 4, null)).toBe(3);
    expect(resolveSplitCount(2995, 1000, 3 / 4, null, CROP_COUNT_SLACK)).toBe(4);
    expect(resolveSplitCount(2980, 1000, 3 / 4, null, CROP_COUNT_SLACK)).toBe(3);
    expect(resolveSplitCount(2995, 1000, 3 / 4, 7, CROP_COUNT_SLACK)).toBe(7);
  });
  it("counts the panels of a dragged region by its own shape", () => {
    expect(splitCountOfRegion({ width: 900, height: 300 }, 3 / 4)).toBe(4);
    expect(splitCountOfRegion({ width: 898, height: 300 }, 3 / 4)).toBe(4);
    expect(splitCountOfRegion({ width: 100, height: 300 }, 3 / 4)).toBe(2);
    expect(splitCountOfRegion({ width: 9000, height: 300 }, 3 / 4)).toBe(10);
  });

  it("keeps a region in the artboard, shrunk about its centre where it is larger", () => {
    expect(fitSplitRect({ x: 1200, y: 40, width: 300, height: 100 }, bounds)).toEqual({ x: 1000, y: 50, width: 300, height: 100 });
    const fitted = fitSplitRect({ x: 0, y: 0, width: 2400, height: 800 }, bounds);
    expect(fitted).toEqual({ x: 100, y: 50, width: 1200, height: 400 });
    const tall = fitSplitRect({ x: 500, y: 0, width: 300, height: 800 }, bounds);
    expect([tall.width / tall.height, tall.height, tall.y]).toEqual([300 / 800, 400, 50]);
  });

  it("re-exports the shared seamless boundaries", () => {
    expect(panelBoundaries(1001, 3)).toEqual([0, 334, 667, 1001]);
  });
});

describe("splitMath custom aspect", () => {
  it("uses the custom W:H when selected and falls back to 3:4 when invalid", async () => {
    const { getSplitPanelAspect, isValidCustomAspect } = await import("./splitMath");
    expect(getSplitPanelAspect("custom", { width: 2, height: 1 })).toBeCloseTo(2);
    expect(getSplitPanelAspect("custom", { width: 0, height: 1 })).toBeCloseTo(3 / 4);
    expect(getSplitPanelAspect("9:16")).toBeCloseTo(9 / 16);
    expect(isValidCustomAspect({ width: 4, height: 5 })).toBe(true);
    expect(isValidCustomAspect({ width: 101, height: 5 })).toBe(false);
  });
});
