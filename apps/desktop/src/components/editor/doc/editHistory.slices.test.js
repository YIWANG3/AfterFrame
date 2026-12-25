// The slices in the history: what a photo opens with, and the 0.5% rule in push (a region
// dragged goes back to the default in the step that changes the artboard's shape past it,
// slices.keepSlices). The rule's arithmetic by itself: slices.test.js.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { valueEquals } from "../../../../shared/editDocument.mjs";
import { carriedNodes, carryCrop } from "../state/cropGestures";
import { withGeometryOf } from "../state/editorStateModel";
import { rotateArtboard } from "./artboardCommands";
import { setCrop, setFill, setLut, setMargins, setPhotoStyle, setRatio } from "./canvasCommands";
import { boardOf, photoOf } from "./commands";
import { componentFromBuiltin } from "./components";
import { createEditHistory } from "./editHistory";
import { resolveArtboard } from "./layout";
import { initialSlices, panelAspectOf, resolveSlices, setSliceCount, setSliceRegion, sliceInputsOf } from "./slices";
import { EXIF, envOf } from "./testing/todaysFrame";
import { BASE_STATE } from "./testing/v1Edit";

const S1 = { w: 6048, h: 4024 };
const ENV = { ...envOf(EXIF["Canon R5"]), version: 1 };
const OPENED = initialSlices({ aspectKey: "1:1", custom: { width: 5, height: 7 } });

let view;
let h;
const layoutOf = (doc) => resolveArtboard(doc, ENV);
const slicesNow = () => boardOf(h.live.doc).slices;
const aspectOf = (doc) => sliceInputsOf(doc, layoutOf(doc)).aspect;

function open(photo = { s1: S1, source: { assetId: 1, path: "/a.jpg" }, slices: OPENED }) {
  h.setPhoto(photo);
  h.setBaseline(BASE_STATE);
  h.record(BASE_STATE, { zoom: 1 });
}
beforeEach(() => {
  view = { zoom: 1 };
  h = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => ENV });
  open();
});

// Two panels of 1:1 dragged smaller than the default, of just their shape on the artboard.
function dragged() {
  h.command((doc) => setSliceCount(doc, 2, layoutOf(doc)));
  const a = aspectOf(h.live.doc);
  const pk = panelAspectOf(slicesNow()) * 2;
  const [w, hh] = pk >= a ? [0.8, (0.8 * a) / pk] : [(0.8 * pk) / a, 0.8];
  h.applyDoc((doc) => setSliceRegion(doc, { x: 0.05, y: 0.05, w, h: hh }));
  h.commitCurrent();
  return slicesNow();
}
const croppedBy = (by) => h.record({ ...h.state, crop: { ...h.state.crop, w: h.state.crop.w * by } });
const toDefault = (slices) => ({ ...slices, auto: true, region: null });

describe("what a photo opens with", () => {
  it("is in the edit before its first step, what it was opened with and its first step, and is no edit", () => {
    for (const doc of [h.baseline.doc, h.live.doc, h.steps[0].doc]) expect(boardOf(doc).slices).toEqual(OPENED);
    expect(h.isEdited(h.live)).toBe(false);
    // What there is before the baseline: the edit before the first step.
    h.end();
    h.setPhoto({ s1: S1, source: { assetId: 1, path: "/a.jpg" }, slices: OPENED });
    expect(slicesNow()).toEqual(OPENED);
    expect(h.isEdited(h.live)).toBe(false);
  });

  it.each([
    ["of its shape", { w: 3024, h: 2012 }],
    ["of another shape", { w: 1620, h: 1078 }],
    ["on its side", { w: 4024, h: 6048 }],
  ])("another rendition %s has none to give: the slices stay everywhere, a dragged region as it reads on it", (_what, s1) => {
    const region = dragged();
    h.setPhoto({ s1, source: { assetId: 1, path: "/r.tif" } });
    // What is seen of it there: exactly the shape of its panels, and so its own.
    expect(slicesNow()).toEqual({ ...region, region: resolveSlices(h.live.doc, layoutOf(h.live.doc)).region });
    expect(boardOf(h.steps.at(-1).doc).slices).toBe(slicesNow());
    if (s1.w / s1.h === S1.w / S1.h) expect(slicesNow()).toBe(region);
    expect(boardOf(h.baseline.doc).slices).toEqual(OPENED);
    expect(boardOf(h.steps[0].doc).slices).toEqual(OPENED);
    h.undo();
    h.undo();
    expect(h.isEdited(h.live)).toBe(false);
  });
});

