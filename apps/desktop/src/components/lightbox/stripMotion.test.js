import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import StripMotion from "./stripMotion";
import { startTrack } from "./photoTrack";

// The window is 968 px wide, and with the gap a page is 1000.
let strip;
let onStep;
beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("document", { hidden: false });
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  strip = new StripMotion();
  onStep = vi.fn();
  strip.now = { box: null, stack: null, viewport: { clientWidth: 968 }, canGo: (way) => way > 0, onStep, onRest: () => {}, waiting: false };
  strip.arrive(startTrack({ item: { asset_id: "a" }, index: 0, photo: true }));
});
afterEach(() => { vi.unstubAllGlobals(); });

// Two fingers taking the photos along by `px`, 10 ms apart.
function carry(px, { from = 1000 } = {}) {
  px.forEach((dx, i) => strip.carry(dx, from + i * 10));
  return from + (px.length - 1) * 10;
}

describe("two fingers on a trackpad, sideways", () => {
  it("have the photos until they lift", () => {
    const at = carry(Array(20).fill(-40));
    expect(strip.pos.x).toBeCloseTo(0.8);
    expect(strip.moving).toBe(true);
    expect(onStep).not.toHaveBeenCalled();
    strip.letGo(at + 10);
    expect(onStep).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("turn the page with a quick swipe, however short, and not once they have stopped", () => {
    strip.letGo(carry([-20, -20, -20, -20]) + 10);
    expect(onStep).toHaveBeenCalledExactlyOnceWith(1);
    onStep.mockClear();
    strip.pos.set(0);
    strip.letGo(carry([-20, -20, -20, -20], { from: 5000 }) + 200);
    expect(onStep).not.toHaveBeenCalled();
    expect(strip.pos.t).toBe(0);
  });

  it("take it back with a quick swipe the other way", () => {
    strip.letGo(carry([...Array(10).fill(-40), 30, 30, 30]) + 10);
    expect(onStep).not.toHaveBeenCalled();
    expect(strip.pos.t).toBe(0);
  });

  it("find less to take where there is no photo, and turn no page there", () => {
    const at = carry(Array(10).fill(40));
    expect(strip.pos.x).toBeCloseTo(-0.12);
    strip.letGo(at + 10);
    expect(onStep).not.toHaveBeenCalled();
  });

  it("turn no page when something else takes over", () => {
    strip.letGo(carry(Array(20).fill(-40)) + 10, true);
    expect(onStep).not.toHaveBeenCalled();
    expect(strip.pos.t).toBe(0);
  });
});
