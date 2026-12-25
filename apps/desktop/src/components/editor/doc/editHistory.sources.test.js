// The history of a photo that is drawn from more than one picture: itself, and what was made
// of it, of another shape too. Each step is read by the picture it is on, and what makes the
// photo's own rendition another leaves the others alone.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { deepFreeze, docEquals, validateDoc } from "../../../../shared/editDocument.mjs";
import { geometryFromLegacy, legacyFromGeometry, turnGeometry } from "../../../../shared/editGeometry.mjs";
import { carriedNodes, carryCrop } from "../state/cropGestures";
import { createDefaultLayer } from "../textState";
import { rotateArtboard } from "./artboardCommands";
import { setCrop } from "./canvasCommands";
import { boardOf, photoOf, setNodeFields } from "./commands";
import { shapeChange } from "./carriedCrop";
import { componentFromBuiltin } from "./components";
import { createEditHistory } from "./editHistory";
import { componentOf, frameOf, unitOf } from "./frameCommands";
import { sourceEntry, sourceIdOf, switchSource, takeSource } from "./photoSources";
import { initialSlices, resolveSlices, setSliceCount, setSliceRegion } from "./slices";
import { EXIF, envOf, stubbedDocument } from "./testing/todaysFrame";
import { BASE_STATE } from "./testing/v1Edit";

const S1 = { w: 6000, h: 4000 };
const PHOTO = { s1: S1, source: { assetId: 1, path: "/a.jpg" } };
const SQUARE_CROP = { ...BASE_STATE, aspectKey: "1:1", crop: { cx: 0.45, cy: 0.5, w: 2 / 3, h: 1 } };
const EXIFS = Object.fromEntries(["s1", "s2", "s3", "s4"].map((sid) => [sid, EXIF["Canon R5"]]));
const ENV = { ...envOf(EXIF["Canon R5"]), exif: EXIFS, version: 1 };
const text = (id, patch) => createDefaultLayer({ id, text: id, x: 0.3, y: 0.4, glow: true, ...patch });

let view;
let h;
function create() {
  view = { zoom: 1 };
  h = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => ENV });
}
function open(photo = PHOTO) {
  h.setPhoto({ ...photo, slices: initialSlices({ aspectKey: "1:1" }) });
  h.setBaseline(BASE_STATE);
  h.record(BASE_STATE);
}
beforeAll(() => vi.stubGlobal("document", stubbedDocument()));
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  create();
  open();
});

const picture = (sid, s1Aspect, more) => ({ sid, source: { assetId: 7, path: `/${sid}.png`, s1Aspect }, via: "repaint", at: "2026-12-23T09:00:00.000Z", job: null, ...more });
function take(s1Aspect, more) {
  const sid = h.newSid();
  h.changeSource((doc) => takeSource(doc, picture(sid, s1Aspect, more)));
  return sid;
}
const use = (sid, options) => h.changeSource((doc) => switchSource(doc, sid, options));
const allDocs = () => [h.live, ...h.steps, h.baseline, h.untouched].map(({ doc }) => doc);
const layerOf = (id) => h.layers.find((layer) => layer.id === id);
// All that is read of an edit, by which object it is.
const read = ({ doc } = h.live) => ({ doc, state: h.stateOf({ doc }), layers: h.layersOf({ doc }), layout: h.layoutOf(doc) });
function expectVery(now, was) {
  for (const key of Object.keys(was)) expect(now[key], key).toBe(was[key]);
}
// What the editor does once another picture is on the stage: what the photo's own next
// rendition would, over the one there is (setPhoto, then useCarriedCrop's maps).
function shown(s1 = S1, from = S1, isFirst = true) {
  const [was, is] = [from, s1].map(({ w, h: height }) => ({ width: w / 3, height: height / 3 }));
  const carry = (state) => carryCrop(state, was, is, isFirst);
  const live = carry(h.state);
  h.mapHistory(carry, carriedNodes(was, is, isFirst), shapeChange(was, is, isFirst) ?? [1, 1]);
  h.apply(live, { stash: false, carried: true });
  h.setPhoto({ ...PHOTO, s1 });
}
// The same, of geometries.
function shownByGeometry(s1 = S1, from = S1, isFirst = true) {
  const [was, is] = [from, s1].map(({ w, h: height }) => ({ width: w / 3, height: height / 3 }));
  const mapGeometry = (geometry) => {
    const { normalizedCrop: _box, ...turns } = legacyFromGeometry(geometry);
    return geometryFromLegacy(carryCrop({ ...turns, crop: geometry.crop }, was, is, isFirst));
  };
  const live = mapGeometry(photoOf(h.live.doc).geometry);
  h.mapHistory({ mapGeometry, mapNode: carriedNodes(was, is, isFirst), by: shapeChange(was, is, isFirst) ?? [1, 1] });
  h.apply((doc, { head }) => setCrop(doc, live, { head, carried: true }), { stash: false, carried: true });
  h.setPhoto({ ...PHOTO, s1 });
}