describe("the 0.5% rule", () => {
  it("puts a dragged region back to the default in the step that changes the artboard's shape 1.3%; one Undo brings both back", () => {
    const region = dragged();
    const [at, a] = [h.index, aspectOf(h.live.doc)];
    croppedBy(0.987);
    expect(Math.abs(aspectOf(h.live.doc) / a - 1)).toBeCloseTo(0.013, 6);
    expect(h.index).toBe(at + 1);
    expect(slicesNow()).toEqual(toDefault(region));
    h.undo();
    expect(slicesNow()).toBe(region);
    expect(h.state.crop.w).toBe(1);
    h.redo();
    expect(slicesNow()).toEqual(toDefault(region));
  });

  it("keeps it where the shape changes 0.265%", () => {
    const region = dragged();
    croppedBy(0.99735);
    expect(slicesNow()).toBe(region);
  });

  it("goes by the region's own shape, so steps of less add up: back in the step that takes it past", () => {
    const region = dragged();
    croppedBy(0.998);
    croppedBy(0.998);
    expect(slicesNow()).toBe(region);
    croppedBy(0.998);
    expect(slicesNow()).toEqual(toDefault(region));
  });

  it("is not of a drag on its way, only of its release", () => {
    const region = dragged();
    h.applyDoc((doc) => setSliceRegion(doc, { ...region.region, x: 0.1 }));
    expect(slicesNow().region.x).toBe(0.1);
    h.commitCurrent();
    expect(slicesNow()).toMatchObject({ auto: false, region: { ...region.region, x: 0.1 } });
  });

  // The run is a step by then, which has put the region back: a command made of what there was
  // before would have it again.
  it.each([
    ["command", (make) => h.command((doc, { head }) => make(doc, head))],
    ["commandCoalesced", (make) => h.commandCoalesced("fill", make)],
  ])("is of a run of edits before what %s makes, which is given the edit without the region, and that step", (_how, write) => {
    const region = dragged();
    h.commandCoalesced("margins", (doc, head) => setMargins(doc, { top: 0.5, right: 0, bottom: 0, left: 0 }, head));
    expect(slicesNow()).toBe(region);
    const make = vi.fn((doc) => setFill(doc, { kind: "solid", color: "#112233" }));
    write(make);
    h.commitCurrent();
    const { doc: ofRun } = h.steps[h.index - 1];
    const [[doc, head]] = make.mock.calls;
    expect([doc === ofRun, head === ofRun]).toEqual([true, true]);
    expect(boardOf(ofRun).slices).toEqual(toDefault(region));
    expect(slicesNow()).toBe(boardOf(ofRun).slices);
  });

  it("is of the crop panel's Reset, where the artboard follows the crop", () => {
    croppedBy(0.8);
    const region = dragged();
    h.record(withGeometryOf(h.state, h.stateOf(h.baseline)));
    expect(slicesNow()).toEqual(toDefault(region));
  });

  it("leaves a region on an artboard of a ratio alone: the crop panel's Reset does not change its shape", () => {
    h.record({ ...h.state, canvas: { ...h.state.canvas, aspect: "4:5" } });
    croppedBy(0.8);
    const region = dragged();
    h.record(withGeometryOf(h.state, h.stateOf(h.baseline)));
    expect(slicesNow()).toBe(region);
  });

  it("is not of going back and forth in the steps", () => {
    const region = dragged();
    croppedBy(0.9);
    croppedBy(1 / 0.9);
    expect(slicesNow()).toEqual(toDefault(region));
    h.undo();
    h.undo();
    expect(slicesNow()).toBe(region);
    h.redo();
    expect(slicesNow()).toEqual(toDefault(region));
  });

  it("is not of a rendition of another shape (the crop carried over): the region stays, as it reads, just as many panels", () => {
    const region = dragged();
    const [was, is] = [{ width: 2200, height: 1464 }, { width: 2200, height: 1238 }];
    const carry = (state) => carryCrop(state, was, is, true);
    h.mapHistory(carry, carriedNodes(was, is, true));
    h.apply(carry(h.state), { stash: false, carried: true });
    h.setPhoto({ s1: { w: 6048, h: 3403 }, source: { assetId: 1, path: "/r.tif" } });
    const { region: read, count } = resolveSlices(h.live.doc, layoutOf(h.live.doc));
    expect(slicesNow()).toEqual({ ...region, region: read });
    expect(h.steps.map(({ doc }) => boardOf(doc).slices).at(-1)).toBe(slicesNow());
    expect(read).toEqual(Object.fromEntries(Object.entries(region.region).map(([side, value]) => [side, expect.closeTo(value, 3)])));
    expect(count).toBe(2);
    expect((read.w * aspectOf(h.live.doc)) / read.h).toBeCloseTo(panelAspectOf(region) * 2, 9);
  });

  // A RAW's own render can be a little another shape than the preview it was opened on,
  // too little for the crop to be carried over (cropGestures.carryCrop, under 0.5%): the
  // artboard's shape changes with no step. The steps after it still have all of the 0.5%.
  it("is not of a rendition a little another shape: the steps after it have all of the 0.5%", () => {
    const region = dragged();
    const was = aspectOf(h.live.doc);
    h.setPhoto({ s1: { w: 6000, h: 4000 }, source: { assetId: 1, path: "/r.tif" } });
    const is = aspectOf(h.live.doc);
    expect(1 - is / was).toBeCloseTo(0.002, 3);
    expect(slicesNow().region.w).toBeCloseTo(region.region.w, 2);
    croppedBy(0.996);
    expect(slicesNow()).toMatchObject({ auto: false, region: { x: expect.closeTo(region.region.x, 2) } });
    croppedBy(0.998);
    expect(slicesNow()).toEqual(toDefault(region));
  });
});

