// What a pointer move, a step and a rendition cost with fifty layers, by how often
// something is converted and not by time (docs/edit-document.md, 3.13): the limits hold
// on a slow machine too, and a conversion too many is seen at once.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { BASE_STATE } from "../state/editorStateModel";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import { mirrorGeometry, turnGeometry } from "../../../../shared/editGeometry.mjs";
import { carriedNodes, carryCrop } from "../state/cropGestures";
import { photoOf } from "./commands";
import { componentFromBuiltin } from "./components";
import { placedOf } from "./frameCommands";
import { createEditHistory } from "./editHistory";
import { setSliceRegion } from "./slices";
import { EXIF, envOf, measure } from "./testing/todaysFrame";
import { startGesture, transformed } from "./transformNodes";

const { calls, counted } = vi.hoisted(() => {
  const all = {};
  const count = (as, call) => (...args) => {
    all[as] = (all[as] ?? 0) + 1;
    return call(...args);
  };
  // A module with its functions of these names counted, as what they are here.
  const module = (names) => async (original) => {
    const real = await original();
    return { ...real, ...Object.fromEntries(Object.entries(names).map(([name, as]) => [name, count(as, real[name])])) };
  };
  return { calls: all, counted: { count, module } };
});
// Layouts and the widths measured for them, apart: the tests above count conversions.
const laid = vi.hoisted(() => ({ layouts: 0, measures: 0 }));
vi.mock("./layout", async (original) => {
  const real = await original();
  return { ...real, resolveArtboard: (...args) => { laid.layouts += 1; return real.resolveArtboard(...args); } };
});
vi.mock("./legacyLayers", counted.module({ attachedFromLegacy: "written", placedFromLegacy: "placed", legacyFromAttached: "read" }));
vi.mock("./legacy", counted.module({
  docFromLegacy: "docFromLegacy", legacyFromDoc: "legacyFromDoc", canvasToLegacy: "canvas", lutToLegacy: "lut",
}));
vi.mock("../../../../shared/editDocument.mjs", counted.module({ docEquals: "docEquals", validateDoc: "validateDoc", stableHash: "stableHash" }));
vi.mock("./blobStore", async (original) => {
  const real = await original();
  const createBlobStore = () => {
    const store = real.createBlobStore();
    return { ...store, put: counted.count("put", store.put) };
  };
  return { ...real, createBlobStore, blobKeysOf: counted.count("keys", real.blobKeysOf) };
});

const pixels = (what) => `data:image/png;base64,${what}`;
const times = (n, make) => Array.from({ length: n }, (_, i) => make(i));
// 25 texts, 15 stickers, five of them pixels, five washes and five of the frame's.
const FIFTY = [
  ...times(25, (i) => createDefaultLayer({ id: `t${i}`, text: `t${i}`, x: 0.1, y: i / 30, glow: true })),
  ...times(15, (i) => createStickerLayer(
    { stickerPath: i < 5 ? pixels(i) : `/l/${i}.png`, naturalWidth: 900, naturalHeight: 600, sourceLabel: "c" }, { id: `s${i}`, x: 0.3, y: 0.4, scale: 0.2 },
  )),
  ...times(5, (i) => createOverlayLayer({ id: `o${i}`, sourceLabel: "w", edge: "left", coverage: 0.4 })),
  ...times(5, (i) => createDefaultLayer({ id: `f${i}`, text: `f${i}` })),
];
// Those of the frame's: put on the artboard as the user's own.
const ON_BOARD = { onBoard: times(5, (i) => `f${i}`) };
const ANCHORED = 40; // what of them reads otherwise on a photo that is straightened

let h;
// Read as the tools do after every write.
const read = () => [h.layers, h.state];
beforeEach(() => {
  let view = { zoom: 1 };
  h = createEditHistory({ get: () => view, set: (next) => { view = next; } });
  h.setPhoto({ s1: { w: 6048, h: 4024 } });
  h.setBaseline(BASE_STATE);
  h.record({ ...BASE_STATE, freeAngle: 5, crop: { cx: 0.5, cy: 0.5, w: 0.7, h: 0.7 } });
  h.commitLayers(FIFTY, ON_BOARD);
  read();
});

function costOf(write) {
  for (const key of Object.keys(calls)) delete calls[key];
  write();
  read();
  return { ...calls };
}

const cloneLayers = (layers) => layers.map((layer) => ({ ...layer }));
const moved = (layers, ...ids) => layers.map((layer) => (ids.includes(layer.id) ? { ...layer, x: layer.x + 0.01 } : layer));
const canvasWith = (patch) => ({ ...h.state, canvas: { ...h.state.canvas, ...patch } });
const cropWith = (patch) => ({ ...h.state, crop: { ...h.state.crop, ...patch } });