describe("another picture of another shape, taken", () => {
  beforeEach(() => {
    h.record(SQUARE_CROP);
    h.commitLayers([text("a", { fontSize: 97 })]);
  });

  it("is one step, and undone and done again the very same document, state, layers and layout", () => {
    const before = read();
    const { index, live: { transition } } = h;
    take(1);
    const after = read();
    expect(h.index).toBe(index + 1);
    expect(h.live.transition).not.toBe(transition);
    expect(after.state.crop).toEqual({ cx: 0.45, cy: 0.5, w: expect.closeTo(2 / 3, 12), h: expect.closeTo(2 / 3, 12) });
    // The effects of the new picture come later, on a document that is on it.
    shown();
    expectVery(read(), after);
    h.undo();
    expectVery(read(), before);
    shown();
    expectVery(read(), before);
    h.redo();
    expectVery(read(), after);
  });

  // Of the shape the photo has, a layer of the one says of a place in the other nothing: a
  // step read by the picture that is seen would have its crop on the wrong shape.
  it("leaves every step read on the picture it is on", () => {
    const were = h.steps.map(read);
    take(2 / 3);
    h.steps.slice(0, -1).forEach((step, i) => expectVery(read(step), were[i]));
    expect(h.steps.map(({ doc }) => sourceIdOf(doc))).toEqual(["s1", "s1", "s1", "s2"]);
    const crops = h.steps.slice(-2).map((step) => h.layoutOf(step.doc).photo.box);
    for (const { w, h: height } of crops) expect(w / height).toBeCloseTo(1, 9);
  });

  it("reads the same whatever pixels the photo's own preview has", () => {
    const sid = take(4 / 3);
    const { layers, state } = read();
    create();
    open({ ...PHOTO, s1: { w: 300, h: 200 } });
    h.record(SQUARE_CROP);
    h.commitLayers([text("a", { fontSize: 97 })]);
    expect(take(4 / 3)).toBe(sid);
    expect([h.layers, h.state]).toEqual([layers, state]);
  });

  // Of a picture made of the photo the history knows the shape alone: that is all that says
  // where something on it is, as it is on a photo of that many pixels.
  it("reads as a photo of its shape and any pixels does, straightened and turned too", () => {
    const edit = (state) => {
      h.commitLayers([text("a", { fontSize: 97, rotation: 12 })]);
      h.record({ ...state, freeAngle: 6.5, crop: { cx: 0.41, cy: 0.55, w: 0.3, h: 0.35 } });
      h.recordGeometry(turnGeometry(photoOf(h.live.doc).geometry, 1));
      return photoOf(h.live.doc);
    };
    create();
    open();
    take(4 / 3);
    const made = edit(BASE_STATE);
    const [layer] = h.layers;
    create();
    open({ ...PHOTO, s1: { w: 4032, h: 3024 } });
    const own = edit(BASE_STATE);
    for (const key of ["x", "y", "fontSize", "rotation", "glowBlur"]) expect(layer[key], key).toBeCloseTo(h.layers[0][key], 9);
    expect(made.children[0].anchor).toEqual({ u: expect.closeTo(own.children[0].anchor.u, 12), v: expect.closeTo(own.children[0].anchor.v, 12) });
    expect(made.geometry.crop).toEqual(Object.fromEntries(Object.entries(own.geometry.crop).map(([key, value]) => [key, expect.closeTo(value, 12)])));
  });

  it("flushes a run of layer edits first, a step of its own", () => {
    const { index } = h;
    h.commitLayersCoalesced([{ ...h.layers[0], text: "ab" }], "a:text");
    take(1);
    expect(h.index).toBe(index + 2);
    h.undo();
    expect([h.layers[0].text, sourceIdOf(h.live.doc)]).toEqual(["ab", "s1"]);
    h.undo();
    expect(h.layers[0].text).toBe("a");
  });

  it("leaves what it was opened with, which is on the photo, and Edited is said by it alone", () => {
    create();
    open();
    expect(h.isEdited(h.live)).toBe(false);
    take(1.5);
    expect([h.isEdited(h.live), sourceIdOf(h.baseline.doc), sourceIdOf(h.untouched.doc)]).toEqual([true, "s1", "s1"]);
    h.undo();
    expect(h.isEdited(h.live)).toBe(false);
  });

  it("is no step where it is the one in use", () => {
    const sid = take(1);
    const { index } = h;
    use(sid);
    expect(h.index).toBe(index);
  });

  it("is seen with all of it around the crop, and the way back is at the zoom there was", () => {
    view = { zoom: 2.5 };
    take(1);
    expect(view.zoom).toBe(1);
    h.undo();
    expect(view.zoom).toBe(2.5);
    // Of the same shape the crop is the same box, and stays as large.
    take(1.5);
    expect(view.zoom).toBe(2.5);
  });

  it("used again and again leaves the edit as it was made", () => {
    const before = read();
    const [a, b] = [take(1), take(16 / 9)];
    for (const sid of [a, "s1", b, a, "s1"]) use(sid);
    expect(photoOf(h.live.doc).geometry).toEqual(photoOf(before.doc).geometry);
    expect(photoOf(h.live.doc).children[0]).toBe(photoOf(before.doc).children[0]);
    expect(h.layers[0]).toBe(before.layers[0]);
  });
});

