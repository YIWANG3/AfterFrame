// The history by itself: the photo it is of, its beginning and its end, what it shares
// and what it keeps, where a run of layer edits ends, and whose the crop tool's zoom is.
// (Any order of edits: editHistory.sequences.test.js.)

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_FEATHER, createGroup, deepFreeze, docEquals, validateDoc, valueEquals } from "../../../../shared/editDocument.mjs";
import { d4FromLegacy, d4ToLegacy, geometryFromLegacy, legacyFromGeometry, mirrorGeometry, turnGeometry } from "../../../../shared/editGeometry.mjs";
import { patchPhotoStyle } from "../photoStyle";
import { carriedNodes, carryCrop, turnEdit } from "../state/cropGestures";
import { resolveTokens } from "../render/frameRender";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import { rotateArtboard, setExportScale } from "./artboardCommands";
import { layOutColoured } from "./boardLayout";
import { lutOf, setBackground, setCrop, setFill, setLut, setMargins, setPhotoStyle, setRatio } from "./canvasCommands";
import { addAttached, boardOf, featherOf, patchPhoto, photoOf, removeNode, setGeometry, setNodeFields, setOcclusion } from "./commands";
import { componentFromBuiltin } from "./components";
import { componentOf, detachElement, frameOf, patchOverride, placedOf, restoreAll, restoreElement, setOverride, unitOf, withCameraPad } from "./frameCommands";
import { resolveArtboard } from "./layout";
import { createEditHistory, sameView } from "./editHistory";
import { legacyFromDoc } from "./legacy";
import { blankDoc } from "./photoDoc";
import { takeSource } from "./photoSources";
import { setSliceAspect, setSliceCount, setSliceRegion } from "./slices";
import { convertNode, placeOnBoard, placeOnPhoto, putConverted } from "./sides";
import { gathered } from "./nodeTree";
import { startGesture, transformed } from "./transformNodes";
import { createTransition } from "./transition";
import { EXIF, envOf, stubbedDocument } from "./testing/todaysFrame";
import { BASE_STATE, cloneState, docFromLegacy } from "./testing/v1Edit";

const S1 = { w: 6048, h: 4024 };
const OTHER_SHAPE = { w: 1620, h: 1080 };
const ANGLED = { ...BASE_STATE, freeAngle: 7, crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 } };
const LUT = { id: "l", name: "L", strength: 0.4 };
const pixels = (what) => `data:image/png;base64,${what}`;

// Panels as the split tool opens a photo with them.
const BLANK_SLICES = { kind: "row", aspectKey: "3:4", auto: true, count: null, custom: { w: 3, h: 4 }, region: null };

const text = (id, patch) => createDefaultLayer({ id, text: id, x: 0.3, y: 0.4, glow: true, ...patch });
const sticker = (id, stickerPath) => createStickerLayer({ stickerPath, naturalWidth: 9, naturalHeight: 6, sourceLabel: "c" }, { id, x: 0.3, y: 0.4, scale: 0.2 });
const wash = (id) => createOverlayLayer({ id, sourceLabel: "w", edge: "left", coverage: 0.4 });
// Of the layers committed, the ids of those the user puts on the artboard (writeLayers'
// `onBoard`): the frame's, not the photo's.
const onBoard = (...ids) => ({ onBoard: ids });
const builtin = (id) => componentFromBuiltin({ id });
// What the blank documents are made with: none of it is known.
const NO_ENV = { measure: () => 0 };
const withLayer = (layers, id, patch) => layers.map((layer) => (layer.id === id ? { ...layer, ...patch } : layer));

let view;
let sets; // what the crop tool's zoom was set to
let h;
function create() {
  view = { zoom: 1 };
  sets = [];
  h = createEditHistory({
    get: () => view,
    set(next) {
      view = next;
      sets.push(next.zoom);
    },
  });
}
function open(s1 = S1, path = "/a.jpg") {
  h.setPhoto({ s1, source: { assetId: 1, path } });
  h.setBaseline(BASE_STATE);
  h.record(BASE_STATE);
}
beforeEach(() => {
  create();
  open();
});

const everyDoc = () => [h.live, ...h.steps, h.baseline].map(({ doc }) => doc);
const masksOf = ({ doc }) => photoOf(doc).masks;
const softness = ({ doc }) => featherOf(doc);
const childrenOf = ({ doc }) => photoOf(doc).children;
const geometryOf = ({ doc }) => photoOf(doc).geometry;
const nodeOf = (doc, id) => photoOf(doc).children.find((node) => node.id === id);
// The photo's and the canvas's commands as the history takes them, `make(doc, { head })`.
const withGeometry = (patch, how) => (doc, { head }) => setCrop(doc, { ...photoOf(doc).geometry, ...patch }, { head, ...how });
const withLut = (lut) => (doc, { head }) => setLut(doc, lut, head);
const withMargins = (pad) => (doc, { head }) => setMargins(doc, { ...boardOf(doc).size.pad, ...pad }, head);
// What another rendition of the photo leaves alone.
const said = () => [
  h.index, ...[h.live, ...h.steps, h.baseline].map(({ doc }) => ({ ...boardOf(doc), name: null })), ...h.steps.map(({ cropView }) => cropView),
];
// What carries what is on the photo to a rendition of another shape (useCarriedCrop).
function carryTo(s1, from = S1) {
  const [was, is] = [from, s1].map(({ w, h: height }) => ({ width: w / 4, height: height / 4 }));
  const carry = (state) => carryCrop(state, was, is, true);
  const live = carry(h.state);
  h.mapHistory(carry, carriedNodes(was, is, true));
  h.apply(live, { stash: false, carried: true });
}
// The same, of geometries.
function carryGeometryTo(s1, from = S1) {
  const [was, is] = [from, s1].map(({ w, h: height }) => ({ width: w / 4, height: height / 4 }));
  const mapGeometry = (geometry) => {
    const { normalizedCrop: _box, ...turns } = legacyFromGeometry(geometry);
    return geometryFromLegacy(carryCrop({ ...turns, crop: geometry.crop }, was, is, true));
  };
  const live = mapGeometry(geometryOf(h.live));
  h.mapHistory({ mapGeometry, mapNode: carriedNodes(was, is, true) });
  h.apply((doc, { head }) => setCrop(doc, live, { head, carried: true }), { stash: false, carried: true });
}

describe("the beginning", () => {
  it("is a photo nothing was done to", () => {
    expect(h.state).toEqual(BASE_STATE);
    expect(h.layers).toEqual([]);
    for (const doc of everyDoc()) {
      expect(doc).toEqual(docFromLegacy({ editorState: BASE_STATE, layers: [] }, { s1: S1, source: { assetId: 1, path: "/a.jpg" }, blobs: h.blobs, env: NO_ENV }));
    }
    expect(h.steps).toHaveLength(1);
    expect(h.index).toBe(0);
  });

  it("where nothing is laid out (an env of null) is as where nobody says what it is", () => {
    const nothing = createEditHistory({ get: () => view, set: () => {} }, { env: () => null });
    nothing.setPhoto({ s1: S1, source: { assetId: 1, path: "/a.jpg" } });
    nothing.record(BASE_STATE);
    for (const edits of [h, nothing]) {
      edits.applyTemplate(builtin("bar-id"), { exif: EXIF["Canon R5"] });
      edits.commitLayers([...edits.layers, text("own", { align: "left" })], onBoard("own"));
    }
    expect(h.layers.map(({ id }) => id)).toContain("own");
    expect(nothing.live.doc).toEqual(h.live.doc);
    expect(nothing.layers).toEqual(h.layers);
    expect(nothing.layoutOf(nothing.live.doc)).toEqual(h.layoutOf(h.live.doc));
  });

  it("without a photo has no step and no baseline, and leaves the zoom alone", () => {
    create();
    expect([h.state, h.layers, h.steps, h.index, h.baseline, h.problems, sets]).toEqual([BASE_STATE, [], [], -1, null, [], []]);
    h.undo();
    h.redo();
    expect(h.index).toBe(-1);
  });

  it("can be of another rendition by the time there is something it was opened with", () => {
    create();
    const sourceOf = (doc) => Object.values(doc.sources).map(({ path }) => path);
    for (const [s1, path] of [[S1, "/a.jpg"], [{ w: 3024, h: 2012 }, "/b.jpg"], [OTHER_SHAPE, "/c.jpg"]]) {
      h.setPhoto({ s1, source: { assetId: 1, path } });
      h.mapHistory((state) => ({ ...state, aspectKey: "1:1" }));
      expect(sourceOf(h.live.doc)).toEqual([path]);
      expect([h.steps, h.baseline, h.state]).toEqual([[], null, BASE_STATE]);
    }
    open(S1, "/d.jpg");
    for (const doc of everyDoc()) expect(sourceOf(doc)).toEqual(["/d.jpg"]);
  });

  it("is after what was added while there was no photo yet", () => {
    create();
    const early = [text("early"), sticker("cat", pixels("cat")), wash("w")];
    h.applyLayers(early);
    open();
    expect(h.layers).toEqual(early);
    expect(h.steps).toHaveLength(1);
    expect(h.layersOf(h.steps[0])).toEqual(early);
    expect(validateDoc(h.live.doc)).toEqual([]);
    expect(boardOf(h.live.doc).name).toBe("a.jpg");
  });
});

describe("a photo that is opened with nothing done to it", () => {
  const photo = (s1, path = "/a.jpg") => ({ s1, source: { assetId: 1, path }, slices: BLANK_SLICES });

  it("is one step, which is what it was opened with and what Reset goes back to", () => {
    create();
    view = { zoom: 3 };
    h.seed(photo(S1));
    expect([h.index, h.steps.length, view.zoom, h.isEdited(h.live), h.isOnItsWay(h.live)]).toEqual([0, 1, 1, false, false]);
    for (const doc of [...everyDoc(), h.untouched.doc]) {
      expect(doc).toEqual(blankDoc(photo(S1)));
      expect(boardOf(doc).slices).toEqual(BLANK_SLICES);
    }
    h.undo();
    expect(h.index).toBe(0);
  });

  it("is as the state of today's tools opens it", () => {
    h.end();
    h.setPhoto(photo(OTHER_SHAPE));
    h.setBaseline(BASE_STATE);
    h.record(BASE_STATE, { zoom: 1 });
    const before = everyDoc();
    h.end();
    h.seed(photo(OTHER_SHAPE));
    expect(everyDoc()).toEqual(before);
    expect(h.stateOf(h.untouched)).toEqual(BASE_STATE);
  });

  it("has what was put on it before it came, and nothing else that was done", () => {
    create();
    const early = [text("early"), sticker("cat", pixels("cat"))];
    h.applyLayers(early);
    h.apply(withMargins({ top: 0.3 }));
    h.apply(withLut(LUT));
    h.seed(photo(S1));
    expect([h.layers, h.state]).toEqual([early, BASE_STATE]);
    expect([h.steps.length, h.isEdited(h.live)]).toEqual([1, true]);
    expect(h.baseline.doc).toEqual(blankDoc(photo(S1)));
  });

  it("is another photo's after one is left", () => {
    h.record(withLut(LUT));
    h.end();
    h.seed(photo(OTHER_SHAPE, "/b.jpg"));
    expect(everyDoc().map((doc) => Object.values(doc.sources)[0].path)).toEqual(["/b.jpg", "/b.jpg", "/b.jpg"]);
    expect(h.state).toEqual(BASE_STATE);
  });
});

// An agent's crop out past the photo: what the crop tool has not touched stays there, and
// every step is a sound document (the plan of RC1, P1-C2).
describe("a crop that may leave the photo", () => {
  const OUT = { cx: 0.25, cy: 0.65, w: 0.7, h: 0.9 };
  beforeEach(() => {
    h.command((doc) => patchPhoto(doc, { geometry: { ...photoOf(doc).geometry, crop: OUT, overflow: true } }));
    expect(h.problems).toEqual([]);
  });

  it("stays through what the other tools do, live and as steps, undone and done again", () => {
    const pad = { top: 0, right: 0, bottom: 0.2, left: 0 };
    h.apply({ ...h.state, lut: LUT });
    h.commitCurrent();
    h.record({ ...h.state, canvas: { ...h.state.canvas, pad } });
    h.commitLayers([text("a")]);
    h.command((doc) => setExportScale(doc, { mode: "long-edge", px: 800 }));
    h.undo();
    h.redo();
    // As the crop panel's buttons write them (useCropTool).
    const press = (turned) => h.recordGeometry(turnEdit({ geometry: geometryOf(h.live), zoom: 1 }, turned, { width: 2200, height: 1464 }, { width: 1440, height: 860 }).geometry);
    press(turnGeometry(geometryOf(h.live), 1));
    expect(geometryOf(h.live).crop).toEqual({ cx: expect.closeTo(1 - OUT.cy, 12), cy: OUT.cx, w: OUT.h, h: OUT.w });
    press(mirrorGeometry(geometryOf(h.live), "h"));
    expect(geometryOf(h.live).crop).toEqual({ cx: expect.closeTo(OUT.cy, 12), cy: OUT.cx, w: OUT.h, h: OUT.w });
    expect(h.steps).toHaveLength(8);
    for (const { doc } of h.steps.slice(1)) {
      expect(photoOf(doc).geometry.overflow).toBe(true);
      expect(validateDoc(doc)).toEqual([]);
    }
    expect(h.problems).toEqual([]);
  });

  it("is the user's once it is moved, and is what it was where the drag comes back", () => {
    const [before, from] = [cloneState(h.state), h.live.doc];
    h.apply({ ...before, crop: { cx: 0.4, cy: 0.55, w: 0.7, h: 0.9 } }, { from });
    expect(geometryOf(h.live).overflow).toBe(false);
    h.apply(before, { from, stash: false });
    h.commitCurrent();
    expect(docEquals(h.live.doc, from)).toBe(true);
    expect(h.steps).toHaveLength(2); // no step of its own
    h.record({ ...before, crop: { cx: 0.4, cy: 0.55, w: 0.7, h: 0.9 } });
    expect(geometryOf(h.live).overflow).toBe(false);
    h.undo();
    expect(geometryOf(h.live)).toMatchObject({ crop: OUT, overflow: true });
    expect(h.problems).toEqual([]);
  });

  it("is carried over to a rendition of another shape as it is", () => {
    const sizes = [{ width: 1100, height: 732 }, { width: 1100, height: 825 }, true];
    h.setPhoto({ s1: { w: 4400, h: 3300 }, source: { assetId: 1, path: "/b.jpg" } });
    h.mapHistory((state) => carryCrop(state, ...sizes), carriedNodes(...sizes));
    h.apply(carryCrop(h.state, ...sizes), { carried: true });
    expect(geometryOf(h.live).overflow).toBe(true);
    for (const doc of everyDoc()) expect(validateDoc(doc)).toEqual([]);
  });
});

