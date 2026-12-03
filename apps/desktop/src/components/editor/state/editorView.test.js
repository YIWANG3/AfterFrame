import { describe, expect, it } from "vitest";
import {
  clampImagePlacement, fitViewTransformToStage, getBasePlacement, getImageRect, getNormalizedCrop, getOutputView,
  getStageBounds, IDENTITY_VIEW_TRANSFORM, transformOutputView,
} from "../imageMath";
import {
  baseViewFor, clampViewPan, depthMaskGeometry, fitTransformFor, isWindowView, movesView, panViewBy, screenViewFor,
  shownTransformFor, showsFrame, viewAfterStep, viewKind, zoomViewBy,
} from "./editorView";

const NO_PAD = { top: 0, right: 0, bottom: 0, left: 0 };
const PLAIN = { pad: NO_PAD };
const FRAMED = { pad: { ...NO_PAD, bottom: 0.2 } };
const camera = (layout) => ({ pad: NO_PAD, mockup: { id: "sony-a7-iv", fit: "fill", rotation: "auto", layout } });

const viewportSize = { width: 1440, height: 860 };
const transformedPreview = { width: 1600, height: 1000 };
const placement = getBasePlacement(viewportSize, transformedPreview);
const geometry = { transformedPreview, viewportSize, placement };

// The photo cropped to `box` (fractions of it), as the crop tool leaves it.
function cropped(box, canvas = PLAIN) {
  const whole = getImageRect({ imageZoom: 1, imageOffsetX: 0, imageOffsetY: 0 }, transformedPreview, placement);
  const width = box.width * whole.width;
  const height = box.height * whole.height;
  return {
    canvas, imageZoom: 1,
    imageOffsetX: (0.5 - box.x - box.width / 2) * whole.width,
    imageOffsetY: (0.5 - box.y - box.height / 2) * whole.height,
    cropRect: { x: placement.centerX - width / 2, y: placement.centerY - height / 2, width, height },
  };
}
function outputOf(state) {
  const imageRect = getImageRect(state, transformedPreview, placement);
  const crop = getNormalizedCrop(state, imageRect);
  return { crop, view: getOutputView(state, transformedPreview, crop, imageRect) };
}
const LEFT_HALF = { x: 0, y: 0, width: 0.5, height: 1 };
const WHOLE = { x: 0, y: 0, width: 1, height: 1 };
// The crop tool's wheel: box and photo larger together, about the box's middle.
function wheeled(state, factor) {
  const { x, y, width, height } = state.cropRect;
  return clampImagePlacement({
    ...state, imageZoom: state.imageZoom * factor,
    imageOffsetX: state.imageOffsetX * factor, imageOffsetY: state.imageOffsetY * factor,
    cropRect: { x: x - (width * (factor - 1)) / 2, y: y - (height * (factor - 1)) / 2, width: width * factor, height: height * factor },
  }, transformedPreview, placement);
}

