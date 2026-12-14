// What the stage's picture of the photo is drawn of (usePlanView.js, R4's 丙 5, 6): the
// document's view plan in a frame, the whole photo turned without one; the same plan for a
// zoom, a window or the picture it is drawn from, and the last good one where a plan throws.

import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { photoOf } from "../doc/commands";
import { photoDoc } from "../doc/photoDoc";
import { photoViewOf } from "../doc/photoView";
import { createTransition } from "../doc/transition";
import { imageOf, planDocument } from "../render/renderPlan";
import { roiRectInS2n } from "../render/roiRaster";
import { corpusEnv, corpusGroups } from "../render/testing/saveCorpus";
import { framedKeyOf, usePlanView } from "./usePlanView";

// planDocument as it is, unless a test makes it throw.
const planning = vi.hoisted(() => ({ throws: null }));
vi.mock("../render/renderPlan", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    planDocument: (...args) => {
      if (planning.throws?.(...args)) throw new Error("off the lattice");
      return actual.planDocument(...args);
    },
  };
});

const entries = Object.values(corpusGroups()).flatMap((make) => make());
const named = (name) => entries.find((entry) => entry.name === name);

// Just enough of a document for a component that draws nothing.
function stubDocument() {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = { ...on, nodeType: 9 };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}

let root;
let view; // what the hook returned last
let props;
let strict;
function Host(hookProps) {
  view = usePlanView(hookProps);
  return null;
}
const show = (patch = {}) => {
  props = { ...props, ...patch };
  const host = <Host {...props} />;
  return act(async () => root.render(strict ? <StrictMode>{host}</StrictMode> : host));
};