describe("another rendition of the photo", () => {
  it("of the same shape is only another source", () => {
    h.commitLayers([text("a")]);
    h.undo();
    const before = [h.layers, h.state, h.steps.map(({ doc }) => boardOf(doc)), boardOf(h.live.doc), boardOf(h.baseline.doc)];
    h.setPhoto({ s1: { w: 3024, h: 2012 }, source: { assetId: 1, path: "/b.jpg" } });
    const after = [h.layers, h.state, h.steps.map(({ doc }) => boardOf(doc)), boardOf(h.live.doc), boardOf(h.baseline.doc)];
    expect(after.flat().every((part, i) => part === before.flat()[i])).toBe(true);
    for (const doc of everyDoc()) expect(Object.values(doc.sources).map(({ path }) => path)).toEqual(["/b.jpg"]);
    // What is made later, too.
    h.redo();
    h.setBaseline(ANGLED);
    for (const doc of everyDoc()) expect(Object.values(doc.sources).map(({ path }) => path)).toEqual(["/b.jpg"]);
    expect(h.steps).toHaveLength(2);
  });

  describe("of another shape", () => {
    beforeEach(() => {
      h.setBaseline({ ...ANGLED, aspectKey: "1:1" });
      h.record({ ...ANGLED, lut: LUT }, { zoom: 3 });
      h.commitLayers([text("a"), wash("w"), sticker("s", "/s.png"), sticker("ink", pixels("ink")), text("f")], onBoard("f"));
      h.commitLayers(withLayer(h.layers, "a", { x: 0.6 }));
      h.record({ ...h.state, lut: { ...LUT, strength: 0.8 } });
      h.undo();
    });

    it("is only another source too, and the tools read the documents on it", () => {
      const before = [h.live, ...h.steps, h.baseline].map(({ doc }) => photoOf(doc));
      h.setPhoto({ s1: OTHER_SHAPE, source: { assetId: 1, path: "/b.jpg" } });
      expect(everyDoc().map(photoOf).every((photo, i) => photo === before[i])).toBe(true);
      for (const doc of everyDoc()) {
        expect(validateDoc(doc)).toEqual([]);
        expect(Object.values(doc.sources).map(({ path, s1Aspect }) => [path, s1Aspect])).toEqual([["/b.jpg", 1.5]]);
      }
      expect(h.layers[0].x).not.toBe(0.6);
      const { layers, state } = legacyFromDoc(h.live.doc, { s1: OTHER_SHAPE, blobs: h.blobs, layout: h.layoutOf(h.live.doc) });
      expect(state).toEqual(h.state);
      layers.forEach((layer, i) => {
        if (layer.type === "overlay") return; // it has no place of its own
        expect(layer.x).toBeCloseTo(h.layers[i].x, 9);
        expect(layer.y).toBeCloseTo(h.layers[i].y, 9);
      });
    });

    it("is no step, and the way back and on is there", () => {
      h.setPhoto({ s1: OTHER_SHAPE });
      h.commitCurrent();
      expect([h.index, h.steps.length]).toEqual([3, 5]);
      h.redo();
      expect(h.state.lut.strength).toBe(0.8);
      h.undo();
      h.undo();
      expect(h.live.doc).toBe(h.steps[2].doc);
    });

    it("leaves the steps sharing what they share", () => {
      h.setPhoto({ s1: OTHER_SHAPE });
      const docs = h.steps.map(({ doc }) => doc);
      for (const id of ["w", "s", "ink"]) expect(nodeOf(docs[2], id)).toBe(nodeOf(docs[3], id));
      expect(nodeOf(docs[2], "a")).not.toBe(nodeOf(docs[3], "a"));
      expect(photoOf(docs[3]).children).toBe(photoOf(docs[4]).children);
      expect(photoOf(docs[1]).geometry).toBe(photoOf(docs[4]).geometry);
      expect(h.layersOf(h.steps[3])).toBe(h.layersOf(h.steps[4]));
      expect(h.blobs.size()).toBe(1);
    });

    it("is another edit to who goes by the object, which reads its own", () => {
      const was = h.live;
      const [layers, state] = [h.layers, h.state];
      h.setPhoto({ s1: OTHER_SHAPE });
      expect(h.live).not.toBe(was);
      expect(was.transition.layers(was.doc)).toBe(layers);
      expect(was.transition.state(was.doc)).toBe(state);
      expect(h.live.transition.layers(h.live.doc)).toBe(h.layers);
    });

    it("there and back moves no number", () => {
      const before = said();
      const { layers } = h;
      for (let i = 1; i <= 20; i += 1) {
        h.setPhoto({ s1: i % 2 ? OTHER_SHAPE : S1 });
        expect(said()).toEqual(before);
      }
      const places = (of) => of.map(({ x, y }) => [x, y].map((value) => Number(value?.toFixed(12))));
      expect(places(h.layers)).toEqual(places(layers));
    });

    it("keeps an edit that is no step yet", () => {
      h.applyLayers(withLayer(h.layers, "a", { x: 0.7 }));
      const moved = nodeOf(h.live.doc, "a");
      h.setPhoto({ s1: OTHER_SHAPE });
      expect(nodeOf(h.live.doc, "a")).toBe(moved);
      expect([h.index, h.steps.length]).toEqual([3, 5]);
      h.commitCurrent();
      expect([h.index, h.steps.length]).toEqual([4, 5]);
      h.undo();
      expect(nodeOf(h.live.doc, "a")).toBe(nodeOf(h.steps[3].doc, "a"));
    });

    it("goes on with a run of layer edits that is going on", () => {
      for (const x of [0.71, 0.72]) h.commitLayersCoalesced(withLayer(h.layers, "a", { x }), "a:x");
      h.setPhoto({ s1: OTHER_SHAPE });
      expect(h.index).toBe(3);
      h.flushLayerCommit();
      expect(h.index).toBe(4);
      h.undo();
      expect(h.live.doc).toBe(h.steps[3].doc);
    });

    it("keeps the softness of every step, with the mask it is of", () => {
      h.setFeather(0.3);
      h.commitLayers(withLayer(h.layers, "a", { zPosition: 0.4 }));
      h.setFeather(0.2);
      h.commitLayers([]);
      h.setFeather(DEFAULT_FEATHER); // no step yet
      const before = h.steps.map(masksOf);
      expect(h.steps.map(softness)).toEqual([...Array(4).fill(DEFAULT_FEATHER), 0.3, 0.3, 0.2, 0.2]);
      for (const s1 of [OTHER_SHAPE, { w: 900, h: 900 }, S1]) {
        h.setPhoto({ s1 });
        expect(h.steps.map(masksOf).every((masks, i) => masks === before[i])).toBe(true);
        expect([masksOf(h.live), masksOf(h.baseline)]).toEqual([[], []]);
        for (const doc of everyDoc()) expect(validateDoc(doc)).toEqual([]);
        expect(h.index).toBe(7);
      }
      h.flushLayerCommit();
      expect(h.index).toBe(8);
      for (const feather of [0.2, 0.2, 0.3, 0.3, DEFAULT_FEATHER]) {
        h.undo();
        expect(h.feather).toBe(feather);
      }
      expect(h.layers).toHaveLength(5);
    });

    it("comes to the same before and after its crop is carried over", () => {
      const result = (...writes) => {
        create();
        open();
        h.record(ANGLED);
        h.commitLayers([text("a"), wash("w")]);
        h.setFeather(0.3);
        for (const write of writes) write();
        return [said(), h.layers];
      };
      const toOther = () => h.setPhoto({ s1: { w: 6000, h: 3376 } });
      const carried = () => carryTo({ w: 6000, h: 3376 });
      expect(result(carried, toOther)).toEqual(result(toOther, carried));
    });
  });

  describe("of another shape, carried over to it", () => {
    const SHAPES = [
      [{ w: 6000, h: 3376 }, { w: 6000, h: 4000 }], [{ w: 3376, h: 6000 }, { w: 4000, h: 6000 }], [{ w: 4000, h: 4000 }, { w: 6000, h: 4000 }],
    ];
    const cases = SHAPES.flatMap(([from, to]) => [0, 1].flatMap((quarterTurns) => [0, 8].map((freeAngle) => [from, to, quarterTurns, freeAngle])));

    it.each(cases)("%j to %j, turned %i, at %i°: what is on it is on the same of the picture, as large", (from, to, quarterTurns, freeAngle) => {
      create();
      open(from);
      h.record({ ...h.state, quarterTurns, freeAngle, crop: ANGLED.crop });
      h.commitLayers([text("a")]);
      h.commitLayers([...h.layers, text("b")]);
      const was = nodeOf(h.live.doc, "a");
      carryTo(to, from);
      h.setPhoto({ s1: to });
      const now = nodeOf(h.live.doc, "a");
      const k = Math.min(to.w / from.w, to.h / from.h);
      expect((now.anchor.u - 0.5) * to.w).toBeCloseTo((was.anchor.u - 0.5) * from.w * k, 6);
      expect((now.anchor.v - 0.5) * to.h).toBeCloseTo((was.anchor.v - 0.5) * from.h * k, 6);
      expect(now.fontSize * to.w).toBeCloseTo(was.fontSize * from.w * k, 6);
      // The steps go on sharing it, and it is none.
      expect(nodeOf(h.steps[2].doc, "a")).toBe(now);
      h.commitCurrent();
      expect(h.steps).toHaveLength(4);
    });
  });
});

describe("what the photo was opened with", () => {
  it("is the state alone, whatever there is", () => {
    h.record({ ...ANGLED, lut: LUT, quarterTurns: 1 });
    h.commitLayers([text("a"), sticker("ink", pixels("ink"))]);
    const base = { ...BASE_STATE, quarterTurns: 3, flipX: true, aspectKey: "custom", customAspect: { w: 1, h: 2.35 } };
    h.setBaseline(base);
    expect(h.stateOf(h.baseline)).toEqual(base);
    expect(h.layersOf(h.baseline)).toEqual([]);
    expect([h.index, h.steps.length]).toEqual([2, 3]);
  });
});

describe("a run of layer edits", () => {
  beforeEach(() => {
    h.commitLayers([text("a")]);
    for (const x of [0.5, 0.6]) h.commitLayersCoalesced(withLayer(h.layers, "a", { x }), "a:x");
  });

  it("is a step of its own once another one begins", () => {
    h.commitLayersCoalesced(withLayer(h.layers, "a", { y: 0.9 }), "a:y");
    expect(h.index).toBe(2);
    h.flushLayerCommit();
    expect(h.index).toBe(3);
    h.undo();
    expect([h.layers[0].x, h.layers[0].y]).toEqual([0.6, 0.4]);
    h.undo();
    expect(h.layers[0].x).toBe(0.3);
  });

  it("goes on waiting when something is made to every step", () => {
    h.mapHistory((state) => ({ ...state, aspectKey: "1:1" }));
    expect(h.index).toBe(1);
    h.flushLayerCommit();
    expect(h.index).toBe(2);
    expect(h.layersOf(h.steps[2])[0].x).toBe(0.6);
  });
});

// The inspector's writes of a node its eye hides (U2): commands, which a run of one
// signature makes one step of, as of the layers.
describe("a run of commands", () => {
  const sized = (fontSize) => (doc) => setNodeFields(doc, "a", { fontSize });
  const sizeOf = () => nodeOf(h.live.doc, "a").fontSize;
  beforeEach(() => {
    h.commitLayers([text("a")]);
  });

  it("of one signature is one step", () => {
    const was = sizeOf();
    for (const size of [70, 80, 90]) h.commandCoalesced("a:fontSize", sized(size));
    expect([h.index, sizeOf()]).toEqual([1, 90]);
    h.flushLayerCommit();
    expect(h.index).toBe(2);
    h.undo();
    expect(sizeOf()).toBe(was);
  });

  it("of another signature is another step", () => {
    h.commandCoalesced("a:fontSize", sized(80));
    h.commandCoalesced("a:fillColor", (doc) => setNodeFields(doc, "a", { fillColor: "#ff0000" }));
    expect(h.index).toBe(2);
    h.flushLayerCommit();
    expect(h.index).toBe(3);
    h.undo();
    expect([sizeOf(), nodeOf(h.live.doc, "a").fillColor]).toEqual([80, text("a").fillColor]);
  });

  it("ends at a command, an undo, or a run of layer edits", () => {
    h.commandCoalesced("a:fontSize", sized(80));
    h.command(sized(90));
    expect(h.index).toBe(3);
    h.commandCoalesced("a:fontSize", sized(70));
    h.commitLayersCoalesced(withLayer(h.layers, "a", { x: 0.6 }), "a:x");
    expect(h.index).toBe(4);
    h.undo();
    expect(sizeOf()).toBe(70);
  });

  it("is given the document of the current step, which the run began from", () => {
    const heads = [];
    for (const size of [70, 80]) h.commandCoalesced("a:fontSize", (doc, head) => { heads.push(head); return sized(size)(doc); });
    expect(heads).toEqual([h.steps[1].doc, h.steps[1].doc]);
  });

  it("that changes nothing is no step", () => {
    h.commandCoalesced("a:fontSize", (doc) => doc);
    h.flushLayerCommit();
    expect([h.index, h.steps.length]).toEqual([1, 2]);
  });
});

// What a drag shows on its way (the split tool's region): live, and a step once it is let
// go of, which one undo takes back.
describe("a command shown live", () => {
  const sized = (fontSize) => (doc) => setNodeFields(doc, "a", { fontSize });
  const sizeOf = () => nodeOf(h.live.doc, "a").fontSize;
  beforeEach(() => {
    h.commitLayers([text("a")]);
  });

  it("is no step until it is committed, and then one", () => {
    const was = sizeOf();
    const made = [];
    for (const size of [70, 80, 90]) h.applyDoc((doc) => { made.push(doc); return sized(size)(doc); });
    expect([h.index, h.steps.length, sizeOf()]).toEqual([1, 2, 90]);
    // Each is given what is live, the one before it.
    expect(made[0]).toBe(h.steps[1].doc);
    expect(nodeOf(made[2], "a").fontSize).toBe(80);
    h.commitCurrent();
    expect([h.index, h.steps.length]).toEqual([2, 3]);
    expect(h.steps[2].doc).toBe(h.live.doc);
    h.undo();
    expect(sizeOf()).toBe(was);
    h.redo();
    expect(sizeOf()).toBe(90);
  });

  it("back where it began is no step", () => {
    const was = sizeOf();
    h.applyDoc(sized(80));
    h.applyDoc(sized(was));
    h.commitCurrent();
    expect([h.index, h.steps.length]).toEqual([1, 2]);
  });
});

// Each of U2's commands is a step, which Undo takes back, and Edited goes by (16.8).
describe("U2's commands", () => {
  beforeAll(() => vi.stubGlobal("document", stubbedDocument()));
  afterAll(() => vi.unstubAllGlobals());
  const ENV = { ...envOf(EXIF["Canon R5"]), version: 1 };
  const layoutOf = (doc) => resolveArtboard(doc, ENV);
  beforeEach(() => {
    h = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => ENV });
    open();
    h.commitLayers([text("a")]);
  });
  const framed = () => {
    h.applyTemplate(builtin("bar-full"), { exif: EXIF["Canon R5"] });
    h.command((doc) => patchOverride(setOverride(doc, "model", { fontSize: 90 }), "model", { locked: true }));
  };

  it.each([
    ["restoreElement", framed, (doc) => restoreElement(doc, "model")],
    ["restoreAll", framed, restoreAll],
    ["detachElement", framed, (doc) => detachElement(doc, "lens", { env: ENV, seen: layOutColoured(doc, ENV), id: "mine" })],
    ["rotateArtboard", () => {}, (doc) => rotateArtboard(doc, layoutOf(doc))],
    ["setExportScale", () => {}, (doc) => setExportScale(doc, { mode: "long-edge", px: 2048 })],
    ["setOcclusion", () => {}, (doc) => setOcclusion(doc, "a", 0.4)],
  ])("%s is one step, which Undo takes back", (_name, before, make) => {
    before();
    const [at, doc] = [h.index, h.live.doc];
    h.command(make);
    expect(h.index).toBe(at + 1);
    expect(docEquals(h.live.doc, doc)).toBe(false);
    expect(h.isEdited(h.live)).toBe(true);
    expect(h.problems).toEqual([]);
    const made = h.live.doc;
    h.undo();
    expect(h.live.doc).toBe(doc);
    h.redo();
    expect([h.index, h.live.doc]).toEqual([at + 1, made]);
  });

  it("there and back is not Edited: turned twice, the size back to the photo's own, in front again", () => {
    h.command((doc) => rotateArtboard(doc, layoutOf(doc)));
    h.command((doc) => rotateArtboard(doc, layoutOf(doc)));
    h.command((doc) => setExportScale(doc, { mode: "long-edge", px: 2048 }));
    h.command((doc) => setExportScale(doc, { mode: "native" }));
    h.command((doc) => setOcclusion(doc, "a", 0.4));
    h.command((doc) => setOcclusion(doc, "a", 1));
    expect(docEquals(h.live.doc, h.steps[1].doc)).toBe(true);
  });

  it("restored is no more Edited than a template put on", () => {
    h.applyTemplate(builtin("bar-full"), { exif: EXIF["Canon R5"] });
    const put = h.live.doc;
    h.command((doc) => setOverride(doc, "model", { fontSize: 90 }));
    h.command(restoreAll);
    expect(docEquals(h.live.doc, put)).toBe(true);
  });
});

describe("a run of layer edits that is waiting", () => {
  it.each([
    ["the state", () => h.apply({ ...h.state, lut: LUT })],
    ["a layer", () => h.applyLayers(withLayer(h.layers, "a", { y: 0.9 }))],
  ])("goes on waiting while %s is changed and is no step yet", (_what, change) => {
    h.commitLayers([text("a")]);
    h.commitLayersCoalesced(withLayer(h.layers, "a", { x: 0.6 }), "a");
    change();
    expect([h.index, h.steps.length]).toEqual([1, 2]);
    h.flushLayerCommit();
    expect([h.index, h.steps.length]).toEqual([2, 3]);
    expect(h.steps[2].doc).toBe(h.live.doc);
  });

  // 9.2 #16: one undo takes the command back, and leaves what was typed.
  it.each([
    ["a template put on", false, () => h.applyTemplate(builtin("camera-screen"), { exif: EXIF["Canon R5"] })],
    ["another camera", true, () => h.setMockup({ id: "sony-a7-iv" }, { exif: EXIF["Canon R5"] })],
    ["the template taken away", true, () => h.removeFrame()],
  ])("is a step of its own before %s", (_what, isFramed, command) => {
    h.commitLayers([text("a")]);
    if (isFramed) h.applyTemplate(builtin("camera-screen"), { exif: EXIF["Canon R5"] });
    const frame = frameOf(h.live.doc);
    h.commitLayersCoalesced(withLayer(h.layers, "a", { text: "ab" }), "a:text");
    command();
    h.undo();
    expect(frameOf(h.live.doc)).toBe(frame);
    expect(h.layers.find(({ id }) => id === "a").text).toBe("ab");
  });
});

