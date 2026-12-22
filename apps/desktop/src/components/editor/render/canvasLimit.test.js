import { describe, expect, it } from "vitest";
import { testHooksInPlace } from "../../../testing/testHooksInPlace";
import { CANVAS_MAX_AREA, CANVAS_MAX_EDGE, fitFactor, fitsCanvas, takeCanvasLimit } from "./canvasLimit";

const CHROMIUM = { area: 16384 * 16384, edge: 65535 };

describe("the canvas's limit", () => {
  const hooks = testHooksInPlace();

  it("is Chromium's area and edge, but where a test set another area for one save", () => {
    expect(takeCanvasLimit()).toEqual(CHROMIUM);
    expect({ area: CANVAS_MAX_AREA, edge: CANVAS_MAX_EDGE }).toEqual(CHROMIUM);
    hooks().setCanvasAreaLimit(1_000_000);
    expect(takeCanvasLimit()).toEqual({ area: 1_000_000, edge: 65535 });
    expect(takeCanvasLimit()).toEqual(CHROMIUM);
    for (const wrong of [0, -1, 2.5, "1000", null]) expect(() => hooks().setCanvasAreaLimit(wrong)).toThrow(RangeError);
    expect(takeCanvasLimit()).toEqual(CHROMIUM);
  });

  it("is met by a canvas of that area, or that edge, not a pixel more", () => {
    expect(fitsCanvas({ w: 16384, h: 16384 }, CHROMIUM)).toBe(true);
    expect(fitsCanvas({ w: 16385, h: 16384 }, CHROMIUM)).toBe(false);
    expect(fitsCanvas({ w: 8192, h: 32768 }, CHROMIUM)).toBe(true);
    expect(fitsCanvas({ w: 65535, h: 4096 }, CHROMIUM)).toBe(true);
    expect(fitsCanvas({ w: 65536, h: 10 }, CHROMIUM)).toBe(false);
    expect(fitsCanvas({ w: 10, h: 65536 }, CHROMIUM)).toBe(false);
  });

  it("scales what is over it down by the square root of the area, or to the edge", () => {
    expect(fitFactor({ w: 16384, h: 16384 }, CHROMIUM)).toBe(1);
    expect(fitFactor({ w: 3000, h: 2000 }, CHROMIUM)).toBe(1);
    const k = fitFactor({ w: 3000, h: 2000 }, { area: 1_000_000, edge: 65535 });
    expect(k).toBeCloseTo(Math.sqrt(1 / 6), 12);
    expect(3000 * k * 2000 * k).toBeCloseTo(1_000_000, 6);
    // A panorama 100,000 wide: its edge, not its area, is too long.
    expect(fitFactor({ w: 100_000, h: 2000 }, CHROMIUM)).toBeCloseTo(0.65535, 12);
  });
});
