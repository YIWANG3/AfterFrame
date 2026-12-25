// The history by itself: the photo it is of, its beginning and its end, what it shares
// and what it keeps, where a run of layer edits ends, and whose the crop tool's zoom is.
// (Any order of edits: editHistory.sequences.test.js.)

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_FEATHER, createGroup, createTextLayer, deepFreeze, docEquals, validateDoc, valueEquals } from "../../../../shared/editDocument.mjs";
import { d4FromLegacy, d4ToLegacy, mirrorGeometry, turnGeometry } from "../../../../shared/editGeometry.mjs";
import { patchPhotoStyle } from "../photoStyle";
import { carriedNodes, turnEdit } from "../state/cropGestures";
import { resolveTokens } from "../render/frameRender";
import { newGroupId } from "../textState";
import { rotateArtboard, setExportScale } from "./artboardCommands";
import { createBoardLayout, layOutColoured } from "./boardLayout";
import { lutOf, sameEditState, setBackground, setCrop, setFill, setLut, setMargins, setPhotoStyle, setRatio } from "./canvasCommands";
import { addAttached, boardOf, featherOf, patchPhoto, photoOf, removeNode, setGeometry, setNodeFields, setOcclusion } from "./commands";
import { componentFromBuiltin } from "./components";
import { componentOf, detachElement, frameOf, patchOverride, placedOf, restoreAll, restoreElement, setOverride, unitOf, withCameraPad } from "./frameCommands";
import { resolveArtboard } from "./layout";
import { deleteNodes } from "./layerCommands";
import { createEditHistory, sameView } from "./editHistory";
import { setLook, setWords } from "./fieldCommands";
import { anchorFrames, newPicture, newText, newWash, placeOfAnchor, turnedWidth } from "./newNodes";
import { UPRIGHT, blankDoc, photoDoc } from "./photoDoc";
import { takeSource } from "./photoSources";
import { drawnPath, pictureRef } from "./pictures";
import { seenLeaves, seenNode, shownNode, takenAlong } from "./seenNodes";
import { setSliceAspect, setSliceCount, setSliceRegion } from "./slices";
import { convertNode, placeOnBoard, placeOnPhoto, putConverted } from "./sides";
import { gathered, idsOn, placeIn } from "./nodeTree";
import { startGesture, transformed } from "./transformNodes";
import { adding, carryOver, copiedOf, movedTo, numbersOf, onOutput, onTurned, put, settingsOf, withGeometry } from "./testing/edit";
import { putNodes } from "./testing/givenNodes";
import { EXIF, envOf, stubbedDocument } from "./testing/todaysFrame";
import { BASE_STATE, carryState, cloneState } from "./testing/v1Edit";

const S1 = { w: 6048, h: 4024 };
const PHOTO = { s1: S1, source: { assetId: 1, path: "/a.jpg" } };
const OTHER_SHAPE = { w: 1620, h: 1080 };
const ANGLED = { angle: 7, crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 } };
const LUT = { id: "l", name: "L", strength: 0.4 };
const pixels = (what) => `data:image/png;base64,${what}`;

// Panels as the split tool opens a photo with them.
const BLANK_SLICES = { kind: "row", aspectKey: "3:4", auto: true, count: null, custom: { w: 3, h: 4 }, region: null };

// What the user puts on the photo, at a point { x, y } of it, and on the artboard, at one of that.
const words = (id, look) => newText({ text: id, glow: true, ...look }, { id });
const text = (id, { x = 0.3, y = 0.4, ...look } = {}) => ({ ...words(id, look), anchor: { u: x, v: y } });
const onBoard = (id, { x = 0.3, y = 0.4, ...look } = {}) => ({ ...words(id, look), at: [x, y] });
const sticker = (id, src) => ({ ...newPicture({ name: "c", natural: { w: 9, h: 6 } }, { scale: 0.2 }, { id }), src, anchor: { u: 0.3, v: 0.4 } });
const wash = (id) => newWash({ edge: "left", coverage: 0.4 }, { id, name: "w" });
const builtin = (id) => componentFromBuiltin({ id });
// What an artboard is laid out with where nothing is known of the photo.
const NO_ENV = { measure: () => 0, version: 0 };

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
const open = (s1 = S1, path = "/a.jpg") => h.seed({ s1, source: { assetId: 1, path } });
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
const lutNow = () => lutOf(photoOf(h.live.doc).adjustments);
// All there is of a photo nothing is done to but what is put on it, written out: blankDoc makes
// it, and is held to it here.
const BLANK = {
  geometry: { orient: { q: 0, flop: false }, angle: 0, crop: { cx: 0.5, cy: 0.5, w: 1, h: 1 }, aspect: "free", customAspect: null, overflow: false, warp: null },
  adjustments: [],
  style: null,
  size: { mode: "hug", target: "photo", pad: { top: 0, right: 0, bottom: 0, left: 0 }, aspect: null },
  fill: null,
};
const leavesIn = ({ doc } = h.live, edits = h) => seenLeaves(doc, edits.layoutOf(doc));
const idsOf = (nodes) => nodes.map(({ id }) => id);
// Something attached to the photo as it is seen on the photo as that is turned (testing/edit.js).
const seen = (id, { doc } = h.live) => onTurned(h, id, doc);

// What is done, as the history takes it: `make(doc, { head })`.
const both = (...makes) => (doc, how) => makes.reduce((out, make) => make(out, how), doc);
const withLut = (lut) => (doc, { head }) => setLut(doc, lut, head);
const withMargins = (pad) => (doc, { head }) => setMargins(doc, { ...boardOf(doc).size.pad, ...pad }, head);
const styled = (style) => (doc, { head }) => setPhotoStyle(doc, style, head);
const add = (...nodes) => put(h, nodes);
const putAt = (id, place) => movedTo(h, id, place);
// As a panel writes a field, to what the current step has it at too.
const looked = (id, patch) => (doc, { head }) => setLook(doc, id, patch, { ctx: h.contextOf(doc), head });
const typed = (id, given) => (doc) => setWords(doc, id, given, { ctx: h.contextOf(doc) });
const drawnOf = (id, path) => (doc) => setNodeFields(doc, id, { source: pictureRef(path, h.blobs) });
const allGone = (doc) => deleteNodes(doc, [...idsOn(doc, "photo"), ...idsOn(doc, "board")]);
// As a drag moves them, and lets go: `path`, where to, from where they were.
const dragged = (ids, ...path) => {
  const { doc } = h.live;
  const gesture = startGesture(doc, ids, h.contextOf(doc));
  for (const dx of path) h.applyDoc((now) => transformed(now, gesture, Object.fromEntries(ids.map((id) => [id, { dx, dy: 0 }])), { judges: "drag" }));
};

// What another rendition of the photo leaves alone.
const said = () => [
  h.index, ...[h.live, ...h.steps, h.baseline].map(({ doc }) => ({ ...boardOf(doc), name: null })), ...h.steps.map(({ cropView }) => cropView),
];
// What carries what is on the photo to a rendition of another shape (useCarriedCrop).
const carryTo = (s1, from = S1) => carryOver(h, from, s1);

// A layer of the user's by its numbers, and what was copied (testing/edit.js).
const layerOf = (id) => numbersOf(h, id);
const copied = () => copiedOf(h);

// v1's ways, for the few cases that hold the two against each other, and go with them.
function carryStateTo(s1, from = S1) {
  const [was, is] = [from, s1].map(({ w, h: height }) => ({ width: w / 4, height: height / 4 }));
  const carry = (state) => carryState(state, was, is, true);
  const live = carry(h.state);
  h.mapHistory(carry, carriedNodes(was, is, true));
  h.apply(live, { stash: false, carried: true });
}

describe("the beginning", () => {
  it("is a photo nothing was done to", () => {
    expect(settingsOf(h.live)).toEqual(BLANK);
    expect(childrenOf(h.live)).toEqual([]);
    for (const doc of everyDoc()) {
      expect(doc).toEqual(blankDoc(PHOTO));
      expect(settingsOf({ doc })).toEqual(BLANK);
    }
    expect(h.steps).toHaveLength(1);
    expect(h.index).toBe(0);
  });

  it("where nothing is laid out (an env of null) is as where nobody says what it is", () => {
    const nothing = createEditHistory({ get: () => view, set: () => {} }, { env: () => null });
    nothing.seed(PHOTO);
    for (const edits of [h, nothing]) {
      edits.applyTemplate(builtin("bar-id"), { exif: EXIF["Canon R5"] });
      put(edits, [onBoard("own", { align: "left" })]);
    }
    expect(idsOf(leavesIn())).toContain("own");
    expect(nothing.live.doc).toEqual(h.live.doc);
    expect(leavesIn(nothing.live, nothing)).toEqual(leavesIn());
    expect(nothing.layoutOf(nothing.live.doc)).toEqual(h.layoutOf(h.live.doc));
  });

  it("without a photo has no step and no baseline, and leaves the zoom alone", () => {
    create();
    expect([settingsOf(h.live), childrenOf(h.live), h.steps, h.index, h.baseline, h.problems, sets]).toEqual([BLANK, [], [], -1, null, [], []]);
    h.undo();
    h.redo();
    expect(h.index).toBe(-1);
  });

  it("can be of another rendition by the time there is something it was opened with", () => {
    create();
    const sourceOf = (doc) => Object.values(doc.sources).map(({ path }) => path);
    for (const [s1, path] of [[S1, "/a.jpg"], [{ w: 3024, h: 2012 }, "/b.jpg"], [OTHER_SHAPE, "/c.jpg"]]) {
      h.setPhoto({ s1, source: { assetId: 1, path } });
      h.mapHistory({ mapGeometry: (geometry) => ({ ...geometry, aspect: "1:1" }) });
      expect(sourceOf(h.live.doc)).toEqual([path]);
      expect([h.steps, h.baseline, settingsOf(h.live)]).toEqual([[], null, BLANK]);
    }
    open(S1, "/d.jpg");
    for (const doc of everyDoc()) expect(sourceOf(doc)).toEqual(["/d.jpg"]);
  });

  it("is after what was added while there was no photo yet", () => {
    create();
    h.applyDoc(adding(h, [text("early"), sticker("cat", pixels("cat")), wash("w")]));
    const early = childrenOf(h.live);
    open();
    expect(idsOf(early)).toEqual(["early", "cat", "w"]);
    expect(childrenOf(h.live)).toEqual(early);
    expect(h.steps).toHaveLength(1);
    expect(childrenOf(h.steps[0])).toEqual(early);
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
      expect(settingsOf({ doc })).toEqual(BLANK);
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
    h.applyDoc(adding(h, [text("early"), sticker("cat", pixels("cat"))]));
    const early = childrenOf(h.live);
    h.apply(withMargins({ top: 0.3 }));
    h.apply(withLut(LUT));
    h.seed(photo(S1));
    expect(idsOf(early)).toEqual(["early", "cat"]);
    expect([childrenOf(h.live), settingsOf(h.live)]).toEqual([early, BLANK]);
    expect([h.steps.length, h.isEdited(h.live)]).toEqual([1, true]);
    expect(h.baseline.doc).toEqual(blankDoc(photo(S1)));
    expect(settingsOf(h.baseline)).toEqual(BLANK);
  });

  it("is another photo's after one is left", () => {
    h.record(withLut(LUT));
    h.end();
    h.seed(photo(OTHER_SHAPE, "/b.jpg"));
    expect(everyDoc().map((doc) => Object.values(doc.sources)[0].path)).toEqual(["/b.jpg", "/b.jpg", "/b.jpg"]);
    expect(settingsOf(h.live)).toEqual(BLANK);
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
    h.apply(withLut(LUT));
    h.commitCurrent();
    h.record(withMargins(pad));
    add(text("a"));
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
    const from = h.live.doc;
    const { geometry } = photoOf(from);
    const cropTo = (crop) => (doc, { head }) => setCrop(doc, { ...geometry, crop }, { head, from });
    h.apply(cropTo({ cx: 0.4, cy: 0.55, w: 0.7, h: 0.9 }), { from });
    expect(geometryOf(h.live).overflow).toBe(false);
    h.apply(cropTo({ ...OUT }), { from, stash: false });
    h.commitCurrent();
    expect(docEquals(h.live.doc, from)).toBe(true);
    expect(h.steps).toHaveLength(2); // no step of its own
    h.record(withGeometry({ crop: { cx: 0.4, cy: 0.55, w: 0.7, h: 0.9 } }));
    expect(geometryOf(h.live).overflow).toBe(false);
    h.undo();
    expect(geometryOf(h.live)).toMatchObject({ crop: OUT, overflow: true });
    expect(h.problems).toEqual([]);
  });

  it("is carried over to a rendition of another shape as it is", () => {
    h.setPhoto({ s1: { w: 4400, h: 3300 }, source: { assetId: 1, path: "/b.jpg" } });
    carryTo({ w: 4400, h: 3300 });
    expect(geometryOf(h.live).overflow).toBe(true);
    for (const doc of everyDoc()) expect(validateDoc(doc)).toEqual([]);
  });
});