// The arrow keys (EditorOverlay's nudge): a key held down repeats, and is one step.
describe("what the arrow keys move", () => {
  const nudge = (ids, by) => h.nudge(ids, (doc) => ids.reduce((out, id) => {
    const { u, v } = nodeOf(out, id).anchor;
    return setNodeFields(out, id, { anchor: { u: u + by, v } });
  }, doc));
  beforeEach(() => h.commitLayers([text("a"), text("b")]));

  it("held down, is one step however many times it repeats; one undo takes it all back", () => {
    for (let i = 0; i < 12; i += 1) nudge(["a"], 0.01);
    expect(h.index).toBe(1);
    h.endNudge();
    expect([h.index, h.steps.length]).toEqual([2, 3]);
    expect(h.layers[0].x).toBeCloseTo(0.42, 12);
    h.undo();
    expect(h.layers[0].x).toBe(0.3);
  });

  it("pressed again, is a step of its own; and so is a move of others", () => {
    nudge(["a"], 0.01);
    h.endNudge();
    nudge(["a"], 0.01);
    h.endNudge();
    nudge(["a", "b"], 0.01);
    nudge(["b"], 0.01);
    h.endNudge();
    expect(h.index).toBe(5);
    h.undo();
    expect(h.layers.map(({ x }) => x)).toEqual([expect.closeTo(0.33, 12), expect.closeTo(0.31, 12)]);
  });

  it("ends with what is done next, and its key let go of then ends nothing of that", () => {
    nudge(["a"], 0.01);
    h.commitLayersCoalesced(withLayer(h.layers, "a", { text: "ab" }), "a:text");
    expect(h.index).toBe(2);
    h.endNudge();
    expect(h.index).toBe(2);
    h.flushLayerCommit();
    expect(h.index).toBe(3);
    h.undo();
    expect([h.layers[0].x, h.layers[0].text]).toEqual([expect.closeTo(0.31, 12), "a"]);
  });

  it("let go of with nothing moved is no step", () => {
    h.endNudge();
    expect([h.index, h.steps.length]).toEqual([1, 2]);
  });
});

// The arrow keys in the list of LUTs (useLutTool's browseTo): only the one they stop on is a step.
describe("the LUTs the arrow keys pass", () => {
  const pass = (...ids) => ids.forEach((id) => h.browse({ ...h.state, lut: { id, name: id, strength: 1 } }));
  const lutOn = () => h.state.lut?.id ?? null;
  const [frame, moved] = [builtin("bar-id"), (doc) => setNodeFields(doc, "a", { opacity: 0.5 })];
  beforeEach(() => h.commitLayers([text("a")]));

  it("are one step however many, once it is said that they have stopped; one undo takes it back", () => {
    pass("x", "y", "z");
    expect([h.index, h.steps.length, lutOn(), h.isOnItsWay(h.live)]).toEqual([1, 2, "z", true]);
    h.endBrowse();
    h.endBrowse();
    expect([h.index, h.steps.length]).toEqual([2, 3]);
    h.undo();
    expect(lutOn()).toBe(null);
  });

  it("back at the one they began on are no step", () => {
    pass("x");
    h.endBrowse();
    pass("y", "x");
    h.endBrowse();
    expect([h.index, h.steps.length]).toEqual([2, 3]);
  });

  // Each: what is done, what is seen of it, and what is then let go of.
  it.each([
    ["a command", () => h.command(moved), () => h.layers[0].opacity === 0.5],
    ["a template", () => h.applyTemplate(frame), () => !!frameOf(h.live.doc)],
    ["a commit", () => h.record({ ...h.state, quarterTurns: 1 }), () => h.state.quarterTurns === 1],
    ["a turn", () => h.recordGeometry(turnGeometry(geometryOf(h.live), 1)), () => h.state.quarterTurns === 1],
    ["layers put in", () => h.commitLayers([...h.layers, text("b")]), () => h.layers.length === 2],
    ["typing in a panel", () => h.commitLayersCoalesced(withLayer(h.layers, "a", { text: "ab" }), "a:text"), () => h.layers[0].text === "ab"],
    ["a key that moves a layer", () => h.nudge(["a"], moved), () => h.layers[0].opacity === 0.5],
    ["the softness", () => h.setFeather(0.3), () => h.feather === 0.3],
    ["a layer dragged", () => { h.applyDoc(moved); h.applyDoc(moved); }, () => h.layers[0].opacity === 0.5],
    ["layers changed live", () => h.applyLayers(withLayer(h.layers, "a", { x: 0.9 })), () => h.layers[0].x === 0.9],
    ["the crop dragged", () => { h.apply(ANGLED); h.apply({ ...ANGLED, freeAngle: 8 }, { stash: false }); }, () => h.state.freeAngle === 8],
  ])("become a step before %s, which is another, and is taken back alone", (_what, act, isDone) => {
    pass("x", "y");
    act();
    h.commitCurrent();
    expect([h.index, h.steps.length, isDone()]).toEqual([3, 4, true]);
    h.undo();
    expect([lutOn(), isDone()]).toEqual(["y", false]);
    h.undo();
    expect([lutOn(), h.layers.map(({ id }) => id)]).toEqual([null, ["a"]]);
  });

  it("become a step before a slider of the camera's is dragged", () => {
    h.applyTemplate(builtin("camera-screen"), { exif: EXIF["Canon R5"] });
    const { index } = h;
    const radius = () => frameOf(h.live.doc).params.mockup.radius;
    const was = radius();
    pass("x");
    for (const to of [4, 9]) h.setMockup({ radius: to }, { live: true });
    h.setMockup({ radius: 9 });
    expect([h.index, lutOn(), radius()]).toEqual([index + 2, "x", 9]);
    h.undo();
    expect([lutOn(), radius()]).toEqual(["x", was]);
  });

  it("are what an undo takes back, and nothing before them; a redo has them again", () => {
    pass("x", "y");
    h.undo();
    expect([lutOn(), h.layers.length]).toEqual([null, 1]);
    h.redo();
    expect(lutOn()).toBe("y");
  });

  it("go on over another rendition of the photo, which is no edit", () => {
    pass("x");
    carryTo(OTHER_SHAPE);
    h.setPhoto({ s1: OTHER_SHAPE, source: { assetId: 1, path: "/a.jpg" } });
    expect(h.index).toBe(1);
    pass("y");
    h.endBrowse();
    expect([h.index, h.steps.length, lutOn()]).toEqual([2, 3, "y"]);
  });

  it("are nothing of the next photo", () => {
    pass("x");
    h.end();
    open(OTHER_SHAPE, "/b.jpg");
    h.endBrowse();
    expect([h.index, h.steps.length, lutOn()]).toEqual([0, 1, null]);
  });
});

describe("a frame's text that says what the photo's data say", () => {
  it("keeps its source while it is moved, and the words once it is retyped", () => {
    const tokenSource = { content: "{camera_model}" };
    h.commitLayers([text("f", { text: "R5", tokenSource })], onBoard("f"));
    h.commitLayers(withLayer(h.layers, "f", { x: 0.9 }));
    expect(h.layers[0].tokenSource).toEqual(tokenSource);
    h.commitLayers(withLayer(h.layers, "f", { text: "mine" }));
    expect([h.layers[0].text, "tokenSource" in h.layers[0]]).toEqual(["mine", false]);
    h.undo();
    expect(h.layers[0].tokenSource).toEqual(tokenSource);
  });
});

describe("the layers of the current step", () => {
  it("are its own, whatever is live by now", () => {
    h.commitLayers([text("a")]);
    const made = h.layers;
    h.applyLayers(withLayer(made, "a", { x: 0.9 }));
    expect(h.headLayers).toBe(made);
    h.commitLayersCoalesced(withLayer(made, "a", { x: 0.8 }), "x");
    expect(h.headLayers).toBe(made); // the run is no step yet
    h.flushLayerCommit();
    expect(h.headLayers).toBe(h.layers);
    h.undo();
    expect(h.headLayers).toBe(made);
    h.undo();
    expect(h.headLayers).toEqual([]);
  });

  it("are none where there is no step", () => {
    h.end();
    expect(h.headLayers).toBe(null);
  });

  // Its numbers are another place there.
  it("are none to go by while the photo is on another geometry than in it", () => {
    h.commitLayers([text("a")]);
    h.apply(ANGLED);
    expect(h.headLayers).toBe(null);
    h.commitCurrent();
    expect(h.headLayers).toBe(h.layers);
    h.apply({ ...ANGLED, lut: LUT });
    expect(h.headLayers).toBe(h.layers);
    h.apply({ ...ANGLED, quarterTurns: 1 });
    expect(h.headLayers).toBe(null);
    h.apply({ ...ANGLED, crop: { ...ANGLED.crop, cx: ANGLED.crop.cx + 0.01 } });
    expect(h.headLayers).toBe(null);
  });
});

describe("a layer's numbers", () => {
  // To the bit: the width is the same on the way there and back.
  it.each([[6000, 4000, 25], [6016, 4016, 20], [6016, 4016, 97]])("are the sizes they were given, at any angle of one crop (%i × %i, %i)", (w, height, fontSize) => {
    create();
    open({ w, h: height });
    h.recordGeometry(turnGeometry(geometryOf(h.live), 1));
    h.record({ ...h.state, freeAngle: 3, crop: ANGLED.crop });
    h.commitLayers([text("a", { fontSize })]);
    const { layers } = h;
    h.record({ ...h.state, freeAngle: 3.1 });
    expect(h.layers[0].fontSize).toBe(fontSize);
    expect(h.layers[0].x).not.toBe(layers[0].x);
    h.undo();
    expect(h.layers).toEqual(layers);
  });

  // Where it is, not which way up: a text stays upright.
  it("are another place on a photo that is turned, and the same object on one turned back", () => {
    h.commitLayers([text("a", { rotation: 20 })]);
    const [layer] = h.layers;
    const place = () => [h.layers[0].x, h.layers[0].y, h.layers[0].rotation].map((value) => Number(value.toFixed(12)));
    const geometry = () => geometryOf(h.live);
    h.recordGeometry(turnGeometry(geometry(), 1));
    expect(place()).toEqual([0.6, 0.3, 20]);
    h.recordGeometry(mirrorGeometry(geometry(), "h"));
    expect(place()).toEqual([0.4, 0.3, 20]);
    h.recordGeometry(mirrorGeometry(geometry(), "h"));
    h.recordGeometry(turnGeometry(geometry(), -1));
    expect(h.layers[0]).toBe(layer);
  });
});

// To tell a size that was changed from the same one in other numbers.
describe("what a layer's sizes go by", () => {
  const now = () => [h.live.transition.sizeBasis(h.live.doc), h.layers[0].fontSize];

  // The preview of such a photo is a square, whichever way up it is.
  it("is another on a photo that is turned, be it nearly a square", () => {
    create();
    open({ w: 6000, h: 5999 });
    h.commitLayers([text("a", { fontSize: 120 })]);
    const upright = now();
    h.record(ANGLED);
    expect(now()).toEqual(upright);
    h.recordGeometry(mirrorGeometry(geometryOf(h.live), "h"));
    h.recordGeometry(turnGeometry(geometryOf(h.live), 1));
    const turned = now();
    expect([turned[0] === upright[0], turned[1] === upright[1]]).toEqual([false, false]);
    h.record({ ...h.state, freeAngle: 3 });
    expect(now()).toEqual(turned);
    h.recordGeometry(turnGeometry(geometryOf(h.live), 1));
    expect(now()).toEqual(upright);
  });

  it("is another in a rendition of another shape", () => {
    h.commitLayers([text("a", { fontSize: 120 })]);
    const before = now();
    h.setPhoto({ s1: { w: S1.w / 2, h: S1.h / 2 } });
    expect(now()).toEqual(before);
    carryTo({ w: 6000, h: 3376 });
    h.setPhoto({ s1: { w: 6000, h: 3376 } });
    expect([now()[0] === before[0], now()[1] === before[1]]).toEqual([false, false]);
  });
});

describe("what is copied", () => {
  beforeEach(() => {
    h.record(ANGLED);
    h.commitLayers([text("a"), text("b", { x: 0.7 })]);
  });

  it("is to the bit what it was, whatever is done to it or to the layer it is of", () => {
    const [layer] = h.layers;
    h.copyNodes(["a"]);
    h.commitLayers(withLayer(h.layers, "a", { x: 0.9, text: "other" }));
    expect(h.copiedLayers).toEqual([layer]);
    h.commitLayers([]);
    for (let i = 0; i < 3; i += 1) h.undo();
    expect([h.layers, h.copiedLayers]).toEqual([[], [layer]]);
  });

  it("is in the order the layers are in, and nothing copied leaves what was", () => {
    const { layers } = h;
    h.copyNodes(["b", "a"]);
    expect(h.copiedLayers).toEqual(layers);
    h.copyNodes(["gone"]);
    h.copyNodes([]);
    expect(h.copiedLayers).toEqual(layers);
  });

  it("stays at its point of a photo that is turned and straightened meanwhile", () => {
    h.copyNodes(["a"]);
    h.recordGeometry(turnGeometry(geometryOf(h.live), 1));
    h.record({ ...h.state, freeAngle: -4 });
    expect(h.copiedLayers).toEqual([h.layers[0]]);
    expect(h.copiedLayers[0].x).not.toBeCloseTo(0.3, 2);
  });

  it("goes with the photo to another rendition of it", () => {
    h.copyNodes(["a"]);
    carryTo({ w: 6000, h: 3376 });
    h.setPhoto({ s1: { w: 6000, h: 3376 } });
    expect(h.copiedLayers).toEqual([h.layers[0]]);
  });

  it("is as it was shown on another photo, whatever its shape", () => {
    h.applyLayers(withLayer(h.layers, "a", { x: 0.35 })); // no step yet
    const [layer] = h.layers;
    h.copyNodes(["a"]);
    h.recordGeometry(turnGeometry(geometryOf(h.live), 1));
    h.end();
    open({ w: 3000, h: 3000 }, "/b.jpg");
    expect(h.copiedLayers).toEqual([layer]);
    h.record({ ...ANGLED, quarterTurns: 1 });
    expect(h.copiedLayers).toEqual([layer]);
  });

  // Its node is another object, read anew: on a straightened photo the numbers are a last
  // bit away.
  it("by the document's nodes, of one that is hidden, is what it was while it was shown: and shown, pasted", () => {
    const [a] = h.layers;
    h.command((doc) => setNodeFields(doc, "a", { visible: false }));
    expect(h.layers.map(({ id }) => id)).toEqual(["b"]);
    h.copyNodes(["a"]);
    expect(h.copiedLayers).toEqual([{ ...a, x: expect.closeTo(a.x, 12), y: expect.closeTo(a.y, 12) }]);
    expect(h.copiedOnBoard).toEqual(new Set());
    h.commitLayers([...h.layers, { ...h.copiedLayers[0], id: "pasted" }]);
    expect([nodeOf(h.live.doc, "pasted").visible, nodeOf(h.live.doc, "a").visible]).toEqual([true, false]);
  });
});

