import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { deepFreeze } from "../../../../shared/editDocument.mjs";
import { createBlobStore } from "../doc/blobStore";
import { createBoardLayout } from "../doc/boardLayout";
import { setLut, setMargins } from "../doc/canvasCommands";
import { boardOf, patchBoard, photoOf, setGeometry, setNodeFields } from "../doc/commands";
import { applyTemplate, frameOf } from "../doc/frameCommands";
import { UPRIGHT, blankDoc } from "../doc/photoDoc";
import { builtin, openBoard } from "../doc/testing/boardEdit";
import { EXIF, envOf, stubbedDocument } from "../doc/testing/todaysFrame";
import { turnedBoard } from "../doc/testing/turnedBoard";
import {
  fitViewTransformToStage, getBasePlacement, getImageRect, getStageBounds, IDENTITY_VIEW_TRANSFORM,
  LAYERS_PANEL_EDGE, RIGHT_CARDS_WIDTH, transformOutputView,
} from "../imageMath";
import { laidOut } from "../render/testing/legacyCuts";
import { editOf, panCrop, screenCrop, wheelZoom } from "./cropGestures";
import {
  baseViewFor, clampViewPan, fitTransformFor, isWindowView, maxScaleFor, movesView, panViewBy, placeEdit, screenViewFor,
  shownTransformFor, showsFrame, splitBoxOf, splitPhotoRectOf, viewAfterStep, viewKind, viewOnPicture, zoomFor, zoomViewBy,
} from "./editorView";

const NO_PAD = { top: 0, right: 0, bottom: 0, left: 0 };
const PLAIN = { pad: NO_PAD };
const FRAMED = { pad: { ...NO_PAD, bottom: 0.2 } };
const camera = (layout) => ({ pad: NO_PAD, mockup: { id: "sony-a7-iv", fit: "fill", rotation: "auto", layout } });

const viewportSize = { width: 1440, height: 860 };
const transformedPreview = { width: 1600, height: 1000 };
const placement = getBasePlacement(viewportSize, transformedPreview);
const geometry = { transformedPreview, viewportSize, placement };

// The photo's geometry, cropped to `box` (fractions of it), and the canvas it is in.
const cropped = ({ x, y, width, height }, canvas = PLAIN) => ({
  ...UPRIGHT, crop: { cx: x + width / 2, cy: y + height / 2, w: width, h: height }, canvas,
});
// The document of them, in a canvas of margins.
const docOf = ({ canvas, ...geometry }) => setMargins(setGeometry(blankDoc({ s1: { w: 6400, h: 4000 } }), geometry), canvas.pad);
// In the margins it is laid out with.
const laid = (state) => laidOut(state, transformedPreview);
const outputOf = (state, zoom = 1) => placeEdit(laid(state), zoom, transformedPreview, placement).outputView;
const fitOf = (kind, state) => fitTransformFor(kind, laid(state), geometry);
const LEFT_HALF = { x: 0, y: 0, width: 0.5, height: 1 };
const WHOLE = { x: 0, y: 0, width: 1, height: 1 };

describe("the edit on the stage", () => {
  // The ratio is of the crop and its margins, not of the photo's.
  it("in a canvas of a ratio has margins that make the crop's output that ratio", () => {
    for (const [aspect, ratio] of [["1:1", 1], ["9:16", 9 / 16], ["4:5", 4 / 5]]) {
      for (const box of [WHOLE, LEFT_HALF, { x: 0.2, y: 0.1, width: 0.7, height: 0.2 }]) {
        const { rect, contentRect } = outputOf(cropped(box, { ...FRAMED, aspect }));
        expect(contentRect.width / contentRect.height).toBeCloseTo((box.width * 1600) / (box.height * 1000), 9);
        expect(rect.width / rect.height, aspect).toBeCloseTo(ratio, 2);
      }
    }
  });
});