describe("another rendition of the photo", () => {
  it("of the same shape is only another source", () => {
    add(text("a"));
    h.undo();
    const parts = () => [childrenOf(h.live), ...Object.values(settingsOf(h.live)), ...h.steps.map(({ doc }) => boardOf(doc)), boardOf(h.live.doc), boardOf(h.baseline.doc)];
    const before = parts();
    h.setPhoto({ s1: { w: 3024, h: 2012 }, source: { assetId: 1, path: "/b.jpg" } });
    expect(parts().every((part, i) => part === before[i])).toBe(true);
    for (const doc of everyDoc()) expect(Object.values(doc.sources).map(({ path }) => path)).toEqual(["/b.jpg"]);
    // What is made later, too.
    h.redo();
    h.open(h.live.doc);
    for (const doc of [...everyDoc(), h.untouched.doc]) expect(Object.values(doc.sources).map(({ path }) => path)).toEqual(["/b.jpg"]);
    expect(h.steps).toHaveLength(2);
  });

  describe("of another shape", () => {
    beforeEach(() => {
      // One that was opened with a crop and a ratio of its own.
      create();
      h.setPhoto(PHOTO);
      h.open(withGeometry({ ...ANGLED, aspect: "1:1" })(blankDoc(PHOTO), { head: null }));
      h.record(both(withGeometry({ ...ANGLED, aspect: "free" }), withLut(LUT)), { zoom: 3 });
      add(text("a"), wash("w"), sticker("s", "/s.png"), sticker("ink", pixels("ink")), onBoard("f"));
      h.command(putAt("a", { x: 0.6 }));
      h.record(withLut({ ...LUT, strength: 0.8 }));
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
      expect(seen("a").x).not.toBe(0.6);
      // As they are read by who knows of no other shape.
      const { doc } = h.live;
      const frames = anchorFrames(photoOf(doc).geometry, OTHER_SHAPE);
      expect(h.layoutOf(doc)).toEqual(createBoardLayout({ s1: OTHER_SHAPE, blobs: h.blobs, env: () => NO_ENV }).layoutOf(doc));
      for (const id of ["a", "s", "ink"]) { // a wash has no place of its own
        const { x, y } = placeOfAnchor(nodeOf(doc, id).anchor, frames);
        expect(seen(id).x).toBeCloseTo(x, 9);
        expect(seen(id).y).toBeCloseTo(y, 9);
      }
    });

    it("is no step, and the way back and on is there", () => {
      h.setPhoto({ s1: OTHER_SHAPE });
      h.commitCurrent();
      expect([h.index, h.steps.length]).toEqual([3, 5]);
      h.redo();
      expect(lutNow().strength).toBe(0.8);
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
      const [one, next] = [h.steps[3], h.steps[4]].map((step) => leavesIn(step));
      expect(one).toHaveLength(5);
      one.forEach((leaf, i) => expect(leaf).toBe(next[i]));
      expect(h.blobs.size()).toBe(1);
    });

    it("is another edit to who goes by the object, which reads its own", () => {
      const was = h.live;
      const [layout, leaves] = [h.layoutOf(was.doc), leavesIn()];
      h.setPhoto({ s1: OTHER_SHAPE });
      expect(h.live).not.toBe(was);
      // The one before is of the shape it was of, and says what it said.
      expect([was.doc, h.live.doc].map(({ sources }) => sources.s1.s1Aspect)).toEqual([S1.w / S1.h, 1.5]);
      expect(idsOf(leaves)).toEqual(["a", "w", "s", "ink", "f"]);
      seenLeaves(was.doc, layout).forEach((leaf, i) => expect(leaf).toBe(leaves[i]));
      expect(h.layoutOf(h.live.doc)).not.toBe(layout);
      expect(h.layoutOf(h.live.doc)).toBe(h.layoutOf(h.live.doc));
    });

    it("there and back moves no number", () => {
      const before = said();
      const placesNow = () => ["a", "s", "ink"].map((id) => [seen(id).x, seen(id).y].map((value) => Number(value.toFixed(12))));
      const places = placesNow();
      for (let i = 1; i <= 20; i += 1) {
        h.setPhoto({ s1: i % 2 ? OTHER_SHAPE : S1 });
        expect(said()).toEqual(before);
      }
      expect(placesNow()).toEqual(places);
    });

    it("keeps an edit that is no step yet", () => {
      h.applyDoc(putAt("a", { x: 0.7 }));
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
      for (const x of [0.71, 0.72]) h.commandCoalesced("a:x", putAt("a", { x }));
      h.setPhoto({ s1: OTHER_SHAPE });
      expect(h.index).toBe(3);
      h.flushLayerCommit();
      expect(h.index).toBe(4);
      h.undo();
      expect(h.live.doc).toBe(h.steps[3].doc);
    });

    it("keeps the softness of every step, with the mask it is of", () => {
      h.setFeather(0.3);
      h.command((doc) => setOcclusion(doc, "a", 0.4));
      h.setFeather(0.2);
      h.command(allGone);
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
      expect(leavesIn()).toHaveLength(5);
    });

    it("comes to the same before and after its crop is carried over", () => {
      const result = (...writes) => {
        create();
        open();
        h.record(withGeometry(ANGLED));
        add(text("a"), wash("w"));
        h.setFeather(0.3);
        for (const write of writes) write();
        return [said(), childrenOf(h.live), seen("a")];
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
      h.record(withGeometry({ orient: { q: quarterTurns, flop: false }, angle: freeAngle, crop: ANGLED.crop }));
      add(text("a"));
      add(text("b"));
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
    h.record(both(withGeometry({ ...ANGLED, orient: { q: 1, flop: false } }), withLut(LUT)));
    add(text("a"), sticker("ink", pixels("ink")));
    const base = { ...BASE_STATE, quarterTurns: 3, flipX: true, aspectKey: "custom", customAspect: { w: 1, h: 2.35 } };
    h.setBaseline(base);
    expect(h.stateOf(h.baseline)).toEqual(base);
    expect(h.layersOf(h.baseline)).toEqual([]);
    expect([h.index, h.steps.length]).toEqual([2, 3]);
  });
});

describe("a run of layer edits", () => {
  beforeEach(() => {
    add(text("a"));
    for (const x of [0.5, 0.6]) h.commandCoalesced("a:x", putAt("a", { x }));
  });

  it("is a step of its own once another one begins", () => {
    h.commandCoalesced("a:y", putAt("a", { y: 0.9 }));
    expect(h.index).toBe(2);
    h.flushLayerCommit();
    expect(h.index).toBe(3);
    h.undo();
    expect([seen("a").x, seen("a").y]).toEqual([0.6, 0.4]);
    h.undo();
    expect(seen("a").x).toBe(0.3);
  });

  it("goes on waiting when something is made to every step", () => {
    h.mapHistory({ mapGeometry: (geometry) => ({ ...geometry, aspect: "1:1" }) });
    expect(h.index).toBe(1);
    h.flushLayerCommit();
    expect(h.index).toBe(2);
    expect(seen("a", h.steps[2]).x).toBe(0.6);
  });
});

// The inspector's writes of a node its eye hides (U2): commands, which a run of one
// signature makes one step of, as of the layers.
describe("a run of commands", () => {
  const sized = (fontSize) => (doc) => setNodeFields(doc, "a", { fontSize });
  const sizeOf = () => nodeOf(h.live.doc, "a").fontSize;
  beforeEach(() => {
    add(text("a"));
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
    h.commandCoalesced("a:x", putAt("a", { x: 0.6 }));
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
    add(text("a"));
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
    add(text("a"));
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
    ["the state", () => h.apply(withLut(LUT))],
    ["a layer", () => h.applyDoc(putAt("a", { y: 0.9 }))],
  ])("goes on waiting while %s is changed and is no step yet", (_what, change) => {
    add(text("a"));
    h.commandCoalesced("a", putAt("a", { x: 0.6 }));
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
    add(text("a"));
    if (isFramed) h.applyTemplate(builtin("camera-screen"), { exif: EXIF["Canon R5"] });
    const frame = frameOf(h.live.doc);
    h.commandCoalesced("a:text", typed("a", "ab"));
    command();
    h.undo();
    expect(frameOf(h.live.doc)).toBe(frame);
    expect(nodeOf(h.live.doc, "a").text).toBe("ab");
  });
});

// The arrow keys (EditorOverlay's nudge): a key held down repeats, and is one step.
describe("what the arrow keys move", () => {
  const nudge = (ids, by) => h.nudge(ids, (doc) => ids.reduce((out, id) => {
    const { u, v } = nodeOf(out, id).anchor;
    return setNodeFields(out, id, { anchor: { u: u + by, v } });
  }, doc));
  beforeEach(() => add(text("a"), text("b")));

  it("held down, is one step however many times it repeats; one undo takes it all back", () => {
    for (let i = 0; i < 12; i += 1) nudge(["a"], 0.01);
    expect(h.index).toBe(1);
    h.endNudge();
    expect([h.index, h.steps.length]).toEqual([2, 3]);
    expect(seen("a").x).toBeCloseTo(0.42, 12);
    h.undo();
    expect(seen("a").x).toBe(0.3);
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
    expect(["a", "b"].map((id) => seen(id).x)).toEqual([expect.closeTo(0.33, 12), expect.closeTo(0.31, 12)]);
  });

  it("ends with what is done next, and its key let go of then ends nothing of that", () => {
    nudge(["a"], 0.01);
    h.commandCoalesced("a:text", typed("a", "ab"));
    expect(h.index).toBe(2);
    h.endNudge();
    expect(h.index).toBe(2);
    h.flushLayerCommit();
    expect(h.index).toBe(3);
    h.undo();
    expect([seen("a").x, nodeOf(h.live.doc, "a").text]).toEqual([expect.closeTo(0.31, 12), "a"]);
  });

  it("let go of with nothing moved is no step", () => {
    h.endNudge();
    expect([h.index, h.steps.length]).toEqual([1, 2]);
  });
});

// The arrow keys in the list of LUTs (useLutTool's browseTo): only the one they stop on is a step.
describe("the LUTs the arrow keys pass", () => {
  const pass = (...ids) => ids.forEach((id) => h.browse(withLut({ id, name: id, strength: 1 })));
  const lutOn = () => lutNow()?.id ?? null;
  const [frame, moved] = [builtin("bar-id"), (doc) => setNodeFields(doc, "a", { opacity: 0.5 })];
  beforeEach(() => add(text("a")));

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
    ["a command", () => h.command(moved), () => nodeOf(h.live.doc, "a").opacity === 0.5],
    ["a template", () => h.applyTemplate(frame), () => !!frameOf(h.live.doc)],
    ["a commit", () => h.record(withGeometry({ orient: { q: 1, flop: false } })), () => geometryOf(h.live).orient.q === 1],
    ["a turn", () => h.recordGeometry(turnGeometry(geometryOf(h.live), 1)), () => geometryOf(h.live).orient.q === 1],
    ["layers put in", () => add(text("b")), () => childrenOf(h.live).length === 2],
    ["typing in a panel", () => h.commandCoalesced("a:text", typed("a", "ab")), () => nodeOf(h.live.doc, "a").text === "ab"],
    ["a key that moves a layer", () => h.nudge(["a"], moved), () => nodeOf(h.live.doc, "a").opacity === 0.5],
    ["the softness", () => h.setFeather(0.3), () => h.feather === 0.3],
    ["a layer dragged", () => { h.applyDoc(moved); h.applyDoc(moved); }, () => nodeOf(h.live.doc, "a").opacity === 0.5],
    ["layers changed live", () => h.applyDoc(putAt("a", { x: 0.9 })), () => seen("a").x === 0.9],
    ["the crop dragged", () => { h.apply(withGeometry(ANGLED)); h.apply(withGeometry({ ...ANGLED, angle: 8 }), { stash: false }); }, () => geometryOf(h.live).angle === 8],
  ])("become a step before %s, which is another, and is taken back alone", (_what, act, isDone) => {
    pass("x", "y");
    act();
    h.commitCurrent();
    expect([h.index, h.steps.length, isDone()]).toEqual([3, 4, true]);
    h.undo();
    expect([lutOn(), isDone()]).toEqual(["y", false]);
    h.undo();
    expect([lutOn(), idsOf(childrenOf(h.live))]).toEqual([null, ["a"]]);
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
    expect([lutOn(), childrenOf(h.live).length]).toEqual([null, 1]);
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
    const bind = { content: "{camera_model}", from: "driver", resolved: "R5" };
    const own = () => placedOf(h.live.doc).find(({ id }) => id === "f");
    add(onBoard("f", { text: "R5", bind }));
    const { place } = own();
    dragged(["f"], 0.3, 0.6);
    h.commitCurrent();
    expect(own().place).not.toEqual(place);
    expect(own().bind).toEqual(bind);
    h.command(typed("f", "mine"));
    expect([own().text, own().bind]).toEqual(["mine", null]);
    h.undo();
    expect(own().bind).toEqual(bind);
  });
});

describe("the layers of the current step", () => {
  // That step's document, as whatever is done is given it.
  const headNow = () => {
    let given;
    h.applyDoc((doc, { head }) => {
      given = head;
      return doc;
    }, { ifChanged: true });
    return given;
  };

  it("are its own, whatever is live by now", () => {
    add(text("a"));
    const made = h.live.doc;
    h.applyDoc(putAt("a", { x: 0.9 }));
    expect(headNow()).toBe(made);
    h.commandCoalesced("x", putAt("a", { x: 0.8 }));
    expect(headNow()).toBe(made); // the run is no step yet
    h.flushLayerCommit();
    expect(headNow()).toBe(h.live.doc);
    h.undo();
    expect(headNow()).toBe(made);
    h.undo();
    expect(childrenOf({ doc: headNow() })).toEqual([]);
  });

  it("are none where there is no step", () => {
    h.end();
    expect(headNow()).toBe(null);
  });

  // Its numbers are another place there.
  it("are none to go by while the photo is on another geometry than in it", () => {
    add(text("a"));
    h.apply(withGeometry(ANGLED));
    expect(h.headLayers).toBe(null);
    h.commitCurrent();
    expect(h.headLayers).toBe(h.layers);
    h.apply(withLut(LUT));
    expect(h.headLayers).toBe(h.layers);
    h.apply(withGeometry({ ...ANGLED, orient: { q: 1, flop: false } }));
    expect(h.headLayers).toBe(null);
    h.apply(withGeometry({ ...ANGLED, orient: { q: 0, flop: false }, crop: { ...ANGLED.crop, cx: ANGLED.crop.cx + 0.01 } }));
    expect(h.headLayers).toBe(null);
  });
});

describe("a layer's numbers", () => {
  // To the bit: the width is the same on the way there and back.
  it.each([[6000, 4000, 25], [6016, 4016, 20], [6016, 4016, 97]])("are the sizes they were given, at any angle of one crop (%i × %i, %i)", (w, height, fontSize) => {
    create();
    open({ w, h: height });
    h.recordGeometry(turnGeometry(geometryOf(h.live), 1));
    h.record(withGeometry({ angle: 3, crop: ANGLED.crop }));
    add(text("a"));
    h.command((doc) => setLook(doc, "a", { fontSize }, { ctx: h.contextOf(doc) }));
    // As a panel shows it.
    const now = () => shownNode(h.live.doc, "a", h.contextOf(h.live.doc));
    const [shown, { x }] = [now(), seen("a")];
    h.record(withGeometry({ angle: 3.1 }));
    expect(now().fontSize).toBe(fontSize);
    expect(seen("a").x).not.toBe(x);
    h.undo();
    expect(now()).toEqual(shown);
    expect(now().fontSize).toBe(fontSize);
    expect(seen("a").x).toBe(x);
  });

  // Where it is, not which way up: a text stays upright.
  it("are another place on a photo that is turned, and the same object on one turned back", () => {
    add(text("a", { rotation: 20 }));
    const layer = seenNode(h.live.doc, "a", h.layoutOf(h.live.doc));
    const place = () => [seen("a").x, seen("a").y, seen("a").rotation].map((value) => Number(value.toFixed(12)));
    const geometry = () => geometryOf(h.live);
    h.recordGeometry(turnGeometry(geometry(), 1));
    expect(place()).toEqual([0.6, 0.3, 20]);
    h.recordGeometry(mirrorGeometry(geometry(), "h"));
    expect(place()).toEqual([0.4, 0.3, 20]);
    h.recordGeometry(mirrorGeometry(geometry(), "h"));
    h.recordGeometry(turnGeometry(geometry(), -1));
    expect(seenNode(h.live.doc, "a", h.layoutOf(h.live.doc))).toBe(layer);
  });
});

// To tell a size that was changed from the same one in other numbers.
describe("what a layer's sizes go by", () => {
  // The photo's shape as the document's sizes are told by, and how wide it is as it is turned.
  const basis = () => {
    const { frames } = h.contextOf(h.live.doc);
    return [frames.s1.w / frames.s1.h, turnedWidth(frames)].join();
  };
  const now = () => [basis(), seen("a").fontSize];

  // The preview of such a photo is a square, whichever way up it is.
  it("is another on a photo that is turned, be it nearly a square", () => {
    create();
    open({ w: 6000, h: 5999 });
    add(text("a", { fontSize: 120 }));
    const upright = now();
    h.record(withGeometry(ANGLED));
    expect(now()).toEqual(upright);
    h.recordGeometry(mirrorGeometry(geometryOf(h.live), "h"));
    h.recordGeometry(turnGeometry(geometryOf(h.live), 1));
    const turned = now();
    expect([turned[0] === upright[0], turned[1] === upright[1]]).toEqual([false, false]);
    h.record(withGeometry({ angle: 3 }));
    expect(now()).toEqual(turned);
    h.recordGeometry(turnGeometry(geometryOf(h.live), 1));
    expect(now()).toEqual(upright);
  });

  it("is another in a rendition of another shape", () => {
    add(text("a", { fontSize: 120 }));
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
    h.record(withGeometry(ANGLED));
    add(text("a"), text("b", { x: 0.7 }));
  });

  it("is to the bit what it was, whatever is done to it or to the layer it is of", () => {
    const layer = layerOf("a");
    // What a paste makes of it, which layerOf has but for its last digits.
    const pasted = () => {
      h.paste({ idOf: () => "pasted", groupIdOf: newGroupId });
      const node = nodeOf(h.live.doc, "pasted");
      h.undo();
      return node;
    };
    h.copyNodes(["a"]);
    const made = pasted();
    h.command(both(putAt("a", { x: 0.9 }), typed("a", "other")));
    expect(copied()).toEqual([layer]);
    expect(pasted()).toEqual(made);
    h.command(allGone);
    for (let i = 0; i < 3; i += 1) h.undo();
    expect([childrenOf(h.live), copied()]).toEqual([[], [layer]]);
    expect(pasted()).toEqual(made);
  });

  it("is in the order the layers are in, and nothing copied leaves what was", () => {
    const layers = ["a", "b"].map((id) => layerOf(id));
    h.copyNodes(["b", "a"]);
    expect(copied()).toEqual(layers);
    h.copyNodes(["gone"]);
    h.copyNodes([]);
    expect(copied()).toEqual(layers);
  });

  it("stays at its point of a photo that is turned and straightened meanwhile", () => {
    h.copyNodes(["a"]);
    h.recordGeometry(turnGeometry(geometryOf(h.live), 1));
    h.record(withGeometry({ angle: -4 }));
    expect(copied()).toEqual([layerOf("a")]);
    expect(copied()[0].x).not.toBeCloseTo(0.3, 2);
  });

  it("goes with the photo to another rendition of it", () => {
    h.copyNodes(["a"]);
    carryTo({ w: 6000, h: 3376 });
    h.setPhoto({ s1: { w: 6000, h: 3376 } });
    const layer = layerOf("a");
    expect(copied()).toEqual([layer]);
  });

  it("is as it was shown on another photo, whatever its shape", () => {
    h.applyDoc(putAt("a", { x: 0.35 })); // no step yet
    const layer = layerOf("a");
    h.copyNodes(["a"]);
    h.recordGeometry(turnGeometry(geometryOf(h.live), 1));
    h.end();
    open({ w: 3000, h: 3000 }, "/b.jpg");
    expect(copied()).toEqual([layer]);
    h.record(withGeometry({ ...ANGLED, orient: { q: 1, flop: false } }));
    expect(copied()).toEqual([layer]);
  });

  it("by the document's nodes, of one that is hidden, is what it was while it was shown: and shown, pasted", () => {
    const a = layerOf("a");
    h.command((doc) => setNodeFields(doc, "a", { visible: false }));
    expect(idsOf(leavesIn())).toEqual(["b"]);
    h.copyNodes(["a"]);
    expect(copied()).toEqual([{ ...a, side: "photo", x: expect.closeTo(a.x, 12), y: expect.closeTo(a.y, 12) }]);
    h.paste({ idOf: () => "pasted", groupIdOf: newGroupId });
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
    add(text("a"), text("b"), onBoard("own"), onBoard("mine", { y: 0.2 }));
  });
  // What there is to see of each thing by its id, as a copy of it is, and where. The sizes of what
  // is on the artboard are to the last digit but one: a copy has them against the photo's width
  // meanwhile.
  function seenNow() {
    const { doc } = h.live;
    return new Map(leavesIn().map((leaf) => [leaf.id, placeIn(doc, leaf.id)?.side === "photo" ? layerOf(leaf.id) : lookOf(leaf)]));
  }
  function lookOf(leaf) {
    const { place: _place, box: _box, ...look } = takenAlong(leaf);
    const about = Object.entries({ ...look, ...onOutput(h, leaf.id) }).map(([field, value]) => [field, typeof value === "number" ? expect.closeTo(value, 9) : value]);
    // And it is shown, not locked, and of the colour the ground gives it, as none here has its own.
    return { ...Object.fromEntries(about), id: leaf.id, side: "board", blend: "normal", visible: true, locked: false, autoColor: true };
  }
  const expectSeen = (copies, read) => {
    for (const copy of copies) expect(copy, copy.id).toEqual(read.get(copy.id));
  };
  const idsOnBoard = (copies) => idsOf(copies.filter(({ side }) => side === "board"));

  it("is what is attached to the photo, the user's own on the artboard and a template's element, hidden or not, in the order they are drawn", () => {
    const read = seenNow();
    h.command((doc) => setNodeFields(setNodeFields(doc, "a", { visible: false }), "own", { visible: false }));
    h.copyNodes(["artboard", "photo", "frame", "own", "frame/model", "mine", "a"]);
    const copies = copied();
    expect(idsOf(copies)).toEqual(["a", "frame/model", "own", "mine"]);
    expect(idsOnBoard(copies)).toEqual(["frame/model", "own", "mine"]);
    expectSeen(copies, read);
  });

  it("is for a group all that is in it, on the photo and on the artboard, each once, hidden or in a hidden group or not", () => {
    const read = seenNow();
    h.command((doc) => gathered(gathered(doc, ["b"], createGroup({ id: "h", visible: false })), ["a", "h"], createGroup({ id: "g" })));
    h.command((doc) => setNodeFields(gathered(doc, ["own", "mine"], createGroup({ id: "k", visible: false })), "own", { visible: false }));
    for (const [ids, made] of [[["g"], ["a", "b"]], [["k"], ["own", "mine"]], [["h"], ["b"]], [["k", "mine", "g", "b", "frame/model"], ["a", "b", "frame/model", "own", "mine"]]]) {
      h.copyNodes(ids);
      const copies = copied();
      expect(idsOf(copies), String(ids)).toEqual(made);
      // One in a group that is copied with it is hidden in the copy too.
      expectSeen(copies, new Map(made.map((id) => [id, { ...read.get(id), visible: placeIn(h.live.doc, id)?.node.visible ?? true }])));
      expect(idsOnBoard(copies)).toEqual(made.filter((id) => !["a", "b"].includes(id)));
    }
  });

  it("not the template, the photo, the artboard, or an element of a template that is hidden", () => {
    h.copyNodes(["b"]);
    for (const ids of [["frame", "photo", "artboard"], ["frame/nothing"]]) h.copyNodes(ids);
    h.command((doc) => setNodeFields(doc, "frame", { visible: false }));
    h.copyNodes(["frame/model"]);
    expect(idsOf(copied())).toEqual(["b"]);
  });

  // As it was picked, its colour stays on a copy (F5).
  it("of a text of the user's own that is hidden keeps the colour picked for it", () => {
    h.command((doc) => setLook(doc, "own", { fillColor: "#ff0000" }, { ctx: h.contextOf(doc) }));
    h.copyNodes(["own"]);
    const [shown] = copied();
    expect(shown.fillColor).toBe("#ff0000");
    h.command((doc) => setNodeFields(doc, "own", { visible: false }));
    h.copyNodes(["own"]);
    expect(copied()).toEqual([shown]);
    h.paste({ idOf: () => "pasted", groupIdOf: newGroupId });
    expect(placedOf(h.live.doc).find(({ id }) => id === "pasted").autoColor).toBe(placedOf(h.live.doc).find(({ id }) => id === "own").autoColor);
  });
});

describe("what is pasted on another photo", () => {
  beforeAll(() => vi.stubGlobal("document", stubbedDocument()));
  afterAll(() => vi.unstubAllGlobals());
  const pasteAs = (suffix) => h.paste({ idOf: ({ id }) => `${id}${suffix}`.replace("/", "-"), groupIdOf: newGroupId });
  const ownOf = (id) => placedOf(h.live.doc).find((node) => node.id === id);
  // As it is seen: its colour is the one the ground gives it, or its own.
  const colourOf = (id) => seenNode(h.live.doc, id, h.layoutOf(h.live.doc)).fillColor;
  const BLACK = { kind: "solid", color: "#000000" };

  it("says what that photo's data say, for words bound to them (9.2 #11)", () => {
    let env = { ...envOf(EXIF["Canon R5"]), version: 1 };
    h = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => env });
    open();
    const bind = { content: "{camera_model}", from: "driver", resolved: "Canon EOS R5" };
    add(onBoard("m", { text: "Canon EOS R5", bind }));
    h.copyNodes(["m"]);
    h.end();
    env = { ...envOf(EXIF["Ricoh GR"]), version: 2 };
    open(OTHER_SHAPE, "/b.jpg");
    expect(copied().map(({ id, side }) => [id, side])).toEqual([["m", "board"]]);
    h.paste({ idOf: () => "pasted", groupIdOf: newGroupId });
    const pasted = seenNode(h.live.doc, "pasted", h.layoutOf(h.live.doc));
    expect([pasted.text, pasted.bind.content]).toEqual([resolveTokens("{camera_model}", EXIF["Ricoh GR"]), "{camera_model}"]);
    expect(pasted.text).not.toBe("Canon EOS R5");
  });

  // A copy goes where what it is a copy of was (useTextTool.pasteClipboard).
  it("says which of it was on the artboard, until something else is copied", () => {
    h = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => ({ ...envOf(EXIF["Canon R5"]), version: 1 }) });
    open();
    h.applyTemplate(builtin("bar-id"), { exif: EXIF["Canon R5"] });
    add(text("a"), onBoard("own"));
    const sidesOf = (copies) => Object.fromEntries(copies.map(({ id, side }) => [id, side]));
    expect([h.hasCopied, copied()]).toEqual([false, []]);
    h.copyNodes(["a", "own", "frame/model"]);
    expect(idsOf(copied())).toEqual(["a", "frame/model", "own"]);
    expect(sidesOf(copied())).toEqual({ a: "photo", "frame/model": "board", own: "board" });
    h.command((doc) => deleteNodes(doc, ["own"]));
    h.end();
    open(OTHER_SHAPE, "/b.jpg");
    expect(sidesOf(copied())).toEqual({ a: "photo", "frame/model": "board", own: "board" });
    add(text("c"));
    h.copyNodes(["c"]);
    expect(sidesOf(copied())).toEqual({ c: "photo" });
  });

  // F5: a colour the user picked stays when the ground changes, and so it does on a copy.
  it("as the user's own text keeps the colour picked for it, on another ground too, and one with none follows the ground", () => {
    h = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => ({ ...envOf(EXIF["Canon R5"]), version: 1 }) });
    open();
    h.applyTemplate(builtin("bar-id"), { exif: EXIF["Canon R5"] });
    add(onBoard("picked", { y: 0.95 }), onBoard("auto", { x: 0.7, y: 0.95 }));
    h.command((doc) => setLook(doc, "picked", { fillColor: "#e04030" }, { ctx: h.contextOf(doc) }));
    h.copyNodes(["picked", "auto"]);
    h.end();
    open(OTHER_SHAPE, "/b.jpg");
    h.applyTemplate(builtin("bar-id"), { exif: EXIF["Canon R5"] });
    pasteAs("-copy");
    const colours = () => ["picked-copy", "auto-copy"].map(colourOf);
    const [picked, light] = colours();
    expect(picked).toBe("#e04030");
    h.record((doc, { head }) => setFill(doc, BLACK, head));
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
    h.command((doc) => setLook(doc, line, { fillColor: "#e04030" }, { ctx: h.contextOf(doc) }));
    h.copyNodes([line]);
    expect(copied().map(({ id, side }) => [id, side])).toEqual([[line, "board"]]);
    h.paste({ idOf: () => "copy", groupIdOf: newGroupId });
    expect(ownOf("copy").autoColor).toBe(false);
    const colours = () => [line, "copy"].map(colourOf);
    expect(colours()).toEqual(["#e04030", "#e04030"]);
    h.record((doc, { head }) => setFill(doc, BLACK, head));
    expect(colours()).toEqual(["#e04030", "#e04030"]);
  });

  // Read just after the same text as the ground colours it, a text whose colour was picked
  // is read as the same values, and its copy keeps the colour all the same.
  it.each([["", (doc) => doc], [", in a group", (doc) => gathered(doc, ["t"], createGroup({ id: "g" }))]])("of a text whose colour was picked keeps it, though it was read as one whose colour is the ground's%s", (_where, inGroup) => {
    const env = { ...envOf(EXIF["Canon R5"]), version: 1 };
    h = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => env });
    open();
    h.applyTemplate(builtin("bar-id"), { exif: EXIF["Canon R5"] });
    add(onBoard("t", { y: 0.95 }));
    const auto = h.live.doc;
    const read = (doc) => takenAlong(seenNode(doc, "t", h.layoutOf(doc)));
    const was = read(auto);
    const picked = (doc) => inGroup(setNodeFields(doc, "t", { autoColor: false, fillColor: was.fillColor, shadowColor: was.shadowColor }));
    h.command(picked);
    expect(valueEquals(read(h.live.doc), was)).toBe(true);
    h.copyNodes(["t"]);
    h.paste({ idOf: () => "copy", groupIdOf: newGroupId });
    expect(ownOf("copy").autoColor).toBe(false);
  });
});