// The new shape is another camera, and another ratio of the photo's own, as another crop is.
describe("what goes by the photo's shape", () => {
  const padOf = () => boardOf(h.live.doc).size.pad;
  const inUnits = () => {
    const { doc } = h.live;
    return Object.values(padOf()).map((value) => value / unitOf(doc, componentOf(doc), frameOf(doc).params.mockup));
  };
  const camera = (id = "camera-screen") => h.applyTemplate(componentFromBuiltin({ id }), { exif: EXIF["Canon R5"] });

  // An uncropped photo has the very same geometry in both: by that alone nothing changed.
  it.each([["camera-screen", 1], ["camera-screen", 4 / 3], ["camera-screen-stack", 2.5]])("%s is around the new one with its margins in the camera's units (%d)", (id, aspect) => {
    camera(id);
    const [pad, units] = [padOf(), inUnits()];
    take(aspect);
    expect(padOf().bottom).not.toBeCloseTo(pad.bottom, 3);
    inUnits().forEach((value, i) => expect(value).toBeCloseTo(units[i], 9));
    use("s1");
    for (const [edge, value] of Object.entries(padOf())) expect(value, edge).toBeCloseTo(pad[edge], 12);
    h.undo();
    h.undo();
    expect(padOf()).toBe(pad);
  });

  it("is what a template put on that picture would have", () => {
    camera();
    take(1);
    const carried = padOf();
    create();
    open({ ...PHOTO, s1: { w: 4000, h: 4000 } });
    camera();
    for (const [edge, value] of Object.entries(padOf())) expect(carried[edge], edge).toBeCloseTo(value, 9);
  });

  it("the photo's own ratio, turned, is the new one's", () => {
    h.command((doc) => rotateArtboard(doc, h.layoutOf(doc)));
    expect(boardOf(h.live.doc).size.aspect).toEqual({ w: 1, h: 1.5 });
    take(4 / 3);
    expect(boardOf(h.live.doc).size.aspect).toEqual({ w: 1, h: expect.closeTo(4 / 3, 9) });
  });

  it("a region of the slices dragged is the default again where the shape is another, in the same step", () => {
    h.command((doc) => setSliceCount(doc, 2, h.layoutOf(doc)));
    h.applyDoc((doc) => setSliceRegion(doc, { x: 0.05, y: 0.05, w: 0.8, h: 0.6 }));
    h.commitCurrent();
    const { index } = h;
    const { slices } = boardOf(h.live.doc);
    expect(slices.region).not.toBe(null);
    take(1);
    expect([h.index, boardOf(h.live.doc).slices.region]).toEqual([index + 1, null]);
    h.undo();
    expect(boardOf(h.live.doc).slices).toBe(slices);
    take(1.5);
    expect(boardOf(h.live.doc).slices).toBe(slices);
  });
});