describe("what each tool shows", () => {
  const CANVASES = [null, undefined, PLAIN, FRAMED, camera("screen"), camera("stack")];

  it("crop, split, sticker and AI show the whole photo, whatever the frame", () => {
    for (const canvas of CANVASES) {
      expect(viewKind("crop", canvas)).toBe("workspace");
      expect(viewKind("split", canvas)).toBe("split");
      expect(viewKind("sticker", canvas)).toBe("browse");
      expect(viewKind("ai", canvas)).toBe("browse");
    }
  });

  it("text and frame show the output, whatever the frame", () => {
    for (const canvas of CANVASES) {
      expect(viewKind("text", canvas)).toBe("artboard");
      expect(viewKind("frame", canvas)).toBe("artboard");
    }
  });

  it("LUT shows the output too, but the photo alone when a camera's display stands in for it", () => {
    for (const canvas of [null, PLAIN, FRAMED, camera("stack")]) expect(viewKind("lut", canvas)).toBe("artboard");
    expect(viewKind("lut", camera("screen"))).toBe("content");
    // "screen" is the layout of a camera that has none.
    expect(viewKind("lut", camera(undefined))).toBe("content");
    // A camera there is no picture of is not drawn, so the photo is.
    expect(viewKind("lut", { pad: NO_PAD, mockup: { id: "no-such-camera", layout: "screen" } })).toBe("artboard");
  });

  it("the output and the photo alone are shown through a window", () => {
    expect(["workspace", "split", "browse", "artboard", "content"].filter(isWindowView)).toEqual(["artboard", "content"]);
  });

  it("the view is moved by hand in every tool but Crop, which moves the photo, and Split", () => {
    const moved = ["crop", "split", "text", "frame", "lut", "sticker", "ai"].filter((tool) => movesView(viewKind(tool, FRAMED)));
    expect(moved).toEqual(["text", "frame", "lut", "sticker", "ai"]);
    expect(movesView(viewKind("lut", camera("screen")))).toBe(true);
  });

  it("the frame is drawn around the output only, and only when there is one", () => {
    const styled = { ...PLAIN, bg: { mode: "blur", blur: 40 }, photo: { radius: 15, shadow: 45 } };
    for (const canvas of [FRAMED, { ...PLAIN, aspect: "1:1" }, camera("stack"), { ...FRAMED, ...styled, pad: FRAMED.pad }]) {
      expect(showsFrame("artboard", canvas)).toBe(true);
      for (const kind of ["workspace", "split", "browse", "content"]) expect(showsFrame(kind, canvas)).toBe(false);
    }
    // A background and a photo style left from when there were margins are not
    // saved without them.
    for (const canvas of [null, undefined, PLAIN, styled]) expect(showsFrame("artboard", canvas)).toBe(false);
  });

  it("the photo alone has no margins around it", () => {
    const { view } = outputOf(cropped(LEFT_HALF, FRAMED));
    expect(baseViewFor("artboard", view)).toBe(view);
    expect(baseViewFor("content", view)).toEqual({ ...view, rect: view.contentRect });
    expect(baseViewFor("content", view).rect.height).toBeLessThan(view.rect.height);
    expect(baseViewFor("content", null)).toBe(null);
  });

  it("Sticker and AI show the whole photo, moved with the view; in Crop and Split it is where it is", () => {
    const { view } = outputOf(cropped(LEFT_HALF, FRAMED));
    const transform = { scale: 1, x: 60, y: -40 };
    const base = baseViewFor("browse", view);
    expect(base).toEqual({ ...view, rect: view.photoRect });
    expect(baseViewFor("browse", null)).toBe(null);
    const onScreen = screenViewFor("browse", base, transform);
    for (const [rect, from] of [["rect", view.photoRect], ["photoRect", view.photoRect], ["contentRect", view.contentRect]]) {
      expect(onScreen[rect]).toEqual({ ...from, x: from.x + 60, y: from.y - 40 });
    }
    for (const kind of ["artboard", "content"]) {
      const shown = baseViewFor(kind, view);
      expect(screenViewFor(kind, shown, transform)).toEqual(transformOutputView(shown, transform));
    }
    for (const kind of ["workspace", "split"]) {
      expect(screenViewFor(kind, baseViewFor(kind, view), transform)).toBe(view);
    }
    expect(screenViewFor("browse", null, transform)).toBe(null);
  });
});

describe("fitting the view to the stage", () => {
  const stage = getStageBounds(viewportSize);
  const shownAt = (kind, state) => {
    const view = baseViewFor(kind, outputOf(state).view);
    return transformOutputView(view, fitTransformFor(kind, state, geometry));
  };
  const fills = (rect) => Math.max(rect.width / stage.width, rect.height / stage.height);

  it("the whole photo is left where the crop tool has it", () => {
    for (const kind of ["workspace", "split", "browse"]) {
      expect(fitTransformFor(kind, cropped(LEFT_HALF, FRAMED), geometry)).toBe(IDENTITY_VIEW_TRANSFORM);
    }
    expect(fitTransformFor("artboard", cropped(WHOLE), geometry)).toBe(IDENTITY_VIEW_TRANSFORM);
  });

  it("the output fills the stage: a small crop, one with margins, the photo alone in its frame", () => {
    for (const [kind, state] of [
      ["artboard", cropped({ x: 0.7, y: 0.1, width: 0.1, height: 0.2 })],
      ["artboard", cropped({ x: 0.1, y: 0.1, width: 0.3, height: 0.3 }, FRAMED)],
      ["content", cropped({ x: 0.1, y: 0.1, width: 0.3, height: 0.3 }, camera("screen"))],
    ]) {
      const { rect } = shownAt(kind, state);
      expect(fills(rect)).toBeCloseTo(0.94, 9);
      expect(rect.x + rect.width / 2).toBeCloseTo(placement.centerX, 6);
      expect(rect.y + rect.height / 2).toBeCloseTo(placement.centerY, 6);
    }
    const framed = shownAt("content", cropped(LEFT_HALF, camera("screen")));
    expect(framed.rect).toEqual(framed.contentRect);
  });

  it("there is nothing to fit before the photo is in and the stage measured", () => {
    for (const missing of ["transformedPreview", "viewportSize", "placement"]) {
      expect(fitTransformFor("artboard", cropped(LEFT_HALF), { ...geometry, [missing]: null })).toBe(IDENTITY_VIEW_TRANSFORM);
    }
  });
});