describe("what is copied by the document's nodes", () => {
  beforeAll(() => vi.stubGlobal("document", stubbedDocument()));
  afterAll(() => vi.unstubAllGlobals());
  beforeEach(() => {
    h = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => ({ ...envOf(EXIF["Canon R5"]), version: 1 }) });
    open();
    h.applyTemplate(builtin("bar-id"), { exif: EXIF["Canon R5"] });
    h.commitLayers([...h.layers, text("a"), text("b"), text("own"), text("mine", { y: 0.2 })], onBoard("own", "mine"));
  });

  it("is what is attached to the photo, the user's own on the artboard and a template's element, hidden or not, in the order they are drawn", () => {
    const read = new Map(h.layers.map((layer) => [layer.id, layer]));
    h.command((doc) => setNodeFields(setNodeFields(doc, "a", { visible: false }), "own", { visible: false }));
    h.copyNodes(["artboard", "photo", "frame", "own", "frame/model", "mine", "a"]);
    expect(h.copiedLayers.map(({ id }) => id)).toEqual(["a", "frame/model", "own", "mine"]);
    expect(h.copiedOnBoard).toEqual(new Set(["frame/model", "own", "mine"]));
    for (const copy of h.copiedLayers) expect(copy).toEqual(read.get(copy.id));
  });

  it("is for a group all that is in it, on the photo and on the artboard, each once, hidden or in a hidden group or not", () => {
    const read = new Map(h.layers.map((layer) => [layer.id, layer]));
    h.command((doc) => gathered(gathered(doc, ["b"], createGroup({ id: "h", visible: false })), ["a", "h"], createGroup({ id: "g" })));
    h.command((doc) => setNodeFields(gathered(doc, ["own", "mine"], createGroup({ id: "k", visible: false })), "own", { visible: false }));
    for (const [ids, copied] of [[["g"], ["a", "b"]], [["k"], ["own", "mine"]], [["h"], ["b"]], [["k", "mine", "g", "b", "frame/model"], ["a", "b", "frame/model", "own", "mine"]]]) {
      h.copyNodes(ids);
      expect(h.copiedLayers.map(({ id }) => id), String(ids)).toEqual(copied);
      for (const copy of h.copiedLayers) expect(copy).toEqual(read.get(copy.id));
      expect(h.copiedOnBoard).toEqual(new Set(copied.filter((id) => !["a", "b"].includes(id))));
    }
  });

  it("not the template, the photo, the artboard, or an element of a template that is hidden", () => {
    h.copyNodes(["b"]);
    for (const ids of [["frame", "photo", "artboard"], ["frame/nothing"]]) h.copyNodes(ids);
    h.command((doc) => setNodeFields(doc, "frame", { visible: false }));
    h.copyNodes(["frame/model"]);
    expect(h.copiedLayers.map(({ id }) => id)).toEqual(["b"]);
  });

  // As it was picked, its colour stays on a copy (F5).
  it("of a text of the user's own that is hidden keeps the colour picked for it", () => {
    h.commitLayers(withLayer(h.layers, "own", { fillColor: "#ff0000" }));
    h.copyNodes(["own"]);
    const [shown] = h.copiedLayers;
    h.command((doc) => setNodeFields(doc, "own", { visible: false }));
    h.copyNodes(["own"]);
    expect(h.copiedLayers).toEqual([shown]);
    h.commitLayers([...h.layers, { ...h.copiedLayers[0], id: "pasted" }], onBoard("pasted"));
    expect(placedOf(h.live.doc).find(({ id }) => id === "pasted").autoColor).toBe(placedOf(h.live.doc).find(({ id }) => id === "own").autoColor);
  });
});

describe("what is pasted on another photo", () => {
  beforeAll(() => vi.stubGlobal("document", stubbedDocument()));
  afterAll(() => vi.unstubAllGlobals());

  it("says what that photo's data say, for words bound to them (9.2 #11)", () => {
    let env = { ...envOf(EXIF["Canon R5"]), version: 1 };
    h = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => env });
    open();
    h.commitLayers([text("m", { text: "Canon EOS R5", tokenSource: { content: "{camera_model}" } })], onBoard("m"));
    h.copyNodes(["m"]);
    h.end();
    env = { ...envOf(EXIF["Ricoh GR"]), version: 2 };
    open(OTHER_SHAPE, "/b.jpg");
    expect(h.copiedOnBoard).toEqual(new Set(["m"]));
    h.commitLayers([...h.layers, ...h.copiedLayers.map((layer) => ({ ...layer, id: "pasted" }))], onBoard("pasted"));
    const pasted = h.layers.find(({ id }) => id === "pasted");
    expect([pasted.text, pasted.tokenSource]).toEqual([resolveTokens("{camera_model}", EXIF["Ricoh GR"]), { content: "{camera_model}" }]);
    expect(pasted.text).not.toBe("Canon EOS R5");
  });

  // A copy goes where what it is a copy of was (useTextTool.pasteClipboard).
  it("says which of it was on the artboard, until something else is copied", () => {
    h = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => ({ ...envOf(EXIF["Canon R5"]), version: 1 }) });
    open();
    h.applyTemplate(builtin("bar-id"), { exif: EXIF["Canon R5"] });
    h.commitLayers([...h.layers, text("a"), text("own")], onBoard("own"));
    expect(h.copiedOnBoard).toEqual(new Set());
    h.copyNodes(["a", "own", "frame/model"]);
    expect(h.copiedLayers.map(({ id }) => id)).toEqual(["a", "frame/model", "own"]);
    expect(h.copiedOnBoard).toEqual(new Set(["frame/model", "own"]));
    h.commitLayers(h.layers.filter(({ id }) => id !== "own"));
    h.end();
    open(OTHER_SHAPE, "/b.jpg");
    expect(h.copiedOnBoard).toEqual(new Set(["frame/model", "own"]));
    h.commitLayers([text("c")]);
    h.copyNodes(["c"]);
    expect(h.copiedOnBoard).toEqual(new Set());
  });

  // F5: a colour the user picked stays when the ground changes, and so it does on a copy.
  it("as the user's own text keeps the colour picked for it, on another ground too, and one with none follows the ground", () => {
    h = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => ({ ...envOf(EXIF["Canon R5"]), version: 1 }) });
    open();
    h.applyTemplate(builtin("bar-id"), { exif: EXIF["Canon R5"] });
    h.commitLayers([...h.layers, text("picked", { y: 1.06 }), text("auto", { x: 0.7, y: 1.06 })], onBoard("picked", "auto"));
    h.commitLayers(withLayer(h.layers, "picked", { fillColor: "#e04030" }));
    h.copyNodes(["picked", "auto"]);
    h.end();
    open(OTHER_SHAPE, "/b.jpg");
    h.applyTemplate(builtin("bar-id"), { exif: EXIF["Canon R5"] });
    const pasted = h.copiedLayers.map(({ id, ...copy }) => createDefaultLayer({ ...copy, id: `${id}-copy` }));
    h.commitLayers([...h.layers, ...pasted], onBoard("picked-copy", "auto-copy"));
    const colours = () => ["picked-copy", "auto-copy"].map((id) => h.layers.find((layer) => layer.id === id).fillColor);
    const [picked, light] = colours();
    expect(picked).toBe("#e04030");
    h.record({ ...h.state, canvas: { ...h.state.canvas, bg: { type: "solid", color: "#000000" } } });
    const [still, dark] = colours();
    expect(still).toBe("#e04030");
    expect(dark).not.toBe(light);
  });

  // A template's line with a colour picked for it stays that colour (frameColors), in a
  // margin or on the photo, and a copy of it, which is a text of the user's own, does too.
  it.each([["bar-id", "frame/model"], ["overlay-exif", "frame/exif"]])("of a template's line whose colour was picked keeps that colour on another ground: %s", (template, line) => {
    h = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => ({ ...envOf(EXIF["Canon R5"]), version: 1 }) });
    open();
    h.applyTemplate(builtin(template), { exif: EXIF["Canon R5"] });
    h.commitLayers(withLayer(h.layers, line, { fillColor: "#e04030" }));
    h.copyNodes([line]);
    expect(h.copiedOnBoard).toEqual(new Set([line]));
    const pasted = h.copiedLayers.map(({ id: _id, ...copy }) => createDefaultLayer({ ...copy, id: "copy", y: copy.y - 0.05 }));
    h.commitLayers([...h.layers, ...pasted], onBoard("copy"));
    expect(placedOf(h.live.doc).find(({ id }) => id === "copy").autoColor).toBe(false);
    const colours = () => [line, "copy"].map((id) => h.layers.find((layer) => layer.id === id).fillColor);
    expect(colours()).toEqual(["#e04030", "#e04030"]);
    h.record({ ...h.state, canvas: { ...h.state.canvas, bg: { type: "solid", color: "#000000" } } });
    expect(colours()).toEqual(["#e04030", "#e04030"]);
  });

  // Read just after the same text as the ground colours it, a text whose colour was picked
  // is read as the same values, and its copy keeps the colour all the same.
  it.each([["", (doc) => doc], [", in a group", (doc) => gathered(doc, ["t"], createGroup({ id: "g" }))]])("of a text whose colour was picked keeps it, though it was read as one whose colour is the ground's%s", (_where, put) => {
    const env = { ...envOf(EXIF["Canon R5"]), version: 1 };
    h = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => env });
    open();
    h.applyTemplate(builtin("bar-id"), { exif: EXIF["Canon R5"] });
    h.commitLayers([...h.layers, text("t", { y: 1.06 })], onBoard("t"));
    const auto = h.live.doc;
    const transition = createTransition({ s1: S1, blobs: h.blobs, env: () => env });
    const seen = transition.layers(auto).find(({ id }) => id === "t");
    const picked = put(setNodeFields(auto, "t", { autoColor: false, fillColor: seen.fillColor, shadowColor: seen.shadowColor }));
    const layers = transition.layers(picked);
    const read = layers.find(({ id }) => id === "t");
    expect(valueEquals(read, seen)).toBe(true);
    const out = transition.writeLayers(picked, [...layers, { ...read, id: "copy" }], null, onBoard("copy"));
    expect(placedOf(out).find(({ id }) => id === "copy").autoColor).toBe(false);
  });
});

describe("the depth's softness", () => {
  const behind = () => text("a", { zPosition: 0.4 });

  it("is the default of a photo, without a mask", () => {
    expect(h.feather).toBe(DEFAULT_FEATHER);
    for (const doc of everyDoc()) expect(masksOf({ doc })).toEqual([]);
  });

  it("is there at once, and one drag of it is one step", () => {
    const { layers, state } = h;
    for (const feather of [0.1, 0.17, 0.3, 0.25]) {
      h.setFeather(feather);
      expect([h.feather, h.index]).toEqual([feather, 0]);
    }
    h.flushLayerCommit();
    expect([h.index, h.steps.length]).toEqual([1, 2]);
    // Whose model it is nobody writes yet.
    expect(masksOf(h.live)).toEqual([{ id: "depth", kind: "depth", v: 1, feather: 0.25, model: null }]);
    h.undo();
    expect([h.feather, masksOf(h.live)]).toEqual([DEFAULT_FEATHER, []]);
    h.redo();
    expect(h.feather).toBe(0.25);
    // Nothing else is read otherwise.
    expect([h.layers === layers, h.state === state]).toEqual([true, true]);
    expect(h.problems).toEqual([]);
  });

  it.each([["nothing", []], ["a layer", [behind()]]])("there and back is no step, with %s behind the subject", (_what, layers) => {
    h.commitLayers(layers);
    const { index } = h;
    const { doc } = h.live;
    for (const feather of [0.2, 0.3, DEFAULT_FEATHER]) h.setFeather(feather);
    h.commitCurrent();
    expect([h.index, h.steps.length]).toEqual([index, index + 1]);
    expect(docEquals(h.live.doc, doc)).toBe(true);
  });

  it("of nothing changed is the edit there was", () => {
    const { live } = h;
    h.setFeather(DEFAULT_FEATHER);
    expect(h.live).toBe(live);
    h.setFeather(0.3);
    const soft = h.live;
    h.setFeather(0.3);
    expect(h.live).toBe(soft);
  });

  it("stays when no layer is behind the subject any more, unless it is the default", () => {
    for (const [feather, masks] of [[0.3, 1], [DEFAULT_FEATHER, 0]]) {
      h.setFeather(feather);
      for (const without of [(layers) => withLayer(layers, "a", { zPosition: 1 }), () => []]) {
        h.commitLayers([behind(), text("b")]);
        expect(masksOf(h.live)).toHaveLength(1);
        h.commitLayers(without(h.layers));
        expect([h.feather, masksOf(h.live).length]).toEqual([feather, masks]);
      }
    }
  });

  it("is not among the layers that are all taken away, nor undone with them", () => {
    h.commitLayers([behind(), text("b")]);
    h.setFeather(0.3);
    h.commitLayers([]);
    expect([h.feather, h.index]).toEqual([0.3, 3]);
    h.undo();
    expect([h.feather, h.layers.length]).toEqual([0.3, 2]);
    h.undo();
    expect([h.feather, h.layers.length]).toEqual([DEFAULT_FEATHER, 2]);
  });

  it("is a step of its own before and after what else there is", () => {
    const others = [
      () => h.commitLayers([text("a")]),
      () => h.commitLayersCoalesced([text("a")], "a:x"),
      () => h.record(ANGLED),
      () => h.record({ ...BASE_STATE, lut: LUT }),
    ];
    for (const other of others) {
      create();
      open();
      h.setFeather(0.2);
      other();
      h.setFeather(0.3);
      h.commitCurrent();
      expect(h.steps.map(softness)).toEqual([DEFAULT_FEATHER, 0.2, 0.2, 0.3]);
      h.undo();
      expect([h.feather, h.index]).toEqual([0.2, 2]);
    }
  });

  it("that has been dragged and is no step yet is the one an undo takes back", () => {
    h.commitLayers([text("a")]);
    h.setFeather(0.3);
    h.undo();
    expect([h.feather, h.layers.length, h.index, h.steps.length]).toEqual([DEFAULT_FEATHER, 1, 1, 3]);
    h.redo();
    expect(h.feather).toBe(0.3);
    // Dragged on after the undo: what could be done again is cut off.
    h.undo();
    h.setFeather(0.2);
    h.flushLayerCommit();
    h.redo();
    expect([h.feather, h.index, h.steps.length]).toEqual([0.2, 2, 3]);
  });

  it("goes on being dragged over another rendition, and over what is made to every step", () => {
    h.setFeather(0.2);
    h.setPhoto({ s1: OTHER_SHAPE });
    h.setFeather(0.25);
    h.mapHistory((state) => ({ ...state, aspectKey: "1:1" }));
    h.apply({ ...h.state, aspectKey: "1:1" });
    h.setPhoto({ s1: { w: 3240, h: 2160 } }); // of that shape
    h.setFeather(0.3);
    expect(h.index).toBe(0);
    h.flushLayerCommit();
    expect([h.index, h.steps.map(softness), softness(h.baseline)]).toEqual([1, [DEFAULT_FEATHER, 0.3], DEFAULT_FEATHER]);
  });

  it("is in what is made to every step what it was", () => {
    h.setFeather(0.3);
    h.record({ ...ANGLED, lut: LUT });
    h.setFeather(0.2);
    h.commitCurrent();
    const before = h.steps.map(masksOf);
    h.mapHistory((state) => ({ ...state, crop: { ...state.crop, cx: 0.45 }, quarterTurns: 1 }));
    expect(h.steps.map(masksOf).every((masks, i) => masks === before[i])).toBe(true);
    expect([h.feather, masksOf(h.baseline)]).toEqual([0.2, []]);
  });

  it("is the default of the next photo, also while it is being dragged", () => {
    h.setFeather(0.2);
    h.commitCurrent();
    h.setFeather(0.3);
    h.end();
    expect([h.feather, masksOf(h.live)]).toEqual([DEFAULT_FEATHER, []]);
    open(OTHER_SHAPE, "/b.jpg");
    h.flushLayerCommit();
    expect([h.feather, h.steps.length]).toEqual([DEFAULT_FEATHER, 1]);
  });

  it("leaves the crop tool's zoom alone, and it is kept with the step", () => {
    h.record(ANGLED, { zoom: 2 });
    view = { zoom: 5 };
    h.setFeather(0.3);
    expect(h.steps[1].cropView).toEqual({ zoom: 5 });
    h.undo();
    expect([h.feather, view]).toEqual([DEFAULT_FEATHER, { zoom: 5 }]);
  });
});