describe("the names of the pictures", () => {
  it("are none twice, whatever is undone: what is kept by a name is of one file", () => {
    const first = take(1);
    h.undo();
    const second = take(1);
    expect([first, second]).toEqual(["s2", "s3"]);
    expect(Object.keys(h.live.doc.sources)).toEqual(["s1", "s3"]);
    h.undo();
    h.redo();
    expect(sourceEntry(h.live.doc).path).toBe("/s3.png");
  });

  it("go on after those an edit has that is opened again, and begin again with the next photo", () => {
    const doc = [picture("s2", 1), picture("s7", 1)].reduce(takeSource, h.live.doc);
    open();
    h.open(deepFreeze(doc));
    expect(h.newSid()).toBe("s8");
    h.end();
    open();
    expect(h.newSid()).toBe("s2");
  });
});

describe("another rendition of the photo itself", () => {
  const RAW = { w: 6000, h: 3376 };
  beforeEach(() => {
    h.record(SQUARE_CROP);
    h.commitLayers([text("a")]);
  });

  it("while another picture is seen changes the steps on the photo and none on that", () => {
    take(1);
    h.commitLayers([{ ...h.layers[0], x: 0.6 }]);
    const [on, live] = [h.steps.slice(-2).map(read), read()];
    const { index, steps } = h;
    shown(RAW);
    // The table of the pictures is another object, with the photo's new shape in it.
    h.steps.slice(-2).forEach((step, i) => {
      expect(photoOf(step.doc)).toBe(photoOf(on[i].doc));
      expect([h.layersOf(step), h.stateOf(step)]).toEqual([on[i].layers, on[i].state]);
      expect(step.doc.sources.s2).toBe(on[i].doc.sources.s2);
    });
    expect(h.layers).toBe(live.layers);
    expect(h.state).toBe(live.state);
    expect([h.index, h.steps.length]).toEqual([index, steps.length]);
    for (const doc of allDocs()) expect(doc.sources.s1.s1Aspect).toBe(RAW.w / RAW.h);
    // Back on the photo the crop is a square of the same of it, on the new shape.
    h.undo();
    h.undo();
    const { crop } = h.state;
    expect((crop.w * RAW.w) / (crop.h * RAW.h)).toBeCloseTo(1, 9);
    expect(validateDoc(h.live.doc)).toEqual([]);
  });

  it("is the shape the edit is carried back over", () => {
    take(1);
    shown(RAW);
    use("s1");
    const { crop } = h.state;
    expect((crop.w * RAW.w) / (crop.h * RAW.h)).toBeCloseTo(1, 9);
    h.undo();
    expect(sourceIdOf(h.live.doc)).toBe("s2");
  });

  it("that is the one there is changes nothing at all, whatever is seen", () => {
    take(1);
    const docs = allDocs();
    h.setPhoto({ ...PHOTO });
    allDocs().forEach((doc, i) => expect(doc).toBe(docs[i]));
  });

  // What was read of a step is what a drag on it goes by: another object would be an edit.
  it("leaves what was read of the steps on a picture of the shape the photo had", () => {
    take(1.5);
    const were = h.steps.map(read);
    shown(RAW);
    const [now, was] = [read(h.steps[h.index]), were.at(-1)];
    for (const key of ["state", "layers"]) expect(now[key], key).toBe(was[key]);
    const { length } = h.steps;
    h.applyLayers(h.layers.map((layer) => ({ ...layer, x: 0.7 })));
    h.applyLayers(was.layers);
    h.commitCurrent();
    expect(h.steps.length).toBe(length);
  });

  it("leaves those that shared a table of the pictures sharing one", () => {
    take(1);
    h.commitLayers([text("a"), text("b")]);
    h.setPhoto({ ...PHOTO, source: { assetId: 1, path: "/raw.tif" } });
    const [plain, , , taken, more] = h.steps.map(({ doc }) => doc.sources);
    expect(more).toBe(taken);
    expect(h.live.doc.sources).toBe(taken);
    expect(h.baseline.doc.sources).toBe(plain);
    expect([taken.s1, taken.s2.path]).toEqual([plain.s1, "/s2.png"]);
    expect(plain.s1.path).toBe("/raw.tif");
  });
});

