import { describe, expect, it } from "vitest";

import {
  CROP_COUNT_SLACK,
  createDefaultSplitRect,
  fitSplitRect,
  moveSplitRect,
  panelBoundaries,
  regionToPixels,
  reshapeSplitRect,
  resizeSplitRect,
  resolveSplitCount,
  splitCountOfRegion,
  splitCropBox,
  splitRectToPanels,
  splitRegionBox,
  normalizeSplitRect,
  denormalizeSplitRect,
} from "./splitMath";

const bounds = { x: 100, y: 50, width: 1200, height: 400 };

describe("splitMath", () => {
  it("picks as many panels as fit across the photo, clamped to 2..10", () => {
    expect(resolveSplitCount(3000, 1000, 3 / 4, null)).toBe(4);
    expect(resolveSplitCount(1000, 1000, 3 / 4, null)).toBe(2);
    expect(resolveSplitCount(30000, 1000, 3 / 4, null)).toBe(10);
    expect(resolveSplitCount(3000, 1000, 3 / 4, 7)).toBe(7);
    expect(resolveSplitCount(3000, 1000, 3 / 4, 99)).toBe(10);
  });

  it("defaults to a full-height, centred region", () => {
    const rect = createDefaultSplitRect(bounds, 3 * (3 / 4));
    expect(rect.height).toBeCloseTo(400);
    expect(rect.width).toBeCloseTo(900);
    expect(rect.x).toBeCloseTo(100 + 150);
    expect(rect.y).toBeCloseTo(50);
  });

  it("lets the width win when the region would be wider than the photo", () => {
    const rect = createDefaultSplitRect(bounds, 10 * (3 / 4));
    expect(rect.width).toBeCloseTo(1200);
    expect(rect.height).toBeCloseTo(160);
    expect(rect.y).toBeCloseTo(50 + 120);
  });

  it("keeps the centre and takes the largest fitting size when the aspect changes", () => {
    const rect = { x: 400, y: 100, width: 300, height: 300 };
    const next = reshapeSplitRect(rect, bounds, 2);
    expect(next.height).toBeCloseTo(400);
    expect(next.width).toBeCloseTo(800);
    expect(next.x + next.width / 2).toBeCloseTo(550);
    expect(next.y + next.height / 2).toBeCloseTo(250);
    // A wider aspect than the photo allows: width wins, still centred.
    const wide = reshapeSplitRect(rect, bounds, 10);
    expect(wide.width).toBeCloseTo(1200);
    expect(wide.height).toBeCloseTo(120);
  });

  it("clamps moves to the photo", () => {
    const rect = { x: 200, y: 100, width: 300, height: 200 };
    const moved = moveSplitRect(rect, bounds, -5000, 5000);
    expect(moved.x).toBeCloseTo(100);
    expect(moved.y).toBeCloseTo(50 + 400 - 200);
    expect(moved.width).toBeCloseTo(300);
  });

  it("shrinks a region whose rotated extent no longer fits", () => {
    const rect = { x: 100, y: 50, width: 1200, height: 400 };
    const fitted = fitSplitRect(rect, bounds, 10);
    expect(fitted.width).toBeLessThan(1200);
    expect(fitted.width / fitted.height).toBeCloseTo(3);
    expect(fitted.x).toBeGreaterThanOrEqual(100 - 1e-6);
    expect(fitted.x + fitted.width).toBeLessThanOrEqual(1300 + 1e-6);
  });

  it("resizes from a corner with the aspect locked and stays inside the photo", () => {
    const rect = { x: 400, y: 100, width: 300, height: 100 };
    const grown = resizeSplitRect(rect, "se", { x: 1500, y: 900 }, bounds, 3);
    expect(grown.x).toBeCloseTo(400);
    expect(grown.y).toBeCloseTo(100);
    expect(grown.width / grown.height).toBeCloseTo(3);
    expect(grown.x + grown.width).toBeLessThanOrEqual(1300 + 1e-6);
    expect(grown.y + grown.height).toBeLessThanOrEqual(450 + 1e-6);
  });

  it("round-trips normalized rects", () => {
    const rect = { x: 400, y: 150, width: 300, height: 100 };
    const n = normalizeSplitRect(rect, bounds);
    expect(n).toEqual({ x: 0.25, y: 0.25, width: 0.25, height: 0.25 });
    expect(denormalizeSplitRect(n, bounds)).toEqual(rect);
  });

  it("produces contiguous panels that exactly tile the region", () => {
    const b = panelBoundaries(1001, 3);
    expect(b).toEqual([0, 334, 667, 1001]);
    const panels = splitRectToPanels({ x: 0.1, y: 0, width: 0.8, height: 1 }, 3, 4001, 1500);
    expect(panels).toHaveLength(3);
    for (let i = 1; i < panels.length; i++) {
      expect(panels[i].x).toBe(panels[i - 1].x + panels[i - 1].width);
      expect(panels[i].height).toBe(panels[0].height);
    }
    const total = panels.reduce((sum, p) => sum + p.width, 0);
    expect(total).toBe(Math.round(0.8 * 4001));
    const widths = panels.map((p) => p.width);
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
  });
});

