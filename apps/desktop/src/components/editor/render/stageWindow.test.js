// A piece of the view (stageWindow.js, R5's C6): the margin and density a piece is made at,
// and the artboard's box on the layer canvas's px.

import { describe, expect, it } from "vitest";
import { VIEW_MARGINS, artboardDeviceBox, pieceWithin } from "./stageWindow";

// What is seen, 1000 × 800 px at the density asked, and `m` px about it.
const seenAt = (k = 1) => (d, m) => ({ x: -m, y: -m, width: Math.ceil(1000 * k * (d / 100)) + 2 * m, height: Math.ceil(800 * k * (d / 100)) + 2 * m });

describe("a piece within the pixels it may have", () => {
  it("has the largest margin it is within at, 256 to none", () => {
    expect(VIEW_MARGINS).toEqual([256, 128, 64, 0]);
    expect(pieceWithin(100, 1512 * 1312, seenAt())).toEqual({ d: 100, m: 256, need: { x: -256, y: -256, width: 1512, height: 1312 } });
    expect(pieceWithin(100, 1512 * 1312 - 1, seenAt()).m).toBe(128);
    expect(pieceWithin(100, 1128 * 928, seenAt()).m).toBe(64);
    expect(pieceWithin(100, 1000 * 800, seenAt())).toMatchObject({ d: 100, m: 0 });
  });

  it("past that, is at the density it is within at, to 1/64 px, lowered again till it is", () => {
    const asked = [];
    const needAt = (d, m) => {
      asked.push([d, m]);
      return seenAt()(d, m);
    };
    const { d, m, need } = pieceWithin(100, 640000, needAt);
    expect(m).toBe(0);
    expect(need.width * need.height).toBeLessThanOrEqual(640000);
    expect(d * 64).toBe(Math.round(d * 64));
    // √(0.64 / 0.8) of it, to a 1/64 below, and no lower than one step under that.
    const first = Math.floor(100 * Math.sqrt(640000 / 800000) * 64) / 64;
    expect(d).toBeLessThanOrEqual(first);
    expect(d).toBeGreaterThan(first - 1);
    expect(asked.slice(0, 4)).toEqual(VIEW_MARGINS.map((margin) => [100, margin]));
    expect(asked.slice(4).every(([at, margin]) => at < 100 && margin === 0)).toBe(true);
  });

  it("lowers at most eight times, never below 1/64, and asks for nothing more where nothing is seen", () => {
    let asks = 0;
    // A px past them at any density.
    const never = () => {
      asks += 1;
      return { x: 0, y: 0, width: 1000, height: 1001 };
    };
    const { d, m } = pieceWithin(100, 1e6, never);
    expect([m, asks]).toEqual([0, VIEW_MARGINS.length + 8]);
    expect(d).toBeLessThan(100);
    expect(pieceWithin(100, 1, () => ({ x: 0, y: 0, width: 1e6, height: 1e6 })).d).toBe(1 / 64);
    expect(pieceWithin(1 / 64, 1e6, never).d).toBe(1 / 64);
    expect(pieceWithin(100, 1, () => null)).toEqual({ d: 100, m: 256, need: null });
  });
});

describe("the artboard's box on the layer canvas's px", () => {
  it("is each side rounded from the canvas's corner, a px at least", () => {
    const rect = { x: 120.3, y: 40.71, width: 935.5, height: 691.6 };
    expect(artboardDeviceBox(rect, { x: 0.3, y: -0.2 }, 2)).toEqual({ x: 240, y: 82, width: 1871, height: 1383 });
    expect(artboardDeviceBox(rect, { x: 0, y: 0 }, 1.5)).toEqual({ x: 180, y: 61, width: 1403, height: 1037 });
    expect(artboardDeviceBox({ x: 0, y: 0, width: 0.1, height: 0.2 }, { x: 0, y: 0 }, 2)).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  });
});