describe("a pointer move", () => {
  // A layer that has changed is converted as it was and as it is, and read once.
  it.each([
    ["of one layer", () => h.applyLayers(moved(h.layers, "t3")), { written: 2, read: 1 }],
    ["of one layer, the others copies", () => h.applyLayers(moved(cloneLayers(h.layers), "t3")), { written: 2, read: 1 }],
    ["of a picture", () => h.applyLayers(moved(h.layers, "s9")), { written: 2, read: 1 }],
    ["of a picture of pixels", () => h.applyLayers(moved(h.layers, "s1")), { written: 2, read: 1, put: 2 }],
    ["of ten layers", () => h.applyLayers(moved(h.layers, ...times(10, (i) => `t${i}`))), { written: 20, read: 10 }],
    ["of one of the frame's", () => h.applyLayers(moved(h.layers, "f1")), {}],
    ["that moves nothing", () => h.applyLayers(h.layers), {}],
    ["that moves nothing, with copies", () => h.applyLayers(cloneLayers(h.layers)), {}],
    ["that moves nothing, with copies through and through", () => h.applyLayers(structuredClone(h.layers)), {}],
    ["of the order", () => h.applyLayers([...h.layers.slice(1), h.layers[0]]), {}],
    ["of a margin", () => h.apply(canvasWith({ pad: { top: 0.1, right: 0, bottom: 0, left: 0 } })), { canvas: 1 }],
    ["of a LUT's strength", () => h.apply({ ...h.state, lut: { id: "a", name: "A", strength: 0.4 } }), { lut: 1 }],
    // The split tool writes the slices into the document: nothing is converted.
    ["of the split's region", () => h.applyDoc((doc) => setSliceRegion(doc, { x: 0.1, y: 0, w: 0.4, h: 1 })), {}],
    ["of the photo under the crop, at an angle", () => h.apply(cropWith({ cx: 0.51 })), { read: ANCHORED }],
    ["of the ruler", () => h.apply({ ...h.state, freeAngle: 6 }), { read: ANCHORED }],
    ["of the crop about its centre", () => h.apply(cropWith({ w: 0.5 })), {}],
    ["of the crop's ratio", () => h.apply({ ...h.state, aspectKey: "1:1" }), {}],
    ["of what a text says", () => h.applyLayers(h.layers.map((layer) => (layer.id === "t3" ? { ...layer, text: "other" } : layer))), { written: 2, read: 1 }],
    ["of the depth's softness", () => h.setFeather(0.3), {}],
  ])("%s", (_name, move, expected) => {
    expect(costOf(move)).toEqual(expected);
  });

  it("back to where the step has it converts nothing", () => {
    const [layers, state] = read();
    h.applyLayers(moved(layers, "t3", "s1"));
    read();
    expect(costOf(() => h.applyLayers(layers))).toEqual({});
    h.apply({ ...state, freeAngle: 6 });
    read();
    expect(costOf(() => h.apply(state))).toEqual({});
  });

  it.each([
    ["turned", () => h.recordGeometry(turnGeometry(photoOf(h.live.doc).geometry, 1))],
    ["mirrored", () => h.recordGeometry(mirrorGeometry(photoOf(h.live.doc).geometry, "h"))],
    ["straightened", () => h.record({ ...h.state, freeAngle: 6 })],
  ])("of layers that were written before the photo was %s is as cheap", (_how, change) => {
    change();
    read();
    expect(costOf(() => h.applyLayers(moved(cloneLayers(h.layers), "t3", "s9")))).toEqual({ written: 4, read: 2 });
    expect(costOf(() => h.applyLayers(moved(h.layers, "t3")))).toEqual({ written: 2, read: 1 });
    expect(costOf(() => h.apply({ ...h.state, lut: { id: "a", name: "A", strength: 0.4 } }))).toEqual({ lut: 1 });
  });

  // Of what is on the photo. What is on the artboard is laid out on a crop or a margin, and
  // a layout has a key (layoutKey). The text stays on the photo: one dragged off it into a
  // margin is the artboard's.
  it("makes no text of anything, a hundred times", () => {
    h.commitLayers(h.layers.filter(({ id }) => !ON_BOARD.onBoard.includes(id)));
    read();
    const stringify = vi.spyOn(JSON, "stringify");
    for (let i = 0; i < 100; i += 1) {
      h.applyLayers(cloneLayers(h.layers).map((layer) => (layer.id === "t3" ? { ...layer, x: 0.5 + (i % 2) / 100, y: 0.5 } : layer)));
      h.apply(cropWith({ w: 0.5 + i / 1000 }));
      h.apply(canvasWith({ pad: { top: i / 1000, right: 0, bottom: 0, left: 0 } }));
      h.apply({ ...h.state, lut: { id: "a", name: "A", strength: i / 100 } });
      h.applyDoc((doc) => setSliceRegion(doc, { x: i / 1000, y: 0, w: 0.4, h: 1 }));
      h.setFeather(i / 200);
      read();
    }
    expect(stringify).not.toHaveBeenCalled();
    stringify.mockRestore();
  });
});