describe("what each mode and page of the right card shows", () => {
  const PROPERTIES = [null, "lut", "stickers"].map((page) => ({ mode: "properties", page }));
  const PICKING = ["cutout", "repaint"].map((page) => ({ mode: "properties", page }));
  const [CROP, SPLIT] = ["crop", "split"].map((mode) => ({ mode, page: null }));

  it("Crop, Split, Cut Out Subject and AI Repaint show the whole photo", () => {
    expect([CROP, SPLIT, ...PICKING].map(viewKind)).toEqual(["workspace", "split", "browse", "browse"]);
  });

  it("Properties and the LUT and sticker pages show the output", () => {
    for (const card of PROPERTIES) expect(viewKind(card), card.page).toBe("artboard");
  });

  it("the output is shown through a window", () => {
    expect(["workspace", "split", "browse", "artboard"].filter(isWindowView)).toEqual(["artboard"]);
  });

  it("the view is moved by hand in all but Crop, which moves the photo, and Split", () => {
    const moved = [...PROPERTIES, CROP, SPLIT, ...PICKING].filter((card) => movesView(viewKind(card)));
    expect(moved).toEqual([...PROPERTIES, ...PICKING]);
  });

  it("the frame is drawn around the output only, and only when there is one", () => {
    const styled = { ...PLAIN, bg: { mode: "blur", blur: 40 }, photo: { radius: 15, shadow: 45 } };
    // A camera's display that stands in for the photo is a frame as any other, on the LUTs' page too.
    const FRAMES = [
      FRAMED, { ...PLAIN, aspect: "1:1" }, camera("stack"), camera("screen"), camera(undefined), { ...FRAMED, ...styled, pad: FRAMED.pad },
    ];
    for (const canvas of FRAMES) {
      for (const card of PROPERTIES) expect(showsFrame(viewKind(card), canvas)).toBe(true);
      for (const kind of ["workspace", "split", "browse"]) expect(showsFrame(kind, canvas)).toBe(false);
    }
    // A background left from when there were margins is not saved without them, nor is a
    // shadow: the photo's round corners alone have the background behind them.
    for (const canvas of [null, undefined, PLAIN, styled]) {
      for (const style of [null, { radius: 0, shadow: 45 }]) expect(showsFrame("artboard", canvas, style)).toBe(false);
      expect(showsFrame("artboard", canvas, { radius: 15, shadow: 0 })).toBe(true);
      for (const kind of ["workspace", "split", "browse"]) expect(showsFrame(kind, canvas, { radius: 15, shadow: 0 })).toBe(false);
    }
  });

  it("the output has the margins around it, and the camera", () => {
    for (const canvas of [FRAMED, camera("screen"), camera("stack")]) {
      const view = outputOf(cropped(LEFT_HALF, canvas));
      expect(baseViewFor("artboard", view)).toBe(view);
      expect(view.rect.height).toBeGreaterThan(view.contentRect.height);
    }
    expect(baseViewFor("artboard", null)).toBe(null);
  });

  it("to pick from, it is the whole photo, moved with the view; in Crop and Split it is where it is", () => {
    const view = outputOf(cropped(LEFT_HALF, FRAMED));
    const transform = { scale: 1, x: 60, y: -40 };
    const base = baseViewFor("browse", view);
    expect(base).toEqual({ ...view, rect: view.photoRect });
    expect(baseViewFor("browse", null)).toBe(null);
    const onScreen = screenViewFor("browse", base, transform);
    for (const [rect, from] of [["rect", view.photoRect], ["photoRect", view.photoRect], ["contentRect", view.contentRect]]) {
      expect(onScreen[rect]).toEqual({ ...from, x: from.x + 60, y: from.y - 40 });
    }
    expect(screenViewFor("artboard", view, transform)).toEqual(transformOutputView(view, transform));
    for (const kind of ["workspace", "split"]) {
      expect(screenViewFor(kind, baseViewFor(kind, view), transform)).toBe(view);
    }
    expect(screenViewFor("browse", null, transform)).toBe(null);
  });
});

