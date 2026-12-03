// What the wheel over the editor does in each tool: which of it is an edit.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The hook with no React to render it: its effect runs at once, in the first
// render, and puts the listener on the viewport below.
vi.mock("react", async (original) => {
  const { hooks } = await import("../../../testing/hookHost");
  const useEffect = (run) => {
    const ran = hooks.useRef(false);
    if (!ran.current) run();
    ran.current = true;
  };
  return { ...(await original()), ...hooks, useEffect };
});

import { hookHost } from "../../../testing/hookHost";
import { WHEEL_ZOOM_STEP, wheelZoomFactor } from "../../../utils/wheelZoom";
import { clampImagePlacement, getBasePlacement, getImageRect, getNormalizedCrop } from "../imageMath";
import { BASE_STATE } from "./editorStateModel";
import { useViewportWheel, wheelAction } from "./useViewportWheel";

const transformedPreview = { width: 1600, height: 1000 };
const placement = getBasePlacement({ width: 1440, height: 860 }, transformedPreview);
const VIEWS = ["artboard", "content", "browse"];
const HEIGHT = 860;
const NOTCH = 1000; // more than one event's step

// A crop of these many stage pixels in the middle of the photo.
const cropped = (width, height) => ({
  ...BASE_STATE,
  cropRect: { x: placement.centerX - width / 2, y: placement.centerY - height / 2, width, height },
});
const wheel = (over) => ({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, metaKey: false, ...over });

describe("what a wheel event does", () => {
  const state = cropped(300, 200);
  const action = (event, kind, at = state) => wheelAction(wheel(event), at, kind, HEIGHT);

  it("sideways, either way, it pans: the photo under the box in the crop tool, the view in the others", () => {
    for (const [deltaX, deltaY] of [[40, 10], [40, -10], [-40, 10], [-40, -10]]) {
      expect(action({ deltaX, deltaY }, "workspace")).toEqual({ type: "pan-photo", dx: -deltaX, dy: -deltaY });
      for (const kind of VIEWS) expect(action({ deltaX, deltaY }, kind)).toEqual({ type: "pan-view", dx: -deltaX, dy: -deltaY });
    }
  });

  it("up and down, or pinched, it zooms the crop box and the photo, whatever the tool", () => {
    for (const kind of ["workspace", ...VIEWS]) {
      expect(action({ deltaY: -NOTCH }, kind)).toEqual({ type: "zoom-crop", factor: WHEEL_ZOOM_STEP });
      expect(action({ deltaY: NOTCH, deltaX: 30 }, kind)).toEqual({ type: "zoom-crop", factor: 1 / WHEEL_ZOOM_STEP });
      for (const key of ["ctrlKey", "metaKey"]) {
        const { type, factor } = action({ [key]: true, deltaY: -5, deltaX: 30 }, kind);
        expect([type, factor > 1 && factor < 1.1]).toEqual(["zoom-crop", true]);
      }
      expect(action({ ctrlKey: true, deltaX: 30 }, kind)).toBe(null);
    }
  });

  it("by pages it goes by how high the stage is", () => {
    const event = { deltaY: -0.1, deltaMode: 2 };
    const { type, factor } = action(event, "artboard");
    expect(type).toBe("zoom-crop");
    expect(factor).toBeCloseTo(wheelZoomFactor({ deltaY: -0.1 * HEIGHT }), 12);
    expect(factor).not.toBeCloseTo(wheelZoomFactor(event), 2);
  });

  it("stops at a crop box of 48 px in the crop tool; elsewhere the view zooms on", () => {
    // What a notch leaves at it, and half a pixel either side.
    const least = 48 * WHEEL_ZOOM_STEP;
    for (const at of [(side) => cropped(side, 400), (side) => cropped(400, side)]) {
      for (const kind of ["workspace", ...VIEWS]) {
        expect(action({ deltaY: NOTCH }, kind, at(least + 0.5)).type).toBe("zoom-crop");
        expect(action({ deltaY: NOTCH }, kind, at(least - 0.5))?.type).toBe(kind === "workspace" ? undefined : "zoom-view");
      }
    }
    for (const [width, height] of [[60, 400], [400, 60]]) {
      const tight = cropped(width, height);
      expect(action({ deltaY: NOTCH }, "workspace", tight)).toBe(null);
      for (const kind of VIEWS) expect(action({ deltaY: NOTCH }, kind, tight)).toEqual({ type: "zoom-view", factor: 1 / WHEEL_ZOOM_STEP });
      for (const kind of ["workspace", ...VIEWS]) {
        expect(action({ deltaY: -NOTCH }, kind, tight)).toEqual({ type: "zoom-crop", factor: WHEEL_ZOOM_STEP });
        // A little still fits.
        expect(action({ deltaY: 20 }, kind, tight).type).toBe("zoom-crop");
      }
    }
    // A box a smaller window has left below it is not zoomed at all.
    const below = cropped(30, 200);
    expect(action({ deltaY: -NOTCH }, "workspace", below)).toBe(null);
    for (const kind of VIEWS) expect(action({ deltaY: -NOTCH }, kind, below)).toEqual({ type: "zoom-view", factor: WHEEL_ZOOM_STEP });
  });
});