// As they are dragged (transformNodes.js), which writes nodes: nothing of them is converted
// to be written, and each that moved is read once.
describe("a drag of thirty layers", () => {
  const THIRTY = [...times(20, (i) => `t${i}`), ...times(10, (i) => `s${i}`)];
  const by = (dx) => Object.fromEntries(THIRTY.map((id) => [id, { dx, dy: 0 }]));

  it("converts and lays out nothing, and reads those that moved", () => {
    const { doc } = h.live;
    let gesture;
    expect(costOf(() => { gesture = startGesture(doc, THIRTY, h.contextOf(doc)); })).toEqual({});
    laid.layouts = 0;
    for (let i = 1; i < 4; i += 1) {
      expect(costOf(() => h.applyDoc((now) => transformed(now, gesture, by(i / 100), { judges: "drag" })))).toEqual({ read: 30 });
    }
    expect(costOf(() => h.applyDoc((now) => transformed(now, gesture, by(0), { judges: "drag" })))).toEqual({ read: 30 });
    expect(laid.layouts).toBe(0);
    expect(costOf(() => h.commitCurrent())).toEqual({ docEquals: 1 });
  });
});

describe("a step", () => {
  it("compares and checks the document once, goes over the pixels of all, and converts nothing more", () => {
    h.applyLayers(moved(h.layers, "t3"));
    read();
    expect(costOf(() => h.commitCurrent())).toEqual({ docEquals: 1, validateDoc: 1, keys: 1 + 3 });
    expect(costOf(() => h.commitCurrent())).toEqual({ docEquals: 1 });
  });

  it("back and on converts nothing", () => {
    h.record({ ...h.state, freeAngle: 6 });
    read();
    expect(costOf(() => h.undo())).toEqual({});
    expect(costOf(() => h.redo())).toEqual({});
  });

  it("of a turn reads what is attached to the photo once, and back and on nothing", () => {
    const turn = () => h.recordGeometry(turnGeometry(photoOf(h.live.doc).geometry, 1));
    expect(costOf(turn)).toEqual({ read: ANCHORED, docEquals: 1, validateDoc: 1, keys: 1 + 3 });
    expect(costOf(() => h.undo())).toEqual({});
    expect(costOf(() => h.redo())).toEqual({});
  });
});

describe("what is made to every step", () => {
  // Ten steps, each with one layer moved.
  beforeEach(() => {
    for (let i = 0; i < 10; i += 1) h.commitLayers(moved(h.layers, `t${i}`));
    read();
  });

  it("is, where nothing attached depends on it, no conversion", () => {
    expect(costOf(() => h.mapHistory((state) => ({ ...state, crop: { ...state.crop, h: 0.6 } })))).toEqual({ keys: 1 + 12 });
  });

  it("of a photo of another shape, reads the layers there are, and none of the steps'", () => {
    expect(costOf(() => h.setPhoto({ s1: { w: 1620, h: 1078 } }))).toEqual({ docFromLegacy: 2, canvas: 1, lut: 1, read: 45 });
  });

  it("of a rendition of another shape, makes each layer another once, whatever steps it is in", () => {
    const [from, to] = [{ width: 2200, height: 1464 }, { width: 2200, height: 1238 }];
    const attached = () => new Set(h.steps.flatMap(({ doc }) => photoOf(doc).children));
    expect(attached().size).toBe(45 + 10);
    const carry = (state) => carryCrop(state, from, to, true);
    const cost = costOf(() => {
      h.mapHistory(carry, carriedNodes(from, to, true));
      h.apply(carry(h.state));
      h.setPhoto({ s1: { w: 6048, h: 3403 } });
    });
    expect(cost).toEqual({ docFromLegacy: 2, canvas: 1, lut: 1, read: 45, keys: 1 + 12 });
    expect(attached().size).toBe(45 + 10);
  });

  it("of one of the same shape, is nothing", () => {
    expect(costOf(() => h.setPhoto({ s1: { w: 3024, h: 2012 } }))).toEqual({ docFromLegacy: 1 });
  });
});