describe("the crop tool's zoom, in each view", () => {
  const state = { ...cropped({ x: 0.2, y: 0.1, width: 0.4, height: 0.6 }, FRAMED), angle: 3 };

  it("the output goes by none of it, the whole photo by all", () => {
    expect(["workspace", "split", "browse", "artboard"].map((kind) => zoomFor(kind, 2.2))).toEqual([2.2, 2.2, 2.2, 1]);
  });

  it("box, photo and margins are as large as it says", () => {
    const [one, two] = [1, 2].map((zoom) => placeEdit(laid(state), zoom, transformedPreview, placement));
    for (const view of [one, two]) {
      expect(view.outputView.contentRect).toBe(view.cropRect);
      expect(view.outputView.photoRect).toBe(view.imageRect);
      expect(view.cropRect.x + view.cropRect.width / 2).toBeCloseTo(placement.centerX, 9);
      expect(view.cropRect.y + view.cropRect.height / 2).toBeCloseTo(placement.centerY, 9);
      const px = screenCrop(editOf(state, { zoom: view === one ? 1 : 2 }), transformedPreview, placement);
      expect(view.imageRect).toEqual(getImageRect(px, transformedPreview, placement));
    }
    for (const side of ["width", "height"]) {
      for (const rect of ["cropRect", "imageRect"]) expect(two[rect][side]).toBeCloseTo(2 * one[rect][side], 9);
      expect(two.outputView.rect[side]).toBeCloseTo(2 * one.outputView.rect[side], 9);
    }
  });
});

describe("fitting the view to the stage", () => {
  const stage = getStageBounds(viewportSize);
  const shownAt = (kind, state) => {
    const view = baseViewFor(kind, outputOf(state));
    return transformOutputView(view, fitOf(kind, state));
  };
  const fills = (rect) => Math.max(rect.width / stage.width, rect.height / stage.height);

  it("the whole photo is left where the crop tool has it", () => {
    for (const kind of ["workspace", "split", "browse"]) {
      expect(fitOf(kind, cropped(LEFT_HALF, FRAMED))).toBe(IDENTITY_VIEW_TRANSFORM);
    }
    expect(fitTransformFor("artboard", cropped(WHOLE), geometry)).toBe(IDENTITY_VIEW_TRANSFORM);
  });

  it("the output fills the stage: a small crop, one with margins, one on a camera's display", () => {
    const small = { x: 0.1, y: 0.1, width: 0.3, height: 0.3 };
    for (const state of [
      cropped({ x: 0.7, y: 0.1, width: 0.1, height: 0.2 }), cropped(small, FRAMED), cropped(small, camera("screen")),
    ]) {
      const { rect } = shownAt("artboard", state);
      expect(fills(rect)).toBeCloseTo(0.94, 9);
      expect(rect.x + rect.width / 2).toBeCloseTo(placement.centerX, 6);
      expect(rect.y + rect.height / 2).toBeCloseTo(placement.centerY, 6);
    }
  });

  it("there is nothing to fit before the photo is in and the stage measured", () => {
    for (const missing of ["transformedPreview", "viewportSize", "placement"]) {
      expect(fitTransformFor("artboard", cropped(LEFT_HALF), { ...geometry, [missing]: null })).toBe(IDENTITY_VIEW_TRANSFORM);
    }
  });
});

describe("the view after an undo or a redo", () => {
  const fitFor = (state) => fitOf("artboard", state);
  const step = (view, before, after) => viewAfterStep(view, docOf(before), docOf(after), fitFor(after));
  // Where the output is on screen, the crop tool zoomed in this far.
  const shown = (state, transform, cropZoom) => transformOutputView(outputOf(state, zoomFor("artboard", cropZoom)), transform);
  const TIGHT = { x: 0.6, y: 0.1, width: 0.3, height: 0.2 };

  it("fits another shape, however the view was", () => {
    const from = cropped(LEFT_HALF), to = cropped(WHOLE);
    for (const view of [fitFor(from), { scale: 3, x: 40, y: -90 }]) expect(step(view, from, to)).toEqual(fitFor(to));
    expect(step(fitFor(cropped(WHOLE, FRAMED)), cropped(WHOLE, FRAMED), to)).toBe(IDENTITY_VIEW_TRANSFORM);
  });

  // Whatever zoom the history brings back with the crop: the output goes by none.
  it("past a pan, a mirror, an angle: the output is where it was, fitted or zoomed, and the crop tool zoomed or not", () => {
    for (const canvas of [PLAIN, FRAMED]) {
      const before = cropped(TIGHT, canvas);
      const { crop } = panCrop(editOf(before, { zoom: 1 }), 90, -40, transformedPreview, placement);
      const others = [{ ...before, crop }, { ...before, orient: { q: 0, flop: true }, crop: { ...before.crop, cx: 1 - before.crop.cx } }, { ...before, angle: 4 }];
      for (const after of others) {
        for (const view of [fitFor(before), { scale: 3, x: 40, y: -90 }]) {
          const undone = step(view, after, before);
          expect(undone).toBe(view);
          expect(step(undone, before, after)).toBe(view);
          const [was, is] = [shown(after, view, 2.2), shown(before, undone, 1)];
          expect(is.rect).toEqual(was.rect);
          expect(is.contentRect).toEqual(was.contentRect);
        }
      }
    }
  });

  it("past a step that moves nothing: the view stays as it is, zoomed or not", () => {
    const state = cropped(TIGHT, FRAMED);
    const fit = fitFor(state);
    for (const view of [fit, { ...fit, x: fit.x + 40 }, { scale: 3, x: 40, y: -90 }]) {
      const doc = docOf(state);
      expect(viewAfterStep(view, doc, setLut(doc, { id: "a", name: "A", strength: 1 }), fit)).toBe(view);
    }
  });
});