describe("the wheel on the editor", () => {
  let view, applied, commits, stateRef, listener, host;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("Element", class { constructor(inside) { this.inside = inside; } closest() { return this.inside; } });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const viewOf = (kind) => ({ kind, pan: vi.fn(), zoom: vi.fn() });
  function openOn(kind, state) {
    view = viewOf(kind);
    applied = [];
    commits = 0;
    stateRef = { current: state };
    host = hookHost(useViewportWheel, {
      viewportRef: { current: { clientHeight: HEIGHT, addEventListener: (_, run) => { listener = run; }, removeEventListener: () => {} } },
      open: true, transformedPreview, placement, editorStateRef: stateRef, view,
      applyState: (next) => { applied.push(next); stateRef.current = next; },
      commitState: () => { commits += 1; },
    });
  }
  // The event, and the time a step waits for after it.
  function turn(over, rest = 500) {
    const event = { ...wheel(over), preventDefault: vi.fn() };
    listener(event);
    vi.advanceTimersByTime(rest);
    return event;
  }
  const tight = cropped(60, 200);

  it("sideways out of the crop tool moves the view, and nothing that is saved or undone", () => {
    for (const kind of VIEWS) {
      openOn(kind, cropped(300, 200));
      const event = turn({ deltaX: 40, deltaY: -10 });
      expect(view.pan.mock.calls).toEqual([[-40, 10]]);
      expect(event.preventDefault).toHaveBeenCalled();
      expect([applied, commits, view.zoom.mock.calls]).toEqual([[], 0, []]);
    }
  });

  it("sideways in the crop tool moves the photo under the box, as one step", () => {
    const state = cropped(300, 200);
    openOn("workspace", state);
    turn({ deltaX: 40, deltaY: -10 });
    expect(applied).toEqual([{ ...state, imageOffsetX: -40, imageOffsetY: 10 }]);
    expect(commits).toBe(1);
    expect(view.pan).not.toHaveBeenCalled();
  });

  it("up and down makes the same step in every tool", () => {
    const state = cropped(300, 200);
    const expected = clampImagePlacement({
      ...state, imageZoom: 1 / WHEEL_ZOOM_STEP, cropRect: cropped(300 / WHEEL_ZOOM_STEP, 200 / WHEEL_ZOOM_STEP).cropRect,
    }, transformedPreview, placement);
    for (const kind of ["workspace", ...VIEWS]) {
      openOn(kind, state);
      turn({ deltaY: NOTCH });
      expect(applied).toHaveLength(1);
      expect(applied[0].imageZoom).toBeCloseTo(expected.imageZoom, 12);
      for (const side of ["x", "y", "width", "height"]) expect(applied[0].cropRect[side]).toBeCloseTo(expected.cropRect[side], 9);
      expect(commits).toBe(1);
      expect([view.pan.mock.calls, view.zoom.mock.calls]).toEqual([[], []]);
    }
  });

  it("past the smallest crop box it zooms the view, and nothing that is saved or undone", () => {
    for (const kind of VIEWS) {
      openOn(kind, tight);
      turn({ deltaY: NOTCH });
      expect(view.zoom.mock.calls).toEqual([[1 / WHEEL_ZOOM_STEP]]);
      expect([applied, commits]).toEqual([[], 0]);
    }
    openOn("workspace", tight);
    const event = turn({ deltaY: NOTCH });
    expect(event.preventDefault).toHaveBeenCalled();
    expect([applied, commits, view.zoom.mock.calls]).toEqual([[], 0, []]);
  });

  it("a run of it is one step, made once it rests", () => {
    for (const event of [{ deltaY: -20 }, { deltaX: 10 }]) {
      openOn("workspace", cropped(300, 200));
      for (let i = 0; i < 4; i++) turn(event, 50);
      expect([applied.length, commits]).toEqual([4, 0]);
      vi.advanceTimersByTime(100);
      expect(commits).toBe(0);
      vi.advanceTimersByTime(50);
      expect(commits).toBe(1);
      vi.advanceTimersByTime(500);
      expect(commits).toBe(1);
    }
  });

  it("goes by the tool as it is when the wheel is turned", () => {
    openOn("workspace", cropped(300, 200));
    const first = view;
    const now = viewOf("artboard");
    host.render({ view: now });
    turn({ deltaX: 40 });
    expect(now.pan.mock.calls.map((by) => by.map((v) => v + 0))).toEqual([[-40, 0]]);
    expect([first.pan.mock.calls, applied]).toEqual([[], []]);
  });

  it("by pages it goes by how high the stage is", () => {
    openOn("artboard", cropped(300, 200));
    turn({ deltaY: -0.1, deltaMode: 2 });
    expect(stateRef.current.imageZoom).toBeCloseTo(wheelZoomFactor({ deltaY: -0.1 * HEIGHT }), 12);
  });

  describe("where the photo is zoomed in as far as it goes", () => {
    const cropOf = (state) => Object.values(getNormalizedCrop(state, getImageRect(state, transformedPreview, placement)));
    const zoomedIn = (imageZoom, width, height) => ({ ...cropped(width, height), imageZoom, imageOffsetX: 120, imageOffsetY: -70 });

    it("the box goes as far as the photo, and then neither goes on", () => {
      for (const kind of ["workspace", ...VIEWS]) {
        const before = zoomedIn(18, 300, 200);
        openOn(kind, before);
        turn({ deltaY: -NOTCH });
        expect(stateRef.current.imageZoom).toBe(20);
        expect(stateRef.current.cropRect.width).toBeCloseTo((300 * 20) / 18, 9);
        expect(stateRef.current.cropRect.height).toBeCloseTo((200 * 20) / 18, 9);
        cropOf(stateRef.current).forEach((v, i) => expect(v).toBeCloseTo(cropOf(before)[i], 12));
        expect([applied.length, commits]).toEqual([1, 1]);
        turn({ deltaY: -NOTCH });
        expect([applied.length, commits]).toEqual([1, 1]);
        expect(view.zoom).not.toHaveBeenCalled();
      }
    });

    it("out past the smallest box and back in, the crop is what it was", () => {
      const before = zoomedIn(10, 100, 80);
      openOn("artboard", before);
      for (let i = 0; i < 8; i++) turn({ deltaY: 100 });
      expect(view.zoom).toHaveBeenCalled(); // the rest is the view's
      for (let i = 0; i < 8; i++) turn({ deltaY: -100 });
      expect(stateRef.current.imageZoom).toBe(20);
      cropOf(stateRef.current).forEach((v, i) => expect(v).toBeCloseTo(cropOf(before)[i], 9));
      expect(view.pan).not.toHaveBeenCalled();
    });

    it("a wheel the other way zooms out from there, as it does elsewhere", () => {
      openOn("workspace", zoomedIn(20, 300, 200));
      turn({ deltaY: NOTCH });
      expect(stateRef.current.imageZoom).toBeCloseTo(20 / WHEEL_ZOOM_STEP, 12);
      expect(stateRef.current.cropRect.width).toBeCloseTo(300 / WHEEL_ZOOM_STEP, 9);
    });
  });

  it("over the panel or the tools it is theirs", () => {
    openOn("artboard", cropped(300, 200));
    const event = turn({ deltaX: 40, target: new Element({}) });
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(view.pan).not.toHaveBeenCalled();
    turn({ deltaX: 40, target: new Element(null) });
    expect(view.pan).toHaveBeenCalledTimes(1);
  });
});
