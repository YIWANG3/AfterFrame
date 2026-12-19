import { describe, expect, it } from "vitest";
import { artboardBacking, inSteps } from "./artboardBacking";

// A 3:2 photo in margins: 60 px at the sides and above, 180 below, on screen.
const view = (scale = 1, x = 40, y = 25) => {
  const at = (rect) => ({ x: rect.x * scale + x, y: rect.y * scale + y, width: rect.width * scale, height: rect.height * scale });
  return { rect: at({ x: 0, y: 0, width: 1020, height: 880 }), contentRect: at({ x: 60, y: 60, width: 900, height: 600 }) };
};

describe("artboardBacking", () => {
  it("has the screen's pixels", () => {
    expect(artboardBacking({ ...view(), dpr: 2 })).toEqual({ W: 2040, H: 1760 });
    expect(artboardBacking(view())).toEqual({ W: 1020, H: 880 });
  });

  it("is whole pixels", () => {
    for (const scale of [0.3371, 0.777, 1.0049, 1.61]) {
      const { rect } = view(scale, 13.7, -8.1);
      for (const dpr of [1, 1.1, 1.5, 2]) {
        const { W, H } = artboardBacking({ rect, dpr });
        expect([W, H].every((side) => Number.isInteger(side))).toBe(true);
        expect(Math.abs(W - rect.width * dpr)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(H - rect.height * dpr)).toBeLessThanOrEqual(0.5);
      }
    }
  });

  it("stops at 4096 px on an edge and 16 megapixels, and keeps the shape", () => {
    for (const { rect } of [
      view(6), view(40),
      { rect: { x: 0, y: 0, width: 9000, height: 400 } },
      { rect: { x: 0, y: 0, width: 300, height: 7000 } },
    ]) {
      const { W, H } = artboardBacking({ rect, dpr: 2 });
      expect(Math.max(W, H)).toBeLessThanOrEqual(4096);
      expect(W * H).toBeLessThanOrEqual(16e6 * 1.001);
      expect(W / H / (rect.width / rect.height)).toBeCloseTo(1, 2);
    }
    // Both limits are met: a square by its pixels, a strip by its edge.
    const square = { rect: { x: 0, y: 0, width: 5000, height: 5000 } };
    expect(artboardBacking(square)).toEqual({ W: 4000, H: 4000 });
    expect(artboardBacking({ rect: { ...square.rect, height: 1000 } }).W).toBe(4096);
    expect(artboardBacking({ ...square, maxEdge: 1000 })).toEqual({ W: 1000, H: 1000 });
  });

  it("is never empty", () => {
    const speck = { x: 0, y: 0, width: 0.1, height: 0.1 };
    expect(artboardBacking({ rect: speck })).toEqual({ W: 1, H: 1 });
  });
});

// The steps framedKeyOf tells a layout apart in (R5's C4b: artboardKeys, which keyed the
// layout on screen by them, is gone, audit R5D-11; the zoom and pan checks are
// useViewportWheel.test's and usePlanView.test's, over the plan).
describe("inSteps", () => {
  it("is one step whatever float noise a share has, with the margins a layout commonly has", () => {
    // With the last of them it is a half of the artboard, or of a side, in one way or other.
    for (const [side, other] of [
      [0.0125, 0.0125], [0.05, 0.05], [0.0625, 0.0625], [0.1, 0.1], [0.2, 0.2], [0.025, 0.075], [0.075, 0.025], [0.5, 0.5], [0.75, 0.75], [0, 1], [1.5, 0.5],
    ]) {
      const seen = new Set();
      for (let scale = 0.3; scale < 3; scale *= 1.0173) {
        const [w, h] = [900 * scale, 600 * scale];
        const content = { x: 11.3 * scale, y: 7.7 * scale, width: w, height: h };
        const rect = { x: content.x - side * h, y: content.y - side * h, width: w + (side + other) * h, height: h + (side + other) * h };
        seen.add([
          inSteps(rect.height, rect.width), inSteps(content.x - rect.x, rect.width), inSteps(content.y - rect.y, rect.height),
          inSteps(content.width, rect.width), inSteps(content.height, rect.height),
        ].join("|"));
      }
      expect(seen.size, `${side} and ${other}`).toBe(1);
    }
  });

  it("tells a margin half a percent wider apart", () => {
    for (const share of [0, 0.05, 0.5, 0.75]) expect(inSteps(share + 0.005, 1), `${share}`).not.toBe(inSteps(share, 1));
  });
});