// The crop tool's left half, and a smaller part of the photo off its middle.
describe("splitMath in a crop", () => {
  const left = { x: 100, y: 50, width: 600, height: 400 };
  const part = { x: 500, y: 150, width: 300, height: 200 };
  const middle = (rect) => [rect.x + rect.width / 2, rect.y + rect.height / 2];
  // How far a rect that is cut upright, with the photo turned about its middle,
  // sticks out of another that is cut the same way. Its corners, on the photo:
  const sticksOut = (rect, box, angle) => {
    const turn = ([x, y], deg) => {
      const rad = (deg * Math.PI) / 180;
      return [x * Math.cos(rad) - y * Math.sin(rad), x * Math.sin(rad) + y * Math.cos(rad)];
    };
    const [cx, cy] = middle(rect);
    const [bx, by] = middle(box);
    return Math.max(...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => {
      const [px, py] = turn([(i * rect.width) / 2, (j * rect.height) / 2], -angle);
      const [x, y] = turn([cx + px - bx, cy + py - by], angle);
      return Math.max(Math.abs(x) - box.width / 2, Math.abs(y) - box.height / 2);
    }));
  };

  it("takes the whole photo for no crop, to rounding", () => {
    expect(splitCropBox(null, bounds)).toBe(bounds);
    expect(splitCropBox({ x: 0, y: 0, width: 1, height: 1 }, bounds)).toBe(bounds);
    expect(splitCropBox({ x: 3e-16, y: -2e-16, width: 1 - 4e-16, height: 1 }, bounds)).toBe(bounds);
    expect(splitCropBox({ x: 0, y: 0, width: 0.5, height: 1 }, bounds)).toEqual(left);
    expect(splitCropBox({ x: 0, y: 0, width: 1, height: 0.999 }, bounds)).not.toBe(bounds);
  });

  it("makes the default region the largest in the crop", () => {
    expect(createDefaultSplitRect(left, 1.5, 0, bounds)).toEqual(left);
    expect(createDefaultSplitRect(left, 2, 0, bounds)).toEqual({ x: 100, y: 100, width: 600, height: 300 });
    expect(createDefaultSplitRect(left, 1, 0, bounds)).toEqual({ x: 200, y: 50, width: 400, height: 400 });
  });

  it("makes it about the crop's middle at an angle, and shrinks it only to fit the photo", () => {
    for (const angle of [5, -20, 45]) {
      const rect = createDefaultSplitRect(part, 2, angle, bounds);
      expect(middle(rect)).toEqual([expect.closeTo(650), expect.closeTo(250)]);
      expect(rect.width).toBeCloseTo(300);
      expect(sticksOut(rect, part, angle)).toBeLessThan(1e-9);
    }
    // The crop tool leaves no such crop: this one sticks out of the photo, turned.
    const fitted = createDefaultSplitRect(left, 1.5, 30, bounds);
    expect(fitted.width).toBeLessThan(400);
    expect(sticksOut(fitted, bounds, 0)).toBeLessThan(2);
  });

  it("reshapes a region in the crop it lies in, else in the photo", () => {
    expect(splitRegionBox({ x: 120, y: 60, width: 300, height: 200 }, left, bounds)).toBe(left);
    expect(splitRegionBox({ x: 99.6, y: 50, width: 600.8, height: 400 }, left, bounds)).toBe(left);
    expect(splitRegionBox({ x: 420, y: 60, width: 300, height: 200 }, left, bounds)).toBe(bounds);
    expect(splitRegionBox({ x: 420, y: 60, width: 300, height: 200 }, bounds, bounds)).toBe(bounds);

    const rect = { x: 300, y: 100, width: 300, height: 100 };
    expect(reshapeSplitRect(rect, left, 2, 0, bounds)).toEqual({ x: 100, y: 50, width: 600, height: 300 });
    expect(reshapeSplitRect(rect, left, 0.5, 0, bounds)).toEqual({ x: 350, y: 50, width: 200, height: 400 });
    expect(reshapeSplitRect(rect, bounds, 2, 0, bounds).width).toBe(800);
  });

  // 40 px right of the crop's middle and 40 down on the photo is, turned by 45°,
  // 57 px straight down: a region 60 px high ends 13 px above the crop's edge.
  it("goes by where the region lies in the turned crop", () => {
    const region = { x: 610, y: 260, width: 160, height: 60 };
    expect(sticksOut(region, part, 45)).toBeLessThan(0);
    expect(splitRegionBox(region, part, bounds, 45)).toBe(part);
    const lower = { ...region, x: region.x + 20, y: region.y + 20 };
    expect(sticksOut(lower, part, 45)).toBeGreaterThan(10);
    expect(splitRegionBox(lower, part, bounds, 45)).toBe(bounds);

    for (const aspect of [1, 1.5, 2, 3]) {
      const next = reshapeSplitRect(region, part, aspect, 45, bounds);
      expect(next.width / next.height).toBeCloseTo(aspect);
      expect(Math.max(next.width / part.width, next.height / part.height)).toBeCloseTo(1);
      expect(sticksOut(next, part, 45)).toBeLessThan(1e-9);
    }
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

  // Turned, a long region lies inside a photo its upright box reaches past.
  it("keeps what of a turned region's upright box is past the photo", () => {
    const tall = { x: 0, y: 0, width: 300, height: 900 };
    const long = { x: -20, y: 180, width: 340, height: 60 };
    expect(normalizeSplitRect(long, tall)).toEqual({ x: 0, y: 0.2, width: 1, height: 60 / 900 });
    const turned = normalizeSplitRect(long, tall, 45);
    const back = denormalizeSplitRect(turned, tall);
    expect([back.x, back.y, back.width, back.height]).toEqual([-20, 180, 340, 60].map((value) => expect.closeTo(value)));
    expect(fitSplitRect(back, tall, 45)).toEqual(back);
    expect(regionToPixels(turned, 3000, 9000)).toEqual({ x: -200, y: 1800, width: 3400, height: 600 });
    const panels = splitRectToPanels(turned, 4, 3000, 9000);
    expect(panels.map((panel) => panel.width)).toEqual([850, 850, 850, 850]);
    // Rounding alone takes none past the edge.
    expect(regionToPixels({ x: 0.2504, y: 0, width: 0.7496, height: 1 }, 1001, 801)).toEqual({ x: 251, y: 0, width: 750, height: 801 });
    expect(regionToPixels({ x: 0.25, y: 1e-17, width: 0.75, height: 1 }, 1002, 801)).toEqual({ x: 251, y: 0, width: 751, height: 801 });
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