describe("the depth's softness", () => {
  const behind = () => text("a", { occlusion: 0.4 });

  it("is the default of a photo, without a mask", () => {
    expect(h.feather).toBe(DEFAULT_FEATHER);
    for (const doc of everyDoc()) expect(masksOf({ doc })).toEqual([]);
  });

  it("is there at once, and one drag of it is one step", () => {
    const [children, { doc }] = [childrenOf(h.live), h.live];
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
    expect([childrenOf(h.live) === children, sameEditState(h.live.doc, doc)]).toEqual([true, true]);
    expect(h.problems).toEqual([]);
  });

  it.each([["nothing", []], ["a layer", [behind()]]])("there and back is no step, with %s behind the subject", (_what, layers) => {
    add(...layers);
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
      for (const without of [(doc) => setOcclusion(doc, "a", 1), allGone]) {
        h.command((doc) => putNodes(doc, [behind(), text("b")], h.contextOf(doc)));
        expect(masksOf(h.live)).toHaveLength(1);
        h.command(without);
        expect([h.feather, masksOf(h.live).length]).toEqual([feather, masks]);
      }
    }
  });

  it("is not among the layers that are all taken away, nor undone with them", () => {
    add(behind(), text("b"));
    h.setFeather(0.3);
    h.command(allGone);
    expect([h.feather, h.index]).toEqual([0.3, 3]);
    h.undo();
    expect([h.feather, childrenOf(h.live).length]).toEqual([0.3, 2]);
    h.undo();
    expect([h.feather, childrenOf(h.live).length]).toEqual([DEFAULT_FEATHER, 2]);
  });

  it("is a step of its own before and after what else there is", () => {
    const others = [
      () => add(text("a")),
      () => h.commandCoalesced("a:x", adding(h, [text("a")])),
      () => h.record(withGeometry(ANGLED)),
      () => h.record(withLut(LUT)),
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
    add(text("a"));
    h.setFeather(0.3);
    h.undo();
    expect([h.feather, childrenOf(h.live).length, h.index, h.steps.length]).toEqual([DEFAULT_FEATHER, 1, 1, 3]);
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
    h.mapHistory({ mapGeometry: (geometry) => ({ ...geometry, aspect: "1:1" }) });
    h.apply(withGeometry({ aspect: "1:1" }));
    h.setPhoto({ s1: { w: 3240, h: 2160 } }); // of that shape
    h.setFeather(0.3);
    expect(h.index).toBe(0);
    h.flushLayerCommit();
    expect([h.index, h.steps.map(softness), softness(h.baseline)]).toEqual([1, [DEFAULT_FEATHER, 0.3], DEFAULT_FEATHER]);
  });

  it("is in what is made to every step what it was", () => {
    h.setFeather(0.3);
    h.record(both(withGeometry(ANGLED), withLut(LUT)));
    h.setFeather(0.2);
    h.commitCurrent();
    const before = h.steps.map(masksOf);
    h.mapHistory({ mapGeometry: (geometry) => ({ ...geometry, crop: { ...geometry.crop, cx: 0.45 }, orient: { q: 1, flop: false } }) });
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
    h.record(withGeometry(ANGLED), { zoom: 2 });
    view = { zoom: 5 };
    h.setFeather(0.3);
    expect(h.steps[1].cropView).toEqual({ zoom: 5 });
    h.undo();
    expect([h.feather, view]).toEqual([DEFAULT_FEATHER, { zoom: 5 }]);
  });
});

