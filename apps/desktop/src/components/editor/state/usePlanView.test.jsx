// What the stage's picture of the photo is drawn of (usePlanView.js, R4's 丙 5, 6): the
// document's view plan in a frame, the whole photo turned without one; the same plan for a
// zoom, a window or the picture it is drawn from, and the last good one where a plan throws.

import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { createBoardLayout } from "../doc/boardLayout";
import { photoOf } from "../doc/commands";
import { photoDoc } from "../doc/photoDoc";
import { photoViewOf } from "../doc/photoView";
import { imageOf, planDocument } from "../render/renderPlan";
import { roiRectInS2n } from "../render/roiRaster";
import { stagePlanOf } from "../render/stageLattice";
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
  const layout = createBoardLayout({ s1: entry.s1, blobs: entry.blobs, env: () => corpusEnv(entry.exif) }).layoutOf(entry.doc);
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
    expect(framedKeyOf({ ...plan, fill: { ...plan.fill, fill: { kind: "solid", color: "#123456" } } }, "d", null)).not.toBe(key);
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

  // The overlay stays mounted from one photo to the next: another photo's plan would put the
  // layers where that one had them. A failure is told of again for another photo.
  it("keeps the last good plan of the same photo only, and tells of a failure once a photo", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await show({ item: "a" });
    planning.throws = () => true;
    await show({ item: "b", s1: { w: entry.s1.w + 1, h: entry.s1.h } });
    expect(view).toMatchObject({ failed: true, plan: null, alone: false });
    await show({ item: "b", s1: { w: entry.s1.w + 2, h: entry.s1.h } });
    expect(warn).toHaveBeenCalledTimes(1);
    await show({ item: "c", s1: { w: entry.s1.w + 3, h: entry.s1.h } });
    expect(warn).toHaveBeenCalledTimes(2);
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

  // R5's C5b: the stage on the export's lattice, at the width it settles at (useStageWidth).
  it("at a width short of the photo's own is the plan a save at that width makes, another key", async () => {
    await show();
    const own = view.plan;
    const W = Math.round(own.size.w * 0.4);
    await show({ width: W });
    expect(view.plan).toEqual(stagePlanOf(entry.doc, layout, { sources: { [sid]: entry.s1 }, W }));
    expect(view.plan.size.w).toBe(W);
    expect(view.plan.target).toEqual({ kind: "view", width: W });
    expect(view.keys.content).not.toBe(framedKeyOf(own, "plain|1", null));
    await show({ width: null });
    expect(view.plan).toEqual(own);
  });

  // A zoom past the photo's own size makes no new plan at each settle.
  it("at or past the photo's own width is the plan at its own size, the same one", async () => {
    await show({ width: 300 });
    await show({ width: entry.s1.w });
    const own = view.plan;
    expect(own).toEqual(expected());
    for (const width of [entry.s1.w + 1, entry.s1.w * 3, entry.s1.w]) {
      await show({ width });
      expect(view.plan).toBe(own);
    }
  });

  // R5's C6b-2: until C6 the plan at the photo's own size there, and nothing under it.
  it("past the canvas's caps is the lattice's, and under it the plan at the photo's own size, the same at every width", async () => {
    const s1 = { w: 6000, h: 4000 };
    const own = planDocument(entry.doc, layout, { kind: "view", scale: 1 }, { sources: { [sid]: s1 } });
    await show({ s1, width: 4096 });
    expect(view.plan.size.w).toBe(4096);
    expect(view.under).toBe(null);
    await show({ s1, width: 4097 });
    expect(view.plan).toEqual(stagePlanOf(entry.doc, layout, { sources: { [sid]: s1 }, W: 4097 }));
    expect(view.plan.size.w).toBe(4097);
    expect(view.under.plan).toEqual(own);
    const { content } = view.under.keys;
    expect(content).not.toBe(view.keys.content);
    await show({ s1, width: 5000 });
    expect(view.plan.size.w).toBe(5000);
    expect(view.under.keys.content).toBe(content);
    expect(view.under).toMatchObject({ draft: props.draft, camera: view.camera });
    // At or past the photo's own width, its plan alone.
    await show({ s1, width: 6000 });
    expect(view.plan).toEqual(own);
    expect(view.under).toBe(null);
  });

  it("keeps the last good plan where the plan at a width throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await show({ width: 500 });
    const { plan } = view;
    planning.throws = (_doc, _layout, target) => target.width === 501;
    await show({ width: 501 });
    expect(view).toMatchObject({ failed: true, alone: false });
    expect(view.plan).toBe(plan);
    expect(warn).toHaveBeenCalledTimes(1);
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
  const layout = createBoardLayout({ s1: S1, env: () => ({}) }).layoutOf(doc);
  const sid = photoOf(doc).source.sid;
  beforeEach(() => {
    props = { mode: "photo", doc, layout, s1: S1, pictures: pictures(), strength: 1, planned: false };
  });

  it("is the whole photo turned, drawn from the preview where there is no raster", async () => {
    await show();
    expect(view.photo).toMatchObject({ tier: "preview", box: { x: 0, y: 0, w: 1, h: 1 }, lutId: null, strength: 1, lower: null });
    expect(view.photo.turned.base.name).toBe("turned");
    expect(view).toMatchObject({ mode: "photo", ready: true, failed: false, camera: null, draft: null, plan: null });
  });

  // R5's C4b (audit R5H-11): the plan the layers and the window are placed by, made once.
  it("makes the document's own view plan at the photo's own size where it is asked for, a frame's", async () => {
    await show({ planned: true });
    expect(view.plan).toEqual(planDocument(doc, layout, { kind: "view", scale: 1 }, { sources: { [sid]: S1 } }));
    expect(view).toMatchObject({ failed: false, alone: false, ready: true });
    const { plan } = view;
    // Not again for another picture of the photo, nor for the same size given anew.
    await show({ planned: true, pictures: pictures({ roi: raster }), s1: { ...S1 } });
    expect(view.plan).toBe(plan);
    // A width is a framed stage's (R5's C5b): none here.
    await show({ planned: true, width: 300 });
    expect(view.plan).toBe(plan);
    await show({ planned: false, width: null });
    expect(view.plan).toBe(null);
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

  it("keeps the last good plan where one throws, and before that is the photo's alone at its own size, which nothing is placed by", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    planning.throws = (given) => given === doc;
    await show({ planned: true, item: "a" });
    const whole = photoViewOf(doc);
    expect(view).toMatchObject({ failed: true, alone: true });
    expect(view.plan).toEqual(planDocument(whole.doc, whole.layout, { kind: "view", scale: 1 }, { sources: { [sid]: S1 } }));
    expect(view.photo).toMatchObject({ tier: "preview" });
    planning.throws = null;
    await show({ planned: true, item: "a", s1: { w: S1.w + 2, h: S1.h } });
    const { plan } = view;
    planning.throws = () => true;
    await show({ planned: true, item: "a", s1: { w: S1.w + 1, h: S1.h } });
    expect(view).toMatchObject({ failed: true, alone: false });
    expect(view.plan).toBe(plan);
    expect(warn).toHaveBeenCalledTimes(1);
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