// Where no ratio there is a cell of is its photo's turned, it is in numbers ({ w: 1, h: 1.4 }),
// which a write of the margins puts in words.
describe("an artboard turned the other way round, with no margins", () => {
  const fitted = { scale: 0.5, x: 1, y: 2 };
  const view = { scale: 3, x: 40, y: -90 };

  it("has a frame, and the view is fitted as it is turned, and not again while it stays so", () => {
    vi.stubGlobal("document", stubbedDocument());
    const edit = openBoard({ s1: { w: 4200, h: 3000 } });
    const { size } = boardOf(turnedBoard(edit.doc, edit.board.layoutOf));
    const whole = (as) => patchBoard(edit.doc, { size: as });
    vi.unstubAllGlobals();
    expect(size).toMatchObject({ pad: NO_PAD, aspect: { w: 1, h: 1.4 } });
    expect(showsFrame("artboard", size)).toBe(true);
    for (const same of [{ ...size, aspect: { ...size.aspect } }, { ...size, aspect: "1:1.4" }]) {
      expect(viewAfterStep(view, whole(size), whole(same), fitted)).toBe(view);
    }
    const upright = boardOf(edit.doc).size;
    expect(viewAfterStep(view, whole(size), whole(upright), fitted)).toBe(fitted);
    expect(viewAfterStep(view, whole(upright), whole(size), fitted)).toBe(fitted);
  });
});

// The stage draws the artboard with the margins the document's layout has
// (useEditorViewport's `pad`), and the view is fitted by the same. A camera's template
// hidden draws no camera (U1), and there is none of its body in either.
describe("a camera's template hidden", () => {
  beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
  afterAll(() => vi.unstubAllGlobals());

  const S1 = { w: 6400, h: 4000 };
  const ENV = Object.freeze({ ...envOf(EXIF["Canon R5"]), version: 1 });
  const stage = getStageBounds(viewportSize);
  function edit() {
    const blobs = createBlobStore();
    const { layoutOf } = createBoardLayout({ s1: S1, blobs, env: () => ENV });
    const shown = deepFreeze(applyTemplate(blankDoc({ s1: S1 }), builtin("camera-screen"), { exif: ENV.exif.s1 }));
    const hidden = deepFreeze(setNodeFields(shown, frameOf(shown).id, { visible: false }));
    return { layoutOf, shown, hidden };
  }
  const editedBy = (layoutOf, doc) => ({ ...photoOf(doc).geometry, pad: layoutOf(doc).pad });
  const fitFor = (layoutOf, doc) => fitTransformFor("artboard", editedBy(layoutOf, doc), geometry);
  // The artboard where the stage draws it, under the view.
  const drawnAt = (layoutOf, doc, view) => {
    const { outputView } = placeEdit(editedBy(layoutOf, doc), 1, transformedPreview, placement);
    return transformOutputView(outputView, view).rect;
  };
  const expectFitted = (rect) => {
    expect(Math.max(rect.width / stage.width, rect.height / stage.height)).toBeCloseTo(0.94, 6);
    expect(rect.x + rect.width / 2).toBeCloseTo(placement.centerX, 6);
    expect(rect.y + rect.height / 2).toBeCloseTo(placement.centerY, 6);
  };

  it("the view fits the artboard the stage draws, with the camera and without", () => {
    const { layoutOf, shown, hidden } = edit();
    const [withCamera, without] = [shown, hidden].map((doc) => drawnAt(layoutOf, doc, fitFor(layoutOf, doc)));
    expectFitted(withCamera);
    expectFitted(without);
    expect(without.width / without.height, "another shape without the body").not.toBeCloseTo(withCamera.width / withCamera.height, 2);
  });

  it("an undo or a redo of the hiding fits the view again", () => {
    const { layoutOf, shown, hidden } = edit();
    for (const [before, after] of [[shown, hidden], [hidden, shown]]) {
      const view = viewAfterStep(fitFor(layoutOf, before), before, after, fitFor(layoutOf, after));
      expectFitted(drawnAt(layoutOf, after, view));
    }
  });
});