describe("the mark that says the photo is edited", () => {
  const edited = () => h.isEdited(h.live);
  const turned = (turns) => withGeometry({ orient: d4FromLegacy(turns) });

  it("is off for a photo nothing was done to, and where none is open", () => {
    expect(edited()).toBe(false);
    h.end();
    expect(edited()).toBe(false);
  });

  it.each([
    ["a text", () => add(text("a"))],
    ["a sticker", () => add(sticker("s", "/s.png"))],
    ["a wash", () => add(wash("w"))],
    ["a layer of the frame's", () => add(onBoard("f"))],
    ["a layer that is being dragged in", () => h.applyDoc(adding(h, [text("a")]))],
    ["a margin", () => h.record(withMargins({ top: 0.1 }))],
    ["a background", () => h.record((doc, { head }) => setBackground(doc, { kind: "solid", color: "#ffffff" }, head))],
    ["the canvas's ratio", () => h.record((doc, { head }) => setRatio(doc, "4:5", head))],
    ["the photo's corners", () => h.record(styled({ radius: 12, shadow: 0 }))],
    ["a template", () => h.applyTemplate(builtin("bar-id"))],
    ["a camera around it", () => h.applyTemplate(builtin("camera-screen-plain"))],
    ["a template's wash on the photo", () => h.applyTemplate(builtin("overlay-exif"))],
    ["the softness", () => h.setFeather(0.3)],
    ["a LUT", () => h.record(withLut(LUT))],
    ["a crop", () => h.record(withGeometry({ crop: { cx: 0.5, cy: 0.5, w: 0.9, h: 1 } }))],
    ["the crop's ratio", () => h.record(withGeometry({ aspect: "1:1" }))],
    ["an angle", () => h.record(withGeometry({ angle: 0.1, crop: { cx: 0.5, cy: 0.5, w: 0.9, h: 0.9 } }))],
    ["a quarter turn", () => h.record(turned({ quarterTurns: 1 }))],
    ["a half turn", () => h.record(turned({ quarterTurns: 2 }))],
    ["a mirror", () => h.record(turned({ flipY: true }))],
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
    ["the crop tool's zoom", () => h.apply(withGeometry({ ...UPRIGHT }), { zoom: 4 })],
    ["another rendition of the same shape", () => h.setPhoto({ s1: { w: 3024, h: 2012 }, source: { assetId: 1, path: "/b.jpg" } })],
    ["another rendition of another shape", () => h.setPhoto({ s1: OTHER_SHAPE, source: { assetId: 1, path: "/b.jpg" } })],
    ["the crop carried over to it", () => {
      const carry = (geometry) => ({ ...geometry, crop: { ...geometry.crop, h: 0.9 } });
      h.mapHistory({ mapGeometry: carry });
      h.apply(withGeometry(carry(geometryOf(h.live))));
    }],
    ["a layer put in and taken out", () => {
      add(text("a", { occlusion: 0.4 }), onBoard("f"));
      h.command(allGone);
    }],
    ["a template put on and taken away", () => {
      h.applyTemplate(builtin("camera-screen"));
      h.removeFrame();
    }],
    ["the softness there and back", () => {
      h.setFeather(0.3);
      add(text("a", { occlusion: 0.4 }));
      h.setFeather(DEFAULT_FEATHER);
      h.command(allGone);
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
        h.record(turned(turns));
        return edited();
      });
    expect(marks).toEqual([true, true, true, false]);
    expect(h.index).toBe(4);
    h.undo();
    expect(edited()).toBe(true);
  });

  it("goes by what the photo was opened with", () => {
    const { doc } = h.live;
    h.end();
    h.setPhoto(PHOTO);
    h.open(withGeometry({ ...ANGLED, aspect: "1:1" })(doc, { head: null }));
    h.record(withGeometry(UPRIGHT));
    expect(edited()).toBe(true);
    h.record(withGeometry({ ...ANGLED, aspect: "1:1" }));
    expect(edited()).toBe(false);
    h.setPhoto({ s1: OTHER_SHAPE });
    expect(edited()).toBe(false);
  });
});