describe("the view after an undo or a redo", () => {
  const stage = getStageBounds(viewportSize);
  const fitFor = (state) => fitTransformFor("artboard", state, geometry);
  // How much of the stage the output fills, and how far its middle is off the stage's.
  function shown(state, transform) {
    const { rect } = transformOutputView(outputOf(state).view, transform);
    return [
      Math.max(rect.width / stage.width, rect.height / stage.height),
      rect.x + rect.width / 2 - placement.centerX, rect.y + rect.height / 2 - placement.centerY,
    ].map((v) => Math.round(v * 1e6) / 1e6 + 0);
  }
  const step = (view, before, after) => viewAfterStep(view, before, after, fitFor);
  const TIGHT = { x: 0.6, y: 0.1, width: 0.3, height: 0.2 };

  it("fits another shape, however the view was", () => {
    const from = cropped(LEFT_HALF), to = cropped(WHOLE);
    for (const view of [fitFor(from), { scale: 3, x: 40, y: -90 }]) expect(step(view, from, to)).toEqual(fitFor(to));
    expect(step(fitFor(cropped(WHOLE, FRAMED)), cropped(WHOLE, FRAMED), to)).toBe(IDENTITY_VIEW_TRANSFORM);
  });

  it("past a zoom made in the crop tool, before the view was fitted: fitted again, both ways", () => {
    for (const canvas of [PLAIN, FRAMED]) {
      for (const [box, factor] of [[TIGHT, 2.5], [TIGHT, 0.5], [WHOLE, 0.4], [WHOLE, 2.5]]) {
        const before = cropped(box, canvas);
        const after = wheeled(before, factor);
        // Left alone, it would be drawn `factor` times too small or too large.
        expect(shown(before, fitFor(after))[0]).toBeCloseTo(0.94 / factor, 5);
        const undone = step(fitFor(after), after, before);
        expect(shown(before, undone)).toEqual([0.94, 0, 0]);
        expect(shown(after, step(undone, before, after))).toEqual([0.94, 0, 0]);
      }
    }
  });

  it("keeps the pan of a view that was fitted", () => {
    const before = cropped(TIGHT, FRAMED);
    const after = wheeled(before, 2.5);
    const fit = fitFor(after);
    const undone = step({ ...fit, x: fit.x + 40, y: fit.y - 25 }, after, before);
    expect(shown(before, undone)).toEqual([0.94, 40, -25]);
    expect(shown(after, step(undone, before, after))).toEqual([0.94, 40, -25]);
  });

  it("past a zoom made in the view itself: the view stays, and shows what it did before the zoom", () => {
    const before = cropped(TIGHT);
    const after = wheeled(before, 2.5);
    const view = fitFor(before);
    expect(shown(after, view)[0]).toBeCloseTo(0.94 * 2.5, 5);
    expect(step(view, after, before)).toBe(view);
    expect(shown(before, view)).toEqual([0.94, 0, 0]);
  });

  it("past a step that moves nothing: the view stays as it is, zoomed or not", () => {
    const state = cropped(TIGHT, FRAMED);
    const fit = fitFor(state);
    for (const view of [fit, { ...fit, x: fit.x + 40 }, { scale: 3, x: 40, y: -90 }]) {
      expect(step(view, state, { ...state, lut: { id: "a" } })).toBe(view);
    }
  });
});