// What the panel on the right and the rail beside it lie over, to the window's edge.
const PANEL = RIGHT_CARDS_WIDTH + LAYERS_PANEL_EDGE;

describe("panning the view", () => {
  const rect = { x: 100, y: 50, width: 400, height: 300 };
  const viewport = { width: 1000, height: 800 };
  const at = (transform) => clampViewPan({ scale: 1, x: 0, y: 0, ...transform }, rect, viewport);
  // As far right as it goes: 80 px of it left of the panel.
  const farRight = viewport.width - PANEL - 80 - rect.x;

  it("moves it freely while 80 px of it stay in sight, left of the panel", () => {
    expect(at({ x: 120, y: -60 })).toEqual({ scale: 1, x: 120, y: -60 });
    expect(at({ x: farRight, y: 670 })).toEqual({ scale: 1, x: farRight, y: 670 });
    expect(at({ x: -420, y: -270 })).toEqual({ scale: 1, x: -420, y: -270 });
  });

  it("stops there, each axis on its own", () => {
    expect(at({ x: 2000, y: 10 })).toEqual({ scale: 1, x: farRight, y: 10 });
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

  it("holds it right of the layers panel while it is open, and left of the other panel as before", () => {
    const wide = { width: 1440, height: 800 };
    const held = (transform, size) => clampViewPan({ scale: 1, x: 0, y: 0, ...transform }, rect, size);
    // At 0, to the bit as without a left.
    for (const x of [-2000, -420, 0, farRight, 2000]) expect(held({ x, y: 5 }, { ...viewport, left: 0 })).toEqual(at({ x, y: 5 }));
    for (const x of [-2000, 0, 2000]) expect(held({ x, y: 5 }, { ...wide, left: 0 })).toEqual(held({ x, y: 5 }, wide));
    const opened = { ...wide, left: 264 };
    // The left bound: 80 px of the picture stay in sight right of the panel, 264 px
    // further right than without it.
    expect(held({ x: -2000, y: -2000 }, opened)).toEqual({ scale: 1, x: -420 + 264, y: -270 });
    const t = held({ scale: 2, x: -5000, y: 0 }, opened);
    expect(rect.x * 2 + t.x + rect.width * 2).toBeCloseTo(264 + 80, 9);
    // The right one where it was: the stage, 264 px narrower, begins 264 px further right.
    expect(held({ x: 5000, y: 10 }, opened)).toEqual(held({ x: 5000, y: 10 }, wide));
    expect(held({ x: 5000, y: 10 }, opened).x).toBe(1440 - PANEL - 80 - rect.x);
  });

  it("is not held before there is a picture or a stage", () => {
    const transform = { scale: 1, x: 9999, y: 0 };
    expect(clampViewPan(transform, null, viewport)).toBe(transform);
    expect(clampViewPan(transform, rect, { width: 0, height: 0 })).toBe(transform);
    expect(clampViewPan(transform, rect, null)).toBe(transform);
  });
});

describe("a panned view, once the wheel has made the picture smaller", () => {
  const KINDS = ["artboard", "browse"];
  const start = cropped({ x: 0.3, y: 0.2, width: 0.4, height: 0.5 }, FRAMED);
  const baseOf = (kind) => baseViewFor(kind, outputOf(start));
  const onStage = (kind, transform) => transformOutputView(baseOf(kind), transform).rect;
  const shown = (kind, transform) => shownTransformFor(kind, transform, baseOf(kind), viewportSize);
  const fit = (kind) => fitOf(kind, start);
  const flick = (kind, dx, dy) => panViewBy(fit(kind), dx, dy, { rect: baseOf(kind).rect, viewport: viewportSize });
  const zoomed = (kind, transform, factor) => zoomViewBy(transform, factor, {
    rect: baseOf(kind).rect, placement, maxScale: maxScaleFor(kind, fit(kind).scale, 1),
  });
  // How much of it the panel and the edges of the stage leave in sight, each way.
  const inSight = ({ x, y, width, height }) => [
    Math.min(x + width, viewportSize.width - PANEL) - Math.max(x, 0), Math.min(y + height, viewportSize.height) - Math.max(y, 0),
  ];

  it("is in sight still, and where it was once it is zoomed in again", () => {
    for (const kind of KINDS) {
      for (const [dx, dy] of [[5000, 0], [-5000, 0], [0, 5000], [0, -5000], [-5000, 5000]]) {
        const view = flick(kind, dx, dy);
        expect(shown(kind, view)).toEqual(view);
        let t = view;
        for (let i = 0; i < 6; i++) {
          t = zoomed(kind, t, 1 / 1.35);
          const picture = onStage(kind, shown(kind, t));
          inSight(picture).forEach((px, axis) => {
            const all = [picture.width, picture.height][axis];
            expect(px, `${kind} ${dx}, ${dy}: ${i + 1} out`).toBeGreaterThan(Math.min(80, all) - 1e-6);
          });
        }
        // As it is, the picture has gone.
        expect(Math.min(...inSight(onStage(kind, t)))).toBeLessThan(0);
        for (let i = 0; i < 6; i++) t = zoomed(kind, t, 1.35);
        for (const key of ["scale", "x", "y"]) expect(t[key]).toBeCloseTo(view[key], 8);
      }
    }
  });

  it("is panned from where it is shown", () => {
    for (const kind of KINDS) {
      const picture = { rect: baseOf(kind).rect, viewport: viewportSize };
      for (const dx of [5000, -5000]) {
        const view = zoomed(kind, flick(kind, dx, 0), 0.25);
        const from = onStage(kind, shown(kind, view));
        const back = onStage(kind, panViewBy(view, -Math.sign(dx) * 30, 20, picture));
        expect(back.x - from.x).toBeCloseTo(-Math.sign(dx) * 30, 6);
        expect(back.y - from.y).toBeCloseTo(20, 6);
      }
    }
  });

  it("in Crop and Split it is the view it is: they do not go by it", () => {
    const view = { scale: 1, x: 9999, y: 0 };
    for (const kind of ["workspace", "split"]) expect(shown(kind, view)).toBe(view);
    for (const kind of KINDS) expect(shownTransformFor(kind, view, null, viewportSize)).toBe(view);
  });
});

describe("zooming the view", () => {
  const rect = { x: 100, y: 50, width: 400, height: 300 };
  const stage = { rect, placement, maxScale: 40 };
  const zoomed = (transform, factor, over) => zoomViewBy(transform, factor, { ...stage, ...over });
  const closeTo = (is, was) => {
    for (const key of ["scale", "x", "y"]) expect(is[key], key).toBeCloseTo(was[key], 9);
  };

  it("is about the middle of what the crop keeps, wherever the view has it", () => {
    for (const from of [{ scale: 2, x: 60, y: -40 }, { scale: 0.3, x: -900, y: 4000 }]) {
      const middle = (t) => [placement.centerX * t.scale + t.x, placement.centerY * t.scale + t.y];
      for (const factor of [0.8, 1.35, 0.001, 1000]) {
        const to = zoomed(from, factor);
        middle(to).forEach((v, i) => expect(v).toBeCloseTo(middle(from)[i], 8));
      }
      expect(zoomed(from, 0.8).scale).toBeCloseTo(from.scale * 0.8, 12);
    }
  });

  it("and back is the view it was", () => {
    for (const from of [{ scale: 2, x: 60, y: -40 }, { scale: 1.3, x: 5000, y: 5000 }]) {
      for (const factor of [0.7, 1.35]) closeTo(zoomed(zoomed(from, factor), 1 / factor), from);
    }
  });

  // What the wheel did when it zoomed the crop box and the photo under the view.
  it("moves the picture on screen as a zoom of the crop tool's under the same view did", () => {
    const state = cropped({ x: 0.3, y: 0.2, width: 0.3, height: 0.5 }, FRAMED);
    for (const transform of [{ scale: 1.6, x: 40, y: -90 }, fitOf("artboard", state)]) {
      for (const factor of [0.6, 1 / 1.35, 1.35, 4]) {
        const was = transformOutputView(outputOf(state, factor), transform);
        const is = transformOutputView(outputOf(state), zoomed(transform, factor, { rect: outputOf(state).rect }));
        for (const name of ["rect", "contentRect", "photoRect"]) {
          for (const side of ["x", "y", "width", "height"]) expect(is[name][side]).toBeCloseTo(was[name][side], 8);
        }
      }
    }
  });

  it("a picture in the middle stays there", () => {
    const state = cropped({ x: 0.6, y: 0.1, width: 0.1, height: 0.1 });
    const from = fitOf("artboard", state);
    const { rect: box } = outputOf(state);
    const to = zoomed(from, 0.5, { rect: box, maxScale: maxScaleFor("artboard", from.scale, 1) });
    expect((box.x + box.width / 2) * to.scale + to.x).toBeCloseTo(placement.centerX, 6);
    expect((box.y + box.height / 2) * to.scale + to.y).toBeCloseTo(placement.centerY, 6);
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

  it("in, as far as it is given", () => {
    let t = { scale: 2, x: 0, y: 0 };
    for (let i = 0; i < 40; i++) t = zoomed(t, 1.35);
    expect(t.scale).toBe(40);
    expect(zoomed(t, 1.35)).toBe(t);
    // One already past it (another crop was fitted since) is not made smaller.
    const past = { scale: 90, x: 0, y: 0 };
    expect(zoomed(past, 1.1)).toBe(past);
    expect(zoomed(past, 0.9).scale).toBeCloseTo(81, 9);
  });

  it("there is nothing to zoom before there is a picture or a stage", () => {
    const t = { scale: 2, x: 1, y: 1 };
    expect(zoomed(t, 1.35, { rect: null })).toBe(t);
    expect(zoomed(t, 1.35, { placement: null })).toBe(t);
  });

  it("goes as far as 20 times the picture as it is fitted, the crop tool's zoom taken in", () => {
    const state = cropped({ x: 0.3, y: 0.2, width: 0.2, height: 0.2 });
    const fitScale = fitOf("artboard", state).scale;
    expect(fitScale).toBeGreaterThan(2);
    expect(maxScaleFor("artboard", fitScale, 3)).toBe(20 * fitScale);
    // The whole photo, which is as large as the crop tool has it: 20 times at most.
    for (const cropZoom of [1, 2.5, 20]) {
      expect(zoomFor("browse", cropZoom) * maxScaleFor("browse", 1, cropZoom)).toBeCloseTo(20, 12);
    }
  });

  it("the smallest is what the wheel leaves of the box in the crop tool", () => {
    const state = cropped({ x: 0.3, y: 0.2, width: 0.2, height: 0.3 });
    const zoom = wheelZoom(editOf(state, { zoom: 1 }), 1e-6, transformedPreview, placement);
    const { rect: box } = outputOf(state);
    const { scale } = zoomed(IDENTITY_VIEW_TRANSFORM, 1e-6, { rect: box });
    expect(scale).toBeCloseTo(zoom, 12);
  });
});

describe("the split tool's box", () => {
  // Where the artboard view fits the artboard: there and of the same size.
  const fitted = (state) => {
    const output = outputOf(state);
    const fit = fitViewTransformToStage(output.rect, viewportSize, placement);
    const { rect } = transformOutputView(output, fit);
    return rect;
  };

  it.each([
    ["the photo", cropped(WHOLE)],
    ["a crop", { ...cropped(WHOLE), crop: { cx: 0.4, cy: 0.5, w: 0.3, h: 0.8 } }],
    ["margins", cropped(WHOLE, { pad: { ...NO_PAD, top: 0.2, bottom: 0.2 } })],
  ])("is the whole artboard where the artboard view fits it: %s", (_what, state) => {
    const rect = fitted(state);
    const box = splitBoxOf({ w: rect.width * 7, h: rect.height * 7 }, viewportSize, placement);
    for (const side of ["x", "y", "width", "height"]) expect(box[side]).toBeCloseTo(rect[side], 6);
  });

  it("is in the stage's 94%, about the placement's centre", () => {
    const stage = getStageBounds(viewportSize);
    for (const board of [{ w: 6000, h: 1000 }, { w: 1000, h: 6000 }, { w: 1, h: 1 }]) {
      const box = splitBoxOf(board, viewportSize, placement);
      expect(box.width / box.height).toBeCloseTo(board.w / board.h, 9);
      expect(Math.max(box.width / (stage.width * 0.94), box.height / (stage.height * 0.94))).toBeCloseTo(1, 9);
      expect(box.x + box.width / 2).toBeCloseTo(placement.centerX, 9);
      expect(box.y + box.height / 2).toBeCloseTo(placement.centerY, 9);
    }
  });

  it("is none without a size or a stage", () => {
    expect(splitBoxOf(null, viewportSize, placement)).toBeNull();
    expect(splitBoxOf({ w: 0, h: 10 }, viewportSize, placement)).toBeNull();
    expect(splitBoxOf({ w: 10, h: 10 }, null, placement)).toBeNull();
    expect(splitBoxOf({ w: 10, h: 10 }, viewportSize, null)).toBeNull();
  });
});

describe("the photo on the split tool's stage (its placeholder's)", () => {
  const box = { x: 100, y: 50, width: 800, height: 400 };

  it("is where the layout puts it on the artboard, on the artboard's box", () => {
    // A photo of 1.5 × 0.8 R in margins: an artboard of 2 × 1 R, drawn 800 × 400.
    const layout = { size: { w: 2, h: 1 }, photo: { box: { x: 0.25, y: 0.1, w: 1.5, h: 0.8 } } };
    expect(splitPhotoRectOf(layout, box)).toEqual({ x: 200, y: 90, width: 600, height: 320 });
  });

  it("is the whole box without a photo's in the layout, and none without a box", () => {
    expect(splitPhotoRectOf({ size: { w: 1, h: 1 }, photo: null }, box)).toBe(box);
    expect(splitPhotoRectOf(null, box)).toBe(box);
    expect(splitPhotoRectOf({ size: { w: 1, h: 1 }, photo: { box: { x: 0, y: 0, w: 1, h: 1 } } }, null)).toBeNull();
  });
});

describe("the view on another of the photo's pictures", () => {
  const on = (picture, state, view) => transformOutputView(
    placeEdit(laidOut(state, picture), 1, picture, getBasePlacement(viewportSize, picture)).outputView, view,
  ).rect;
  const SQUARE = { width: 1600, height: 1600 };
  const FITTED = { scale: 9, x: 1, y: 2 };
  const base = (picture, state) => on(picture, state, IDENTITY_VIEW_TRANSFORM);

  // A square of a 16:10 photo, and as much of the scene of one that is square.
  it("leaves what is seen where it is on the stage, though it is another part of the picture", () => {
    const [before, after] = [cropped({ x: 0.1875, y: 0, width: 0.625, height: 1 }), cropped({ x: 0, y: 0, width: 0.8, height: 0.8 })];
    const view = { scale: 3, x: 40, y: -90 };
    const [was, is] = [base(transformedPreview, before), base(SQUARE, after)];
    expect(is.width).not.toBeCloseTo(was.width, 0);
    const next = viewOnPicture(view, was, is, FITTED);
    const [seen, seenBefore] = [on(SQUARE, after, next), on(transformedPreview, before, view)];
    for (const side of ["x", "y", "width", "height"]) expect(seen[side]).toBeCloseTo(seenBefore[side], 6);
    // The same place again on the way back.
    const back = viewOnPicture(next, is, was, FITTED);
    for (const key of ["scale", "x", "y"]) expect(back[key]).toBeCloseTo(view[key], 6);
  });

  it("is the one that fits for another shape, and the one there was within half a percent of it", () => {
    const view = { scale: 3, x: 40, y: -90 };
    const whole = base(transformedPreview, cropped(WHOLE));
    expect(viewOnPicture(view, whole, base(SQUARE, cropped(WHOLE)), FITTED)).toBe(FITTED);
    expect(viewOnPicture(view, whole, whole, FITTED)).toEqual(view);
    const nearly = base({ width: 1600, height: 1004 }, cropped(WHOLE));
    expect(viewOnPicture(view, whole, nearly, FITTED).scale).toBeCloseTo(3, 1);
  });
});
