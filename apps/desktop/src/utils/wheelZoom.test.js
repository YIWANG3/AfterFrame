import { describe, expect, it } from "vitest";

import { WHEEL_ZOOM_STEP, wheelZoomFactor } from "./wheelZoom";

describe("wheel zoom", () => {
  it("zooms a mouse notch by at most one button step", () => {
    // Windows: one notch is deltaY 100.
    expect(wheelZoomFactor({ deltaY: -100 })).toBeCloseTo(WHEEL_ZOOM_STEP, 2);
    expect(wheelZoomFactor({ deltaY: 100 })).toBeCloseTo(1 / WHEEL_ZOOM_STEP, 2);
    // Mac: one slow notch is deltaY 40.
    expect(wheelZoomFactor({ deltaY: -40 })).toBeCloseTo(Math.exp(0.12), 5);
  });

  it("caps a fast spin and ctrl + wheel at one button step", () => {
    expect(wheelZoomFactor({ deltaY: -1000 })).toBeCloseTo(WHEEL_ZOOM_STEP, 5);
    expect(wheelZoomFactor({ deltaY: 1000 })).toBeCloseTo(1 / WHEEL_ZOOM_STEP, 5);
    expect(wheelZoomFactor({ deltaY: -100, ctrlKey: true })).toBeCloseTo(WHEEL_ZOOM_STEP, 5);
  });

  it("follows a trackpad scroll and pinch in proportion", () => {
    expect(wheelZoomFactor({ deltaY: -4 })).toBeCloseTo(Math.exp(0.012), 5);
    expect(wheelZoomFactor({ deltaY: -4, ctrlKey: true })).toBeCloseTo(Math.exp(0.056), 5);
    expect(wheelZoomFactor({ deltaY: 0 })).toBe(1);
  });

  it("zooms by how far the fingers moved, not by how many events came", () => {
    const zoom = (events) => events.reduce((z, e) => z * wheelZoomFactor(e), 1);
    const many = Array.from({ length: 40 }, () => ({ deltaY: -1 }));
    const few = Array.from({ length: 4 }, () => ({ deltaY: -10 }));
    expect(zoom(many)).toBeCloseTo(zoom(few), 9);
    expect(zoom(many)).toBeCloseTo(Math.exp(40 * 0.003), 9);
  });

  it("reads line and page deltas as pixels", () => {
    // Firefox: one notch is three lines.
    expect(wheelZoomFactor({ deltaY: -3, deltaMode: 1 })).toBeCloseTo(Math.exp(3 * 33 * 0.003), 5);
    expect(wheelZoomFactor({ deltaY: 1, deltaMode: 2 }, 800)).toBeCloseTo(1 / WHEEL_ZOOM_STEP, 5);
  });
});
