import { describe, expect, it } from "vitest";
import { SWIPE_FAR, fingersMoved, reachesOut, scrolledView, swipeEnd } from "./trackpadSwipe";

describe("two fingers on the trackpad", () => {
  it("go the way the content does with natural scrolling, and the other way without", () => {
    expect(fingersMoved({ deltaX: 3, deltaY: -20 }, true)).toEqual({ x: -3, y: 20 });
    expect(fingersMoved({ deltaX: 3, deltaY: -20 }, false)).toEqual({ x: 3, y: -20 });
  });

  it("count as a swipe when they went far, or went quickly", () => {
    expect(swipeEnd(SWIPE_FAR, 5000)).toBe("down");
    expect(swipeEnd(-SWIPE_FAR, 5000)).toBe("up");
    expect(swipeEnd(60, 80)).toBe("down");
    expect(swipeEnd(-60, 80)).toBe("up");
    expect(swipeEnd(60, 400)).toBe(null);
    // One event, with no time between its first and its last.
    expect(swipeEnd(30, 0)).toBe(null);
    expect(swipeEnd(0, 0)).toBe(null);
  });
});

describe("scrolling a zoomed photo", () => {
  const viewport = { width: 1000, height: 600 };
  const size = { width: 1000, height: 600 };
  const view = { scale: 2, tx: -500, ty: -300 };

  it("moves it as far as its edges", () => {
    expect(scrolledView(view, size, viewport, { deltaX: 40, deltaY: -25 })).toEqual({ scale: 2, tx: -540, ty: -275 });
    expect(scrolledView(view, size, viewport, { deltaX: 9000, deltaY: 9000 })).toEqual({ scale: 2, tx: -1000, ty: -600 });
    expect(scrolledView(view, size, viewport, { deltaX: -9000, deltaY: -9000 })).toEqual({ scale: 2, tx: 0, ty: 0 });
  });

  it("is for one with more than the viewport shows, however it was zoomed", () => {
    expect(reachesOut(view, size, viewport)).toBe(true);
    expect(reachesOut({ ...view, scale: 1 }, size, viewport)).toBe(false);
    // A small photo zoomed in with room still around it.
    expect(reachesOut({ ...view, scale: 2 }, { width: 300, height: 200 }, viewport)).toBe(false);
    expect(reachesOut({ ...view, scale: 2 }, { width: 300, height: 400 }, viewport)).toBe(true);
  });

  it("leaves the side that fits alone", () => {
    const narrow = { width: 300, height: 600 };
    expect(scrolledView({ scale: 2, tx: 200, ty: -300 }, narrow, viewport, { deltaX: 50, deltaY: 50 })).toEqual({ scale: 2, tx: 200, ty: -350 });
  });

  it("does not pull back a photo dragged past its edge, and takes it back in when scrolled that way", () => {
    const dragged = { scale: 2, tx: 80, ty: -300 };
    expect(scrolledView(dragged, size, viewport, { deltaX: -30, deltaY: 0 }).tx).toBe(80);
    expect(scrolledView(dragged, size, viewport, { deltaX: 30, deltaY: 0 }).tx).toBe(50);
  });
});