describe("the mark that says the photo is edited", () => {
  const edited = () => h.isEdited(h.live);
  const canvasWith = (patch) => ({ ...BASE_STATE, canvas: { ...BASE_STATE.canvas, ...patch } });

  it("is off for a photo nothing was done to, and where none is open", () => {
    expect(edited()).toBe(false);
    h.end();
    expect(edited()).toBe(false);
  });

  it.each([
    ["a text", () => h.commitLayers([text("a")])],
    ["a sticker", () => h.commitLayers([sticker("s", "/s.png")])],
    ["a wash", () => h.commitLayers([wash("w")])],
    ["a layer of the frame's", () => h.commitLayers([text("f")], onBoard("f"))],
    ["a layer that is being dragged in", () => h.applyLayers([text("a")])],
    ["a margin", () => h.record(canvasWith({ pad: { top: 0.1, right: 0, bottom: 0, left: 0 } }))],
    ["a background", () => h.record(canvasWith({ bg: { mode: "solid", color: "#ffffff" } }))],
    ["the canvas's ratio", () => h.record(canvasWith({ aspect: "4:5" }))],
    ["the photo's corners", () => h.record(canvasWith({ photo: { radius: 12, shadow: 0 } }))],
    ["a template", () => h.applyTemplate(builtin("bar-id"))],
    ["a camera around it", () => h.applyTemplate(builtin("camera-screen-plain"))],
    ["a template's wash on the photo", () => h.applyTemplate(builtin("overlay-exif"))],
    ["the softness", () => h.setFeather(0.3)],
    ["a LUT", () => h.record({ ...BASE_STATE, lut: LUT })],
    ["a crop", () => h.record({ ...BASE_STATE, crop: { cx: 0.5, cy: 0.5, w: 0.9, h: 1 } })],
    ["the crop's ratio", () => h.record({ ...BASE_STATE, aspectKey: "1:1" })],
    ["an angle", () => h.record({ ...BASE_STATE, freeAngle: 0.1, crop: { cx: 0.5, cy: 0.5, w: 0.9, h: 0.9 } })],
    ["a quarter turn", () => h.record({ ...BASE_STATE, quarterTurns: 1 })],
    ["a half turn", () => h.record({ ...BASE_STATE, quarterTurns: 2 })],
    ["a mirror", () => h.record({ ...BASE_STATE, flipY: true })],
    ["the panels' ratio", () => h.command((doc) => setSliceAspect(doc, "1:1", null, h.layoutOf(doc)))],
    ["their number", () => h.command((doc) => setSliceCount(doc, 2, h.layoutOf(doc)))],
    ["a region that was dragged", () => h.command((doc) => setSliceRegion(doc, { x: 0, y: 0, w: 0.5, h: 1 }))],
  ])("is on for %s, and off once that is undone", (_what, edit) => {
    edit();
    expect(edited()).toBe(true);
    h.commitCurrent();
    expect(edited()).toBe(true);
    h.undo();
    expect(edited()).toBe(false);
    h.redo();
    expect(edited()).toBe(true);
  });

  it.each([
    ["a region dragged back where it began", () => {
      const began = h.live.doc;
      h.applyDoc((doc) => setSliceRegion(doc, { x: 0, y: 0, w: 0.5, h: 1 }));
      h.applyDoc(() => began);
    }],
    ["the crop tool's zoom", () => h.apply(BASE_STATE, { zoom: 4 })],
    ["another rendition of the same shape", () => h.setPhoto({ s1: { w: 3024, h: 2012 }, source: { assetId: 1, path: "/b.jpg" } })],
    ["another rendition of another shape", () => h.setPhoto({ s1: OTHER_SHAPE, source: { assetId: 1, path: "/b.jpg" } })],
    ["the crop carried over to it", () => {
      const carry = (state) => ({ ...state, crop: { ...state.crop, h: 0.9 } });
      h.mapHistory(carry);
      h.apply(carry(h.state));
    }],
    ["a layer put in and taken out", () => {
      h.commitLayers([text("a", { zPosition: 0.4 }), text("f")], onBoard("f"));
      h.commitLayers([]);
    }],
    ["a template put on and taken away", () => {
      h.applyTemplate(builtin("camera-screen"));
      h.removeFrame();
    }],
    ["the softness there and back", () => {
      h.setFeather(0.3);
      h.commitLayers([text("a", { zPosition: 0.4 })]);
      h.setFeather(DEFAULT_FEATHER);
      h.commitLayers([]);
    }],
  ])("is off for %s", (_what, edit) => {
    edit();
    expect(edited()).toBe(false);
    h.commitCurrent();
    expect(edited()).toBe(false);
  });

  // The buttons it was turned by are steps, to be taken back one by one.
  it("is off for turns and mirrors that end where they began", () => {
    const marks = [{ flipX: true }, { flipX: true, flipY: true }, { flipX: true, flipY: true, quarterTurns: 1 }, { flipX: true, flipY: true, quarterTurns: 2 }]
      .map((turns) => {
        h.record({ ...BASE_STATE, ...turns });
        return edited();
      });
    expect(marks).toEqual([true, true, true, false]);
    expect(h.index).toBe(4);
    h.undo();
    expect(edited()).toBe(true);
  });

  it("goes by what the photo was opened with", () => {
    h.setBaseline({ ...ANGLED, aspectKey: "1:1" });
    expect(edited()).toBe(true);
    h.record({ ...ANGLED, aspectKey: "1:1" });
    expect(edited()).toBe(false);
    h.setPhoto({ s1: OTHER_SHAPE });
    expect(edited()).toBe(false);
  });
});

// What the stage's window is put off by (R5's C6d): a change on its way from the panel.
describe("a change on its way", () => {
  const onItsWay = () => h.isOnItsWay(h.live);
  const corners = (radius) => ({ ...h.state, canvas: { ...h.state.canvas, photo: { radius, shadow: 0 } } });

  it("is none where no photo is open, nor for one nothing was done to", () => {
    expect(onItsWay()).toBe(false);
    h.end();
    expect(onItsWay()).toBe(false);
  });

  it("is a slider's drag until its release makes the step, and none once undone or redone", () => {
    for (const radius of [4, 9, 13]) {
      h.apply(corners(radius));
      expect(onItsWay()).toBe(true);
    }
    h.record(corners(13));
    expect(onItsWay()).toBe(false);
    h.undo();
    expect(onItsWay()).toBe(false);
    h.apply(corners(20));
    expect(onItsWay()).toBe(true);
    h.redo();
    expect(onItsWay()).toBe(false);
  });

  it("is none for the inner border slid out and back, and there is no step and nothing edited", () => {
    const index = h.index;
    for (const photo of [{ innerBorderWidth: 12 }, { innerBorderWidth: 40 }, patchPhotoStyle({ innerBorderWidth: 40 }, { innerBorderWidth: 0 })]) {
      h.apply({ ...h.state, canvas: { ...h.state.canvas, photo } });
    }
    h.record({ ...h.state, canvas: { ...h.state.canvas, photo: null } });
    expect([h.index, onItsWay(), photoOf(h.live.doc).style]).toEqual([index, false, null]);
  });

  it("is none where the release changed nothing, though no step was made", () => {
    const [at, began] = [h.index, h.state];
    h.apply(corners(9));
    h.apply(began);
    h.record(began);
    expect([h.index, h.live.doc === h.steps[at].doc, onItsWay()]).toEqual([at, false, false]);
  });

  it.each([
    ["a document's command shown live", () => h.applyDoc((doc) => setSliceRegion(doc, { x: 0, y: 0, w: 0.5, h: 1 }))],
    ["a camera's slider", () => {
      h.applyTemplate(builtin("camera-screen"), { exif: EXIF["Canon R5"] });
      h.setMockup({ radius: 9 }, { live: true });
    }],
    ["a run of layer edits", () => h.commitLayersCoalesced([text("a")], "a:size")],
  ])("is %s, until it is a step", (_what, edit) => {
    edit();
    expect(onItsWay()).toBe(true);
    h.commitCurrent();
    expect(onItsWay()).toBe(false);
  });

  it("is none for a step made at once: a command, a template", () => {
    h.command((doc) => setSliceCount(doc, 2, h.layoutOf(doc)));
    expect(onItsWay()).toBe(false);
    h.applyTemplate(builtin("bar-id"));
    expect(onItsWay()).toBe(false);
  });
});

describe("the crop tool's zoom", () => {
  // Last seen: also while what is on the photo, or its LUT, is another already.
  it("that a layer or the LUT is changed at is the step's whose crop it is", () => {
    h.record(ANGLED, { zoom: 2 });
    view = { zoom: 5 };
    h.commitLayers([text("a")]);
    expect(h.steps.map(({ cropView }) => cropView.zoom)).toEqual([1, 5, 5]);
    h.apply({ ...h.state, lut: LUT });
    view = { zoom: 6 };
    h.apply({ ...h.state, lut: { ...LUT, strength: 0.8 } });
    expect(h.steps[2].cropView).toEqual({ zoom: 6 });
  });

  it("is not a step's while the crop is another one", () => {
    h.record(ANGLED, { zoom: 2 });
    h.apply({ ...ANGLED, freeAngle: 8 }, { zoom: 5 });
    h.apply({ ...ANGLED, freeAngle: 9 }, { zoom: 6 });
    expect(h.steps[1].cropView).toEqual({ zoom: 2 });
    h.commitCurrent();
    h.undo();
    expect([h.state, view]).toEqual([ANGLED, { zoom: 2 }]);
  });

  it.each([
    ["command", (make) => h.command(make)],
    ["applyDoc", (make) => h.applyDoc(make)],
    ["commandCoalesced", (make) => h.commandCoalesced("crop", make)],
  ])("that %s changes the crop at is the step's before it", (_how, write) => {
    h.record(ANGLED, { zoom: 2 });
    view = { zoom: 5 };
    write((doc) => setGeometry(doc, { ...photoOf(doc).geometry, angle: 8 }));
    expect(h.steps[1].cropView).toEqual({ zoom: 5 });
    h.commitCurrent();
    view = { zoom: 6 };
    h.undo();
    expect([h.state, view]).toEqual([ANGLED, { zoom: 5 }]);
  });
});

describe("a camera's slider", () => {
  const camera = () => frameOf(h.live.doc).params.mockup;

  it("shows the camera on its way, and is one step at its release", () => {
    h.applyTemplate(builtin("camera-screen"), { exif: EXIF["Canon R5"] });
    const [at, was] = [h.index, camera()];
    for (const radius of [4, 9, 13]) h.setMockup({ radius }, { live: true });
    expect([h.index, camera().radius, camera().id]).toEqual([at, 13, was.id]);
    h.setMockup({ radius: 13 });
    expect(h.index).toBe(at + 1);
    h.undo();
    expect(camera()).toEqual(was);
  });

  it("on its way is a step of its own once something else is done", () => {
    h.applyTemplate(builtin("camera-screen"), { exif: EXIF["Canon R5"] });
    const at = h.index;
    h.setMockup({ exposure: 40 }, { live: true });
    h.commitCurrent();
    h.setMockup({ reflection: !camera().reflection });
    expect(h.index).toBe(at + 2);
    h.undo();
    expect(camera()).toMatchObject({ exposure: 40 });
  });
});

// How the tools write the margins and drag the crop: the whole state, or commands.
const WRITES = {
  "as the state": {
    margins: (how, pad) => h[how]({ ...h.state, canvas: { ...h.state.canvas, pad: { ...h.state.canvas.pad, ...pad } } }),
    // A drag from here on: its moves, each with the crop it has come to.
    begin() {
      const [state, from] = [cloneState(h.state), h.live.doc];
      return (crop, options) => h.apply({ ...state, crop: { ...state.crop, ...crop } }, { ...options, from });
    },
    carryTo,
  },
  "by commands": {
    margins: (how, pad) => h[how](withMargins(pad)),
    begin() {
      const from = h.live.doc;
      const { geometry } = photoOf(from);
      return (crop, options) => h.apply((doc, { head }) => setCrop(doc, { ...geometry, crop: { ...geometry.crop, ...crop } }, { head, from }), { ...options, from });
    },
    carryTo: carryGeometryTo,
  },
};

// Its margins are so many of the camera's units (9.2 #2), whatever the photo is cut to.
describe.each(Object.entries(WRITES))("a frame around a camera, written %s", (_how, tools) => {
  beforeAll(() => vi.stubGlobal("document", stubbedDocument()));
  afterAll(() => vi.unstubAllGlobals());
  const ENV = { ...envOf(EXIF["Canon R5"]), version: 1 };
  const unitIn = (doc) => unitOf(doc, componentOf(doc), frameOf(doc).params.mockup);
  const inUnits = (doc) => Object.fromEntries(Object.entries(boardOf(doc).size.pad).map(([edge, value]) => [edge, value / unitIn(doc)]));
  const expectInUnits = (doc, units) => {
    for (const [edge, value] of Object.entries(inUnits(doc))) expect(value, edge).toBeCloseTo(units[edge], 9);
  };
  function framed(s1 = S1, template = "camera-screen") {
    h = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => ENV });
    open(s1);
    h.applyTemplate(builtin(template), { exif: EXIF["Canon R5"] });
  }
  // As the crop tool drags: the state it began with, with another crop on every move, and
  // the document it began on (useCropTool). `between`: what is done after the first move.
  const drag = (crops, between = () => {}) => {
    const move = tools.begin();
    crops.forEach((crop, i) => {
      if (i === 1) between();
      move({ cx: 0.5, cy: 0.5, ...crop }, { stash: i === 0 });
    });
  };
  // Wider than the photo, the stacked camera grows with the crop: its unit is 1.5 at 3:2,
  // 2.37 at 2.71:1, 2.25 at 2.58:1.
  const WIDER = [{ w: 0.9, h: 0.5 }, { w: 0.6, h: 0.35 }, { w: 0.7, h: 0.5 }];

  it("has them in the camera's units while the crop is dragged to other shapes, and after", () => {
    framed();
    const units = inUnits(h.live.doc);
    drag([{ w: 1, h: 0.8 }, { w: 1, h: 0.5 }, { w: 1, h: 0.3 }]);
    expect(boardOf(h.live.doc).size.pad).not.toEqual(boardOf(h.steps[h.index].doc).size.pad);
    expectInUnits(h.live.doc, units);
    h.commitCurrent();
    expectInUnits(h.live.doc, units);
  });

  it("with margins not yet a step has them in the camera's units while the crop is dragged wider, and after", () => {
    framed(S1, "camera-screen-stack");
    tools.margins("apply", { top: h.state.canvas.pad.top + 0.05 });
    const units = inUnits(h.live.doc);
    drag(WIDER);
    expectInUnits(h.live.doc, units);
    h.commitCurrent();
    expectInUnits(h.live.doc, units);
  });

  // Cmd+Z or Shift+Cmd+Z while a side of the crop is held: another step is under the drag,
  // whose margins are others. The drag goes on with those it began with (as it does with
  // the rest of the state it began with), in the camera's units of each crop.
  it("dragged with an undo in the middle has the margins it began with in the camera's units", () => {
    framed(S1, "camera-screen-stack");
    tools.margins("record", { top: 0.2 });
    const [index, units] = [h.index, inUnits(h.live.doc)];
    drag(WIDER, () => h.undo());
    h.commitCurrent();
    expect(h.index).toBe(index);
    expectInUnits(h.live.doc, units);
  });

  it("dragged with a redo in the middle has the margins it began with in the camera's units", () => {
    framed(S1, "camera-screen-stack");
    const units = inUnits(h.live.doc);
    tools.margins("record", { top: 0.2 });
    h.undo();
    const { index } = h;
    drag(WIDER, () => h.redo());
    h.commitCurrent();
    expect(h.index).toBe(index + 2);
    expectInUnits(h.live.doc, units);
  });

  // A RAW's own rendition that comes in the middle of the drag: the crop tool goes on from
  // the state carried over to it (useCarriedCrop), and from the document on it. Its second
  // move has the margins of neither the live document nor the step.
  it("dragged while another rendition comes in has the margins it began with in the camera's units", () => {
    const [jpeg, raw] = [{ w: 5328, h: 4000 }, { w: 6000, h: 4000 }];
    framed(jpeg, "camera-screen-stack");
    tools.margins("record", { top: 0.2 });
    const [index, units] = [h.index, inUnits(h.live.doc)];
    tools.begin()({ cx: 0.5, cy: 0.5, ...WIDER[0] });
    tools.carryTo(raw, jpeg);
    h.setPhoto({ s1: raw, source: { assetId: 1, path: "/a.jpg" } });
    const move = tools.begin();
    for (const crop of [{ w: 0.6, h: 0.35 }, { w: 0.7, h: 0.5 }, { w: 0.8, h: 0.4 }]) move(crop, { stash: false });
    h.commitCurrent();
    expect(h.index).toBe(index + 1);
    expectInUnits(h.live.doc, units);
  });

  it("dragged there and back is no step, with the very margins of the step", () => {
    framed();
    h.commitLayers([text("a")]);
    const { index, live: { doc } } = h;
    drag([{ w: 1, h: 0.8 }, { w: 0.6, h: 0.5 }, { w: 0.9, h: 0.3 }, { w: 1, h: 1 }]);
    h.commitCurrent();
    expect(h.index).toBe(index);
    expect(docEquals(h.live.doc, doc)).toBe(true);
    expect(boardOf(h.live.doc).size.pad).toBe(boardOf(doc).size.pad);
  });

  it("with margins of the user's is still around the camera", () => {
    framed();
    tools.margins("record", { bottom: 0.9 });
    expect(boardOf(h.live.doc).size.pad.bottom).toBe(0.9);
    expect(boardOf(h.live.doc).size.target).toBe(frameOf(h.live.doc).id);
    expect(photoOf(h.live.doc).geometry).toBe(photoOf(h.steps[h.index - 1].doc).geometry);
  });

  // The same of the picture is cut: the camera's unit is what it was (useCarriedCrop,
  // then the rendition, in the editor's order).
  it.each([
    ["a 1:1 JPEG, its 3:2 RAW", { w: 4000, h: 4000 }, { w: 6000, h: 4000 }],
    ["a 4:3 JPEG, its 3:2 RAW", { w: 5328, h: 4000 }, { w: 6000, h: 4000 }],
    ["a 3:2 JPEG, a 16:9 render", { w: 6000, h: 4000 }, { w: 6000, h: 3376 }],
  ])("over %s keeps its margins, in every step", (_what, from, to) => {
    framed(from);
    const [pad, unit] = [boardOf(h.live.doc).size.pad, unitIn(h.live.doc)];
    tools.carryTo(to, from);
    h.setPhoto({ s1: to, source: { assetId: 1, path: "/a.jpg" } });
    expect(unitIn(h.live.doc)).toBeCloseTo(unit, 9);
    expect(boardOf(h.live.doc).size.pad).toEqual(pad);
    h.undo();
    h.redo();
    expect(boardOf(h.live.doc).size.pad).toEqual(pad);
  });
});

