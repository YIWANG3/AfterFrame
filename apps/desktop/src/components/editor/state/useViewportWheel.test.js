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
import { createCenteredCrop } from "../cropMath";
import { createBlobStore } from "../doc/blobStore";
import { createBoardLayout } from "../doc/boardLayout";
import { setCrop } from "../doc/canvasCommands";
import { photoOf, setGeometry } from "../doc/commands";
import { UPRIGHT, blankDoc } from "../doc/photoDoc";
import { BASE_STATE, docFromLegacy } from "../doc/testing/v1Edit";
import { getBasePlacement } from "../imageMath";
import { MOCKUPS } from "../mockups";
import { plainCutOf } from "../render/plainLayer";
import { planDocument } from "../render/renderPlan";
import { laidOut } from "../render/testing/legacyCuts";
import { cropFromScreen, screenCrop } from "./cropGestures";
import { fitTransformFor, maxScaleFor, placeEdit, zoomViewBy } from "./editorView";
import { framedViewOf } from "./usePlanView";
import { useViewportWheel, wheelAction } from "./useViewportWheel";

const transformedPreview = { width: 1600, height: 1000 };
const placement = getBasePlacement({ width: 1440, height: 860 }, transformedPreview);
const VIEWS = ["artboard", "browse"];
const HEIGHT = 860;
const NOTCH = 1000; // more than one event's step

// A crop of these many stage pixels, in the middle of the photo unless it is panned.
const cropped = (width, height, { zoom = 1, imageOffsetX = 0, imageOffsetY = 0 } = {}) => ({
  ...UPRIGHT,
  crop: cropFromScreen({ cropRect: { width, height }, imageZoom: zoom, imageOffsetX, imageOffsetY }, transformedPreview, placement),
});
const wheel = (over) => ({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, metaKey: false, ...over });

describe("what a wheel event does", () => {
  const action = (event, kind) => wheelAction(wheel(event), kind, HEIGHT);
  const ZOOMS = [["workspace", "zoom-crop"], ["artboard", "zoom-view"], ["browse", "zoom-view"]];

  it("sideways, either way, it pans: the photo under the box in the crop tool, the view in the others", () => {
    for (const [deltaX, deltaY] of [[40, 10], [40, -10], [-40, 10], [-40, -10]]) {
      expect(action({ deltaX, deltaY }, "workspace")).toEqual({ type: "pan-photo", dx: -deltaX, dy: -deltaY });
      for (const kind of VIEWS) expect(action({ deltaX, deltaY }, kind)).toEqual({ type: "pan-view", dx: -deltaX, dy: -deltaY });
    }
  });

  it("up and down, or pinched, it zooms: the crop tool's view in the crop tool, the view in the others", () => {
    for (const [kind, zoom] of ZOOMS) {
      expect(action({ deltaY: -NOTCH }, kind)).toEqual({ type: zoom, factor: WHEEL_ZOOM_STEP });
      expect(action({ deltaY: NOTCH, deltaX: 30 }, kind)).toEqual({ type: zoom, factor: 1 / WHEEL_ZOOM_STEP });
      for (const key of ["ctrlKey", "metaKey"]) {
        const { type, factor } = action({ [key]: true, deltaY: -5, deltaX: 30 }, kind);
        expect([type, factor > 1 && factor < 1.1]).toEqual([zoom, true]);
      }
      expect(action({ ctrlKey: true, deltaX: 30 }, kind)).toBe(null);
    }
  });

  it("by pages it goes by how high the stage is", () => {
    const event = { deltaY: -0.1, deltaMode: 2 };
    const { type, factor } = action(event, "artboard");
    expect(type).toBe("zoom-view");
    expect(factor).toBeCloseTo(wheelZoomFactor({ deltaY: -0.1 * HEIGHT }), 12);
    expect(factor).not.toBeCloseTo(wheelZoomFactor(event), 2);
  });
});

