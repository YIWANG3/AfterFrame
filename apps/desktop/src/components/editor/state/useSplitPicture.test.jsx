// The split tool's picture of the artboard: what it is drawn from and at what size, when it
// is drawn again and when not, and that one of another shape is never shown; for a tight
// crop the sharp picture, a soft one first where it is not at hand (R4's C5, 定10); under a
// LUT each of them cut and straightened first, then graded by the save's step (#615).

import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createImageLayer } from "../../../../shared/editDocument.mjs";
import { makeFrames } from "../../../../shared/editGeometry.mjs";
import { componentFromBuiltin } from "../doc/components";
import { resolveArtboard } from "../doc/layout";
import { setSliceCount, setSliceRegion } from "../doc/slices";
import { framed } from "../doc/testing/boardEdit";
import { ENV, S1, having, opened as openedPhoto } from "../doc/testing/edit";
import { EXIF } from "../doc/testing/todaysFrame";
import { photoOf } from "../doc/commands";
import { attachNode } from "../doc/newNodes";
import { setPictureLut } from "../doc/pictureEdits";
import { blockToS1 } from "../render/blockDecode";
import { drawOrder, imageOf, planDocument } from "../render/renderPlan";
import { noteDrawnWhole } from "../render/roiRaster";
import { VIEW_STORE_BYTES } from "../render/viewStore";
import { createStickerLayer } from "../textState";
import { SOFT_SCALE, stagePlanOf, splitBlockOf, useSplitPicture } from "./useSplitPicture";

const taken = vi.hoisted(() => ({ count: 0 }));
vi.mock("../render/canvasLimit", async (original) => {
  const real = await original();
  return { ...real, takeCanvasLimit: (...args) => { taken.count += 1; return real.takeCanvasLimit(...args); } };
});

const PREVIEW = { width: 2200, height: 1467 };
const SOURCE = { width: 6000, height: 4000 };
const layoutOf = (doc) => resolveArtboard(doc, ENV);
const longOf = ({ size }) => Math.max(size.w, size.h);

let h;
// The document of a photo with `parts` of it and of the artboard, as having takes them.
function opened(parts = {}) {
  h = openedPhoto({ slices: null });
  h.record(having(parts));
  return h.live.doc;
}
const croppedTo = (w, h) => ({ geometry: { crop: { cx: 0.5, cy: 0.5, w, h } } });
const CROPPED = croppedTo(0.3, 0.3);