beforeEach(() => {
  root = createRoot(stubDocument());
  strict = false;
  planning.throws = null;
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// A picture of `name`, of a size.
const picture = (name, width, height) => ({ name, width, height });
const draftOf = (key, tier = "preview") => ({ key, tier, lutId: null, get: () => null });

describe("in a frame", () => {
  const entry = named("frame/bar-id/3x2");
  const layout = createTransition({ s1: entry.s1, blobs: entry.blobs, env: () => corpusEnv(entry.exif) }).layoutOf(entry.doc);
  const sid = photoOf(entry.doc).source.sid;
  const expected = () => planDocument(entry.doc, layout, { kind: "view", scale: 1 }, { sources: { [sid]: entry.s1 } });
  beforeEach(() => {
    props = { mode: "artboard", doc: entry.doc, layout, s1: entry.s1, draft: draftOf("plain|1"), contentDims: { width: 1200, height: 800 } };
  });

  it("is the document's view plan at the photo's own size, drawn from the draft", async () => {
    await show();
    expect(view.plan).toEqual(expected());
    expect(view).toMatchObject({ mode: "artboard", photo: null, camera: null, ready: true, failed: false });
    expect(view.draft).toBe(props.draft);
    expect(view.keys.content).toBe(framedKeyOf(view.plan, "plain|1", null));
  });

  it("is the same plan whatever picture it is drawn from, the key another for another picture", async () => {
    await show();
    const { plan, keys } = view;
    await show({ draft: draftOf("roi|1", "roi") });
    expect(view.plan).toBe(plan);
    expect(view.keys.content).not.toBe(keys.content);
    expect(view.keys.content.replace("roi|1", "plain|1")).toBe(keys.content);
    // Nothing else in it: a new picture of the same edit is the same plan.
    await show({ s1: { ...entry.s1 }, draft: draftOf("plain|1") });
    expect(view.keys.content).toBe(keys.content);
  });

  it("is not ready before the draft is, and is nothing at all while it is not wanted", async () => {
    await show({ draft: draftOf(null) });
    expect(view.ready).toBe(false);
    await show({ active: false });
    expect(view).toMatchObject({ plan: null, photo: null, keys: { content: null }, ready: false });
  });

  it("says where the photo is in shares of the artboard, its background, style and camera", () => {
    const plan = expected();
    const key = framedKeyOf(plan, "d", null);
    const moved = { ...plan, ops: plan.ops.map((op) => (op.op === "image" ? { ...op, place: { ...op.place, y: op.place.y + plan.size.h / 50 } } : op)) };
    expect(framedKeyOf(moved, "d", null)).not.toBe(key);
    expect(framedKeyOf({ ...plan, fill: { ...plan.fill, bg: { color: "#123456" } } }, "d", null)).not.toBe(key);
    expect(framedKeyOf(plan, "d", { spec: { id: "a" } })).not.toBe(key);
    // Not its size: a plan at another scale is the same picture.
    const scaled = { ...plan, size: { w: plan.size.w * 3, h: plan.size.h * 3 } };
    scaled.ops = plan.ops.map((op) => (op.op === "image" ? { ...op, place: Object.fromEntries(Object.entries(op.place).map(([k, v]) => [k, v * 3])) } : op));
    expect(framedKeyOf(scaled, "d", null)).toBe(key);
    expect(framedKeyOf(null, "d", null)).toBe(null);
    expect(imageOf(plan).style).toBeDefined();
  });

  it("keeps the last good plan where one throws, and says so once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await show();
    const { plan } = view;
    planning.throws = () => true;
    await show({ s1: { w: entry.s1.w + 1, h: entry.s1.h } });
    expect(view).toMatchObject({ failed: true });
    expect(view.plan).toBe(plan);
    await show({ s1: { w: entry.s1.w + 2, h: entry.s1.h } });
    expect(warn).toHaveBeenCalledTimes(1);
    planning.throws = null;
    await show({ s1: entry.s1 });
    expect(view.failed).toBe(false);
  });

  // R4's 丙 18: with no good plan to keep, the whole photo's at its own size, which the stage
  // draws where the layout has the photo (PlanCanvas): not an empty stage.
  it("with none to keep is the whole photo's plan at its own size, and says so once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    planning.throws = (doc) => doc === entry.doc;
    await show();
    const alone = photoViewOf(entry.doc);
    expect(view.plan).toEqual(planDocument(alone.doc, alone.layout, { kind: "view", scale: 1 }, { sources: { [sid]: entry.s1 } }));
    expect(view).toMatchObject({ mode: "artboard", failed: true, ready: true, camera: null });
    expect(view.plan.fill.drawn).toBe(false);
    expect(view.keys.content).toBe(framedKeyOf(view.plan, "plain|1", null));
    await show({ s1: { w: entry.s1.w + 1, h: entry.s1.h } });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain("the photo alone");
  });

  it("where the whole photo's throws too, is nothing, and does not throw", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    planning.throws = () => true;
    await show();
    expect(view).toMatchObject({ plan: null, failed: true, ready: false, keys: { content: null } });
  });
});