// What the canvas's and the photo's panels write (canvasCommands.js), and what follows from it.
describe("the photo's and the canvas's commands", () => {
  const PAD = { top: 0.1, right: 0.2, bottom: 0.3, left: 0.4 };
  const TURNED = { orient: { q: 1, flop: false } };

  it("live are no step, their release is one, and an undo takes it back", () => {
    for (const top of [0.1, 0.2, 0.3]) h.apply(withMargins({ top }));
    expect([h.index, h.isOnItsWay(h.live), boardOf(h.live.doc).size.pad.top]).toEqual([0, true, 0.3]);
    h.commitCurrent();
    expect([h.index, h.isOnItsWay(h.live)]).toEqual([1, false]);
    h.undo();
    expect(h.live.doc).toBe(h.steps[0].doc);
  });

  it("as a step end the run of edits before, and have the zoom that comes with them", () => {
    h.commitLayers([text("a")]);
    h.commitLayersCoalesced(withLayer(h.layers, "a", { x: 0.6 }), "a:x");
    h.record(withGeometry({ crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 } }), { zoom: 2 });
    expect([h.index, view.zoom]).toEqual([3, 2]);
    h.undo();
    expect([h.layers[0].x, geometryOf(h.live).crop.w, view.zoom]).toEqual([0.6, 1, 1]);
  });

  it.each(["apply", "record", "browse", "applyDoc", "command"])("%s gives its make the live document, and the step's", (write) => {
    h.record(withLut(LUT));
    h.apply(withMargins(PAD));
    const { doc } = h.live;
    const make = vi.fn((now) => now);
    h[write](make);
    expect(make.mock.calls).toEqual([[doc, { head: h.steps[1].doc }]]);
    expect(make.mock.calls[0][0]).toBe(doc);
    expect(make.mock.calls[0][1].head).toBe(h.steps[1].doc);
    create();
    h[write](make);
    expect(make.mock.calls[1][1]).toEqual({ head: null });
  });

  // Of each: another value, and the step's own again.
  it.each([
    ["the LUT", withLut(LUT), withLut({ ...LUT, name: "Another name" })],
    ["the margins", withMargins(PAD), withMargins(PAD)],
    ["the ratio", (doc, { head }) => setRatio(doc, { w: 4, h: 5 }, head), (doc, { head }) => setRatio(doc, "4:5", head)],
    ["the background", (doc, { head }) => setBackground(doc, { kind: "derived", mode: "blur", blur: 50 }, head), (doc, { head }) => setBackground(doc, { kind: "derived", mode: "blur", blur: 50 }, head)],
    ["the photo's style", (doc, { head }) => setPhotoStyle(doc, { radius: 3, shadow: 4 }, head), (doc, { head }) => setPhotoStyle(doc, { radius: 3, shadow: 4, innerBorderWidth: 0 }, head)],
    ["the crop", withGeometry({ ...TURNED, angle: 3, crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 } }), withGeometry({ ...TURNED, angle: 3, crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 } })],
  ])("%s there and back is no step, and the step's very document but for its frame", (_what, there, again) => {
    h.commitLayers([text("a")]);
    h.record(there);
    const { index, live: { doc } } = h;
    h.apply((now) => setLut(setPhotoStyle(setFill(setRatio(setMargins(now, { ...PAD, top: 0.5 }), "9:16"), null), null), null));
    h.apply(withGeometry({ orient: { q: 2, flop: true }, angle: 0, crop: { cx: 0.5, cy: 0.5, w: 1, h: 1 } }));
    const from = doc;
    h.apply((now, { head }) => setCrop(now, photoOf(doc).geometry, { head, from }), { from });
    h.apply(again);
    h.commitCurrent();
    expect([h.index, h.steps.length]).toEqual([index, index + 1]);
    expect(docEquals(h.live.doc, doc)).toBe(true);
    for (const key of ["geometry", "style", "adjustments", "children"]) expect(photoOf(h.live.doc)[key], key).toBe(photoOf(doc)[key]);
    for (const key of ["size", "fill", "slices"]) expect(boardOf(h.live.doc)[key], key).toBe(boardOf(doc)[key]);
  });

  // As a drag moves them, and lets go: `path`, where to, from where they were.
  const dragged = (ids, ...path) => {
    const { doc } = h.live;
    const gesture = startGesture(doc, ids, h.contextOf(doc));
    for (const dx of path) h.applyDoc((now) => transformed(now, gesture, Object.fromEntries(ids.map((id) => [id, { dx, dy: 0 }])), { judges: "drag" }));
  };
  const PUT = [text("a"), sticker("s", "/s.png"), sticker("ink", pixels("ink")), wash("w")];
  const STRAIGHTENED = { angle: 7, crop: { cx: 0.52, cy: 0.47, w: 0.5, h: 0.5 } };

  describe.each([
    ["upright", {}],
    ["turned", { orient: { q: 1, flop: true } }],
    ["straightened", STRAIGHTENED],
    ["turned and straightened", { orient: { q: 1, flop: true }, angle: -12.5, crop: { cx: 0.48, cy: 0.55, w: 0.4, h: 0.45 } }],
  ])("on a photo that is %s", (_what, patch) => {
    it("a layer moved and moved back is no step, on the step's geometry and on another", () => {
      h.commitLayers(PUT);
      h.record(withGeometry(patch));
      const { index, live: { doc } } = h;
      for (const elsewhere of [null, { angle: 3, crop: { cx: 0.5, cy: 0.5, w: 0.6, h: 0.6 } }]) {
        if (elsewhere) h.apply(withGeometry(elsewhere));
        dragged(["a", "s", "ink"], 0.05, 0.1, 0);
        expect(photoOf(h.live.doc).children).toEqual(photoOf(doc).children);
        expect(nodeOf(h.live.doc, "w")).toBe(nodeOf(doc, "w"));
        h.apply((now, { head }) => setCrop(now, geometryOf({ doc }), { head }));
        h.commitCurrent();
        expect([h.index, docEquals(h.live.doc, doc)]).toEqual([index, true]);
      }
    });
  });

  it.each([["the very nodes", (nodes) => nodes], ["copies of them", structuredClone]])("all that is on the photo taken out and put back, %s, is no step", (_what, given) => {
    h.commitLayers(PUT);
    h.record(withGeometry(STRAIGHTENED));
    const { index, live: { doc } } = h;
    const { id: layerId, children } = photoOf(doc);
    h.applyDoc((now) => children.reduce((out, { id }) => removeNode(out, id), now));
    expect(photoOf(h.live.doc).children).toEqual([]);
    h.applyDoc((now) => given(children).reduce((out, node) => addAttached(out, { layerId, node }), now));
    h.commitCurrent();
    expect([h.index, docEquals(h.live.doc, doc)]).toEqual([index, true]);
  });

  it("a layer a last bit away from where it was is a step", () => {
    h.commitLayers(PUT);
    const { index, live: { doc } } = h;
    const { u, v } = nodeOf(doc, "a").anchor;
    const near = u + Number.EPSILON / 4;
    expect(near).not.toBe(u);
    for (const to of [0.5, near]) h.applyDoc((now) => setNodeFields(now, "a", { anchor: { u: to, v } }));
    h.commitCurrent();
    expect([h.index, nodeOf(h.live.doc, "a").anchor.u]).toEqual([index + 1, near]);
  });

  it("a geometry put back is the step's own, and leaves a layer that was moved meanwhile where it was moved to", () => {
    h.commitLayers(PUT);
    h.record(withGeometry(STRAIGHTENED));
    const { doc } = h.live;
    h.apply(withGeometry({ angle: 9 }));
    dragged(["a"], 0.1);
    const moved = nodeOf(h.live.doc, "a");
    h.apply(withGeometry({ angle: 7 }));
    expect(geometryOf(h.live)).toBe(geometryOf({ doc }));
    expect(nodeOf(h.live.doc, "a")).toBe(moved);
    expect(moved).not.toBe(nodeOf(doc, "a"));
    for (const id of ["s", "ink", "w"]) expect(nodeOf(h.live.doc, id)).toBe(nodeOf(doc, id));
  });

  it("the LUTs passed are one step, before whatever is done next", () => {
    for (const id of ["x", "y"]) h.browse(withLut({ id, name: id, strength: 1 }));
    expect([h.index, lutOf(photoOf(h.live.doc).adjustments).id]).toEqual([0, "y"]);
    h.apply(withMargins(PAD));
    h.commitCurrent();
    expect(h.index).toBe(2);
    h.undo();
    expect(lutOf(photoOf(h.live.doc).adjustments).id).toBe("y");
    h.undo();
    expect(photoOf(h.live.doc).adjustments).toEqual([]);
  });

  it("a crop out past the photo is carried over to another rendition as it is", () => {
    const OUT = { cx: 0.25, cy: 0.65, w: 0.7, h: 0.9 };
    h.command((doc) => patchPhoto(doc, { geometry: { ...photoOf(doc).geometry, crop: OUT, overflow: true } }));
    carryGeometryTo({ w: 4400, h: 3300 });
    h.setPhoto({ s1: { w: 4400, h: 3300 }, source: { assetId: 1, path: "/b.jpg" } });
    expect(geometryOf(h.live)).toMatchObject({ overflow: true });
    expect(geometryOf(h.live).crop).not.toEqual(OUT);
    expect(geometryOf(h.steps[1])).toEqual(geometryOf(h.live));
    for (const doc of everyDoc()) expect(validateDoc(doc)).toEqual([]);
  });

  it("another rendition's crop, of a photo that is drawn from a picture made of it, is nothing", () => {
    h.changeSource((doc) => takeSource(doc, { sid: h.newSid(), source: { assetId: null, path: "/made.png", s1Aspect: 1.2 }, via: "repaint", at: "2026-12-24T09:00:00.000Z" }));
    h.browse(withLut(LUT));
    const { doc } = h.live;
    const make = vi.fn((now) => now);
    h.apply(make, { carried: true });
    expect([make.mock.calls.length, h.live.doc === doc, h.index]).toEqual([0, true, 1]);
    h.endBrowse();
    expect(h.index).toBe(2);
  });
});

// A ratio that is the photo's own turned, and the margins of a frame around a camera, go by the
// photo's shape: they follow what is written of it by apply, record, browse and another
// geometry, and nothing that a command does itself.
describe("what follows the photo's shape", () => {
  const ENV = { ...envOf(EXIF["Canon R5"]), version: 1 };
  const HALF = { crop: { cx: 0.5, cy: 0.5, w: 1, h: 0.5 } };
  const size = () => boardOf(h.live.doc).size;
  beforeAll(() => vi.stubGlobal("document", stubbedDocument()));
  afterAll(() => vi.unstubAllGlobals());
  beforeEach(() => {
    h = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => ENV });
    open();
  });

  it("is the photo's own ratio turned, of the photo and the margins there are", () => {
    h.command((doc) => rotateArtboard(doc, h.layoutOf(doc)));
    expect(size().aspect).toEqual({ w: 1, h: 6048 / 4024 });
    h.record(withGeometry(HALF));
    expect(size().aspect).toEqual({ w: 1, h: 6048 / 2012 });
    h.apply(withMargins({ top: 0.5 }));
    expect(size().aspect).toEqual({ w: 1.5, h: 6048 / 2012 });
    h.recordGeometry(turnGeometry(geometryOf(h.live), 1));
    expect(size().aspect).toEqual({ w: 6048 / 2012 + 0.5, h: 1 });
    // What a command does itself is all of it.
    h.command((doc) => patchPhoto(doc, { geometry: photoOf(h.baseline.doc).geometry }));
    expect(size().aspect).toEqual({ w: 6048 / 2012 + 0.5, h: 1 });
  });

  // 3:2 is what an upright photo of 3:2 is, and one on its side the other way.
  it("is not a ratio of the step's, though the photo is turned on the way to where it is its own the other way", () => {
    h.record((doc, { head }) => setRatio(doc, { ...S1 }, head));
    const { aspect } = size();
    h.apply(withGeometry({ orient: { q: 1, flop: false } }));
    h.apply(withGeometry(HALF));
    expect(size().aspect).toBe(aspect);
    h.apply(withGeometry({ orient: { q: 0, flop: false } }));
    h.commitCurrent();
    expect([h.index, size().aspect]).toEqual([2, aspect]);
  });

  it("is a camera's margins in its units, and the step's again", () => {
    h.applyTemplate(builtin("camera-screen"), { exif: EXIF["Canon R5"] });
    const { doc } = h.live;
    const { geometry } = photoOf(doc);
    for (const patch of [HALF, { crop: { cx: 0.5, cy: 0.5, w: 0.2, h: 1 }, orient: { q: 1, flop: false } }]) {
      h.apply(withGeometry(patch));
      const out = h.live.doc;
      expect(size().pad).not.toEqual(boardOf(doc).size.pad);
      expect(size()).toEqual(boardOf(withCameraPad(setGeometry(doc, photoOf(out).geometry), doc, { head: doc, exif: ENV.exif.s1 })).size);
      h.apply((now, { head }) => setCrop(now, geometry, { head, from: doc }), { from: doc });
      expect(docEquals(h.live.doc, doc)).toBe(true);
      expect(size()).toBe(boardOf(doc).size);
    }
    h.commitCurrent();
    expect(h.index).toBe(1);
  });

  it("but margins the user gives are those", () => {
    h.applyTemplate(builtin("camera-screen"), { exif: EXIF["Canon R5"] });
    const pad = { ...size().pad, top: 0.31 };
    h.record((doc, { head }) => setMargins(withGeometry(HALF)(doc, { head }), pad, head));
    expect(size().pad).toEqual(pad);
  });

  it("is what the photo is drawn from, too", () => {
    h.applyTemplate(builtin("camera-screen-stack"), { exif: EXIF["Canon R5"] });
    const { doc } = h.live;
    const sid = h.newSid();
    const make = (now) => takeSource(now, { sid, source: { assetId: null, path: "/made.png", s1Aspect: 3 }, via: "repaint", at: "2026-12-24T09:00:00.000Z" });
    h.changeSource(make);
    expect(size().pad).not.toEqual(boardOf(doc).size.pad);
    expect(size().pad).toEqual(boardOf(withCameraPad(make(doc), doc, { head: doc, exif: ENV.exif.s1 })).size.pad);
  });
});

