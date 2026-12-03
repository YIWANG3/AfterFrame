// The overlay as a function of its props: it has no state of its own, so what it
// returns is all there is.

import { describe, expect, it, vi } from "vitest";
import { geometryFromLegacy, makeFrames } from "../../../shared/editGeometry.mjs";
import { clampImagePlacement, getBasePlacement, getImageRect, getNormalizedCrop, getOutputView } from "../../../src/components/editor/imageMath";
import { BASE_STATE } from "../../../src/components/editor/state/editorStateModel";
import { baseViewFor, screenViewFor, viewKind } from "../../../src/components/editor/state/editorView";
import { DIM, dragQuad, overlayLayout, photoQuad, selectionFromDrag, stageMatrix } from "./selection";
import StickerRegionOverlay from "./StickerRegionOverlay";

const IMAGE = { x: 40, y: 30, width: 880, height: 600 };
const PREVIEW = { w: 2200, h: 1500 }; // 2.5 preview px to a stage px
const CROP = { x: 0.1, y: 0.2, width: 0.5, height: 0.6 };
const framesOf = (patch = {}) => makeFrames(geometryFromLegacy({ normalizedCrop: CROP, ...patch }), { s1: PREVIEW });
const REGION = { cx: 0.5, cy: 0.5, w: 0.2, h: 0.2 };

function overlay(tool = {}) {
  const state = { frames: framesOf(), region: null, drag: null, cropped: false, setDrag: vi.fn(), commit: vi.fn(), ...tool };
  const drawn = StickerRegionOverlay({ imageRect: IMAGE, tool: state });
  if (!drawn) return { drawn, state };
  const [photo, marks] = drawn.props.children;
  return { state, photo, marks, dims: photo.props.children };
}

// A pointer event at these px of the stage, the photo's element being where its
// style says, or `zoom` times as large.
function at(photo, [x, y], zoom = 1) {
  const [left, top, width, height] = ["left", "top", "width", "height"].map((side) => parseFloat(photo.props.style[side]));
  return {
    pointerId: 1,
    buttons: 1,
    clientX: x * zoom,
    clientY: y * zoom,
    preventDefault: vi.fn(),
    currentTarget: {
      getBoundingClientRect: () => ({ left: left * zoom, top: top * zoom, width: width * zoom, height: height * zoom }),
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
    },
  };
}
const px = (value) => parseFloat(value);
const rectOf = ({ props: { style } }) => ({ x: px(style.left), y: px(style.top), w: px(style.width), h: px(style.height) });