describe("the wheel on the editor", () => {
  let view, applied, commits, doc, cropViewRef, listener, host;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("Element", class { constructor(inside) { this.inside = inside; } closest() { return this.inside; } });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const viewOf = (kind) => ({ kind, pan: vi.fn(), zoom: vi.fn() });
  const geometryRef = { get current() { return photoOf(doc).geometry; } };
  function openOn(kind, geometry, zoom = 1, { open = true } = {}) {
    view = viewOf(kind);
    applied = [];
    commits = 0;
    doc = setGeometry(blankDoc({ s1: { w: 6400, h: 4000 } }), geometry);
    const head = doc;
    cropViewRef = { current: { zoom } };
    host = hookHost(useViewportWheel, {
      viewportRef: { current: { clientHeight: HEIGHT, addEventListener: (_, run) => { listener = run; }, removeEventListener: () => {} } },
      crops: { crop: setCrop }, open, transformedPreview, placement, geometryRef, cropViewRef, view,
      setCropView: (next) => { cropViewRef.current = next; },
      apply(make, { zoom } = {}) {
        doc = make(doc, { head });
        applied.push(geometryRef.current);
        if (zoom) cropViewRef.current = { zoom };
      },
      commitCurrent: () => { commits += 1; },
    });
  }
  // The event, and the time a step waits for after it.
  function turn(over, rest = 500) {
    const event = { ...wheel(over), preventDefault: vi.fn() };
    listener(event);
    vi.advanceTimersByTime(rest);
    return event;
  }
  // The box in the crop tool, in the pixels of the stage.
  const boxOf = () => screenCrop({ crop: geometryRef.current.crop, zoom: cropViewRef.current.zoom }, transformedPreview, placement).cropRect;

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
    const geometry = cropped(300, 200);
    openOn("workspace", geometry, 1.5);
    const before = boxOf();
    turn({ deltaX: 40, deltaY: -10 });
    expect(applied).toHaveLength(1);
    const { crop, ...rest } = applied[0];
    const { crop: was, ...others } = geometry;
    expect(rest).toEqual(others);
    const shown = placement.fitScale * 1.5;
    expect(crop.cx - was.cx).toBeCloseTo(40 / (transformedPreview.width * shown), 12);
    expect(crop.cy - was.cy).toBeCloseTo(-10 / (transformedPreview.height * shown), 12);
    expect(boxOf()).toEqual(before);
    expect([commits, cropViewRef.current]).toEqual([1, { zoom: 1.5 }]);
    expect(view.pan).not.toHaveBeenCalled();
  });

  it("up and down in the crop tool zooms box and photo together, and is no edit", () => {
    const geometry = cropped(300, 200, { imageOffsetX: 30, imageOffsetY: -10 });
    for (const [deltaY, factor] of [[NOTCH, 1 / WHEEL_ZOOM_STEP], [-NOTCH, WHEEL_ZOOM_STEP]]) {
      openOn("workspace", geometry, 1);
      const event = turn({ deltaY });
      expect(event.preventDefault).toHaveBeenCalled();
      expect(cropViewRef.current.zoom).toBeCloseTo(factor, 12);
      expect(boxOf().width).toBeCloseTo(300 * factor, 9);
      expect(boxOf().height).toBeCloseTo(200 * factor, 9);
      expect(geometryRef.current).toBe(geometry);
      expect([applied, commits, view.pan.mock.calls, view.zoom.mock.calls]).toEqual([[], 0, [], []]);
    }
  });

  it("up and down in the others zooms the view, and nothing that is saved or undone", () => {
    for (const kind of VIEWS) {
      for (const geometry of [cropped(300, 200), cropped(60, 200)]) {
        openOn(kind, geometry, 1.5);
        turn({ deltaY: NOTCH });
        turn({ deltaY: -NOTCH });
        expect(view.zoom.mock.calls).toEqual([[1 / WHEEL_ZOOM_STEP], [WHEEL_ZOOM_STEP]]);
        expect([applied, commits, cropViewRef.current]).toEqual([[], 0, { zoom: 1.5 }]);
      }
    }
  });

  it("a crop box as small as 48 px is not made smaller, nor one that is already", () => {
    for (const [width, height] of [[60, 400], [400, 60]]) {
      const geometry = cropped(width, height);
      openOn("workspace", geometry);
      const event = turn({ deltaY: NOTCH });
      expect(event.preventDefault).toHaveBeenCalled();
      expect(Math.min(boxOf().width, boxOf().height)).toBeCloseTo(48, 9); // as far as it goes
      const at = cropViewRef.current;
      turn({ deltaY: NOTCH });
      expect(cropViewRef.current).toBe(at);
      turn({ deltaY: -NOTCH });
      expect(cropViewRef.current.zoom).toBeCloseTo(at.zoom * WHEEL_ZOOM_STEP, 12);
      expect(geometryRef.current).toBe(geometry);
      expect([applied, commits]).toEqual([[], 0]);
    }
    // A box a smaller window has left below it stays as it is, and is zoomed in.
    openOn("workspace", cropped(30, 200));
    const at = cropViewRef.current;
    turn({ deltaY: NOTCH });
    expect(cropViewRef.current).toBe(at);
    turn({ deltaY: -NOTCH });
    expect(cropViewRef.current.zoom).toBeCloseTo(WHEEL_ZOOM_STEP, 12);
  });

  it("a run of it sideways is one step, made once it rests", () => {
    openOn("workspace", cropped(300, 200));
    for (let i = 0; i < 4; i++) turn({ deltaX: 10 }, 50);
    expect([applied.length, commits]).toEqual([4, 0]);
    vi.advanceTimersByTime(100);
    expect(commits).toBe(0);
    vi.advanceTimersByTime(50);
    expect(commits).toBe(1);
    vi.advanceTimersByTime(500);
    expect(commits).toBe(1);
  });

  // A zoom before the pan has rested does not put the step off, or make it.
  it("a pan waiting to be a step is one, zoomed after it or not", () => {
    openOn("workspace", cropped(300, 200));
    turn({ deltaX: 10 }, 100);
    turn({ deltaY: -NOTCH }, 50);
    expect(commits).toBe(0);
    vi.advanceTimersByTime(20);
    expect([applied.length, commits]).toEqual([1, 1]);
  });

  it("does nothing in the split tool, which is not `open`, but is kept from the page", () => {
    for (const kind of ["workspace", ...VIEWS]) {
      openOn(kind, cropped(300, 200), 1, { open: false });
      for (const over of [{ deltaX: 40 }, { deltaY: NOTCH }, { ctrlKey: true, deltaY: -5 }]) {
        expect(turn(over).preventDefault).toHaveBeenCalled();
      }
      expect([applied, commits, cropViewRef.current]).toEqual([[], 0, { zoom: 1 }]);
      expect([view.pan.mock.calls, view.zoom.mock.calls]).toEqual([[], []]);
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

  // Crop's of an added picture, picked while it is open: its geometry, its zoom, its size on
  // the stage and its own way of being written (useCropSubject).
  it("goes by what is cropped when it is turned, the photo or a picture added to it", () => {
    openOn("workspace", cropped(300, 200));
    const before = { doc, cropView: cropViewRef.current };
    const head = { is: "the step before" };
    const its = { width: 900, height: 300 };
    const placed = getBasePlacement({ width: 1440, height: 860 }, its);
    const picture = {
      geometry: { ...UPRIGHT, crop: { cx: 0.5, cy: 0.5, w: 0.4, h: 0.5 } }, view: { zoom: 2 }, written: [],
    };
    const crop = vi.fn((of, geometry) => ({ of, geometry }));
    host.render({
      crops: { crop }, transformedPreview: its, placement: placed,
      geometryRef: { get current() { return picture.geometry; } },
      cropViewRef: { get current() { return picture.view; } },
      setCropView: (next) => { picture.view = next; },
      apply: (make) => picture.written.push(make("its document", { head })),
    });
    turn({ deltaY: -NOTCH });
    expect(picture.view.zoom).toBeCloseTo(2 * WHEEL_ZOOM_STEP, 12);
    turn({ deltaX: 40 });
    const [{ of, geometry }] = picture.written;
    expect([of, picture.written.length]).toEqual(["its document", 1]);
    expect(crop).toHaveBeenCalledWith("its document", geometry, { head });
    const { cx, ...crossed } = geometry.crop;
    expect(cx - 0.5).toBeCloseTo(40 / (its.width * placed.fitScale * 2 * WHEEL_ZOOM_STEP), 12);
    expect({ ...geometry, crop: { cx: 0.5, ...crossed } }).toEqual(picture.geometry);
    expect([doc, cropViewRef.current, applied]).toEqual([before.doc, before.cropView, []]);
  });

  it("by pages it goes by how high the stage is", () => {
    openOn("workspace", cropped(300, 200));
    turn({ deltaY: -0.1, deltaMode: 2 });
    expect(cropViewRef.current.zoom).toBeCloseTo(wheelZoomFactor({ deltaY: -0.1 * HEIGHT }), 12);
  });

  describe("where the photo is zoomed in as far as it goes", () => {
    const zoomedIn = (zoom, width, height) => {
      const geometry = cropped(width, height, { zoom, imageOffsetX: 120, imageOffsetY: -70 });
      openOn("workspace", geometry, zoom);
      return geometry;
    };

    it("the box goes as far as the photo, and then neither goes on", () => {
      const geometry = zoomedIn(18, 300, 200);
      turn({ deltaY: -NOTCH });
      expect(cropViewRef.current.zoom).toBe(20);
      expect(boxOf().width).toBeCloseTo((300 * 20) / 18, 9);
      expect(boxOf().height).toBeCloseTo((200 * 20) / 18, 9);
      const at = cropViewRef.current;
      turn({ deltaY: -NOTCH });
      expect(cropViewRef.current).toBe(at);
      expect(geometryRef.current).toBe(geometry);
    });

    it("out to the smallest box and back in, the crop is what it was", () => {
      const geometry = zoomedIn(10, 100, 80);
      for (let i = 0; i < 8; i++) turn({ deltaY: 100 });
      for (let i = 0; i < 8; i++) turn({ deltaY: -100 });
      expect(cropViewRef.current.zoom).toBe(20);
      expect(geometryRef.current).toBe(geometry);
    });

    it("a wheel the other way zooms out from there, as it does elsewhere", () => {
      zoomedIn(20, 300, 200);
      turn({ deltaY: NOTCH });
      expect(cropViewRef.current.zoom).toBeCloseTo(20 / WHEEL_ZOOM_STEP, 12);
      expect(boxOf().width).toBeCloseTo(300 / WHEEL_ZOOM_STEP, 9);
    });
  });

  // On half a pixel, or with margins that are half a side, what is drawn would change
  // back and forth by float noise, and the artboard be drawn anew each time. What the framed
  // canvas shows is keyed as the product keys it (R5's C4b, audit R5D-11): by the plan of
  // the edit at the photo's own size (usePlanView's framedViewOf), and the window and the
  // zoom are in none of it.
  const even = (v) => ({ top: v, right: v, bottom: v, left: v });
  const shownBy = (state, { width, height }, draftKey) => {
    const s1 = { w: width, h: height };
    const blobs = createBlobStore();
    const edited = docFromLegacy({ editorState: state, layers: [] }, { s1, blobs, env: {} });
    const layout = createBoardLayout({ s1, blobs, env: () => ({}) }).layoutOf(edited);
    const { geometry, source } = photoOf(edited);
    const plan = planDocument(edited, layout, { kind: "view", scale: 1 }, { sources: { [source.sid]: s1 } });
    return framedViewOf(plan, { draft: { key: draftKey }, contentDims: plainCutOf(geometry, { s1, base: { width, height } }) }).keys.content;
  };
  it.each([
    ["a 16:9 crop on a 9:16 canvas", [2200, 1467], 16 / 9, { pad: even(0.06), aspect: "9:16" }],
    ["a 4:3 crop of an upright photo on a square", [1650, 2200], 4 / 3, { pad: even(0.08), aspect: "1:1" }],
    ["a 9:16 crop of an upright photo on a camera", [1650, 2200], 9 / 16, { pad: even(0.07), mockup: { id: MOCKUPS[0]?.id, fit: "contain", rotation: "auto" } }],
    ["a 3:2 crop in margins of three quarters", [2200, 1467], 3 / 2, { pad: even(0.75) }],
    ["a 3:4 crop on a canvas of its ratio, in margins of a half", [2200, 1650], 3 / 4, { pad: even(0.5), aspect: "3:4" }],
  ])("a zoom leaves what the artboard shows as it is: %s", (_, [width, height], ratio, canvas) => {
    const picture = { width, height };
    const drawn = new Set();
    for (const viewport of [{ width: 1440, height: 900 }, { width: 1512, height: 861 }, { width: 1728, height: 1003 }, { width: 1280, height: 800 }]) {
      const placed = getBasePlacement(viewport, picture);
      const cropRect = createCenteredCrop(width, height, ratio, 0, 0);
      const crop = cropFromScreen({ cropRect, imageZoom: 1, imageOffsetX: 0, imageOffsetY: 0 }, picture, { fitScale: 1 });
      const geometry = { ...UPRIGHT, crop };
      const state = { ...BASE_STATE, canvas: { ...BASE_STATE.canvas, ...canvas }, crop };
      const laid = laidOut({ ...geometry, canvas }, picture);
      const { outputView } = placeEdit(laid, 1, picture, placed);
      const plainKey = JSON.stringify(plainCutOf(geometry, { s1: { w: width, h: height }, base: picture }));
      let transform = fitTransformFor("artboard", laid, { transformedPreview: picture, viewportSize: viewport, placement: placed });
      const maxScale = maxScaleFor("artboard", transform.scale, 1);
      openOn("artboard", geometry);
      view.zoom.mockImplementation((factor) => { transform = zoomViewBy(transform, factor, { rect: outputView.rect, placement: placed, maxScale }); });
      const scales = new Set();
      for (let n = 0; n < 100; n++) {
        turn({ ctrlKey: true, deltaY: n % 40 < 20 ? -2.1 : 1.7 });
        scales.add(transform.scale);
        drawn.add(shownBy(state, picture, plainKey));
      }
      expect(scales.size, `${viewport.width}×${viewport.height}: zoomed`).toBeGreaterThan(20);
      expect(view.zoom).toHaveBeenCalledTimes(100);
    }
    // One picture in every window at every zoom.
    expect([...drawn]).toHaveLength(1);
  });

  it.each(["panel", "layers", "insert"])("over a card on the stage it is the card's: %s", (scope) => {
    openOn("artboard", cropped(300, 200));
    const card = new Element({});
    card.closest = (selector) => (selector.split(",").some((one) => [`[data-editor-wheel-scope='${scope}']`, "[data-editor-wheel-scope]"].includes(one.trim())) ? {} : null);
    const event = turn({ deltaX: 40, target: card });
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(view.pan).not.toHaveBeenCalled();
    turn({ deltaX: 40, target: new Element(null) });
    expect(view.pan).toHaveBeenCalledTimes(1);
  });
});