// On the right the panel (320 px) and the tools (48), 12 px apart and from the edge.
const PANEL = 320 + 48 + 2 * 12;

describe("panning the view", () => {
  const rect = { x: 100, y: 50, width: 400, height: 300 };
  const viewport = { width: 1000, height: 800 };
  const at = (transform) => clampViewPan({ scale: 1, x: 0, y: 0, ...transform }, rect, viewport);

  it("moves it freely while 80 px of it stay in the stage, left of the panel", () => {
    expect(at({ x: 120, y: -60 })).toEqual({ scale: 1, x: 120, y: -60 });
    expect(at({ x: 428, y: 670 })).toEqual({ scale: 1, x: 428, y: 670 });
    expect(at({ x: -420, y: -270 })).toEqual({ scale: 1, x: -420, y: -270 });
  });

  it("stops there, each axis on its own", () => {
    expect(at({ x: 2000, y: 10 })).toEqual({ scale: 1, x: 428, y: 10 });
    expect(at({ x: 10, y: 2000 })).toEqual({ scale: 1, x: 10, y: 670 });
    expect(at({ x: -2000, y: -2000 })).toEqual({ scale: 1, x: -420, y: -270 });
  });

  it("goes by the size it is shown at", () => {
    const scale = 2;
    for (const [x, y] of [[-5000, -5000], [5000, 5000]]) {
      const t = at({ scale, x, y });
      const left = rect.x * scale + t.x, top = rect.y * scale + t.y;
      expect(t.scale).toBe(scale);
      expect(x < 0 ? left + rect.width * scale : viewport.width - PANEL - left).toBeCloseTo(80, 9);
      expect(y < 0 ? top + rect.height * scale : viewport.height - top).toBeCloseTo(80, 9);
    }
  });

  it("leaves what is fitted where it is, however thin, in a window of any size", () => {
    for (const size of [{ width: 390, height: 700 }, { width: 800, height: 480 }, { width: 1024, height: 640 }, viewportSize]) {
      const stage = getBasePlacement(size, transformedPreview);
      for (const [width, height] of [[300, 200], [200, 300], [6, 300], [300, 6]]) {
        const box = { x: stage.centerX - width / 2, y: stage.centerY - height / 2, width, height };
        const fit = fitViewTransformToStage(box, size, stage);
        expect(clampViewPan(fit, box, size), `${width}×${height} in ${size.width}`).toEqual(fit);
      }
    }
  });

  it("is not held before there is a picture or a stage", () => {
    const transform = { scale: 1, x: 9999, y: 0 };
    expect(clampViewPan(transform, null, viewport)).toBe(transform);
    expect(clampViewPan(transform, rect, { width: 0, height: 0 })).toBe(transform);
    expect(clampViewPan(transform, rect, null)).toBe(transform);
  });
});