describe("what is over the photo", () => {
  it("is nothing while there is no photo", () => {
    expect(overlay({ frames: null }).drawn).toBeNull();
  });

  it("is an element the photo's shape, at its place, for the pointer", () => {
    const upright = overlay().photo;
    expect(rectOf(upright)).toEqual({ x: 40, y: 30, w: 880, h: 600 });
    expect(upright.props.style.clipPath).toBe("polygon(0px 0px, 880px 0px, 880px 600px, 0px 600px)");

    const frames = framesOf({ freeAngle: 12 });
    const turned = overlay({ frames }).photo;
    const { x, y, w, h } = rectOf(turned);
    expect(w).toBeGreaterThan(960);
    expect(h).toBeGreaterThan(740);
    const corners = [...turned.props.style.clipPath.matchAll(/(-?[\d.e-]+)px (-?[\d.e-]+)px/g)].map((m) => [x + Number(m[1]), y + Number(m[2])]);
    const toStage = stageMatrix(frames, IMAGE);
    photoQuad(frames).forEach(([wx, wy], i) => {
      expect(corners[i][0]).toBeCloseTo(wx * toStage[0] + toStage[2], 6);
      expect(corners[i][1]).toBeCloseTo(wy * toStage[4] + toStage[5], 6);
    });
    expect(Math.max(...corners.map(([cx]) => cx))).toBeCloseTo(x + w, 6);
    expect(Math.max(...corners.map(([, cy]) => cy))).toBeCloseTo(y + h, 6);
  });

  // What EditorOverlay does of it: the photo's canvas at the tool's photoRect,
  // turned about the middle of the crop as it is on screen.
  it("lies on the photo as the editor draws it: cropped, turned, straightened, in a moved and zoomed view", () => {
    const viewport = { width: 1200, height: 800 };
    for (const quarterTurns of [0, 1]) {
      for (const freeAngle of [0, 3, -25]) {
        for (const transform of [{ scale: 1, x: 0, y: 0 }, { scale: 1.7, x: -220, y: 64 }]) {
          const turned = quarterTurns ? { width: PREVIEW.h, height: PREVIEW.w } : { width: PREVIEW.w, height: PREVIEW.h };
          const placement = getBasePlacement(viewport, turned);
          const state = clampImagePlacement({
            ...BASE_STATE, quarterTurns, freeAngle, imageZoom: 1.4, imageOffsetX: 37, imageOffsetY: -21,
            cropRect: { x: placement.centerX - 120, y: placement.centerY - 70, width: 240, height: 140 },
          }, turned, placement);
          const imageRect = getImageRect(state, turned, placement);
          const normalizedCrop = getNormalizedCrop(state, imageRect);
          const kind = viewKind("sticker", state.canvas);
          const base = baseViewFor(kind, getOutputView(state, turned, normalizedCrop, imageRect));
          const { photoRect, contentRect } = screenViewFor(kind, base, transform);

          const frames = makeFrames(geometryFromLegacy({ quarterTurns, freeAngle, normalizedCrop }), { s1: PREVIEW });
          const { box, photo, lit } = overlayLayout(frames, photoRect, { cropped: true });
          const [cx, cy] = [contentRect.x + contentRect.width / 2, contentRect.y + contentRect.height / 2];
          const turn = (freeAngle * Math.PI) / 180;
          const { x, y, width, height } = photoRect;
          [[x, y], [x + width, y], [x + width, y + height], [x, y + height]].forEach(([px0, py0], i) => {
            expect(box.x + photo[i][0]).toBeCloseTo(cx + (px0 - cx) * Math.cos(turn) - (py0 - cy) * Math.sin(turn), 6);
            expect(box.y + photo[i][1]).toBeCloseTo(cy + (px0 - cx) * Math.sin(turn) + (py0 - cy) * Math.cos(turn), 6);
          });
          // And the crop, upright, where it is on screen.
          expect(box.x + lit.x).toBeCloseTo(contentRect.x, 6);
          expect(box.y + lit.y).toBeCloseTo(contentRect.y, 6);
          expect(lit.w).toBeCloseTo(contentRect.width, 6);
          expect(lit.h).toBeCloseTo(contentRect.height, 6);
        }
      }
    }
  });

  it("lets the pointer through when what it is in does: it is never said to take it", () => {
    const { photo, marks, dims } = overlay({ region: REGION });
    expect(photo.props.className).toBe("absolute");
    expect(photo.props.style).not.toHaveProperty("pointerEvents");
    for (const element of [marks, ...dims]) expect(element.props.className).toBe("pointer-events-none absolute");
    for (const child of marks.props.children.flat()) expect(child.props.className).toBe("absolute");
  });

  it("is nothing to see on a whole photo without a selection", () => {
    const { dims, marks } = overlay();
    expect(dims).toEqual([]);
    expect(marks).toBe(false);
  });

  it("is a darkened outside of the crop, without an outline or handles, when there is no selection", () => {
    const { dims, marks } = overlay({ cropped: true });
    expect(dims.map(rectOf)).toEqual(overlayLayout(framesOf(), IMAGE, { cropped: true }).dim);
    expect(dims).toHaveLength(4);
    for (const dim of dims) expect(dim.props.style.backgroundColor).toBe(DIM);
    expect(marks).toBe(false);
  });

  it("is an outline, its four handles and a darkened outside around a selection, and around a drag rather", () => {
    const drag = { start: [400, 300], current: [1100, 900] };
    for (const [marksOf, lit] of [
      [{ region: REGION }, { x: 352, y: 240, w: 176, h: 120 }],
      [{ region: REGION, drag }, { x: 160, y: 120, w: 280, h: 240 }],
      [{ drag, cropped: true }, { x: 160, y: 120, w: 280, h: 240 }],
    ]) {
      const { marks, dims } = overlay(marksOf);
      expect(rectOf(marks)).toEqual({ x: 40, y: 30, w: 880, h: 600 });
      // No clip on it: at the photo's edge half of a handle is beyond it.
      expect(Object.keys(marks.props.style).sort()).toEqual(["height", "left", "top", "width", "zIndex"]);
      const [outline, handles] = marks.props.children;
      const shown = rectOf(outline);
      for (const side of ["x", "y", "w", "h"]) expect(shown[side]).toBeCloseTo(lit[side], 6);
      expect(outline.props.style.border).toMatch(/dashed/);
      const middles = handles.map((handle) => {
        const { x, y } = rectOf(handle);
        return [Math.round(x + 4), Math.round(y + 4)];
      });
      expect(middles).toEqual([
        [lit.x, lit.y], [lit.x + lit.w, lit.y], [lit.x, lit.y + lit.h], [lit.x + lit.w, lit.y + lit.h],
      ]);
      expect(dims).toHaveLength(4);
    }
  });
});