// What the stage's window is put off by (R5's C6d): a change on its way from the panel.
describe("a change on its way", () => {
  const onItsWay = () => h.isOnItsWay(h.live);
  const corners = (radius) => styled({ radius, shadow: 0 });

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
      h.apply(styled(photo));
    }
    h.record(styled(null));
    expect([h.index, onItsWay(), photoOf(h.live.doc).style]).toEqual([index, false, null]);
  });

  it("is none where the release changed nothing, though no step was made", () => {
    const at = h.index;
    h.apply(corners(9));
    h.apply(styled(null));
    h.record(styled(null));
    expect([h.index, h.live.doc === h.steps[at].doc, onItsWay()]).toEqual([at, false, false]);
  });

  it.each([
    ["a document's command shown live", () => h.applyDoc((doc) => setSliceRegion(doc, { x: 0, y: 0, w: 0.5, h: 1 }))],
    ["a camera's slider", () => {
      h.applyTemplate(builtin("camera-screen"), { exif: EXIF["Canon R5"] });
      h.setMockup({ radius: 9 }, { live: true });
    }],
    ["a run of layer edits", () => h.commandCoalesced("a:size", adding(h, [text("a")]))],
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
    h.record(withGeometry(ANGLED), { zoom: 2 });
    view = { zoom: 5 };
    add(text("a"));
    expect(h.steps.map(({ cropView }) => cropView.zoom)).toEqual([1, 5, 5]);
    h.apply(withLut(LUT));
    view = { zoom: 6 };
    h.apply(withLut({ ...LUT, strength: 0.8 }));
    expect(h.steps[2].cropView).toEqual({ zoom: 6 });
  });

  it("is not a step's while the crop is another one", () => {
    h.record(withGeometry(ANGLED), { zoom: 2 });
    h.apply(withGeometry({ ...ANGLED, angle: 8 }), { zoom: 5 });
    h.apply(withGeometry({ ...ANGLED, angle: 9 }), { zoom: 6 });
    expect(h.steps[1].cropView).toEqual({ zoom: 2 });
    h.commitCurrent();
    h.undo();
    expect([geometryOf(h.live), view]).toEqual([{ ...UPRIGHT, ...ANGLED }, { zoom: 2 }]);
  });

  it.each([
    ["command", (make) => h.command(make)],
    ["applyDoc", (make) => h.applyDoc(make)],
    ["commandCoalesced", (make) => h.commandCoalesced("crop", make)],
  ])("that %s changes the crop at is the step's before it", (_how, write) => {
    h.record(withGeometry(ANGLED), { zoom: 2 });
    view = { zoom: 5 };
    write((doc) => setGeometry(doc, { ...photoOf(doc).geometry, angle: 8 }));
    expect(h.steps[1].cropView).toEqual({ zoom: 5 });
    h.commitCurrent();
    view = { zoom: 6 };
    h.undo();
    expect([geometryOf(h.live), view]).toEqual([{ ...UPRIGHT, ...ANGLED }, { zoom: 5 }]);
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
    carryTo: carryStateTo,
  },
  "by commands": {
    margins: (how, pad) => h[how](withMargins(pad)),
    begin() {
      const from = h.live.doc;
      const { geometry } = photoOf(from);
      return (crop, options) => h.apply((doc, { head }) => setCrop(doc, { ...geometry, crop: { ...geometry.crop, ...crop } }, { head, from }), { ...options, from });
    },
    carryTo,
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
    tools.margins("apply", { top: boardOf(h.live.doc).size.pad.top + 0.05 });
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
    add(text("a"));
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
    add(text("a"));
    h.commandCoalesced("a:x", putAt("a", { x: 0.6 }));
    h.record(withGeometry({ crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 } }), { zoom: 2 });
    expect([h.index, view.zoom]).toEqual([3, 2]);
    h.undo();
    expect([seen("a").x, geometryOf(h.live).crop.w, view.zoom]).toEqual([0.6, 1, 1]);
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
    add(text("a"));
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

  const PUT = [text("a"), sticker("s", "/s.png"), sticker("ink", pixels("ink")), wash("w")];
  const STRAIGHTENED = { angle: 7, crop: { cx: 0.52, cy: 0.47, w: 0.5, h: 0.5 } };

  describe.each([
    ["upright", {}],
    ["turned", { orient: { q: 1, flop: true } }],
    ["straightened", STRAIGHTENED],
    ["turned and straightened", { orient: { q: 1, flop: true }, angle: -12.5, crop: { cx: 0.48, cy: 0.55, w: 0.4, h: 0.45 } }],
  ])("on a photo that is %s", (_what, patch) => {
    it("a layer moved and moved back is no step, on the step's geometry and on another", () => {
      put(h, PUT);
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
    put(h, PUT);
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
    put(h, PUT);
    const { index, live: { doc } } = h;
    const { u, v } = nodeOf(doc, "a").anchor;
    const near = u + Number.EPSILON / 4;
    expect(near).not.toBe(u);
    for (const to of [0.5, near]) h.applyDoc((now) => setNodeFields(now, "a", { anchor: { u: to, v } }));
    h.commitCurrent();
    expect([h.index, nodeOf(h.live.doc, "a").anchor.u]).toEqual([index + 1, near]);
  });

  it("a geometry put back is the step's own, and leaves a layer that was moved meanwhile where it was moved to", () => {
    put(h, PUT);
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
    expect([h.index, lutNow().id]).toEqual([0, "y"]);
    h.apply(withMargins(PAD));
    h.commitCurrent();
    expect(h.index).toBe(2);
    h.undo();
    expect(lutNow().id).toBe("y");
    h.undo();
    expect(photoOf(h.live.doc).adjustments).toEqual([]);
  });

  it("a crop out past the photo is carried over to another rendition as it is", () => {
    const OUT = { cx: 0.25, cy: 0.65, w: 0.7, h: 0.9 };
    h.command((doc) => patchPhoto(doc, { geometry: { ...photoOf(doc).geometry, crop: OUT, overflow: true } }));
    carryTo({ w: 4400, h: 3300 });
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
  const typing = (given) => h.commandCoalesced("a:text", typed("a", given));
  beforeEach(() => add(text("a")));

  it.each(["command", "applyDoc", COALESCED])("%s asks once what it is where nothing waits, and that is the write", (how) => {
    const make = faded(0.5);
    write(how, make);
    expect(make).toHaveBeenCalledTimes(1);
    expect(h.live.doc).toBe(make.mock.results[0].value);
    h.commitCurrent();
    expect([h.index, nodeOf(h.live.doc, "a").opacity]).toEqual([2, 0.5]);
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
    typing("ab");
    const ofRun = h.live.doc;
    const make = faded(0.5);
    write(how, make);
    h.commitCurrent();
    expect([make.mock.calls.length, h.index, h.steps[2].doc]).toEqual([2, 3, ofRun]);
    expect(h.live.doc).toBe(make.mock.results[1].value);
    h.undo();
    expect([nodeOf(h.live.doc, "a").text, nodeOf(h.live.doc, "a").opacity]).toEqual(["ab", 100]);
  });

  // The run's step lets go of the pixels no document has, those that were stored when it was
  // asked first among them (decision 13).
  it.each([
    ["the words of a text", () => typing("ab")],
    ["the LUTs the arrow keys pass", () => h.browse(withLut(LUT))],
  ])("keeps the pixels of a picture put in while %s wait", (_what, wait) => {
    add(sticker("s", "/s.png"));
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
    typing("ab");
    write(how, nothing);
    expect(h.index).toBe(2);
    typing("abc");
    h.commitCurrent();
    expect([h.index, nodeOf(h.live.doc, "a").text]).toEqual([3, "abc"]);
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
    typing("ab");
    h.commandCoalesced("a:opacity", nothing);
    expect(h.index).toBe(2);
    typing("abc");
    h.command(nothing);
    expect(h.index).toBe(3);
  });

  it("dragged while the arrow keys pass LUTs is after them", () => {
    h.browse(withLut(LUT));
    const make = faded(0.5);
    h.applyDoc(make, { ifChanged: true });
    expect([make.mock.calls.length, h.index]).toEqual([2, 2]);
    // And ends no other run by it.
    typing("ab");
    h.applyDoc(faded(0.4), { ifChanged: true });
    expect(h.index).toBe(2);
  });
});

describe("another geometry as a command", () => {
  const geometry = () => photoOf(h.live.doc).geometry;
  const turn = (view) => h.recordGeometry(turnGeometry(geometry(), 1), view);
  const mirror = (axis, view) => h.recordGeometry(mirrorGeometry(geometry(), axis), view);

  it("is one step, which is undone and done again", () => {
    h.record(withGeometry({ ...ANGLED, aspect: "2.35:1" }));
    const now = () => [h.live.doc, ...Object.values(settingsOf(h.live))];
    const before = now();
    turn();
    expect(h.index).toBe(2);
    const after = now();
    expect(geometry()).toMatchObject({ orient: { q: 1, flop: false }, angle: 7, aspect: "custom", customAspect: { w: 1, h: 2.35 } });
    h.undo();
    expect(now().every((own, i) => own === before[i])).toBe(true);
    h.redo();
    expect(now().every((own, i) => own === after[i])).toBe(true);
  });

  it("is none where it is the geometry there is", () => {
    h.record(withGeometry(ANGLED));
    const { live } = h;
    h.recordGeometry({ ...geometry(), crop: { ...geometry().crop } });
    expect([h.live === live, h.index]).toEqual([true, 1]);
  });

  it("comes back to the first geometry's numbers, each press a step", () => {
    h.record(withGeometry({ ...ANGLED, aspect: "2.35:1" }));
    const first = settingsOf(h.live);
    for (let i = 0; i < 4; i += 1) turn();
    expect([h.index, settingsOf(h.live)]).toEqual([5, first]);
    for (const axis of ["h", "v", "v", "h"]) mirror(axis);
    expect([h.index, settingsOf(h.live)]).toEqual([9, first]);
  });

  // The layers are of the photo, and turn with it as they are.
  it("leaves everything else the same objects", () => {
    h.record(both(withGeometry(ANGLED), withLut(LUT), (doc, { head }) => setRatio(doc, "4:5", head)));
    h.command((doc) => setSliceCount(doc, 3, h.layoutOf(doc)));
    add(text("a"), sticker("s", "/s.png"), wash("w"), onBoard("f"));
    const { geometry: _geometry, ...others } = settingsOf(h.live);
    const children = childrenOf(h.live);
    const { slices } = boardOf(h.live.doc);
    turn();
    mirror("h");
    expect(childrenOf(h.live)).toBe(children);
    expect(boardOf(h.live.doc).slices).toBe(slices);
    for (const [slot, own] of Object.entries(others)) expect(settingsOf(h.live)[slot], slot).toBe(own);
    expect(h.problems).toEqual([]);
  });

  it("comes after the run of edits that was waiting, which is a step of its own", () => {
    add(text("a"));
    h.commandCoalesced("a:x", putAt("a", { x: 0.6 }));
    turn();
    h.setFeather(0.3);
    mirror("h");
    const at = () => {
      const { quarterTurns, flipX } = d4ToLegacy(geometry().orient);
      return [nodeOf(h.live.doc, "a").anchor.u, h.feather, quarterTurns, flipX];
    };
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
    add(text("a"), text("b"));
    const { doc } = h.live;
    h.apply(withGeometry({ orient: { q: 3, flop: false } }));
    const { fontSize } = shownNode(h.live.doc, "a", h.contextOf(h.live.doc));
    for (const size of [200, fontSize]) h.applyDoc(looked("a", { fontSize: size }));
    turn();
    expect(h.index).toBe(1);
    for (const id of ["a", "b"]) expect(nodeOf(h.live.doc, id)).toBe(nodeOf(doc, id));
  });

  it("takes the zoom it is seen at with it, and leaves the step before the one it was seen at", () => {
    h.record(withGeometry(ANGLED), { zoom: 2 });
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
  const CUSTOM = { aspect: "custom", customAspect: { w: 1, h: 2.35 } };
  const ratio = (at = h.live) => {
    const { aspect, customAspect } = geometryOf(at);
    return { aspect, customAspect };
  };

  it.each([
    ["a LUT", () => h.record(withLut(LUT))],
    ["a pan", () => h.record(withGeometry({ crop: { ...geometryOf(h.live).crop, cx: 0.45 } }))],
    ["a margin", () => h.record(withMargins({ top: 0.1 }))],
    ["the slices' region", () => h.applyDoc((doc) => setSliceRegion(doc, { x: 0, y: 0, w: 0.5, h: 1 }))],
    ["a layer", () => add(text("a"))],
    ["another rendition of the photo", () => h.setPhoto({ s1: OTHER_SHAPE })],
    ["its crop carried over to that", () => h.mapHistory({ mapGeometry: (geometry) => ({ ...geometry, crop: { ...geometry.crop, h: 0.4 } }) })],
    ["an undo and a redo", () => { h.record(withGeometry(UPRIGHT)); h.undo(); h.redo(); h.undo(); }],
  ])("is still there after %s", (_what, edit) => {
    h.record(withGeometry({ ...ANGLED, ...CUSTOM }));
    edit();
    expect(ratio()).toEqual(CUSTOM);
    expect(ratio(h.steps[1])).toEqual(CUSTOM);
    expect(h.problems).toEqual([]);
  });

  it("is gone with another ratio", () => {
    h.record(withGeometry({ ...ANGLED, ...CUSTOM }));
    h.record(withGeometry({ aspect: "1:1", customAspect: null }));
    expect(ratio()).toEqual({ aspect: "1:1", customAspect: null });
    h.undo();
    expect(ratio()).toEqual(CUSTOM);
  });
});

describe("what is made to every step", () => {
  it("is made to the baseline too, and to what the crop panel shows", () => {
    h.record(withGeometry(ANGLED), { zoom: 2 });
    add(text("a"));
    h.undo();
    const { live } = h;
    const children = h.steps.map(childrenOf);
    const now = { orient: d4FromLegacy({ quarterTurns: 3, flipX: true }), aspect: "custom", customAspect: { w: 1, h: 2.35 } };
    h.mapHistory({ mapGeometry: (geometry) => ({ ...geometry, ...now }) });
    expect(h.steps.map(settingsOf)).toEqual([{}, ANGLED, ANGLED].map((own) => ({ ...BLANK, geometry: { ...BLANK.geometry, ...own, ...now } })));
    expect(settingsOf(h.baseline)).toEqual({ ...BLANK, geometry: { ...BLANK.geometry, ...now } });
    expect(h.steps.map(childrenOf).every((own, i) => own === children[i])).toBe(true);
    expect(h.steps.map(({ cropView }) => cropView.zoom)).toEqual([1, 2, 2]);
    expect(h.index).toBe(1);
    expect(h.live).toBe(live);
  });
});

describe("what another rendition makes of every step, of its geometry", () => {
  const half = (geometry) => ({ ...geometry, crop: { ...geometry.crop, w: geometry.crop.w / 2 } });

  it("is made to the baseline and to what Reset goes back to, and to each step, which go on sharing", () => {
    add(text("a"), text("b"));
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
    const ways = [carryStateTo, carryTo].map((carry) => {
      const ENV = { ...envOf(EXIF["Canon R5"]), version: 1 };
      h = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => ENV });
      open();
      add(text("a"), sticker("s", "/s.png"));
      h.record(withGeometry({ crop: { cx: 0.6, cy: 0.4, w: 0.5, h: 0.3 } }));
      h.command((doc) => rotateArtboard(doc, h.layoutOf(doc)));
      h.command(putAt("a", { x: 0.4 }));
      h.undo();
      h.copyNodes(["a"]);
      const were = everyDoc();
      carry(s1);
      everyDoc().forEach((doc, i) => expect(photoOf(doc).geometry.crop.h).toBeLessThan(photoOf(were[i]).geometry.crop.h));
      h.setPhoto({ s1, source: { assetId: 1, path: "/b.jpg" } });
      return [everyDoc(), copied(), h.index];
    });
    expect(ways[1]).toEqual(ways[0]);
  });
});

describe("what went from the photo to the artboard and back", () => {
  const memory = () => [h.crossings.depthOf("a"), h.crossings.wasDragged("a"), h.crossings.keptOnPhoto("a")];
  const isAttached = () => !!nodeOf(h.live.doc, "a");
  // As a drag takes it to { x, y } of the photo, and lets go (useLayerGestures).
  const dragTo = (x, y) => {
    const { doc } = h.live;
    const { size, photo: { box } } = h.layoutOf(doc);
    const gesture = startGesture(doc, ["a"], h.contextOf(doc));
    const [{ center }] = gesture.items;
    const by = { dx: (box.x + x * box.w - center.x) / size.w, dy: (box.y + y * box.h - center.y) / size.h };
    h.command((now) => transformed(now, gesture, { a: by }, { judges: "drag" }));
    h.crossings.note(doc, h.live.doc, { dragged: true });
  };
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
    h.record(withMargins({ bottom: 0.5 }));
    add(text("a"));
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
    add(text("a"));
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
    h.record(withGeometry(ANGLED), { zoom: 3 });
    add(sticker("ink", pixels("ink")));
    h.commandCoalesced("a:text", adding(h, [text("a")]));
    h.end();
    expect([childrenOf(h.live), settingsOf(h.live), h.steps, h.index, h.baseline, view, h.blobs.size()]).toEqual([[], BLANK, [], -1, null, { zoom: 1 }, 0]);
    h.flushLayerCommit();
    h.undo();
    expect(h.steps).toEqual([]);
  });

  it("is where the next photo begins, of its own shape or the same", () => {
    for (const s1 of [S1, OTHER_SHAPE, { w: 1000, h: 1000 }]) {
      h.record(both(withGeometry(ANGLED), withLut(LUT)));
      add(text("a"));
      h.end();
      open(s1, `/${s1.w}.jpg`);
      expect([childrenOf(h.live), settingsOf(h.live), h.index]).toEqual([[], BLANK, 0]);
      for (const doc of everyDoc()) {
        expect(boardOf(doc).name).toBe(`${s1.w}.jpg`);
        expect(Object.values(doc.sources).map(({ path, s1Aspect }) => [path, s1Aspect])).toEqual([[`/${s1.w}.jpg`, s1.w / s1.h]]);
      }
    }
  });
});

describe("what is wrong with a document", () => {
  // A box that reaches past a photo at an angle.
  const past = (patch) => withGeometry({ ...UPRIGHT, angle: 7, ...patch });

  it("is written down when it becomes a step, once, and the step is there", () => {
    expect(h.problems).toEqual([]);
    h.apply(past());
    expect(h.problems).toEqual([]);
    h.commitCurrent();
    expect(h.problems).toEqual([{ code: "crop-fits", path: expect.stringContaining("geometry.crop") }]);
    expect(h.index).toBe(1);
    h.record(past({ angle: 8 }));
    h.undo();
    h.redo();
    h.setPhoto({ s1: OTHER_SHAPE });
    expect(h.problems).toHaveLength(1);
    h.undo();
    h.undo();
    expect(settingsOf(h.live)).toEqual(BLANK);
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
    const nodes = Array.from({ length: 30 }, (_, i) => createTextLayer(text(`t${i}`, { x: NaN })));
    h.command((doc) => nodes.reduce((out, node) => addAttached(out, { layerId: photoOf(out).id, node }), doc));
    expect(h.problems).toHaveLength(20);
    h.record(past());
    expect(h.problems).toHaveLength(20);
  });
});

describe("pixels", () => {
  it("of what is put there are in the store and in no document, and a file has none", () => {
    const given = vi.spyOn(h.blobs, "put");
    add(text("t"), sticker("cat", pixels("cat")), sticker("ink", pixels("ink")), sticker("file", "/cat.png"), wash("w"));
    expect(given.mock.calls.flat()).toEqual([pixels("cat"), pixels("ink")]);
    expect(JSON.stringify(h.live.doc)).not.toContain("data:");
    // Nor are they given again with another look of what they are of.
    given.mockClear();
    const { source } = nodeOf(h.live.doc, "cat");
    h.command(both(...["t", "cat", "ink", "file"].map((id) => looked(id, { opacity: 0.5 }))));
    expect(given).not.toHaveBeenCalled();
    expect(nodeOf(h.live.doc, "cat")).toMatchObject({ opacity: 0.5 });
    expect(nodeOf(h.live.doc, "cat").source).toBe(source);
    expect(h.blobs.size()).toBe(2);
  });

  it("of another colour of a handwriting are one picture more, and with the step's again it is the step's own node", () => {
    const inked = (path) => looked("ink", { source: pictureRef(path, h.blobs) });
    add(sticker("ink", pixels("ink")));
    const own = nodeOf(h.live.doc, "ink");
    h.applyDoc(inked(pixels("red")));
    expect(h.blobs.size()).toBe(2);
    expect(drawnPath(nodeOf(h.live.doc, "ink"), h.blobs)).toBe(pixels("red"));
    h.apply(inked(pixels("ink")));
    expect(nodeOf(h.live.doc, "ink")).toBe(own);
  });

  it("of two hundred colours of a handwriting are those of the steps there are", () => {
    const inkNow = () => drawnPath(nodeOf(h.live.doc, "ink"), h.blobs);
    add(sticker("ink", pixels("0")));
    let most = 0;
    for (let i = 1; i <= 200; i += 1) {
      h.commandCoalesced("ink:fill", drawnOf("ink", pixels(i)));
      most = Math.max(most, h.blobs.size());
    }
    h.flushLayerCommit();
    expect([most, h.blobs.size()]).toEqual([2, 2]);
    h.undo();
    expect(inkNow()).toBe(pixels("0"));
    h.redo();
    expect(inkNow()).toBe(pixels("200"));
  });

  it("of a sticker that is copied are kept while it is, though no step has it any more", () => {
    add(sticker("cat", pixels("cat")));
    h.copyNodes(["cat"]);
    h.undo();
    add(text("t"));
    expect(h.blobs.size()).toBe(1);
    h.paste({ idOf: () => "pasted", groupIdOf: newGroupId });
    expect(drawnPath(nodeOf(h.live.doc, "pasted"), h.blobs)).toBe(pixels("cat"));
    // The paste undone and something else copied: nothing has them.
    h.undo();
    h.copyNodes(["t"]);
    h.command(putAt("t", { x: 0.6 }));
    expect(h.blobs.size()).toBe(0);
  });

  it("go with the step that falls off, and with those that cannot be done again", () => {
    add(sticker("ink", pixels("0")));
    for (let i = 1; i <= 100; i += 1) h.command(drawnOf("ink", pixels(i)));
    expect([h.steps.length, h.blobs.size()]).toEqual([80, 80]);
    for (let i = 0; i < 79; i += 1) h.undo();
    expect(h.blobs.size()).toBe(80);
    h.command(putAt("ink", { x: 0.6 }));
    expect([h.steps.length, h.blobs.size()]).toEqual([2, 1]);
  });
});

describe("what is the same is the same object", () => {
  it("to who goes by the edit: read again, or a write of nothing", () => {
    h.record(withGeometry(ANGLED));
    add(text("a"));
    const { live } = h;
    const again = structuredClone(h.live.doc);
    h.apply(both(withGeometry(photoOf(again).geometry), withLut(null), withMargins(boardOf(again).size.pad), styled(null)));
    h.apply((doc, { head }) => setFill(setRatio(doc, boardOf(again).size.aspect, head), boardOf(again).fill, head));
    h.applyDoc((doc) => putNodes(doc, photoOf(again).children, h.contextOf(doc)));
    h.commitCurrent();
    expect(h.live).toBe(live);
    expect(sets).toEqual([]);
    h.apply(withGeometry({ orient: d4FromLegacy({ flipX: true }) }), { zoom: 2 });
    expect(h.live).not.toBe(live);
    expect(sets).toEqual([2]);
  });

  // Turned over both ways and round: the same picture.
  it("and of turns that come to the same orientation, which is no step", () => {
    const { live } = h;
    const settings = settingsOf(live);
    h.record(withGeometry({ orient: d4FromLegacy({ quarterTurns: 2, flipX: true, flipY: true }) }));
    expect(h.live).toBe(live);
    for (const [slot, own] of Object.entries(settings)) expect(settingsOf(h.live)[slot], slot).toBe(own);
    expect(h.index).toBe(0);
  });

  it("and each orientation is read in one way, whatever there was before", () => {
    const all = [0, 1, 2, 3].flatMap((quarterTurns) => [false, true].flatMap((flipX) => [false, true].map((flipY) => ({ quarterTurns, flipX, flipY }))));
    for (const from of all) {
      for (const to of all) {
        h.apply(withGeometry({ orient: d4FromLegacy(from) }));
        h.record(withGeometry({ orient: d4FromLegacy(to) }));
        expect(settingsOf(h.live)).toEqual({ ...BLANK, geometry: { ...BLANK.geometry, orient: d4FromLegacy(to) } });
        expect(d4ToLegacy(geometryOf(h.live).orient).flipY).toBe(false);
      }
    }
  });

  it("a layer put back is the step's own node, also at an angle in between", () => {
    add(text("a"), text("b"));
    const { doc } = h.live;
    h.apply(withGeometry({ angle: 3 }));
    const { fontSize } = shownNode(h.live.doc, "a", h.contextOf(h.live.doc));
    for (const size of [200, fontSize]) h.applyDoc(looked("a", { fontSize: size }));
    h.apply(withGeometry({ angle: 0 }));
    expect(nodeOf(h.live.doc, "a")).toBe(nodeOf(doc, "a"));
    h.commitCurrent();
    expect(h.index).toBe(1);
  });

  it("a geometry put back is the step's own, with its nodes", () => {
    h.record(withGeometry(ANGLED));
    add(text("a"));
    const { doc } = h.live;
    h.apply(withGeometry({ angle: 9 }));
    h.apply(withGeometry({ angle: 7 }));
    expect(photoOf(h.live.doc).geometry).toBe(photoOf(doc).geometry);
    expect(nodeOf(h.live.doc, "a")).toBe(nodeOf(doc, "a"));
  });

  it("a LUT put back under another name is the step's own", () => {
    h.record(withLut(LUT));
    const { doc } = h.live;
    h.apply(withLut({ ...LUT, name: "M", strength: 0.5 }));
    h.apply(withLut({ ...LUT, name: "M" }));
    expect(photoOf(h.live.doc).adjustments).toBe(photoOf(doc).adjustments);
    expect(lutNow().name).toBe("L");
  });

  it("the steps share their nodes after what was made to all of them", () => {
    h.record(withGeometry(ANGLED));
    add(text("a"), text("b"));
    h.command(putAt("a", { x: 0.6 }));
    const before = h.steps.map(childrenOf);
    h.mapHistory({ mapGeometry: (geometry) => ({ ...geometry, crop: { ...geometry.crop, cx: 0.45 } }) });
    expect(h.steps.map(childrenOf).every((own, i) => own === before[i])).toBe(true);
    expect(geometryOf(h.baseline).crop.cx).toBe(0.45);
  });

  it("and what is made to every node is the same node in all of them", () => {
    add(text("a"), text("b"));
    h.command(putAt("a", { x: 0.6 }));
    h.record(withLut(LUT));
    h.applyDoc(putAt("b", { x: 0.9 })); // no step yet
    h.mapHistory({ mapGeometry: (geometry) => geometry, mapNode: carriedNodes({ width: 1500, height: 1000 }, { width: 1500, height: 844 }, true) });
    const docs = [...h.steps, h.live].map(({ doc }) => doc);
    expect(nodeOf(docs[2], "b")).toBe(nodeOf(docs[1], "b"));
    expect(nodeOf(docs[2], "a")).not.toBe(nodeOf(docs[1], "a"));
    expect(photoOf(docs[3]).children).toBe(photoOf(docs[2]).children);
    expect(nodeOf(docs[4], "a")).toBe(nodeOf(docs[3], "a"));
    expect(nodeOf(docs[4], "b")).not.toBe(nodeOf(docs[3], "b"));
    h.applyDoc(putAt("b", { x: seen("b", h.steps[3]).x }));
    expect(h.live.doc).toEqual(h.steps[3].doc);
    h.commitCurrent();
    expect(h.index).toBe(3);
  });

  it("nothing is written into", () => {
    for (const doc of everyDoc()) deepFreeze(doc);
    h.record(both(withGeometry(ANGLED), withLut(LUT)));
    add(text("a"), sticker("ink", pixels("ink")));
    for (const doc of everyDoc()) deepFreeze(doc);
    h.mapHistory({ mapGeometry: (geometry) => ({ ...geometry, crop: { ...geometry.crop, cx: 0.45 } }) });
    h.setPhoto({ s1: OTHER_SHAPE });
    for (const doc of everyDoc()) deepFreeze(doc);
    h.setPhoto({ s1: { w: 3240, h: 2160 } });
    h.undo();
    h.command(allGone);
    expect(childrenOf(h.live)).toEqual([]);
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
    h.record(both(withGeometry({ ...ANGLED, orient: { q: 1, flop: false } }), withLut(LUT)));
    add(text("a"), text("b"));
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
    expect(settingsOf(h.untouched)).toEqual(BLANK);
    expect(geometryOf(h.baseline)).toMatchObject({ orient: { q: 1, flop: false }, angle: 7 });
    expect(lutOf(photoOf(h.baseline.doc).adjustments)).toEqual(LUT);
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
    expect(settingsOf(h.live)).toEqual({ ...BLANK, adjustments: photoOf(saved).adjustments });
    expect(lutNow()).toEqual(LUT);
    expect(childrenOf(h.live).map(({ id, anchor }) => [id, anchor])).toEqual(photoOf(saved).children.map(({ id, anchor }) => [id, anchor]));
    expect(h.baseline.doc).toBe(h.live.doc);
    expect(h.index).toBe(0);
  });

  it("goes on in another rendition of the photo, Reset's state too", () => {
    const wider = { w: 1500, h: 844 };
    h.setPhoto({ s1: wider });
    carryTo(wider);
    expect(h.live.doc.sources.s1.s1Aspect).toBeCloseTo(1500 / 844, 3);
    expect(h.untouched.doc.sources).toEqual(h.live.doc.sources);
    const reset = settingsOf(h.untouched);
    expect(childrenOf(h.live).map(({ text: own }) => own)).toEqual(["a", "b"]);
    // As it is of a photo that is opened as it is.
    create();
    open();
    h.setPhoto({ s1: wider });
    carryTo(wider);
    expect(reset).toEqual(settingsOf(h.baseline));
  });

  it("lets go of nothing it does not know: a node hidden by its user stays", () => {
    const hidden = setNodeFields(saved, "b", { visible: false });
    reopen(hidden);
    expect(nodeOf(h.live.doc, "b").visible).toBe(false);
    expect(idsOf(leavesIn())).toEqual(["a"]);
  });
});

describe("the orientation, the angle and the box", () => {
  const docOf = (patch) => photoDoc({ s1: S1, photo: { geometry: { ...UPRIGHT, ...ANGLED, ...patch } } });
  const orient = (turns) => ({ orient: d4FromLegacy(turns) });

  it("are what one zoom is of", () => {
    const doc = docOf();
    for (const same of [doc, docOf(), setLut(docOf({ aspect: "1:1" }), LUT), docOf(orient({ quarterTurns: 2, flipX: true, flipY: true }))]) expect(sameView(doc, same)).toBe(true);
    for (const patch of [orient({ flipX: true }), orient({ quarterTurns: 1 }), orient({ quarterTurns: 2 }), { angle: 7.1 }]) expect(sameView(doc, docOf(patch))).toBe(false);
    for (const key of ["cx", "cy", "w", "h"]) expect(sameView(doc, docOf({ crop: { ...ANGLED.crop, [key]: 0.4 } }))).toBe(false);
    expect(sameView(doc, patchPhoto(doc, { style: { radius: 1, shadow: 0 } }))).toBe(true);
  });
});