describe("a panned view, once the wheel has made the picture smaller", () => {
  const KINDS = ["artboard", "content", "browse"];
  const start = cropped({ x: 0.3, y: 0.2, width: 0.4, height: 0.5 }, FRAMED);
  const baseOf = (kind, state) => baseViewFor(kind, outputOf(state).view);
  const onStage = (kind, state, transform) => transformOutputView(baseOf(kind, state), transform).rect;
  const shown = (kind, state, transform) => shownTransformFor(kind, transform, baseOf(kind, state), viewportSize);
  const flick = (kind, dx, dy) => panViewBy(
    fitTransformFor(kind, start, geometry), dx, dy, { rect: baseOf(kind, start).rect, viewport: viewportSize },
  );
  // How much of it the panel and the edges of the stage leave in sight, each way.
  const inSight = ({ x, y, width, height }) => [
    Math.min(x + width, viewportSize.width - PANEL) - Math.max(x, 0), Math.min(y + height, viewportSize.height) - Math.max(y, 0),
  ];

  it("is in sight still, and where it was once it is zoomed in again", () => {
    for (const kind of KINDS) {
      for (const [dx, dy] of [[5000, 0], [-5000, 0], [0, 5000], [0, -5000], [-5000, 5000]]) {
        const view = flick(kind, dx, dy);
        expect(shown(kind, start, view)).toEqual(view);
        let state = start;
        for (let i = 0; i < 6; i++) {
          state = wheeled(state, 1 / 1.35);
          for (const px of inSight(onStage(kind, state, shown(kind, state, view)))) {
            expect(px, `${kind} ${dx}, ${dy}: ${i + 1} out`).toBeGreaterThan(80 - 1e-6);
          }
        }
        // As it is, the picture has gone.
        expect(Math.min(...inSight(onStage(kind, state, view)))).toBeLessThan(0);
      }
    }
  });

  it("is panned and zoomed from where it is shown", () => {
    for (const kind of KINDS) {
      const small = wheeled(start, 0.25);
      const picture = { rect: baseOf(kind, small).rect, viewport: viewportSize };
      for (const dx of [5000, -5000]) {
        const view = flick(kind, dx, 0);
        const from = onStage(kind, small, shown(kind, small, view));
        const back = onStage(kind, small, panViewBy(view, -Math.sign(dx) * 30, 20, picture));
        expect(back.x - from.x).toBeCloseTo(-Math.sign(dx) * 30, 6);
        expect(back.y - from.y).toBeCloseTo(20, 6);
        const zoom = { ...picture, placement, fitScale: 1 };
        expect(zoomViewBy(view, 0.9, zoom)).toEqual(zoomViewBy(shown(kind, small, view), 0.9, zoom));
      }
    }
  });

  it("in Crop and Split it is the view it is: they do not go by it", () => {
    const view = { scale: 1, x: 9999, y: 0 };
    for (const kind of ["workspace", "split"]) expect(shown(kind, start, view)).toBe(view);
    for (const kind of KINDS) expect(shownTransformFor(kind, view, null, viewportSize)).toBe(view);
  });
});

describe("zooming the view", () => {
  const rect = { x: 100, y: 50, width: 400, height: 300 };
  const stage = { rect, viewport: viewportSize, placement, fitScale: 2 };
  const zoomed = (transform, factor, over) => zoomViewBy(transform, factor, { ...stage, ...over });
  // Where a point of the picture is on screen.
  const at = (t, x, y) => ({ x: x * t.scale + t.x, y: y * t.scale + t.y });

  it("is about the middle of the stage, wherever the picture is", () => {
    const from = { scale: 2, x: 60, y: -40 };
    const middle = { x: (placement.centerX - from.x) / from.scale, y: (placement.centerY - from.y) / from.scale };
    for (const factor of [0.8, 1.35]) {
      const to = zoomed(from, factor);
      expect(to.scale).toBeCloseTo(2 * factor, 12);
      const point = at(to, middle.x, middle.y);
      expect(point.x).toBeCloseTo(placement.centerX, 9);
      expect(point.y).toBeCloseTo(placement.centerY, 9);
    }
  });

  it("as far as it goes, it is about that point too", () => {
    // Far from the middle of the stage, and 80 px of it in sight all along.
    for (const [from, factor, limit] of [[{ scale: 0.2, x: 280, y: 290 }, 0.5, 0.16], [{ scale: 35, x: -8000, y: -6000 }, 1.35, 40]]) {
      const middle = { x: (placement.centerX - from.x) / from.scale, y: (placement.centerY - from.y) / from.scale };
      const to = zoomed(from, factor);
      expect(to.scale).toBeCloseTo(limit, 9);
      const point = at(to, middle.x, middle.y);
      expect(point.x).toBeCloseTo(placement.centerX, 6);
      expect(point.y).toBeCloseTo(placement.centerY, 6);
    }
  });

  it("a picture in the middle stays there", () => {
    const from = fitTransformFor("artboard", cropped({ x: 0.6, y: 0.1, width: 0.1, height: 0.1 }), geometry);
    const { rect: box } = outputOf(cropped({ x: 0.6, y: 0.1, width: 0.1, height: 0.1 })).view;
    const to = zoomed(from, 0.5, { rect: box, fitScale: from.scale });
    const point = at(to, box.x + box.width / 2, box.y + box.height / 2);
    expect(point.x).toBeCloseTo(placement.centerX, 6);
    expect(point.y).toBeCloseTo(placement.centerY, 6);
  });

  it("out, until the picture's short side is 48 px", () => {
    let t = { scale: 1, x: 0, y: 0 };
    for (let i = 0; i < 20; i++) t = zoomed(t, 1 / 1.35);
    expect(t.scale * rect.height).toBeCloseTo(48, 9);
    expect(zoomed(t, 1 / 1.35)).toBe(t); // no zoom, no other view
    const upright = { ...rect, width: 300, height: 400 };
    let u = { scale: 1, x: 0, y: 0 };
    for (let i = 0; i < 20; i++) u = zoomed(u, 1 / 1.35, { rect: upright });
    expect(u.scale * upright.width).toBeCloseTo(48, 9);
    // One smaller as it is fitted is not made larger.
    const thin = { ...rect, height: 20 };
    const fitted = { scale: 1, x: 0, y: 0 };
    expect(zoomed(fitted, 0.9, { rect: thin })).toBe(fitted);
    expect(zoomed(fitted, 1.2, { rect: thin }).scale).toBeCloseTo(1.2, 12);
  });

  it("in, as far from the fit as the crop tool goes from the whole photo", () => {
    let t = { scale: 2, x: 0, y: 0 };
    for (let i = 0; i < 40; i++) t = zoomed(t, 1.35);
    expect(t.scale).toBe(40);
    expect(zoomed(t, 1.35)).toBe(t);
    // One already past it (the crop was zoomed since) is not made smaller.
    const past = { scale: 90, x: 0, y: 0 };
    expect(zoomed(past, 1.1)).toBe(past);
    expect(zoomed(past, 0.9).scale).toBeCloseTo(81, 9);
  });

  it("keeps 80 px of it in the stage, as panning does", () => {
    const from = clampViewPan({ scale: 1, x: 5000, y: 0 }, rect, viewportSize);
    const to = zoomed(from, 1.35);
    expect(to).toEqual(clampViewPan(to, rect, viewportSize));
    expect(rect.x * to.scale + to.x).toBeLessThanOrEqual(viewportSize.width - PANEL - 80 + 1e-9);
  });

  it("there is nothing to zoom before there is a picture or a stage", () => {
    const t = { scale: 2, x: 1, y: 1 };
    expect(zoomed(t, 1.35, { rect: null })).toBe(t);
    expect(zoomed(t, 1.35, { placement: null })).toBe(t);
  });
});