// The writes that are none where they change nothing (`ifChanged`).
describe("a write only if it changes something", () => {
  const COALESCED = "commandCoalesced";
  const write = (how, make, options = { ifChanged: true }) => (how === COALESCED ? h[how]("a:opacity", make, options) : h[how](make, options));
  const faded = (opacity) => vi.fn((doc) => setNodeFields(doc, "a", { opacity }));
  const nothing = (doc) => doc;
  const typed = (words) => h.commitLayersCoalesced(withLayer(h.layers, "a", { text: words }), "a:text");
  beforeEach(() => h.commitLayers([text("a")]));

  it.each(["command", "applyDoc", COALESCED])("%s asks once what it is where nothing waits, and that is the write", (how) => {
    const make = faded(0.5);
    write(how, make);
    expect(make).toHaveBeenCalledTimes(1);
    expect(h.live.doc).toBe(make.mock.results[0].value);
    h.commitCurrent();
    expect([h.index, h.layers[0].opacity]).toEqual([2, 0.5]);
  });

  it("in a run of its own too, which goes on", () => {
    for (const opacity of [0.6, 0.5, 0.4]) {
      const make = faded(opacity);
      expect(write(COALESCED, make)).toBe(true);
      expect(make).toHaveBeenCalledTimes(1);
    }
    expect(h.index).toBe(1);
    h.commitCurrent();
    expect(h.index).toBe(2);
  });

  it.each(["command", COALESCED])("%s asks again once a run of others has ended by it, of what there is then", (how) => {
    typed("ab");
    const typing = h.live.doc;
    const make = faded(0.5);
    write(how, make);
    h.commitCurrent();
    expect([make.mock.calls.length, h.index, h.steps[2].doc]).toEqual([2, 3, typing]);
    expect(h.live.doc).toBe(make.mock.results[1].value);
    h.undo();
    expect([h.layers[0].text, h.layers[0].opacity]).toEqual(["ab", 100]);
  });

  // The run's step lets go of the pixels no document has, those that were stored when it was
  // asked first among them (decision 13).
  it.each([
    ["the words of a text", () => typed("ab")],
    ["the LUTs the arrow keys pass", () => h.browse(withLut(LUT))],
  ])("keeps the pixels of a picture put in while %s wait", (_what, wait) => {
    h.commitLayers([text("a"), sticker("s", "/s.png")]);
    wait();
    const picture = (doc) => addAttached(doc, {
      layerId: photoOf(doc).id, node: { ...nodeOf(doc, "s"), id: "cut", source: { kind: "blob", sha1: h.blobs.put(pixels("cut")) } },
    });
    h.command(picture, { ifChanged: true });
    expect(h.index).toBe(4);
    expect(h.blobs.get(nodeOf(h.live.doc, "cut").source.sha1)).toBe(pixels("cut"));
  });

  it.each(["command", "applyDoc", COALESCED])("%s of nothing ends no run, and what was undone can be done again", (how) => {
    h.command(faded(0.5));
    h.undo();
    write(how, nothing);
    expect([h.index, h.steps.length]).toEqual([1, 3]);
    h.redo();
    expect(h.index).toBe(2);
    typed("ab");
    write(how, nothing);
    expect(h.index).toBe(2);
    typed("abc");
    h.commitCurrent();
    expect([h.index, h.layers[0].text]).toEqual([3, "abc"]);
    h.browse(withLut(LUT));
    write(how, nothing);
    h.browse(withLut({ ...LUT, id: "another" }));
    h.endBrowse();
    expect(h.index).toBe(4);
  });

  it("is said to be no part of the run, by which who waits for its end knows", () => {
    expect(write(COALESCED, nothing)).toBe(false);
    expect(write(COALESCED, nothing, {})).toBe(true);
  });

  // The inspector's writes of a node its eye hides are such.
  it("without that, one of nothing ends the run before it", () => {
    typed("ab");
    h.commandCoalesced("a:opacity", nothing);
    expect(h.index).toBe(2);
    typed("abc");
    h.command(nothing);
    expect(h.index).toBe(3);
  });

  it("dragged while the arrow keys pass LUTs is after them", () => {
    h.browse(withLut(LUT));
    const make = faded(0.5);
    h.applyDoc(make, { ifChanged: true });
    expect([make.mock.calls.length, h.index]).toEqual([2, 2]);
    // And ends no other run by it.
    typed("ab");
    h.applyDoc(faded(0.4), { ifChanged: true });
    expect(h.index).toBe(2);
  });
});

describe("another geometry as a command", () => {
  const geometry = () => photoOf(h.live.doc).geometry;
  const turn = (view) => h.recordGeometry(turnGeometry(geometry(), 1), view);
  const mirror = (axis, view) => h.recordGeometry(mirrorGeometry(geometry(), axis), view);

  it("is one step, which is undone and done again", () => {
    h.record({ ...ANGLED, aspectKey: "2.35:1" });
    const before = [h.live.doc, h.state];
    turn();
    expect(h.index).toBe(2);
    const after = [h.live.doc, h.state];
    expect(h.state).toMatchObject({ quarterTurns: 1, flipX: false, flipY: false, freeAngle: 7, aspectKey: "custom", customAspect: { w: 1, h: 2.35 } });
    h.undo();
    expect([h.live.doc, h.state].every((own, i) => own === before[i])).toBe(true);
    h.redo();
    expect([h.live.doc, h.state].every((own, i) => own === after[i])).toBe(true);
  });

  it("is none where it is the geometry there is", () => {
    h.record(ANGLED);
    const { live } = h;
    h.recordGeometry({ ...geometry(), crop: { ...geometry().crop } });
    expect([h.live === live, h.index]).toEqual([true, 1]);
  });

  it("comes back to the first geometry's numbers, each press a step", () => {
    h.record({ ...ANGLED, aspectKey: "2.35:1" });
    const first = h.state;
    for (let i = 0; i < 4; i += 1) turn();
    expect([h.index, h.state]).toEqual([5, first]);
    for (const axis of ["h", "v", "v", "h"]) mirror(axis);
    expect([h.index, h.state]).toEqual([9, first]);
  });

  // The layers are of the photo, and turn with it as they are.
  it("leaves everything else the same objects", () => {
    h.record({ ...ANGLED, lut: LUT, canvas: { ...BASE_STATE.canvas, aspect: "4:5" } });
    h.command((doc) => setSliceCount(doc, 3, h.layoutOf(doc)));
    h.commitLayers([text("a"), sticker("s", "/s.png"), wash("w"), text("f")], onBoard("f"));
    const { state } = h;
    const children = childrenOf(h.live);
    const { slices } = boardOf(h.live.doc);
    turn();
    mirror("h");
    expect(childrenOf(h.live)).toBe(children);
    expect(boardOf(h.live.doc).slices).toBe(slices);
    for (const slot of ["canvas", "lut"]) expect(h.state[slot], slot).toBe(state[slot]);
    expect(h.problems).toEqual([]);
  });

  it("comes after the run of edits that was waiting, which is a step of its own", () => {
    h.commitLayers([text("a")]);
    h.commitLayersCoalesced(withLayer(h.layers, "a", { x: 0.6 }), "a:x");
    turn();
    h.setFeather(0.3);
    mirror("h");
    const at = () => [nodeOf(h.live.doc, "a").anchor.u, h.feather, h.state.quarterTurns, h.state.flipX];
    expect([h.index, at()]).toEqual([5, [0.6, 0.3, 3, true]]);
    const back = [1, 2, 3, 4].map(() => {
      h.undo();
      return at();
    });
    expect(back).toEqual([
      [0.6, 0.3, 1, false], [0.6, DEFAULT_FEATHER, 1, false], [0.6, DEFAULT_FEATHER, 0, false], [0.3, DEFAULT_FEATHER, 0, false],
    ]);
  });

  it("back to the step's geometry is no step, with its nodes", () => {
    h.commitLayers([text("a"), text("b")]);
    const { doc } = h.live;
    h.apply({ ...h.state, quarterTurns: 3 });
    const { x } = h.layers[0];
    h.applyLayers(withLayer(h.layers, "a", { x: 0.9 }));
    h.applyLayers(withLayer(h.layers, "a", { x }));
    turn();
    expect(h.index).toBe(1);
    for (const id of ["a", "b"]) expect(nodeOf(h.live.doc, id)).toBe(nodeOf(doc, id));
  });

  it("takes the zoom it is seen at with it, and leaves the step before the one it was seen at", () => {
    h.record(ANGLED, { zoom: 2 });
    view = { zoom: 5 };
    turn({ zoom: 3 });
    expect(view).toEqual({ zoom: 3 });
    mirror("h");
    expect(view).toEqual({ zoom: 3 });
    expect(h.steps.map(({ cropView }) => cropView.zoom)).toEqual([1, 5, 3, 3]);
    h.undo();
    h.undo();
    expect(view).toEqual({ zoom: 5 });
    h.redo();
    expect(view).toEqual({ zoom: 3 });
  });
});

describe("a ratio of its own", () => {
  const CUSTOM = { aspectKey: "custom", customAspect: { w: 1, h: 2.35 } };
  const ratio = (state) => ({ aspectKey: state.aspectKey, customAspect: state.customAspect });

  it.each([
    ["a LUT", () => h.record({ ...h.state, lut: LUT })],
    ["a pan", () => h.record({ ...h.state, crop: { ...h.state.crop, cx: 0.45 } })],
    ["a margin", () => h.record({ ...h.state, canvas: { ...h.state.canvas, pad: { top: 0.1, right: 0, bottom: 0, left: 0 } } })],
    ["the slices' region", () => h.applyDoc((doc) => setSliceRegion(doc, { x: 0, y: 0, w: 0.5, h: 1 }))],
    ["a layer", () => h.commitLayers([text("a")])],
    ["another rendition of the photo", () => h.setPhoto({ s1: OTHER_SHAPE })],
    ["its crop carried over to that", () => h.mapHistory((state) => ({ ...state, crop: { ...state.crop, h: 0.4 } }))],
    ["an undo and a redo", () => { h.record(BASE_STATE); h.undo(); h.redo(); h.undo(); }],
  ])("is still there after %s", (_what, edit) => {
    h.record({ ...ANGLED, ...CUSTOM });
    edit();
    expect(ratio(h.state)).toEqual(CUSTOM);
    expect(ratio(h.stateOf(h.steps[1]))).toEqual(CUSTOM);
    expect(h.problems).toEqual([]);
  });

  it("is gone with another ratio", () => {
    h.record({ ...ANGLED, ...CUSTOM });
    h.record({ ...h.state, aspectKey: "1:1", customAspect: null });
    expect(ratio(h.state)).toEqual({ aspectKey: "1:1", customAspect: null });
    h.undo();
    expect(ratio(h.state)).toEqual(CUSTOM);
  });
});

describe("what is made to every step", () => {
  it("is made to the baseline too, and to what the crop panel shows", () => {
    h.record(ANGLED, { zoom: 2 });
    h.commitLayers([text("a")]);
    h.undo();
    const { live } = h;
    const children = h.steps.map(childrenOf);
    const now = { quarterTurns: 3, flipX: true, aspectKey: "custom", customAspect: { w: 1, h: 2.35 } };
    h.mapHistory((state) => ({ ...state, ...now }));
    expect(h.steps.map(h.stateOf)).toEqual([BASE_STATE, ANGLED, ANGLED].map((state) => ({ ...state, ...now })));
    expect(h.stateOf(h.baseline)).toEqual({ ...BASE_STATE, ...now });
    expect(h.steps.map(childrenOf).every((own, i) => own === children[i])).toBe(true);
    expect(h.steps.map(({ cropView }) => cropView.zoom)).toEqual([1, 2, 2]);
    expect(h.index).toBe(1);
    expect(h.live).toBe(live);
  });
});

describe("what another rendition makes of every step, of its geometry", () => {
  const half = (geometry) => ({ ...geometry, crop: { ...geometry.crop, w: geometry.crop.w / 2 } });

  it("is made to the baseline and to what Reset goes back to, and to each step, which go on sharing", () => {
    h.commitLayers([text("a"), text("b")]);
    h.record(withLut(LUT), { zoom: 2 });
    h.record(withMargins({ top: 0.1 }));
    h.undo();
    const { live } = h;
    const before = h.steps.map(({ doc }) => doc);
    h.mapHistory({ mapGeometry: half });
    expect([...h.steps, h.baseline, h.untouched].map((at) => geometryOf(at).crop.w)).toEqual([0.5, 0.5, 0.5, 0.5, 0.5, 0.5]);
    expect([h.live === live, h.index]).toEqual([true, 2]);
    h.steps.forEach(({ doc }, i) => {
      expect(photoOf(doc)).toEqual({ ...photoOf(before[i]), geometry: half(photoOf(before[i]).geometry) });
      expect([photoOf(doc).children, photoOf(doc).adjustments].map((part, n) => part === [photoOf(before[i]).children, photoOf(before[i]).adjustments][n])).toEqual([true, true]);
      expect([boardOf(doc).size, boardOf(doc).fill]).toEqual([boardOf(before[i]).size, boardOf(before[i]).fill]);
    });
    for (const { doc } of h.steps.slice(1)) expect(photoOf(doc).geometry).toBe(photoOf(h.steps[1].doc).geometry);
  });

  it("is what the state's map is, with what is attached to the photo, and of a ratio that is the photo's turned", () => {
    // One of OTHER_SHAPE is too near for its crop to be carried at all.
    const s1 = { w: 4400, h: 3300 };
    const ways = [carryTo, carryGeometryTo].map((carry) => {
      const ENV = { ...envOf(EXIF["Canon R5"]), version: 1 };
      h = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => ENV });
      open();
      h.commitLayers([text("a"), sticker("s", "/s.png")]);
      h.record(withGeometry({ crop: { cx: 0.6, cy: 0.4, w: 0.5, h: 0.3 } }));
      h.command((doc) => rotateArtboard(doc, h.layoutOf(doc)));
      h.commitLayers(withLayer(h.layers, "a", { x: 0.4 }));
      h.undo();
      h.copyNodes(["a"]);
      const were = everyDoc();
      carry(s1);
      everyDoc().forEach((doc, i) => expect(photoOf(doc).geometry.crop.h).toBeLessThan(photoOf(were[i]).geometry.crop.h));
      h.setPhoto({ s1, source: { assetId: 1, path: "/b.jpg" } });
      return [everyDoc(), h.copiedLayers, h.index];
    });
    expect(ways[1]).toEqual(ways[0]);
  });
});

describe("what went from the photo to the artboard and back", () => {
  const memory = () => [h.crossings.depthOf("a"), h.crossings.wasDragged("a"), h.crossings.keptOnPhoto("a")];
  const isAttached = () => !!nodeOf(h.live.doc, "a");
  const dragTo = (x, y) => h.commitLayers(withLayer(h.layers, "a", { x, y }));
  // As a command of the menu's does it: a step, and then what it was.
  const across = (to) => {
    const { doc } = h.live;
    const node = [...photoOf(doc).children, ...placedOf(doc)].find(({ id }) => id === "a");
    const { node: made, depths } = convertNode(node, to, h.contextOf(doc));
    h.command((now) => {
      const without = removeNode(now, "a");
      return putConverted(without, made, (to === "photo" ? placeOnPhoto : placeOnBoard)(without), depths);
    });
    h.crossings.note(doc, h.live.doc, { dragged: false });
  };
  beforeEach(() => {
    h.record({ ...BASE_STATE, canvas: { ...BASE_STATE.canvas, pad: { top: 0, right: 0, bottom: 0.5, left: 0 } } });
    h.commitLayers([text("a")]);
    h.command((doc) => setOcclusion(doc, "a", 0.4));
  });

  it("is known by how far behind the subject it was, whatever is undone", () => {
    expect(memory()).toEqual([undefined, false, false]);
    dragTo(0.3, 1.2);
    expect([isAttached(), ...memory()]).toEqual([false, 0.4, true, false]);
    h.undo();
    expect([isAttached(), ...memory()]).toEqual([true, 0.4, true, false]);
    h.redo();
    dragTo(0.3, 0.4);
    expect([isAttached(), nodeOf(h.live.doc, "a").occlusion?.z]).toEqual([true, 0.4]);
  });

  it("by a command is nothing a drag did, and the other way round", () => {
    across("board");
    expect([isAttached(), ...memory()]).toEqual([false, 0.4, false, false]);
    // What a command put there stays there, dragged over the photo.
    dragTo(0.3, 0.5);
    expect([isAttached(), ...memory()]).toEqual([false, 0.4, false, false]);
    across("photo");
    expect([isAttached(), nodeOf(h.live.doc, "a").occlusion?.z, ...memory()]).toEqual([true, 0.4, 0.4, false, true]);
    dragTo(0.3, 1.2);
    dragTo(0.3, 0.5);
    expect([isAttached(), ...memory()]).toEqual([true, 0.4, true, false]);
  });

  it("is of the photo that is open, in every rendition of it", () => {
    dragTo(0.3, 1.2);
    h.setPhoto({ s1: { w: S1.w / 2, h: S1.h / 2 }, source: { assetId: 1, path: "/a.jpg" } });
    expect(memory()).toEqual([0.4, true, false]);
    across("photo");
    // The next one begins with its panels, with the editor closed in between or not.
    h.setPhoto({ s1: OTHER_SHAPE, source: { assetId: 2, path: "/b.jpg" }, slices: BLANK_SLICES });
    expect(memory()).toEqual([undefined, false, false]);
    create();
    open();
    h.commitLayers([text("a")]);
    across("board");
    expect(memory()).toEqual([null, false, false]);
    h.end();
    expect(memory()).toEqual([undefined, false, false]);
  });

  it("is told to a command, with an env there always is", () => {
    const nothing = createEditHistory({ get: () => view, set: () => {} }, { env: () => null });
    nothing.setPhoto({ s1: S1, source: { assetId: 1, path: "/a.jpg" } });
    for (const edits of [h, nothing]) {
      const ctx = edits.contextOf(edits.live.doc);
      expect(ctx.layout).toBe(edits.layoutOf(edits.live.doc));
      expect([typeof ctx.env.measure, typeof ctx.measure, ctx.blobs, ctx.crossings]).toEqual(["function", "function", edits.blobs, edits.crossings]);
    }
  });

  it("is told with where everything is in any document of the edit", () => {
    const { layoutOf } = h.contextOf(h.live.doc);
    const { pad } = boardOf(h.live.doc).size;
    const other = setMargins(h.live.doc, { ...pad, top: pad.top + 0.1 });
    expect(layoutOf(h.live.doc)).toBe(h.layoutOf(h.live.doc));
    expect(layoutOf(other)).toBe(h.layoutOf(other));
    expect(layoutOf(other).size.h).toBeCloseTo(layoutOf(h.live.doc).size.h + 0.1, 9);
  });
});