describe("what it is drawn from", () => {
  it("is the preview, for a photo not cropped however large it is drawn", () => {
    const doc = opened();
    const { sharp, plan } = stagePlanOf(doc, layoutOf(doc), { long: 3000, preview: PREVIEW, source: SOURCE });
    expect(sharp).toBe(false);
    expect(Math.abs(longOf(plan) - 3000)).toBeLessThanOrEqual(1);
  });

  it("is the full-size picture where the crop leaves under half of it on the preview", () => {
    const doc = opened(CROPPED);
    const { sharp, plan } = stagePlanOf(doc, layoutOf(doc), { long: 1800, preview: PREVIEW, source: SOURCE });
    expect(sharp).toBe(true);
    expect(Math.abs(longOf(plan) - 1800)).toBeLessThanOrEqual(1);
  });

  it("is the preview where the crop leaves half of it or more", () => {
    const doc = opened(CROPPED);
    expect(stagePlanOf(doc, layoutOf(doc), { long: 1300, preview: PREVIEW, source: SOURCE }).sharp).toBe(false);
  });

  // The plan is a view of the photo's own size (S1): the export at its own size, made
  // smaller (C3's equivalence), of the shape and size R3's export at the picture's own
  // size drew, to a pixel.
  it.each([
    ["the bare photo, cropped", () => opened(CROPPED)],
    ["a photo in bar-id", () => {
      opened(CROPPED);
      h.applyTemplate(componentFromBuiltin({ id: "bar-id" }), { exif: EXIF["Canon R5"] });
      return h.live.doc;
    }],
  ])("is the export at the photo's own size, smaller, and R3's shape: %s", (_what, make) => {
    const doc = make();
    const layout = layoutOf(doc);
    const { sid } = photoOf(doc).source;
    for (const long of [900, 1800, 3800]) {
      const { plan, scale, s1 } = stagePlanOf(doc, layout, { long, preview: PREVIEW, source: SOURCE });
      expect(s1).toEqual(S1);
      const exported = planDocument(doc, layout, { kind: "export", native: true }, { sources: { [sid]: S1 }, shrink: scale });
      expect(plan.size, `${long}`).toEqual(exported.size);
      expect(imageOf(plan).place).toEqual(imageOf(exported).place);
      expect(imageOf(plan).source.cut).toEqual(imageOf(exported).source.cut);
      imageOf(plan).source.matrix.forEach((v, i) => expect(v).toBeCloseTo(imageOf(exported).source.matrix[i], 9));
      // R3: the export at the picture's own size (here the preview's), made `long` px.
      const r3At = (shrink) => planDocument(doc, layout, { kind: "export", native: true }, {
        sources: { [sid]: { w: PREVIEW.width, h: PREVIEW.height, downsampled: true } }, shrink,
      });
      const r3 = r3At(long / longOf(r3At(1)));
      expect(Math.abs(plan.size.w / plan.size.h / (r3.size.w / r3.size.h) - 1)).toBeLessThan(0.01);
      expect(Math.abs(longOf(plan) - longOf(r3)), `${long}`).toBeLessThanOrEqual(1);
    }
  });

  it.each([
    ["the bare photo", () => opened()],
    ["a photo in bar-id", () => {
      opened();
      h.applyTemplate(componentFromBuiltin({ id: "bar-id" }), { exif: EXIF["Canon R5"] });
      return h.live.doc;
    }],
  ])("is as large as asked, to a pixel: %s", (_what, make) => {
    const doc = make();
    for (const long of [600, 1800, 2900]) {
      const { plan } = stagePlanOf(doc, layoutOf(doc), { long, preview: PREVIEW, source: SOURCE });
      expect(Math.abs(longOf(plan) - long), `${long}`).toBeLessThanOrEqual(1);
    }
  });

  // e2e 164's case on black margins: a straight crop of a photo of 2400 × 1600, margins of
  // 0.12. The stage is the export planned at its own size, each margin and the photo rounded
  // again there (latticeOf's shrink), as designed, not the file's box made its size, which
  // falls between px. At every long edge from 300 to 3000 px its photo is the crop's own size
  // times the scale, rounded, and each edge of its box is within PLACED px of the file's box
  // made the stage's size, each axis by its own ratio: at most 1.0096 (the right edge, asked
  // 2902: 2901 × 1743), so 1 px is too tight and 1.01 is the smallest bound this sweep allows;
  // 0.761 at 939 × 565 (a 1440 × 920 window at 1x). 164 holds the stage it draws to the same
  // PLACED.
  it("in a frame, has the photo the crop's size, rounded, its edges within 1.01 px of the file's box made its size, from 300 to 3000 px", () => {
    const PLACED = 1.01;
    const s1 = { w: 2400, h: 1600 };
    const crop = { cx: 0.4723, cy: 0.5131, w: 0.5371, h: 0.4419 };
    const history = openedPhoto({ s1, slices: null });
    const pad = { top: 0.12, right: 0.12, bottom: 0.12, left: 0.12 };
    history.record(having({ geometry: { crop }, pad, fill: { kind: "solid", color: "#000000" } }));
    const doc = history.live.doc;
    const layout = layoutOf(doc);
    const { sid } = photoOf(doc).source;
    const file = planDocument(doc, layout, { kind: "export", native: true }, { sources: { [sid]: s1 } });
    const at = imageOf(file).place;
    // The file 164 saves, and the photo's box in it.
    expect([file.size, at]).toEqual([{ w: 1459, h: 877 }, { x: 85, y: 85, w: 1289, h: 707 }]);
    const missized = [];
    const misplaced = [];
    for (let long = 300; long <= 3000; long++) {
      const { plan, scale } = stagePlanOf(doc, layout, { long, preview: PREVIEW, source: { width: s1.w, height: s1.h } });
      const p = imageOf(plan).place;
      const size = [Math.round(crop.w * s1.w * scale), Math.round(crop.h * s1.h * scale)];
      if (p.w !== size[0] || p.h !== size[1]) missized.push({ long, place: p, size });
      const [kx, ky] = [plan.size.w / file.size.w, plan.size.h / file.size.h];
      const edges = [p.x - at.x * kx, p.y - at.y * ky, p.x + p.w - (at.x + at.w) * kx, p.y + p.h - (at.y + at.h) * ky];
      if (edges.some((d) => Math.abs(d) > PLACED)) misplaced.push({ long, size: plan.size, place: p, edges });
    }
    expect(missized).toEqual([]);
    expect(misplaced).toEqual([]);
  });

  it("is nothing without a size", () => {
    const doc = opened();
    expect(stagePlanOf(doc, layoutOf(doc), { long: 0, preview: PREVIEW })).toBeNull();
    expect(stagePlanOf(doc, layoutOf(doc), { long: 100, preview: { width: 0, height: 0 } })).toBeNull();
  });

  // As the save leaves it out (saveDocument.test.js): an old library sticker attached to the
  // photo, wholly under the artboard in its file's shape (112 × 192), a third on it in the
  // shape its entry says (40 × 120).
  it("leaves out what is wholly off the artboard in its picture's shape, as the save does", () => {
    const onLibrary = (source) => (source?.kind === "library" ? { w: 112, h: 192 } : null);
    const edit = framed("bar-full", { s1: S1, env: { pictureSize: onLibrary } });
    edit.margins({ bottom: 0.6 });
    const { size, photo: { box } } = edit.board.layoutOf(edit.doc);
    const y = (size.h - box.y) / box.h + (0.05 * (192 / 112) * 1.5) / 2 + 0.005;
    edit.attach(createStickerLayer({ stickerPath: `/library/${"0123456789".repeat(4)}.png`, naturalWidth: 40, naturalHeight: 120 }, { id: "old", x: 0.5, y, scale: 0.05 }));
    expect(photoOf(edit.doc).children.map(({ id }) => id)).toEqual(["old"]);
    const planned = (more) => stagePlanOf(edit.doc, edit.board.layoutOf(edit.doc), {
      long: 1000, preview: PREVIEW, source: SOURCE, measure: (words) => words.length, ...more,
    }).plan;
    expect(drawOrder(planned({ pictureSize: onLibrary }))).not.toContain("old");
    expect(drawOrder(planned({}))).toContain("old");
  });
});

