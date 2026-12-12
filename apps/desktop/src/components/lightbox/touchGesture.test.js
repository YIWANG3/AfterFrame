import { describe, expect, it } from "vitest";
import { isDoubleTap, pinchView, settledView, swipeAxis, swipeOutcome } from "./touchGesture";

const LIMITS = { min: 0.1, max: 8 };
const at = (view, point) => ({ x: (point.x - view.tx) / view.scale, y: (point.y - view.ty) / view.scale });

describe("pinchView", () => {
  it("keeps the photo's point between the fingers between them", () => {
    const view = { scale: 0.2, tx: 10, ty: 40 };
    const from = [{ x: 100, y: 100 }, { x: 200, y: 100 }];
    const to = [{ x: 90, y: 160 }, { x: 290, y: 160 }];
    const next = pinchView(view, from, to, LIMITS);
    expect(next.scale).toBeCloseTo(0.4);
    const before = at(view, { x: 150, y: 100 });
    const after = at(next, { x: 190, y: 160 });
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it("stays inside the limits", () => {
    const view = { scale: 4, tx: 0, ty: 0 };
    const near = [{ x: 0, y: 0 }, { x: 10, y: 0 }];
    const wide = [{ x: 0, y: 0 }, { x: 900, y: 0 }];
    expect(pinchView(view, near, wide, LIMITS).scale).toBe(8);
    expect(pinchView(view, wide, near, LIMITS).scale).toBe(0.1);
    // Two fingers reported at one point.
    expect(Number.isFinite(pinchView(view, [near[0], near[0]], near, LIMITS).scale)).toBe(true);
  });
});

describe("settledView", () => {
  const size = { width: 1000, height: 500 };
  const viewport = { width: 400, height: 800 };
  it("leaves no gap beside a photo wider than the screen, and centres the other way", () => {
    expect(settledView({ scale: 1, tx: 60, ty: 0 }, size, viewport)).toEqual({ scale: 1, tx: 0, ty: 150 });
    expect(settledView({ scale: 1, tx: -900, ty: 0 }, size, viewport)).toEqual({ scale: 1, tx: -600, ty: 150 });
    expect(settledView({ scale: 1, tx: -300, ty: 9 }, size, viewport)).toEqual({ scale: 1, tx: -300, ty: 150 });
  });
});

describe("swipes", () => {
  it("waits for a real movement, then keeps to the stronger direction", () => {
    expect(swipeAxis(3, 4)).toBe(null);
    expect(swipeAxis(-20, 9)).toBe("x");
    expect(swipeAxis(6, 30)).toBe("y");
  });

  it("goes by distance or by speed", () => {
    const slow = { axis: "x", dy: 0, ms: 900, width: 400 };
    expect(swipeOutcome({ ...slow, dx: -120 })).toBe("next");
    expect(swipeOutcome({ ...slow, dx: 120 })).toBe("previous");
    expect(swipeOutcome({ ...slow, dx: -60 })).toBe(null);
    expect(swipeOutcome({ ...slow, dx: -60, ms: 90 })).toBe("next");
    expect(swipeOutcome({ ...slow, dx: -12, ms: 5 })).toBe(null);
  });

  it("closes downwards only", () => {
    const pull = { axis: "y", dx: 0, ms: 800, width: 400 };
    expect(swipeOutcome({ ...pull, dy: 140 })).toBe("close");
    expect(swipeOutcome({ ...pull, dy: 60 })).toBe(null);
    expect(swipeOutcome({ ...pull, dy: -300 })).toBe(null);
  });
});

describe("isDoubleTap", () => {
  it("is two taps, close in time and place", () => {
    const first = { x: 100, y: 100, t: 1000 };
    expect(isDoubleTap(null, first)).toBe(false);
    expect(isDoubleTap(first, { x: 110, y: 96, t: 1180 })).toBe(true);
    expect(isDoubleTap(first, { x: 110, y: 96, t: 1500 })).toBe(false);
    expect(isDoubleTap(first, { x: 190, y: 96, t: 1180 })).toBe(false);
  });
});