// A repaint of a RAW's embedded JPEG has what is in the JPEG, and its own render can have more
// at the sides. All of the JPEG is in the one and in the other.
describe.each([["states", shown], ["geometries", shownByGeometry]])("a picture made of the rendition before, whose crops were carried as %s", (_as, shown) => {
  const JPEG = { w: 4000, h: 4000 };
  const RAW = { w: 6000, h: 4000 };
  const SMALLER = { ...BASE_STATE, aspectKey: "1:1", crop: { cx: 0.5, cy: 0.5, w: 0.8, h: 0.8 } };
  const IN_RAW = expect.closeTo(2 / 3, 12); // how much of its width is in the JPEG
  // What there is to see of the text, and how large it is in that.
  const sizeInCrop = () => photoOf(h.live.doc).children[0].fontSize / h.state.crop.w;
  function opened(state) {
    create();
    open({ ...PHOTO, s1: JPEG });
    h.record(state);
    h.commitLayers([text("a", { fontSize: 97 })]);
    return h.state.crop;
  }

  it.each([["1:1", 1], ["wider", 16 / 9]])("is seen whole where the photo is, whichever rendition came between: %s", (_, shape) => {
    const whole = opened(BASE_STATE);
    const sid = take(shape);
    use("s1");
    shown(RAW, JPEG);
    // The photo's step is still of all the JPEG; the next is of all there is.
    for (const crop of [{ ...whole, w: IN_RAW }, whole]) {
      if (crop === whole) h.record(BASE_STATE);
      const home = h.state.crop;
      expect(home).toEqual(crop);
      use(sid);
      expect(h.state.crop).toEqual(whole);
      use("s1");
      expect(h.state.crop).toBe(home);
    }
    // One that is made of the new one is that, to its edges.
    take(1);
    expect(h.state.crop).toEqual(whole);
  });

  it("is of as much of the photo as the photo's own steps are, where that is another by now", () => {
    opened(BASE_STATE);
    take(1);
    shown(RAW, JPEG);
    use("s1");
    // All of the picture is all of the JPEG.
    expect(h.state.crop).toEqual({ cx: 0.5, cy: 0.5, w: IN_RAW, h: 1 });
    expect(sizeInCrop()).toBeCloseTo(97, 9);
  });

  it("has a crop over the same of it as the photo has, on the way there and back", () => {
    const crop = opened(SMALLER);
    const sid = take(1);
    expect(h.state.crop).toEqual(crop);
    shown(RAW, JPEG);
    expect(h.state.crop).toEqual(crop);
    use("s1");
    const home = h.state.crop;
    expect(home).toEqual({ ...crop, w: expect.closeTo(0.8 * (2 / 3), 12) });
    expect(sizeInCrop()).toBeCloseTo(97 / 0.8, 9);
    use(sid);
    expect(h.state.crop).toEqual(crop);
    expect(sizeInCrop()).toBeCloseTo(97 / 0.8, 9);
    h.undo();
    h.undo();
    h.undo();
    expect(h.state.crop).toEqual(home);
  });

  // The RAW's render was the first, and its embedded JPEG comes after: what the crops are
  // carried by is what is cut of the render, not all of it.
  it("goes by how the crops were carried to the next, and is as it was once the photo is", () => {
    create();
    open({ ...PHOTO, s1: JPEG });
    shown(RAW, JPEG);
    h.record({ ...SMALLER, crop: { cx: 0.5, cy: 0.5, w: 1 / 3, h: 0.5 } });
    const sid = take(1.5);
    const on = h.state.crop;
    use("s1");
    shown(JPEG, RAW, false);
    expect(h.state.crop).toEqual({ cx: 0.5, cy: 0.5, w: expect.closeTo(0.5, 12), h: 0.5 });
    use(sid);
    expect(h.state.crop).toEqual({ ...on, w: expect.closeTo(1 / 3, 9) });
    use("s1");
    shown(RAW, JPEG);
    const { crop } = h.state;
    use(sid);
    expect(h.state.crop).toBe(crop);
  });
});