// What a gesture costs on a frame, in layouts and in the widths of text measured for them
// (docs/edit-document.md, D4 plan 5.9): a template of four elements, twenty-five texts of
// the user's own on the artboard, five on the photo. The widths a layout measures are its
// elements' and one for each text of the user's.
describe("a gesture on a frame", () => {
  const OWN = 25;
  let f;
  const readFrame = () => [f.layers, f.state, f.layoutOf(f.live.doc)];
  beforeEach(() => {
    let view = { zoom: 1 };
    const env = { ...envOf(EXIF["Canon R5"]), version: 1, measure: (...args) => { laid.measures += 1; return measure(...args); } };
    f = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => env });
    f.setPhoto({ s1: { w: 6048, h: 4024 } });
    f.setBaseline(BASE_STATE);
    f.record({ ...BASE_STATE, freeAngle: 5, crop: { cx: 0.5, cy: 0.5, w: 0.7, h: 0.7 } });
    f.applyTemplate(componentFromBuiltin({ id: "bar-full" }));
    f.commitLayers([
      ...f.layers,
      ...times(5, (i) => createDefaultLayer({ id: `t${i}`, text: `t${i}`, x: 0.2, y: 0.2 + i / 10 })),
      ...times(OWN, (i) => createDefaultLayer({ id: `own${i}`, text: `own ${i}`, x: 0.2 + i / 40, y: 0.9 })),
    ], { onBoard: times(OWN, (i) => `own${i}`) });
    readFrame();
    begun = startGesture(f.live.doc, f.layers.map(({ id }) => id), f.contextOf(f.live.doc));
  });
  function costOn(write) {
    Object.assign(laid, { layouts: 0, measures: 0 });
    write();
    readFrame();
    return { ...laid };
  }
  // From how they were at the press, which is no part of the cost.
  let begun;
  const dragged = (ids, dx = 0.01) => f.applyDoc((now) => transformed(now, begun, Object.fromEntries(ids.map((id) => [id, { dx, dy: 0 }])), { judges: "drag" }));
  const movedTo = (...ids) => f.layers.map((layer) => (ids.includes(layer.id) ? { ...layer, x: layer.x + 0.01 } : layer));

  it("has what it is said to have", () => {
    expect(f.layers.filter(({ id }) => id.startsWith("frame/")).map(({ id }) => id)).toEqual(["frame/model", "frame/lens", "frame/logo", "frame/exif"]);
    expect(placedOf(f.live.doc)).toHaveLength(OWN);
    expect(photoOf(f.live.doc).children).toHaveLength(5);
  });

  // [layouts, at most the widths measured, but the user's own], the fewest and the most layouts.
  it.each([
    ["a margin's slider", () => f.apply({ ...f.state, canvas: { ...f.state.canvas, pad: { ...f.state.canvas.pad, bottom: 0.2 } } }), [1, 1], 10],
    ["a drag of the photo's text", () => f.applyLayers(movedTo("t3")), [0, 0], 2 - OWN],
    ["a drag of an element", () => f.applyLayers(movedTo("frame/model")), [1, 1], 11],
    ["a drag of the user's own", () => f.applyLayers(movedTo("own3")), [0, 1], 12],
    ["a drag of the crop", () => f.apply({ ...f.state, crop: { ...f.state.crop, w: 0.6 } }), [1, 1], 10],
    ["a LUT's slider", () => f.apply({ ...f.state, lut: { id: "a", name: "A", strength: 0.4 } }), [0, 0], -OWN],
    ["a drag of all of the user's own, as nodes", () => dragged(times(OWN, (i) => `own${i}`)), [1, 1], 10],
    ["a drag of the photo's text, as a node", () => dragged(["t3"]), [0, 0], 1 - OWN],
    ["a turn", () => f.recordGeometry(turnGeometry(photoOf(f.live.doc).geometry, 1)), [1, 1], 10],
    ["another template", () => f.applyTemplate(componentFromBuiltin({ id: "bar-id" })), [1, 1], 10],
    ["a read again", () => {}, [0, 0], -OWN],
  ])("%s lays out as often as it is said to, and measures no more", (_what, write, [fewest, most], measures) => {
    const { layouts, measures: measured } = costOn(write);
    expect(layouts).toBeGreaterThanOrEqual(fewest);
    expect(layouts).toBeLessThanOrEqual(most);
    expect(measured).toBeLessThanOrEqual(measures + OWN);
  });

  // Those on the photo and those beside it at once: the photo's are read once each, the
  // artboard's with the layout.
  it("a drag of all thirty texts converts none to be written, and lays out once a move", () => {
    const thirty = f.layers.map(({ id }) => id).filter((id) => !id.startsWith("frame/"));
    expect(thirty).toHaveLength(30);
    for (let i = 1; i < 4; i += 1) {
      for (const key of Object.keys(calls)) delete calls[key];
      expect(costOn(() => dragged(thirty, i / 100)).layouts).toBe(1);
      expect(calls).toEqual({ read: 5 });
    }
  });
});