describe("a drag", () => {
  const near = (drag, start, current) => {
    for (const [got, want] of [[drag.start, start], [drag.current, current]]) {
      expect(got[0]).toBeCloseTo(want[0], 6);
      expect(got[1]).toBeCloseTo(want[1], 6);
    }
  };
  const last = (fn) => fn.mock.calls.at(-1)[0];

  // A UI zoom or a transform around it does no harm.
  for (const [what, patch, zoom] of [["upright", {}, 1], ["straightened", { freeAngle: 12 }, 1], ["on a zoomed page", { freeAngle: -20 }, 1.75]]) {
    it(`is from where the pointer went down to where it is: ${what}`, () => {
      const frames = framesOf(patch);
      const toW = ([x, y]) => [(x - IMAGE.x) * 2.5, (y - IMAGE.y) * 2.5];
      const down = overlay({ frames });
      const press = at(down.photo, [300, 200], zoom);
      down.photo.props.onPointerDown(press);
      expect(press.preventDefault).toHaveBeenCalled();
      expect(press.currentTarget.setPointerCapture).toHaveBeenCalledWith(1);
      const started = last(down.state.setDrag);
      near(started, toW([300, 200]), toW([300, 200]));

      const moving = overlay({ frames, drag: started });
      moving.photo.props.onPointerMove(at(moving.photo, [420, 290], zoom));
      near(last(moving.state.setDrag), toW([300, 200]), toW([420, 290]));

      // Let go further on than the last move said.
      const up = overlay({ frames, drag: last(moving.state.setDrag) });
      const release = at(up.photo, [430, 300], zoom);
      up.photo.props.onPointerUp(release);
      expect(release.currentTarget.releasePointerCapture).toHaveBeenCalledWith(1);
      const got = last(up.state.commit);
      const want = selectionFromDrag(frames, { start: toW([300, 200]), current: toW([430, 300]) });
      for (const side of ["cx", "cy", "w", "h"]) expect(got[side]).toBeCloseTo(want[side], 9);
    });
  }

  it("stops at the photo's edge, on the way and at its end", () => {
    for (const freeAngle of [0, 12]) {
      const frames = framesOf({ freeAngle });
      const drag = { start: [1100, 750], current: [1100, 750] };
      const { photo, state } = overlay({ frames, drag });
      photo.props.onPointerMove(at(photo, [5000, 4000]));
      const moved = last(state.setDrag);
      photo.props.onPointerUp(at(photo, [5000, 4000]));
      expect(last(state.commit)).toEqual(selectionFromDrag(frames, moved));
      const quad = dragQuad(frames);
      const [x, y] = moved.current;
      for (let i = 0; i < 4; i += 1) {
        const [a, b] = [quad[i], quad[(i + 1) % 4]];
        const inside = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
        expect(inside / Math.hypot(b[0] - a[0], b[1] - a[1])).toBeGreaterThan(-1e-6);
      }
    }
  });

  it("taken from it ends where it was, not where that event says the pointer is", () => {
    const frames = framesOf();
    const drag = { start: [400, 300], current: [1100, 900] };
    const { photo, state } = overlay({ frames, drag });
    photo.props.onPointerCancel(at(photo, [0, 0]));
    expect(state.commit).toHaveBeenCalledWith(selectionFromDrag(frames, drag));
  });

  it("is only one the button is down for", () => {
    const { photo, state } = overlay({ region: REGION });
    for (const handler of ["onPointerMove", "onPointerUp", "onPointerCancel"]) photo.props[handler](at(photo, [300, 200]));
    expect(state.setDrag).not.toHaveBeenCalled();
    expect(state.commit).not.toHaveBeenCalled();
  });

  // The tool left during it, say, and come back to with the button up.
  it("whose end it was not told of ends where it was, when the pointer comes with no button down", () => {
    const frames = framesOf();
    const drag = { start: [400, 300], current: [1100, 900] };
    const { photo, state } = overlay({ frames, drag });
    photo.props.onPointerMove({ ...at(photo, [600, 500]), buttons: 0 });
    expect(state.setDrag).not.toHaveBeenCalled();
    expect(state.commit.mock.calls).toEqual([[selectionFromDrag(frames, drag)]]);
  });
});