// A picture made in the tests: the size it was asked for.
const canvasOf = (w, h, more = {}) => ({ width: w, height: h, ...more });
// A promise and its resolve, for what the tests hold back.
const held = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};
// The photo decoded (planRoi takes only an <img>, of the photo's own size).
class Img {
  constructor(w, h) {
    Object.assign(this, { naturalWidth: w, naturalHeight: h, width: w, height: h, src: "afterframe://a.jpg" });
  }
}

describe("when it is drawn", () => {
  const on = { addEventListener: () => {}, removeEventListener: () => {}, appendChild: () => {}, removeChild: () => {}, insertBefore: () => {} };
  let root;
  let hook;
  let props;
  let draws;
  let released;
  let strict;
  let source;
  function Host(hookProps) {
    hook = useSplitPicture(hookProps);
    return null;
  }
  const show = (patch = {}) => {
    props = { ...props, ...patch };
    return act(async () => root.render(strict ? <StrictMode><Host {...props} /></StrictMode> : <Host {...props} />));
  };
  const withEnv = (patch) => show({ env: { ...props.env, ...patch } });
  // The layout as the editor has it: the same object for a document of another slices.
  const live = () => ({ doc: h.live.doc, layout: h.layoutOf(h.live.doc) });
  // canvas2d.cutPicture's in the tests: the whole pixels around the picture's crop, a pixel
  // more than the plan's cut of it times its own density, graded by the step given, and the
  // cut a part of them (`rect`). What it was asked, in `cuts`.
  let cuts;
  const cutPicture = async (plan, picture, { grade }) => {
    const { cut } = imageOf(plan).source;
    const k = picture.toS1 ? 1 / picture.toS1[0] : 1;
    const plain = canvasOf(Math.round(cut.width * k) + 1, Math.round(cut.height * k) + 1, { cutOf: picture.base });
    const content = grade ? await grade(plain) : plain;
    const rect = { x: 0.25, y: 0.5, width: cut.width * k, height: cut.height * k };
    cuts.push({ plan, picture, grade, content, rect });
    return { content, rect, place: imageOf(plan).place };
  };
  // The save's step, as the LUT tool's grader gives it: a canvas of its own, as large.
  const stepOf = () => vi.fn(async (canvas) => canvasOf(canvas.width, canvas.height, { gradedOf: canvas }));
  const UNDER_A_LUT = { lut: { id: "a", name: "A", strength: 0.5 } };
  const PALETTE = { kind: "derived", mode: "palette", angle: 120 };

  beforeEach(() => {
    const node = { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", style: {} };
    const document = { ...on, nodeType: 9, createElement: () => ({ ...node, ownerDocument: document, setAttribute: () => {} }) };
    vi.stubGlobal("document", document);
    vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("HTMLImageElement", Img);
    root = createRoot({ ...node, ownerDocument: document });
    draws = [];
    cuts = [];
    released = [];
    strict = false;
    taken.count = 0;
    source = new Img(SOURCE.width, SOURCE.height);
    opened();
    props = {
      open: true, active: true, ...live(), box: { width: 900, height: 600 }, dpr: 2, preview: PREVIEW, source,
      env: {
        depth: null, grade: null, pictures: {}, blobs: null, mockupImage: async () => null,
        prepare: async () => ({ assets: true }), cutPicture,
        paint: (plan, _assets, picture, { palette }) => {
          draws.push({ plan, picture, palette });
          return canvasOf(plan.size.w, plan.size.h);
        },
        nextFrame: async () => {},
        release: (canvas) => released.push(canvas),
      },
    };
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  });

  it("goes into Split drawn once, as large as the box has device pixels, by no canvas limit", async () => {
    await show();
    expect(draws).toHaveLength(1);
    expect(hook).toMatchObject({ status: "ready", generation: 1, from: "preview", soft: null });
    expect(Math.abs(Math.max(hook.size.w, hook.size.h) - 1800)).toBeLessThanOrEqual(1);
    expect(hook.canvas).toEqual({ width: hook.size.w, height: hook.size.h });
    expect(draws[0].picture).toMatchObject({ base: PREVIEW, graded: null });
    expect(taken.count).toBe(0);
  });

  it("is not drawn again for the slices, and is for an undo", async () => {
    await show();
    h.command((doc) => setSliceCount(doc, 3, layoutOf(doc)));
    await show(live());
    h.applyDoc((doc) => setSliceRegion(doc, { x: 0, y: 0, w: 0.5, h: 0.5 }));
    await show(live());
    expect(draws).toHaveLength(1);
    h.record(having(UNDER_A_LUT));
    await show(live());
    expect([draws.length, hook.generation]).toEqual([2, 2]);
    h.undo();
    await show(live());
    expect([draws.length, hook.generation, hook.status]).toEqual([3, 3, "ready"]);
  });

  it("is kept while the editor is open: back in Split it is there, not drawn again", async () => {
    await show();
    const { canvas } = hook;
    await show({ active: false });
    expect(hook.status).toBeNull();
    await show({ active: true });
    expect([draws.length, hook.canvas, hook.status]).toEqual([1, canvas, "ready"]);
    await show({ open: false, active: false });
    expect(released).toEqual([canvas]);
  });

  // A render of more urgent work (a drag) between the draw and its commit would show the
  // old one, and the panels' thumbnails be drawn from a canvas of no size.
  it("lets the canvas shown go only once another is shown in its place, and each once", async () => {
    const shownThen = [];
    props.env = { ...props.env, release: (canvas) => { released.push(canvas); shownThen.push(hook.canvas); } };
    await show();
    const first = hook.canvas;
    h.record(having(UNDER_A_LUT));
    await show(live());
    expect(hook.canvas).not.toBe(first);
    expect(released).toEqual([first]);
    expect(shownThen[0]).not.toBe(first);
    await show({ open: false, active: false });
    expect(released).toHaveLength(2);
    expect(new Set(released).size).toBe(2);
  });

  it("is drawn at another size of box only once it has stopped changing", async () => {
    vi.useFakeTimers();
    try {
      await show();
      await show({ box: { width: 800, height: 533 } });
      await show({ box: { width: 700, height: 467 } });
      expect(draws).toHaveLength(1);
      await act(async () => vi.advanceTimersByTime(200));
      await act(async () => {});
      expect(draws).toHaveLength(2);
      expect(Math.max(hook.size.w, hook.size.h)).toBeCloseTo(1400, -1);
    } finally {
      vi.useRealTimers();
    }
  });

  // As Split opens its panel comes in and the box settles a moment later: the picture is
  // drawn at the box it settles at then, not a pause later after one at the first.
  it("with none on screen yet, is drawn at another size of box at once", async () => {
    vi.useFakeTimers();
    try {
      const finish = [];
      props.env = { ...props.env, prepare: () => new Promise((done) => { finish.push(() => done({})); }) };
      await show();
      await show({ box: { width: 1200, height: 800 } });
      expect(finish).toHaveLength(2);
      await act(async () => finish.forEach((go) => go()));
      expect(draws.map(({ plan }) => Math.max(plan.size.w, plan.size.h))).toEqual([expect.closeTo(2400, -1)]);
      expect([hook.status, Math.max(hook.size.w, hook.size.h)]).toEqual(["ready", expect.closeTo(2400, -1)]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows none of another shape: a placeholder while the new one is drawn", async () => {
    await show();
    const wait = held();
    props.env = { ...props.env, prepare: () => wait.promise };
    h.record(having(croppedTo(0.6, 0.9)));
    await show(live());
    expect([hook.canvas, hook.status]).toEqual([null, "drawing"]);
    await act(async () => wait.resolve({}));
    expect(hook.status).toBe("ready");
    expect(hook.canvas).not.toBeNull();
  });

  it("says it failed, and shows none, where it cannot be drawn", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    props.env = { ...props.env, paint: () => { throw new Error("no"); } };
    await show();
    expect([hook.status, hook.canvas]).toEqual(["failed", null]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  // A palette background's colours are read in a worker (usePlainLayer): until they are,
  // nothing is drawn, rather than the background in no colours; then with them.
  it("on a palette background, waits for its colours, then is drawn with them", async () => {
    const pad = { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 };
    h.record(having({ pad, fill: PALETTE }));
    const colors = { top: "#102030", bottom: "#405060" };
    props.env = { ...props.env, palette: { key: "p|reading", ready: false, get: () => null } };
    await show(live());
    expect([draws.length, hook.status, hook.canvas]).toEqual([0, "drawing", null]);
    await withEnv({ palette: { key: "p|", ready: true, get: () => colors } });
    expect(draws).toHaveLength(1);
    expect(draws[0].palette).toBe(colors);
    expect(hook.status).toBe("ready");
  });

  // Under a LUT the picture is of the photo cut, straightened and graded (#615), and the
  // background of its colours is of that (composeArtboard samples it), as the file's is: the
  // window view's, of the photo graded before it is cut, is neither waited for nor given.
  it("under a LUT, on a palette background, is drawn with none given: of the graded cut's own", async () => {
    const pad = { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 };
    h.record(having({ ...UNDER_A_LUT, pad, fill: PALETTE }));
    props.env = { ...props.env, grade: () => stepOf(), palette: { key: "p|reading", ready: false, get: () => null } };
    await show(live());
    expect(draws).toHaveLength(1);
    expect(draws[0].palette).toBeUndefined();
    expect(draws[0].picture).toEqual({ content: cuts[0].content, rect: cuts[0].rect });
    expect(hook.status).toBe("ready");
    // Its colours read meanwhile draw nothing again.
    await withEnv({ palette: { key: "p|", ready: true, get: () => ({ top: "#102030", bottom: "#405060" }) } });
    expect(draws).toHaveLength(1);
  });

  // Of the preview (the photo not cropped): cut and straightened at the preview's pixels,
  // graded by the save's step after (canvas2d.cutPicture), not the LUT tool's grade of the
  // whole preview; kept, and drawn of again at another size of box. Again for another
  // version of the LUT's file (its size, as the library was read again), another strength.
  it("under a LUT, of the preview: cut, then graded by the save's step, kept by the LUT's version and strength", async () => {
    const step = stepOf();
    const grade = vi.fn(() => step);
    let version = 10;
    const lutVersion = vi.fn(() => version);
    props.env = { ...props.env, grade, lutVersion };
    h.record(having(UNDER_A_LUT));
    await show(live());
    expect(grade).toHaveBeenCalledWith(expect.objectContaining({ id: "a", strength: 0.5 }));
    expect(lutVersion).toHaveBeenCalledWith("a");
    expect(cuts).toHaveLength(1);
    expect(cuts[0].picture).toMatchObject({ base: PREVIEW });
    expect(cuts[0].grade).toBe(step);
    expect(draws[0].picture).toEqual({ content: cuts[0].content, rect: cuts[0].rect });
    expect(draws[0].picture.content.gradedOf.cutOf).toBe(PREVIEW);
    expect(hook).toMatchObject({ status: "ready", from: "preview", generation: 1 });
    vi.useFakeTimers();
    try {
      await show({ box: { width: 800, height: 533 } });
      await act(async () => vi.advanceTimersByTime(200));
      await act(async () => {});
    } finally {
      vi.useRealTimers();
    }
    expect([draws.length, cuts.length, step.mock.calls.length]).toEqual([2, 1, 1]);
    expect(draws[1].picture).toEqual(draws[0].picture);
    version = 12;
    await withEnv({ lutVersion: vi.fn(() => version) });
    expect([draws.length, cuts.length, hook.generation]).toEqual([3, 2, 3]);
    h.record(having({ lut: { id: "a", name: "A", strength: 0.8 } }));
    await show(live());
    expect(cuts).toHaveLength(3);
    expect(grade).toHaveBeenLastCalledWith(expect.objectContaining({ strength: 0.8 }));
  });

  // What a drawing has of them is graded at their full size: it is let go of with the drawing.
  it("has the pictures on the photo by the version of their LUT's file, made for each drawing by itself", async () => {
    let version = 1;
    const another = vi.fn(() => ({ of: another.mock.calls.length }));
    const prepare = vi.fn(async () => ({ assets: true }));
    const cat = createImageLayer({ id: "cat", source: { kind: "file", path: "/cat.png" }, natural: { w: 9, h: 6 }, anchor: { u: 0.5, v: 0.5 }, scale: 0.4 });
    h.command((doc) => setPictureLut(attachNode(doc, cat), "cat", { id: "a", name: "A", strength: 0.5 }));
    const env = { ...props.env, prepare, pictures: { another }, lutVersion: () => version };
    await show({ ...live(), env });
    await show({ ...live(), env: { ...env, lutVersion: () => version } });
    expect(draws).toHaveLength(1);
    version = 2;
    await show({ ...live(), env: { ...env, lutVersion: () => version } });
    expect([draws.length, hook.status]).toEqual([2, "ready"]);
    expect(prepare.mock.calls.map(([, res]) => res.pictures)).toEqual([{ of: 1 }, { of: 2 }]);
    // At no strength it is drawn with none.
    h.command((doc) => setPictureLut(doc, "cat", { id: "a", name: "A", strength: 0 }));
    await show(live());
    version = 3;
    await show({ ...live(), env: { ...env, lutVersion: () => version } });
    expect(draws).toHaveLength(3);
  });

  // Where there is no step to grade with (no LUT tool) it is as the save is without one.
  it("under a LUT with no step to grade it by, is drawn of the preview as it is", async () => {
    h.record(having(UNDER_A_LUT));
    await show(live());
    expect(cuts).toHaveLength(0);
    expect(draws[0].picture).toMatchObject({ base: PREVIEW, graded: null });
    expect(hook.status).toBe("ready");
  });

  it("under a LUT, says it failed where the cut could not be graded", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    props.env = { ...props.env, grade: () => async () => { throw new Error("no"); } };
    h.record(having(UNDER_A_LUT));
    await show(live());
    expect([draws.length, hook.status, hook.canvas]).toEqual([0, "failed", null]);
    warn.mockRestore();
  });

  it("works the same mounted twice (StrictMode)", async () => {
    strict = true;
    await show();
    expect(hook).toMatchObject({ status: "ready" });
    const drawn = draws.length;
    await show({ active: false });
    await show({ active: true });
    expect(draws).toHaveLength(drawn);
  });

  describe("a tight crop: the sharp picture (R4's C5)", () => {
    const tight = (more = {}) => {
      h.record(having({ ...CROPPED, ...more }));
      return live();
    };
    // What the window's raster is, as useRoiRaster keeps it: around the crop's 1800 × 1200 of
    // the photo, at `scale` of its pixels.
    const roiAt = (scale, more = {}) => {
      const box = { x: 2048, y: 1344, w: 1920, h: 1280 };
      const size = { w: Math.round(box.w * scale), h: Math.round(box.h * scale) };
      return { key: `roi@${scale}`, source, box, scale, size, canvas: canvasOf(size.w, size.h, { roi: true }), ...more };
    };

    it("is drawn soft of the preview first, then sharp of a block decoded off the main thread", async () => {
      const decoded = held();
      const decodeBlock = vi.fn(() => decoded.promise);
      const loaded = held();
      props.env = { ...props.env, decodeBlock, prepare: () => loaded.promise };
      await show(tight());
      // What is drawn on it still loading (a font): the placeholder, no soft one.
      expect(decodeBlock).toHaveBeenCalledTimes(1);
      expect([hook.status, hook.canvas, hook.soft, draws.length]).toEqual(["drawing", null, null, 0]);
      await act(async () => loaded.resolve({}));
      expect(draws).toHaveLength(1);
      expect(draws[0].picture.base).toBe(PREVIEW);
      expect(hook).toMatchObject({ status: "drawing", canvas: null, generation: 0, soft: { generation: 1 } });
      expect(hook.softMs).toBeGreaterThanOrEqual(0);
      const soft = hook.soft.canvas;
      // The block is of the crop, as dense as the stage wants it, no more than the photo's own.
      const [, block] = decodeBlock.mock.calls[0];
      expect(decodeBlock.mock.calls[0][0]).toBe(source);
      expect(block.box.x <= 2100 && block.box.x + block.box.w >= 3900).toBe(true);
      expect(block.scale).toBeCloseTo(1, 5);
      const raster = canvasOf(block.size.w, block.size.h, { block: true });
      await act(async () => decoded.resolve(raster));
      expect(draws).toHaveLength(2);
      expect(draws[1].picture).toMatchObject({ base: raster, toS1: blockToS1(block) });
      expect(hook).toMatchObject({ status: "ready", generation: 1, from: "block", soft: null });
      expect(hook.canvas).not.toBe(soft);
      expect(released).toContain(soft);
      // The soft one at half the stage's px (SOFT_SCALE), of its shape: as large on the screen.
      const [softPlan, sharpPlan] = [draws[0].plan, draws[1].plan];
      expect(Math.max(softPlan.size.w, softPlan.size.h)).toBeCloseTo(Math.max(sharpPlan.size.w, sharpPlan.size.h) * SOFT_SCALE, -0.5);
      expect(softPlan.size.w / softPlan.size.h).toBeCloseTo(sharpPlan.size.w / sharpPlan.size.h, 2);
    });

    it("is sharp at once, no soft one, where the window's raster covers the crop and is dense enough", async () => {
      const decodeBlock = vi.fn();
      props.env = { ...props.env, decodeBlock, roi: roiAt(1) };
      await show(tight());
      expect(draws).toHaveLength(1);
      expect(draws[0].picture).toMatchObject({ base: props.env.roi.canvas, toS1: blockToS1(props.env.roi) });
      expect(hook).toMatchObject({ status: "ready", from: "roi", soft: null });
      expect(decodeBlock).not.toHaveBeenCalled();
    });

    // 2560 × 1440 at DPR 2: the stage's long edge about 3800, more than the crop's 1800 px of
    // the photo; a raster of 2200 px along it would give it 0.6 of them.
    it("does not draw from a raster that covers the crop but is not dense enough", async () => {
      noteDrawnWhole(source);
      props.env = { ...props.env, decodeBlock: vi.fn(), roi: roiAt(0.6) };
      await show({ ...tight(), box: { width: 1900, height: 1267 } });
      expect(draws).toHaveLength(2);
      expect(draws[0].picture.base).toBe(PREVIEW);
      expect(draws[1].picture).toMatchObject({ base: source, size: S1 });
      expect(hook).toMatchObject({ status: "ready", from: "whole" });
      // Drawn whole before: the block is cut of it on the main thread, not decoded again.
      expect(props.env.decodeBlock).not.toHaveBeenCalled();
    });

    it("draws the photo whole where blocks are not decoded off the main thread, the soft one on the screen first", async () => {
      const order = [];
      props.env = { ...props.env, nextFrame: async () => { order.push("frame"); } };
      const paint = props.env.paint;
      props.env.paint = (...args) => { order.push(args[2].base === PREVIEW ? "soft" : "sharp"); return paint(...args); };
      await show(tight());
      expect(order).toEqual(["soft", "frame", "sharp"]);
      expect(hook).toMatchObject({ status: "ready", from: "whole" });
    });

    // Split left while the block is decoded (another tool opened): the decode goes on, and
    // back in Split it is waited for, not begun again.
    it("back in Split while its block is still decoded: that decode is waited for, not another, and drawn of", async () => {
      const decoded = held();
      const decodeBlock = vi.fn(() => decoded.promise);
      props.env = { ...props.env, decodeBlock };
      await show(tight());
      expect(decodeBlock).toHaveBeenCalledTimes(1);
      await show({ active: false });
      await show({ active: true });
      expect(decodeBlock).toHaveBeenCalledTimes(1);
      expect(hook).toMatchObject({ status: "drawing", generation: 0 });
      const [, block] = decodeBlock.mock.calls[0];
      const raster = canvasOf(block.size.w, block.size.h, { block: true });
      await act(async () => decoded.resolve(raster));
      expect(draws.at(-1).picture).toMatchObject({ base: raster, toS1: blockToS1(block) });
      expect(hook).toMatchObject({ status: "ready", generation: 1, from: "block", soft: null });
    });

    // The decode back while Split is away: the block is kept, and back in Split the picture
    // is drawn of it at once ("stored"), not decoded again.
    it("back in Split after its block was decoded while away: drawn of the block kept, not decoded again", async () => {
      const decoded = held();
      const decodeBlock = vi.fn(() => decoded.promise);
      props.env = { ...props.env, decodeBlock };
      await show(tight());
      await show({ active: false });
      const [, block] = decodeBlock.mock.calls[0];
      const raster = canvasOf(block.size.w, block.size.h, { block: true });
      await act(async () => decoded.resolve(raster));
      expect(hook.status).toBeNull();
      await show({ active: true });
      expect(decodeBlock).toHaveBeenCalledTimes(1);
      expect(draws.at(-1).picture).toMatchObject({ base: raster, toS1: blockToS1(block) });
      expect(hook).toMatchObject({ status: "ready", generation: 1, from: "stored", soft: null });
    });

    it("draws the photo whole where the block's decode fails", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      props.env = { ...props.env, decodeBlock: async () => { throw new Error("no"); } };
      await show(tight());
      expect(hook).toMatchObject({ status: "ready", from: "whole" });
      warn.mockRestore();
    });

    it("under a LUT: the window's raster cut and straightened at its pixels, graded by the save's step, kept, and not graded again", async () => {
      const step = stepOf();
      const grade = vi.fn(() => step);
      props.env = { ...props.env, grade, roi: roiAt(1) };
      await show(tight(UNDER_A_LUT));
      expect(grade).toHaveBeenCalledWith(expect.objectContaining({ id: "a", strength: 0.5 }));
      expect(cuts).toHaveLength(1);
      expect(cuts[0].picture).toMatchObject({ base: props.env.roi.canvas, toS1: blockToS1(props.env.roi) });
      expect(draws[0].picture).toEqual({ content: cuts[0].content, rect: cuts[0].rect });
      // What the step graded is the crop, cut first: not the raster.
      expect(step.mock.calls[0][0].cutOf).toBe(props.env.roi.canvas);
      expect(hook).toMatchObject({ status: "ready", from: "roi", soft: null });
      vi.useFakeTimers();
      try {
        await show({ box: { width: 800, height: 533 } });
        await act(async () => vi.advanceTimersByTime(200));
        await act(async () => {});
      } finally {
        vi.useRealTimers();
      }
      expect(draws).toHaveLength(2);
      expect(step).toHaveBeenCalledTimes(1);
      expect(hook.from).toBe("stored");
    });

    it("under a LUT: the soft one of the preview and the sharp one of the block, each cut and graded", async () => {
      const decoded = held();
      const step = stepOf();
      props.env = { ...props.env, grade: () => step, decodeBlock: () => decoded.promise };
      await show(tight(UNDER_A_LUT));
      expect(draws).toHaveLength(1);
      expect(cuts.map(({ picture }) => picture.base)).toEqual([PREVIEW]);
      expect(draws[0].picture).toEqual({ content: cuts[0].content, rect: cuts[0].rect });
      expect(hook).toMatchObject({ status: "drawing", soft: { generation: 1 } });
      const block = { width: 1800, height: 1200, block: true };
      await act(async () => decoded.resolve(canvasOf(block.width, block.height, { block: true })));
      expect(cuts.map(({ picture }) => !!picture.base.block)).toEqual([false, true]);
      expect(draws[1].picture).toEqual({ content: cuts[1].content, rect: cuts[1].rect });
      expect(step).toHaveBeenCalledTimes(2);
      expect(hook).toMatchObject({ status: "ready", from: "block", soft: null });
    });

    // The block is kept as it was decoded, not only cut and graded: another crop in it (an
    // undo, a nudge) is cut of it and graded, the block not decoded from the file again.
    it("under a LUT: another crop in a block decoded before is cut of it and graded, not decoded again", async () => {
      const step = stepOf();
      const raster = canvasOf(1800, 1200, { block: true });
      const decodeBlock = vi.fn(async () => raster);
      props.env = { ...props.env, grade: () => step, decodeBlock };
      await show(tight(UNDER_A_LUT));
      expect(hook).toMatchObject({ status: "ready", from: "block" });
      const nudged = { ...UNDER_A_LUT, geometry: { crop: { ...CROPPED.geometry.crop, cx: 0.5005 } } };
      const blockOf = (doc) => {
        const image = imageOf(stagePlanOf(doc, h.layoutOf(doc), { long: 1800, preview: PREVIEW, source, pictureSize: null }).plan);
        return splitBlockOf(source, makeFrames(image.geometry, { s1: image.s1 }), PREVIEW, 1).key;
      };
      const before = blockOf(h.live.doc);
      await show(tight(nudged));
      expect(blockOf(h.live.doc)).toBe(before);
      expect(decodeBlock).toHaveBeenCalledTimes(1);
      expect(cuts.filter(({ picture }) => picture.base === raster)).toHaveLength(2);
      expect(draws.at(-1).picture).toEqual({ content: cuts.at(-1).content, rect: cuts.at(-1).rect });
      expect(hook).toMatchObject({ status: "ready", from: "stored", soft: null });
    });

    // Of the photo whole the content is cut at its own pixels (canvas2d.cutContent) and
    // graded by the step through a copy in memory (gradingInMemory): the cut is read back in
    // a worker, not on the main thread.
    it("under a LUT, of the photo whole: the content cut at its own pixels, a copy of it graded, drawn into its place", async () => {
      const step = stepOf();
      const content = canvasOf(1800, 1200, { content: true });
      const copy = vi.fn(async (canvas) => canvasOf(canvas.width, canvas.height, { copyOf: canvas }));
      const cut = vi.fn(async (plan) => ({ content, place: imageOf(plan).place }));
      props.env = { ...props.env, grade: () => step, cut, copy };
      await show(tight(UNDER_A_LUT));
      expect(cut).toHaveBeenCalledWith(expect.anything(), source, { grade: expect.any(Function) });
      const plain = canvasOf(1800, 1200);
      const graded = await cut.mock.calls[0][2].grade(plain);
      expect(copy).toHaveBeenCalledWith(plain);
      expect(graded.gradedOf.copyOf).toBe(plain);
      // The copy is let go of once graded.
      expect((await copy.mock.results[0].value).width).toBe(0);
      // The soft one first, of the preview cut and graded.
      expect(draws[0].picture).toEqual({ content: cuts[0].content, rect: cuts[0].rect });
      expect(cuts[0].picture.base).toBe(PREVIEW);
      expect(draws[1].picture).toEqual({ content, rect: null });
      expect(hook).toMatchObject({ status: "ready", from: "whole" });
    });

    // The store keeps 64 MB (VIEW_STORE_BYTES); what it was just given it keeps past that, so
    // a graded content larger than that goes once it is drawn, not when the photo closes.
    // One within them is kept, and is what Split is drawn of again (another size of box).
    it.each([
      ["past the store's bytes is let go of once it is drawn, and cut again", 5000, 4000, true],
      ["within them is kept, and drawn of again", 1800, 1200, false],
    ])("under a LUT, of the photo whole: a graded content %s", async (_what, w, height, goes) => {
      expect(w * height * 4 > VIEW_STORE_BYTES).toBe(goes);
      const step = async (canvas) => canvas;
      const contents = [];
      const cut = vi.fn(async (plan) => {
        // A canvas, as the store counts it.
        contents.push(canvasOf(w, height, { content: contents.length, getContext: () => ({}) }));
        return { content: contents.at(-1), place: imageOf(plan).place };
      });
      props.env = { ...props.env, grade: () => step, cut };
      await show(tight({ lut: { id: "a", name: "A", strength: 0.5 } }));
      expect(hook).toMatchObject({ status: "ready", from: "whole" });
      expect(released.includes(contents[0])).toBe(goes);
      vi.useFakeTimers();
      try {
        await show({ box: { width: 800, height: 533 } });
        await act(async () => vi.advanceTimersByTime(200));
        await act(async () => {});
      } finally {
        vi.useRealTimers();
      }
      expect(hook.status).toBe("ready");
      expect([cut.mock.calls.length, hook.from]).toEqual(goes ? [2, "whole"] : [1, "stored"]);
    });

    it("plans the block as dense as the stage, no denser than the photo", () => {
      h.record(having(CROPPED));
      const { plan, scale } = stagePlanOf(h.live.doc, h.layoutOf(h.live.doc), { long: 900, preview: PREVIEW, source });
      const image = imageOf(plan);
      const frames = makeFrames(image.geometry, { s1: image.s1 });
      const block = splitBlockOf(source, frames, PREVIEW, scale);
      expect(block.scale).toBeGreaterThanOrEqual(scale);
      expect(block.scale).toBeLessThan(scale * 1.1);
      expect(splitBlockOf(source, frames, PREVIEW, 3).scale).toBe(1);
    });
  });
});
