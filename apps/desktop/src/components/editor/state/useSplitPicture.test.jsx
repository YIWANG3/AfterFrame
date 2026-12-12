// The split tool's picture of the artboard: what it is drawn from and at what size, when it
// is drawn again and when not, and that one of another shape is never shown.

import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BASE_STATE } from "./editorStateModel";
import { componentFromBuiltin } from "../doc/components";
import { createEditHistory } from "../doc/editHistory";
import { resolveArtboard } from "../doc/layout";
import { setSliceCount, setSliceRegion } from "../doc/slices";
import { framed } from "../doc/testing/boardEdit";
import { EXIF, envOf } from "../doc/testing/todaysFrame";
import { photoOf } from "../doc/commands";
import { drawOrder } from "../render/renderPlan";
import { createStickerLayer } from "../textState";
import { stagePlanOf, useSplitPicture } from "./useSplitPicture";

const taken = vi.hoisted(() => ({ count: 0 }));
vi.mock("../render/canvasLimit", async (original) => {
  const real = await original();
  return { ...real, takeCanvasLimit: (...args) => { taken.count += 1; return real.takeCanvasLimit(...args); } };
});

const S1 = { w: 6000, h: 4000 };
const PREVIEW = { width: 2200, height: 1467 };
const SOURCE = { width: 6000, height: 4000 };
const ENV = { ...envOf(EXIF["Canon R5"]), version: 1 };
const layoutOf = (doc) => resolveArtboard(doc, ENV);
const longOf = ({ size }) => Math.max(size.w, size.h);

let h;
function opened(state = BASE_STATE) {
  h = createEditHistory({ get: () => ({ zoom: 1 }), set: () => {} }, { env: () => ENV });
  h.setPhoto({ s1: S1, source: { assetId: 1, path: "/a.jpg" }, slices: null });
  h.setBaseline(BASE_STATE);
  h.record(state);
  return h.live.doc;
}
const CROPPED = { ...BASE_STATE, crop: { cx: 0.5, cy: 0.5, w: 0.3, h: 0.3 } };

describe("what it is drawn from", () => {
  it("is the preview, for a photo not cropped however large it is drawn", () => {
    const doc = opened();
    const { picture, plan } = stagePlanOf(doc, layoutOf(doc), { long: 3000, preview: PREVIEW, source: SOURCE });
    expect(picture).toBe(PREVIEW);
    expect(Math.abs(longOf(plan) - 3000)).toBeLessThanOrEqual(1);
  });

  it("is the full-size picture where the crop leaves under half of it on the preview", () => {
    const doc = opened(CROPPED);
    const { picture, plan } = stagePlanOf(doc, layoutOf(doc), { long: 1800, preview: PREVIEW, source: SOURCE });
    expect(picture).toBe(SOURCE);
    expect(Math.abs(longOf(plan) - 1800)).toBeLessThanOrEqual(1);
  });

  it("is the preview where the crop leaves half of it or more", () => {
    const doc = opened(CROPPED);
    expect(stagePlanOf(doc, layoutOf(doc), { long: 1300, preview: PREVIEW, source: SOURCE }).picture).toBe(PREVIEW);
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
      long: 1000, preview: PREVIEW, source: SOURCE, measure: (words) => words.length, blobs: edit.blobs, ...more,
    }).plan;
    expect(drawOrder(planned({ pictureSize: onLibrary }))).not.toContain("old");
    expect(drawOrder(planned({}))).toContain("old");
  });
});

describe("when it is drawn", () => {
  const on = { addEventListener: () => {}, removeEventListener: () => {}, appendChild: () => {}, removeChild: () => {}, insertBefore: () => {} };
  let root;
  let hook;
  let props;
  let draws;
  let released;
  let strict;
  function Host(hookProps) {
    hook = useSplitPicture(hookProps);
    return null;
  }
  const show = (patch = {}) => {
    props = { ...props, ...patch };
    return act(async () => root.render(strict ? <StrictMode><Host {...props} /></StrictMode> : <Host {...props} />));
  };
  // The layout as the editor has it: the same object for a document of another slices.
  const live = () => ({ doc: h.live.doc, layout: h.layoutOf(h.live.doc) });

  beforeEach(() => {
    const node = { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", style: {} };
    const document = { ...on, nodeType: 9, createElement: () => ({ ...node, ownerDocument: document, setAttribute: () => {} }) };
    vi.stubGlobal("document", document);
    vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    root = createRoot({ ...node, ownerDocument: document });
    draws = [];
    released = [];
    strict = false;
    taken.count = 0;
    opened();
    props = {
      open: true, active: true, ...live(), box: { width: 900, height: 600 }, dpr: 2, preview: PREVIEW, source: SOURCE,
      env: {
        depth: null, grade: null, pictures: {}, blobs: null, mockupImage: async () => null,
        draw: async (plan, res) => {
          draws.push({ plan, res });
          return { canvas: { width: plan.size.w, height: plan.size.h } };
        },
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
    expect(hook).toMatchObject({ status: "ready", generation: 1 });
    expect(Math.abs(Math.max(hook.size.w, hook.size.h) - 1800)).toBeLessThanOrEqual(1);
    expect(hook.canvas).toEqual({ width: hook.size.w, height: hook.size.h });
    expect(taken.count).toBe(0);
  });

  it("is not drawn again for the slices, and is for an undo", async () => {
    await show();
    h.command((doc) => setSliceCount(doc, 3, layoutOf(doc)));
    await show(live());
    h.applyDoc((doc) => setSliceRegion(doc, { x: 0, y: 0, w: 0.5, h: 0.5 }));
    await show(live());
    expect(draws).toHaveLength(1);
    h.record({ ...BASE_STATE, lut: { id: "a", name: "A", strength: 0.5 } });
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
    h.record({ ...BASE_STATE, lut: { id: "a", name: "A", strength: 0.5 } });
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
      props.env = { ...props.env, draw: (plan, res) => new Promise((done) => {
        draws.push({ plan, res });
        finish.push(() => done({ canvas: { width: plan.size.w, height: plan.size.h } }));
      }) };
      await show();
      await show({ box: { width: 1200, height: 800 } });
      expect(draws.map(({ plan }) => Math.max(plan.size.w, plan.size.h))).toEqual([1800, expect.closeTo(2400, -1)]);
      await act(async () => finish.forEach((go) => go()));
      expect(released).toHaveLength(1); // the first, drawn for nothing
      expect([hook.status, Math.max(hook.size.w, hook.size.h)]).toEqual(["ready", expect.closeTo(2400, -1)]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows none of another shape: a placeholder while the new one is drawn", async () => {
    await show();
    let finish;
    props.env = { ...props.env, draw: (plan) => new Promise((done) => { finish = () => done({ canvas: { width: plan.size.w, height: plan.size.h } }); }) };
    h.record({ ...BASE_STATE, crop: { cx: 0.5, cy: 0.5, w: 0.3, h: 0.6 } });
    await show(live());
    expect([hook.canvas, hook.status]).toEqual([null, "drawing"]);
    await act(async () => finish());
    expect(hook.status).toBe("ready");
    expect(hook.canvas).not.toBeNull();
  });

  it("says it failed, and shows none, where it cannot be drawn", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    props.env = { ...props.env, draw: async () => { throw new Error("no"); } };
    await show();
    expect([hook.status, hook.canvas]).toEqual(["failed", null]);
    expect(warn).toHaveBeenCalled();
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
});