describe("an edit opened again on a picture made of the photo", () => {
  // As it was saved: the photo is another file by now, and s2 is what is seen.
  function saved() {
    h.record(SQUARE_CROP);
    h.commitLayers([text("a", { fontSize: 97 })]);
    take(1);
    return deepFreeze(JSON.parse(JSON.stringify(h.live.doc)));
  }

  it("is on it, with its pictures, and the photo is the one that was opened", () => {
    const doc = saved();
    const { layers, state } = read();
    h.end();
    open({ s1: { w: 3000, h: 2000 }, source: { assetId: 5, path: "/moved.jpg" } });
    h.open(doc);
    expect([sourceIdOf(h.live.doc), h.live.doc.sources.s2, h.live.doc.sources.s1.path]).toEqual(["s2", doc.sources.s2, "/moved.jpg"]);
    expect([h.layers, h.state]).toEqual([layers, state]);
    expect([h.isEdited(h.live), sourceIdOf(h.baseline.doc), sourceIdOf(h.untouched.doc)]).toEqual([false, "s2", "s1"]);
    // And back on the photo, which the edit was made on.
    use("s1");
    expect(h.state.crop).toEqual({ cx: 0.45, cy: 0.5, w: expect.closeTo(2 / 3, 9), h: 1 });
    expect(layerOf("a").fontSize).toBe(97);
    h.undo();
    expect(h.isEdited(h.live)).toBe(false);
  });

  it("is read by the shape its file has by now", () => {
    const doc = saved();
    h.end();
    open();
    const known = { ...doc, sources: { ...doc.sources, s2: { ...doc.sources.s2, fingerprint: { size: 3 } } } };
    h.open(known, { size: { w: 1200, h: 900 } });
    // Another file, as one that is used is.
    expect(sourceEntry(h.live.doc)).toEqual({ ...doc.sources.s2, fingerprint: null, s1Aspect: 4 / 3 });
    expect(h.layoutOf(h.live.doc).photo.box.w / h.layoutOf(h.live.doc).photo.box.h).toBeCloseTo(4 / 3, 9);
    // The size is never the photo's: what is on the photo is on the one that was opened.
    h.end();
    open();
    h.open(deepFreeze(switchSource(doc, "s1")), { size: { w: 1200, h: 900 } });
    expect(h.live.doc.sources.s1.s1Aspect).toBe(1.5);
  });

  it("of one picture has the very table of the photo that is opened, as one that never had more", () => {
    h.commitLayers([text("a")]);
    const doc = deepFreeze(JSON.parse(JSON.stringify(h.live.doc)));
    h.end();
    open();
    h.open(doc);
    expect(h.live.doc.sources).toBe(h.untouched.doc.sources);
  });
});

describe("what was copied", () => {
  it("is where what is attached to the photo goes, on the picture it is pasted on", () => {
    create();
    open({ ...PHOTO, s1: { w: 5328, h: 3996 } });
    h.record({ ...BASE_STATE, aspectKey: "1:1", crop: { cx: 0.5, cy: 0.5, w: 0.75, h: 1 } });
    h.commitLayers([text("a", { fontSize: 97, x: 0.2 })]);
    h.copyNodes(["a"]);
    const [copy] = h.copiedLayers;
    expect(copy).toBe(h.layers[0]);
    take(1.5);
    expect(h.copiedLayers).toEqual(h.layers);
    expect(h.copiedLayers[0].fontSize).toBeCloseTo(97 * (8 / 9), 9);
    // One that is copied there is on the photo what it was before it was carried.
    h.copyNodes(["a"]);
    h.undo();
    expect(h.copiedLayers[0]).toEqual(copy);
  });

  // The crop there is by then says nothing of where a copy goes: the layer it is of went with
  // the crop there was.
  it("goes with the step that changes the picture, whatever is done to the crop since", () => {
    create();
    open({ ...PHOTO, s1: { w: 5328, h: 3996 } });
    h.commitLayers([text("a", { fontSize: 97, x: 0.2 })]);
    h.copyNodes(["a"]);
    const [copy] = h.copiedLayers;
    const sid = take(1.5);
    h.record({ ...h.state, aspectKey: "4:5", crop: { cx: 0.5, cy: 0.5, w: 8 / 15, h: 1 } });
    expect(h.copiedLayers).toEqual(h.layers);
    expect(h.copiedLayers[0]).toEqual({ ...copy, fontSize: 97 });
    h.undo();
    h.undo();
    expect(h.copiedLayers[0]).toEqual(copy);
    h.redo();
    h.redo();
    expect(h.copiedLayers).toEqual(h.layers);
    use("s1");
    use(sid);
    expect(h.copiedLayers).toEqual(h.layers);
  });

  it("on a picture whose taking is undone is where it would be on the photo", () => {
    h.record(SQUARE_CROP);
    take(1);
    h.commitLayers([text("a", { fontSize: 97 })]);
    h.copyNodes(["a"]);
    h.undo();
    h.undo();
    const [copy] = h.copiedLayers;
    h.commitLayers([copy]);
    take(1);
    expect(h.layers[0]).toMatchObject({ x: expect.closeTo(0.3, 9), y: expect.closeTo(0.4, 9), fontSize: expect.closeTo(97, 9) });
  });

  it("on another picture is not carried with the photo to its next rendition", () => {
    h.record(SQUARE_CROP);
    h.commitLayers([text("a", { fontSize: 97 })]);
    take(1);
    h.copyNodes(["a"]);
    const [copy] = h.copiedLayers;
    shown({ w: 6000, h: 3376 });
    expect(h.copiedLayers[0]).toEqual(copy);
  });
});