describe("the depth field on the output", () => {
  const fieldOf = (state, transform = IDENTITY_VIEW_TRANSFORM) => {
    const { crop, view } = outputOf(state);
    return depthMaskGeometry(transformOutputView(view, transform), crop);
  };
  const close = (got, expected) => {
    for (const [key, value] of Object.entries(expected)) expect(got[key], key).toBeCloseTo(value, 9);
  };

  it("covers a whole photo edge to edge: no geometry", () => {
    expect(fieldOf(cropped(WHOLE))).toBe(null);
    expect(depthMaskGeometry(null, null)).toBe(null);
  });

  it("is cut to the crop", () => {
    close(fieldOf(cropped(LEFT_HALF)), { sx: 0, sy: 0, sw: 0.5, sh: 1, dx: 0, dy: 0, dw: 1, dh: 1 });
    close(fieldOf(cropped({ x: 0.2, y: 0.1, width: 0.4, height: 0.5 })), { sx: 0.2, sy: 0.1, sw: 0.4, sh: 0.5, dx: 0, dy: 0, dw: 1, dh: 1 });
  });

  it("stays on the photo inside margins, crop or not", () => {
    const canvas = { pad: { top: 0.1, right: 0.2, bottom: 0.3, left: 0.2 } };
    // 1600×1000 in margins of 200, 100, 300 and 200 px.
    close(fieldOf(cropped(WHOLE, canvas)), { sx: 0, sy: 0, sw: 1, sh: 1, dx: 0.1, dy: 100 / 1400, dw: 0.8, dh: 1000 / 1400 });
    // 800×1000: the short edge is 800.
    close(fieldOf(cropped(LEFT_HALF, canvas)), { sx: 0, sy: 0, sw: 0.5, sh: 1, dx: 160 / 1120, dy: 80 / 1320, dw: 800 / 1120, dh: 1000 / 1320 });
  });

  it("is the same however the view is panned and scaled", () => {
    const state = cropped(LEFT_HALF, FRAMED);
    close(fieldOf(state, { scale: 1.7, x: 33, y: -12 }), fieldOf(state));
  });
});