describe("without a frame", () => {
  const S1 = { w: 6000, h: 4000 };
  const geometry = geometryFromLegacy({ quarterTurns: 1, freeAngle: 4, normalizedCrop: { x: 0.3, y: 0.3, width: 0.3, height: 0.3 } });
  const doc = photoDoc({ s1: S1, photo: { geometry } });
  const frames = makeFrames(geometry, { s1: S1 });
  const ROI_SIZE = { w: 2240, h: 1600 };
  const BOX = { x: 1600, y: 1000, w: 2800, h: 2000 };
  const pictures = (more = {}) => ({
    preview: picture("preview", 2200, 1467), transformedPreview: picture("turned", 1467, 2200),
    gradedPreview: null, gradedTransformed: null, gradedId: null, lutShown: false, roi: null, gradedRoi: null, frames, s1: S1, ...more,
  });
  const raster = { key: "roi|k", box: BOX, size: ROI_SIZE, canvas: picture("raster", ROI_SIZE.w, ROI_SIZE.h) };
  beforeEach(() => {
    props = { mode: "photo", doc, layout: null, s1: S1, pictures: pictures(), strength: 1 };
  });

  it("is the whole photo turned, on the preview's pixels, drawn from the preview where there is no raster", async () => {
    await show();
    const { doc: whole, layout } = photoViewOf(doc);
    const sid = photoOf(doc).source.sid;
    expect(view.plan).toEqual(planDocument(whole, layout, { kind: "view", scale: 2200 / 6000 }, { sources: { [sid]: S1 } }));
    expect(view.plan.size).toEqual({ w: 1467, h: 2200 });
    expect(view.photo).toMatchObject({ tier: "preview", box: { x: 0, y: 0, w: 1, h: 1 }, lutId: null, strength: 1, lower: null });
    expect(view.photo.turned.base.name).toBe("turned");
    expect(view).toMatchObject({ mode: "photo", ready: true, failed: false, camera: null, draft: null });
  });

  it("is drawn from the raster where it covers the crop, in its own part of the photo, on the same plan", async () => {
    await show();
    const { plan, keys } = view;
    await show({ pictures: pictures({ roi: raster }) });
    expect(view.plan).toBe(plan);
    const { x, y, w, h } = roiRectInS2n(frames, BOX);
    expect(view.photo).toMatchObject({ tier: "roi", key: "roi|k", box: { x, y, w, h } });
    expect(view.photo.lower).toMatchObject({ tier: "preview", box: { x: 0, y: 0, w: 1, h: 1 } });
    expect(view.keys.content).not.toBe(keys.content);
  });

  it("is keyed by the picture, the turn, the LUT, its graded copy and its strength", async () => {
    await show();
    const seen = new Set([view.keys.content]);
    const lut = { gradedPreview: picture("graded", 2200, 1467), gradedTransformed: picture("graded turned", 1467, 2200), gradedId: "film", lutShown: true };
    for (const [patch, more] of [
      [{ pictures: pictures(lut) }, {}],
      [{ strength: 0.5 }, {}],
      [{ pictures: pictures({ ...lut, gradedTransformed: picture("graded again", 1467, 2200) }) }, {}],
      [{ doc: photoDoc({ s1: S1, photo: { geometry: { ...geometry, orient: { q: 2, flop: false } } } }) }, {}],
    ]) {
      await show({ ...patch, ...more });
      expect(seen.has(view.keys.content)).toBe(false);
      seen.add(view.keys.content);
    }
    // Not by the crop, the angle, the zoom.
    const { keys } = view;
    await show({ doc: photoDoc({ s1: S1, photo: { geometry: { ...props.doc.artboards[0].children[0].geometry, angle: 9 } } }) });
    expect(view.keys.content).toBe(keys.content);
  });

  it("a strip of a photo planned at a sliver of its size does not throw", async () => {
    const strip = { w: 60000, h: 3 };
    await show({
      doc: photoDoc({ s1: strip, photo: { geometry: geometryFromLegacy({}) } }), s1: strip,
      pictures: pictures({ preview: picture("preview", 2200, 1), transformedPreview: picture("turned", 2200, 1), frames: null, s1: strip }),
    });
    expect(view.photo).toMatchObject({ tier: "preview" });
    expect(view.keys.content).not.toBe(null);
  });

  it("keeps the last good plan where one throws, and falls back on the photo's own size before that", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    planning.throws = (_doc, _layout, { scale }) => scale !== 1;
    await show();
    expect(view.failed).toBe(true);
    expect(view.plan.size).toEqual({ w: 4000, h: 6000 });
    expect(view.photo).toMatchObject({ tier: "preview" });
  });

  it("is the same in StrictMode", async () => {
    strict = true;
    await show();
    const { plan, keys } = view;
    await show({ pictures: { ...props.pictures } });
    expect(view.plan).toBe(plan);
    expect(view.keys.content).toBe(keys.content);
  });
});