describe("the files of the pictures", () => {
  it("are those of every step, what is done and undone, and of what it was opened with, each once", () => {
    take(1);
    take(1);
    h.undo();
    h.undo();
    expect(h.sourceFiles().sort()).toEqual(["/a.jpg", "/s2.png", "/s3.png"]);
    h.command((doc) => setNodeFields(doc, "photo", { opacity: 50 }));
    expect(h.sourceFiles()).toEqual(["/a.jpg"]);
  });

  it("are known by what was read of them until the next photo, whatever is undone", () => {
    const facts = { w: 1000, h: 1000, version: "v1", rendition: "original" };
    expect(h.knownSources()).toEqual({});
    const sid = take(1);
    const { index } = h;
    h.knowSource(sid, facts);
    h.knowSource("s1", { ...facts, w: 1500 });
    const known = h.knownSources();
    h.undo();
    h.setPhoto({ ...PHOTO, source: { assetId: 1, path: "/raw.tif" } });
    expect(h.knownSources()).toBe(known);
    expect([known, h.index]).toEqual([{ s1: { ...facts, w: 1500 }, s2: facts }, index - 1]);
    open();
    expect(h.knownSources()).toEqual({});
  });
});

// A layer is kept as it was read as long as there is a step it is of.
it("what was read of a picture is let go of with the last step that is on one of its shape", () => {
  take(1);
  h.commitLayers([text("a")]);
  const were = h.steps.slice(-2);
  const states = were.map(h.stateOf);
  h.undo();
  h.undo();
  were.forEach((step, i) => expect(h.stateOf(step)).toBe(states[i]));
  h.record(SQUARE_CROP);
  were.forEach((step, i) => expect(h.stateOf(step)).not.toBe(states[i]));
});

it("a document of the photo alone keeps one transition, whatever is done to it", () => {
  const { transition } = h.live;
  h.record(SQUARE_CROP);
  h.recordGeometry(turnGeometry(photoOf(h.live.doc).geometry, 1));
  h.commitLayers([text("a")]);
  h.undo();
  expect(h.live.transition).toBe(transition);
  // As one on a picture of the photo's very own shape does, which reads as the photo.
  take(1.5);
  expect(h.live.transition).toBe(transition);
  h.changeSource((doc) => switchSource(doc, "s1"));
  expect(docEquals(h.live.doc, h.steps[h.index].doc)).toBe(true);
});

it("a region of the slices is as it reads on the photo's next rendition, on the photo's steps alone", () => {
  h.command((doc) => setSliceCount(doc, 2, h.layoutOf(doc)));
  h.applyDoc((doc) => setSliceRegion(doc, { x: 0.05, y: 0.05, w: 0.8, h: 0.6 }));
  h.commitCurrent();
  const sid = take(1.5);
  const { slices } = boardOf(h.live.doc);
  h.setPhoto({ ...PHOTO, s1: { w: 6000, h: 3376 } });
  expect([sourceIdOf(h.live.doc), boardOf(h.live.doc).slices]).toEqual([sid, slices]);
  expect(boardOf(h.live.doc).slices).toBe(slices);
  h.undo();
  const { doc } = h.live;
  expect(boardOf(doc).slices.region).toEqual(resolveSlices(doc, h.layoutOf(doc)).region);
});