describe("the end", () => {
  it("leaves nothing", () => {
    h.record(ANGLED, { zoom: 3 });
    h.commitLayers([sticker("ink", pixels("ink"))]);
    h.commitLayersCoalesced([text("a")], "a:text");
    h.end();
    expect([h.layers, h.state, h.steps, h.index, h.baseline, view, h.blobs.size()]).toEqual([[], BASE_STATE, [], -1, null, { zoom: 1 }, 0]);
    h.flushLayerCommit();
    h.undo();
    expect(h.steps).toEqual([]);
  });

  it("is where the next photo begins, of its own shape or the same", () => {
    for (const s1 of [S1, OTHER_SHAPE, { w: 1000, h: 1000 }]) {
      h.record({ ...ANGLED, lut: LUT });
      h.commitLayers([text("a")]);
      h.end();
      open(s1, `/${s1.w}.jpg`);
      expect([h.layers, h.state, h.index]).toEqual([[], BASE_STATE, 0]);
      for (const doc of everyDoc()) {
        expect(boardOf(doc).name).toBe(`${s1.w}.jpg`);
        expect(Object.values(doc.sources).map(({ path, s1Aspect }) => [path, s1Aspect])).toEqual([[`/${s1.w}.jpg`, s1.w / s1.h]]);
      }
    }
  });
});

describe("what is wrong with a document", () => {
  // A box that reaches past a photo at an angle.
  const past = (patch) => ({ ...BASE_STATE, freeAngle: 7, ...patch });

  it("is written down when it becomes a step, once, and the step is there", () => {
    expect(h.problems).toEqual([]);
    h.apply(past());
    expect(h.problems).toEqual([]);
    h.commitCurrent();
    expect(h.problems).toEqual([{ code: "crop-fits", path: expect.stringContaining("geometry.crop") }]);
    expect(h.index).toBe(1);
    h.record(past({ freeAngle: 8 }));
    h.undo();
    h.redo();
    h.setPhoto({ s1: OTHER_SHAPE });
    expect(h.problems).toHaveLength(1);
    h.undo();
    h.undo();
    expect(h.state).toEqual(BASE_STATE);
  });

  it("is not of the next photo", () => {
    h.record(past());
    const seen = h.problems;
    h.end();
    open();
    expect(h.problems).toEqual([]);
    expect(seen).toHaveLength(1);
  });

  it("is at most twenty things", () => {
    const layers = Array.from({ length: 30 }, (_, i) => text(`t${i}`, { x: NaN }));
    h.commitLayers(layers);
    expect(h.problems).toHaveLength(20);
    h.record(past());
    expect(h.problems).toHaveLength(20);
  });
});

describe("pixels", () => {
  it("of two hundred colours of a handwriting are those of the steps there are", () => {
    h.commitLayers([sticker("ink", pixels("0"))]);
    let most = 0;
    for (let i = 1; i <= 200; i += 1) {
      h.commitLayersCoalesced([{ ...h.layers[0], stickerPath: pixels(i) }], "ink:fill");
      most = Math.max(most, h.blobs.size());
    }
    h.flushLayerCommit();
    expect([most, h.blobs.size()]).toEqual([2, 2]);
    h.undo();
    expect(h.layers[0].stickerPath).toBe(pixels("0"));
    h.redo();
    expect(h.layers[0].stickerPath).toBe(pixels("200"));
  });

  it("of a sticker that is copied are kept while it is, though no step has it any more", () => {
    h.commitLayers([sticker("cat", pixels("cat"))]);
    h.copyNodes(["cat"]);
    h.undo();
    h.commitLayers([text("t")]);
    expect(h.blobs.size()).toBe(1);
    expect(h.copiedLayers[0].stickerPath).toBe(pixels("cat"));
    h.commitLayers([...h.layers, { ...h.copiedLayers[0], id: "pasted" }]);
    expect(h.layers.find(({ id }) => id === "pasted").stickerPath).toBe(pixels("cat"));
    // The paste undone and something else copied: nothing has them.
    h.undo();
    h.copyNodes(["t"]);
    h.commitLayers([text("t", { x: 0.6 })]);
    expect(h.blobs.size()).toBe(0);
  });

  it("go with the step that falls off, and with those that cannot be done again", () => {
    h.commitLayers([sticker("ink", pixels("0"))]);
    for (let i = 1; i <= 100; i += 1) h.commitLayers([{ ...h.layers[0], stickerPath: pixels(i) }]);
    expect([h.steps.length, h.blobs.size()]).toEqual([80, 80]);
    for (let i = 0; i < 79; i += 1) h.undo();
    expect(h.blobs.size()).toBe(80);
    h.commitLayers([{ ...h.layers[0], x: 0.6 }]);
    expect([h.steps.length, h.blobs.size()]).toEqual([2, 1]);
  });
});

describe("what is the same is the same object", () => {
  it("to who goes by the edit: read again, or a write of nothing", () => {
    h.record(ANGLED);
    h.commitLayers([text("a")]);
    const { live } = h;
    h.apply(structuredClone(h.state));
    h.applyLayers(structuredClone(h.layers));
    h.commitCurrent();
    expect(h.live).toBe(live);
    expect(sets).toEqual([]);
    h.apply({ ...h.state, flipX: true }, { zoom: 2 });
    expect(h.live).not.toBe(live);
    expect(sets).toEqual([2]);
  });

  // Turned over both ways and round: the same picture.
  it("and of turns that come to the same orientation, which is no step", () => {
    const { live, state } = h;
    h.record({ ...BASE_STATE, quarterTurns: 2, flipX: true, flipY: true });
    expect(h.live).toBe(live);
    expect(h.state).toBe(state);
    expect(h.index).toBe(0);
  });

  it("and each orientation is read in one way, whatever there was before", () => {
    const all = [0, 1, 2, 3].flatMap((quarterTurns) => [false, true].flatMap((flipX) => [false, true].map((flipY) => ({ quarterTurns, flipX, flipY }))));
    for (const from of all) {
      for (const to of all) {
        h.apply({ ...BASE_STATE, ...from });
        h.record({ ...BASE_STATE, ...to });
        expect(h.state).toEqual({ ...BASE_STATE, ...d4ToLegacy(d4FromLegacy(to)) });
        expect(h.state.flipY).toBe(false);
      }
    }
  });

  it("a layer put back is the step's own node, also at an angle in between", () => {
    h.commitLayers([text("a"), text("b")]);
    const { doc } = h.live;
    h.apply({ ...h.state, freeAngle: 3 });
    const { x } = h.layers[0];
    h.applyLayers(withLayer(h.layers, "a", { x: 0.9 }));
    h.applyLayers(withLayer(h.layers, "a", { x }));
    h.apply({ ...h.state, freeAngle: 0 });
    expect(nodeOf(h.live.doc, "a")).toBe(nodeOf(doc, "a"));
    h.commitCurrent();
    expect(h.index).toBe(1);
  });

  it("a geometry put back is the step's own, with its nodes", () => {
    h.record(ANGLED);
    h.commitLayers([text("a")]);
    const { doc } = h.live;
    h.apply({ ...h.state, freeAngle: 9 });
    h.apply({ ...h.state, freeAngle: 7 });
    expect(photoOf(h.live.doc).geometry).toBe(photoOf(doc).geometry);
    expect(nodeOf(h.live.doc, "a")).toBe(nodeOf(doc, "a"));
  });

  it("a LUT put back under another name is the step's own", () => {
    h.record({ ...BASE_STATE, lut: LUT });
    const { doc } = h.live;
    h.apply({ ...h.state, lut: { ...LUT, name: "M", strength: 0.5 } });
    h.apply({ ...h.state, lut: { ...LUT, name: "M" } });
    expect(photoOf(h.live.doc).adjustments).toBe(photoOf(doc).adjustments);
    expect(h.state.lut.name).toBe("L");
  });

  it("the steps share their nodes after what was made to all of them", () => {
    h.record(ANGLED);
    h.commitLayers([text("a"), text("b")]);
    h.commitLayers(withLayer(h.layers, "a", { x: 0.6 }));
    const before = h.steps.map(childrenOf);
    h.mapHistory((state) => ({ ...state, crop: { ...state.crop, cx: 0.45 } }));
    expect(h.steps.map(childrenOf).every((own, i) => own === before[i])).toBe(true);
    expect(h.stateOf(h.baseline).crop.cx).toBe(0.45);
  });

  it("and what is made to every node is the same node in all of them", () => {
    h.commitLayers([text("a"), text("b")]);
    h.commitLayers(withLayer(h.layers, "a", { x: 0.6 }));
    h.record({ ...h.state, lut: LUT });
    h.applyLayers(withLayer(h.layers, "b", { x: 0.9 })); // no step yet
    h.mapHistory((state) => state, carriedNodes({ width: 1500, height: 1000 }, { width: 1500, height: 844 }, true));
    const docs = [...h.steps, h.live].map(({ doc }) => doc);
    expect(nodeOf(docs[2], "b")).toBe(nodeOf(docs[1], "b"));
    expect(nodeOf(docs[2], "a")).not.toBe(nodeOf(docs[1], "a"));
    expect(photoOf(docs[3]).children).toBe(photoOf(docs[2]).children);
    expect(nodeOf(docs[4], "a")).toBe(nodeOf(docs[3], "a"));
    expect(nodeOf(docs[4], "b")).not.toBe(nodeOf(docs[3], "b"));
    h.applyLayers(h.layersOf(h.steps[3]));
    expect(h.live.doc).toEqual(h.steps[3].doc);
    h.commitCurrent();
    expect(h.index).toBe(3);
  });

  it("nothing is written into", () => {
    for (const doc of everyDoc()) deepFreeze(doc);
    h.record({ ...ANGLED, lut: LUT });
    h.commitLayers([text("a"), sticker("ink", pixels("ink"))]);
    for (const doc of everyDoc()) deepFreeze(doc);
    h.mapHistory((state) => ({ ...state, crop: { ...state.crop, cx: 0.45 } }));
    h.setPhoto({ s1: OTHER_SHAPE });
    for (const doc of everyDoc()) deepFreeze(doc);
    h.setPhoto({ s1: { w: 3240, h: 2160 } });
    h.undo();
    h.commitLayers([]);
    expect(h.layers).toEqual([]);
  });
});

describe("an edit that was saved, opened again", () => {
  // Saved of the photo where it was, with pictures and a frame, and opened on one that has
  // moved, with slices the photo opens with.
  const SLICES = { ...BLANK_SLICES, aspectKey: "4:5" };
  let saved;
  function reopen(doc = saved, options) {
    create();
    h.setPhoto({ s1: S1, source: { assetId: 7, path: "/moved/b.jpg" }, slices: SLICES });
    h.open(doc, options);
  }
  beforeEach(() => {
    h.record({ ...ANGLED, quarterTurns: 1, lut: LUT });
    h.commitLayers([text("a"), text("b")]);
    saved = structuredClone(h.live.doc);
    reopen();
  });

  it("is its first step, with nothing behind it and nothing edited", () => {
    expect([h.index, h.steps.length]).toEqual([0, 1]);
    expect(h.baseline.doc).toBe(h.live.doc);
    expect(docEquals(h.steps[0].doc, h.live.doc)).toBe(true);
    expect(h.live.doc.artboards[0].children).toEqual(saved.artboards[0].children);
    expect(h.problems).toEqual([]);
    h.undo();
    expect([h.index, h.live.doc]).toEqual([0, h.baseline.doc]);
    expect(view.zoom).toBe(1);
  });

  it("is of the photo there is: where that is, and which one", () => {
    expect(h.live.doc.sources).toEqual({ s1: expect.objectContaining({ assetId: 7, path: "/moved/b.jpg" }) });
    expect(validateDoc(h.live.doc)).toEqual([]);
  });

  it("leaves the crop panel's Reset the photo with nothing done to it", () => {
    expect(h.stateOf(h.untouched)).toEqual(BASE_STATE);
    expect(h.stateOf(h.baseline)).toMatchObject({ quarterTurns: 1, freeAngle: 7, lut: LUT });
    // An ordinary photo is opened with nothing done to it: one and the same.
    create();
    open();
    expect(h.untouched).toBe(h.baseline);
    h.end();
    expect(h.untouched).toBe(null);
  });

  it("has the slices it was saved with, or without any those the photo opens with", () => {
    const slicesOf = ({ doc }) => boardOf(doc).slices;
    expect([boardOf(saved).slices, slicesOf(h.live), slicesOf(h.baseline)]).toEqual([null, SLICES, SLICES]);
    const own = { ...SLICES, aspectKey: "1:1", auto: false, count: 3 };
    reopen({ ...saved, artboards: [{ ...boardOf(saved), slices: own }] });
    expect(slicesOf(h.live)).toMatchObject({ aspectKey: "1:1", count: 3 });
  });

  it("of a photo of another shape is without its turns and its crop, and with the rest", () => {
    reopen(saved, { resetsCrop: true });
    expect(h.state).toEqual({ ...BASE_STATE, lut: LUT });
    expect(childrenOf(h.live).map(({ id, frac, x }) => [id, frac ?? x])).toEqual(photoOf(saved).children.map(({ id, frac, x }) => [id, frac ?? x]));
    expect(h.baseline.doc).toBe(h.live.doc);
    expect(h.index).toBe(0);
  });

  it("goes on in another rendition of the photo, Reset's state too", () => {
    const wider = { w: 1500, h: 844 };
    h.setPhoto({ s1: wider });
    carryTo(wider);
    expect(h.live.doc.sources.s1.s1Aspect).toBeCloseTo(1500 / 844, 3);
    expect(h.untouched.doc.sources).toEqual(h.live.doc.sources);
    const reset = h.stateOf(h.untouched);
    expect(h.layers.map(({ text: words }) => words)).toEqual(["a", "b"]);
    // As it is of a photo that is opened as it is.
    create();
    open();
    h.setPhoto({ s1: wider });
    carryTo(wider);
    expect(reset).toEqual(h.stateOf(h.baseline));
  });

  it("lets go of nothing it does not know: a node hidden by its user stays", () => {
    const hidden = setNodeFields(saved, "b", { visible: false });
    reopen(hidden);
    expect(nodeOf(h.live.doc, "b").visible).toBe(false);
    expect(h.layers.map(({ id }) => id)).toEqual(["a"]);
  });
});

describe("the orientation, the angle and the box", () => {
  const docOf = (patch) => docFromLegacy({ editorState: { ...ANGLED, ...patch }, layers: [] }, { s1: S1, blobs: h.blobs, env: NO_ENV });

  it("are what one zoom is of", () => {
    const doc = docOf();
    for (const same of [doc, docOf(), docOf({ aspectKey: "1:1", lut: LUT }), docOf({ quarterTurns: 2, flipX: true, flipY: true })]) expect(sameView(doc, same)).toBe(true);
    for (const patch of [{ flipX: true }, { quarterTurns: 1 }, { quarterTurns: 2 }, { freeAngle: 7.1 }]) expect(sameView(doc, docOf(patch))).toBe(false);
    for (const key of ["cx", "cy", "w", "h"]) expect(sameView(doc, docOf({ crop: { ...ANGLED.crop, [key]: 0.4 } }))).toBe(false);
    expect(sameView(doc, patchPhoto(doc, { style: { radius: 1, shadow: 0 } }))).toBe(true);
  });
});