// The rule knows a step that set the slices by their being another object: what changes
// anything else passes the very one on.
describe("what changes the artboard and not the slices passes the same slices on", () => {
  const CHANGES = [
    ["margins", () => h.record({ ...h.state, canvas: { ...h.state.canvas, pad: { top: 0.1, right: 0, bottom: 0.1, left: 0 } } })],
    ["a template", () => h.applyTemplate(componentFromBuiltin({ id: "bar-full" }), { exif: EXIF["Canon R5"] })],
    ["the artboard turned", () => h.command((doc) => rotateArtboard(doc, layoutOf(doc)))],
  ];
  it.each(CHANGES)("%s", (_what, change) => {
    const before = slicesNow();
    change();
    expect(valueEquals(h.live.doc, h.steps[h.index - 1].doc)).toBe(false);
    expect(slicesNow()).toBe(before);
  });

  it.each(CHANGES)("%s, so a dragged region goes back to the default with it", (_what, change) => {
    const region = dragged();
    change();
    expect(slicesNow()).toEqual(toDefault(region));
  });
});

// What writes the photo or the canvas passes the slices there are on, the same object.
describe("the commands of the photo and the canvas leave the slices as they are", () => {
  const DRAGGED = { x: 0.1, y: 0.2, w: 0.5, h: 0.6 };
  const geometryWith = (patch) => (doc, { head }) => setCrop(doc, { ...photoOf(doc).geometry, ...patch }, { head });

  it.each([
    ["upright", {}],
    ["turned", { orient: { q: 1, flop: true } }],
    ["straightened", { angle: 7, crop: { cx: 0.52, cy: 0.47, w: 0.5, h: 0.5 } }],
    ["turned and straightened", { orient: { q: 1, flop: true }, angle: -12.5, crop: { cx: 0.48, cy: 0.55, w: 0.4, h: 0.45 } }],
  ])("on a photo that is %s", (_what, geometry) => {
    h.record(geometryWith(geometry));
    h.command((doc) => setSliceRegion(doc, DRAGGED));
    const slices = slicesNow();
    expect(slices.region).toEqual(DRAGGED);
    const writes = [
      geometryWith({ orient: { q: 2, flop: false } }),
      geometryWith({ crop: { cx: 0.5, cy: 0.5, w: 0.3, h: 0.25 } }),
      (doc, { head }) => setMargins(doc, { top: 0.1, right: 0.2, bottom: 0.3, left: 0.4 }, head),
      (doc, { head }) => setRatio(doc, "4:5", head),
      (doc, { head }) => setFill(doc, { kind: "derived", mode: "blur", blur: 50 }, head),
      (doc, { head }) => setPhotoStyle(doc, { radius: 3, shadow: 4 }, head),
      (doc, { head }) => setLut(doc, { id: "k", name: "K", strength: 0.4 }, head),
    ];
    for (const write of writes) {
      const { doc } = h.live;
      h.apply(write);
      expect(h.live.doc).not.toBe(doc);
      expect(slicesNow()).toBe(slices);
    }
  });

  it("but the step that changes the artboard's shape past the region's puts it back to the default", () => {
    const region = dragged();
    h.apply((doc, { head }) => setMargins(doc, { top: 0.2, right: 0, bottom: 0, left: 0 }, head));
    expect(slicesNow()).toBe(region);
    h.commitCurrent();
    expect(slicesNow()).toEqual(toDefault(region));
    h.undo();
    expect(slicesNow()).toBe(region);
  });
});
