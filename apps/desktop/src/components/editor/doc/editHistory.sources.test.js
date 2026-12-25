// The history of a photo that is drawn from more than one picture: itself, and what was made
// of it, of another shape too. Each step is read by the picture it is on, and what makes the
// photo's own rendition another leaves the others alone.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { deepFreeze, docEquals, validateDoc } from "../../../../shared/editDocument.mjs";
import { turnGeometry } from "../../../../shared/editGeometry.mjs";
import { carriedNodes } from "../state/cropGestures";
import { rotateArtboard } from "./artboardCommands";
import { boardOf, photoOf, setNodeFields } from "./commands";
import { shapeChange } from "./carriedCrop";
import { componentFromBuiltin } from "./components";
import { createEditHistory } from "./editHistory";
import { setWords } from "./fieldCommands";
import { componentOf, frameOf, unitOf } from "./frameCommands";
import { newText } from "./newNodes";
import { UPRIGHT } from "./photoDoc";
import { sourceEntry, sourceIdOf, switchSource, takeSource } from "./photoSources";
import { seenLeaves } from "./seenNodes";
import { initialSlices, resolveSlices, setSliceCount, setSliceRegion } from "./slices";
import { carryOver, copiedOf, movedTo, numbersOf, onTurned, put, settingsOf, withGeometry } from "./testing/edit";
import { EXIF, envOf, stubbedDocument } from "./testing/todaysFrame";
import { carryState } from "./testing/v1Edit";

const S1 = { w: 6000, h: 4000 };
const PHOTO = { s1: S1, source: { assetId: 1, path: "/a.jpg" } };
const SQUARE_CROP = withGeometry({ aspect: "1:1", crop: { cx: 0.45, cy: 0.5, w: 2 / 3, h: 1 } });
const EXIFS = Object.fromEntries(["s1", "s2", "s3", "s4"].map((sid) => [sid, EXIF["Canon R5"]]));
const ENV = { ...envOf(EXIF["Canon R5"]), exif: EXIFS, version: 1 };
const text = (id, { x = 0.3, ...look } = {}) => ({ ...newText({ text: id, glow: true, ...look }, { id }), anchor: { u: x, v: 0.4 } });

let view;
let h;
function create() {
  view = { zoom: 1 };
  h = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => ENV });
}
const open = (photo = PHOTO) => h.seed({ ...photo, slices: initialSlices({ aspectKey: "1:1" }) });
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
const cropNow = () => photoOf(h.live.doc).geometry.crop;
const nodesNow = () => photoOf(h.live.doc).children;
// A layer as it is on the photo as that is turned, and all of them (testing/edit.js).
const seen = (id) => onTurned(h, id);
const layersNow = () => nodesNow().map(({ id }) => numbersOf(h, id));
const copied = () => copiedOf(h);
// All that is read of an edit but its layout, by which object it is: each of its settings, and
// each layer as it is seen, by its id.
const readOf = ({ doc }) => ({
  ...settingsOf({ doc }), children: photoOf(doc).children, ...Object.fromEntries(seenLeaves(doc, h.layoutOf(doc)).map((leaf) => [leaf.id, leaf])),
});
const read = ({ doc } = h.live) => ({ doc, ...readOf({ doc }), layout: h.layoutOf(doc) });
function expectVery(now, was) {
  for (const key of Object.keys(was)) expect(now[key], key).toBe(was[key]);
}
// What the editor does once another picture is on the stage: what the photo's own next
// rendition would, over the one there is (setPhoto, then useCarriedCrop's maps).
function shown(s1 = S1, from = S1, isFirst = true) {
  carryOver(h, from, s1, { isFirst });
  h.setPhoto({ ...PHOTO, s1 });
}
// The same, of v1's states.
function shownByState(s1 = S1, from = S1, isFirst = true) {
  const [was, is] = [from, s1].map(({ w, h: height }) => ({ width: w / 3, height: height / 3 }));
  const carry = (state) => carryState(state, was, is, isFirst);
  const live = carry(h.state);
  h.mapHistory(carry, carriedNodes(was, is, isFirst), shapeChange(was, is, isFirst) ?? [1, 1]);
  h.apply(live, { stash: false, carried: true });
  h.setPhoto({ ...PHOTO, s1 });
}

describe("another picture of another shape, taken", () => {
  beforeEach(() => {
    h.record(SQUARE_CROP);
    put(h, [text("a", { fontSize: 97 })]);
  });

  it("is one step, and undone and done again the very same document, state, layers and layout", () => {
    const before = read();
    const { index } = h;
    take(1);
    const after = read();
    expect(h.index).toBe(index + 1);
    // Read by its own shape, whatever its size is.
    expect(h.contextOf(h.live.doc).frames.s1).toEqual({ w: 1, h: 1 });
    expect(after.geometry.crop).toEqual({ cx: 0.45, cy: 0.5, w: expect.closeTo(2 / 3, 12), h: expect.closeTo(2 / 3, 12) });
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
    const was = [layersNow(), settingsOf(h.live)];
    create();
    open({ ...PHOTO, s1: { w: 300, h: 200 } });
    h.record(SQUARE_CROP);
    put(h, [text("a", { fontSize: 97 })]);
    expect(take(4 / 3)).toBe(sid);
    expect([layersNow(), settingsOf(h.live)]).toEqual(was);
  });

  // Of a picture made of the photo the history knows the shape alone: that is all that says
  // where something on it is, as it is on a photo of that many pixels.
  it("reads as a photo of its shape and any pixels does, straightened and turned too", () => {
    const edit = () => {
      put(h, [text("a", { fontSize: 97, rotation: 12 })]);
      h.record(withGeometry({ ...UPRIGHT, angle: 6.5, crop: { cx: 0.41, cy: 0.55, w: 0.3, h: 0.35 } }));
      h.recordGeometry(turnGeometry(photoOf(h.live.doc).geometry, 1));
      return photoOf(h.live.doc);
    };
    create();
    open();
    take(4 / 3);
    const made = edit();
    const layer = seen("a");
    create();
    open({ ...PHOTO, s1: { w: 4032, h: 3024 } });
    const own = edit();
    for (const key of ["x", "y", "fontSize", "rotation", "glowBlur"]) expect(layer[key], key).toBeCloseTo(seen("a")[key], 9);
    expect(made.children[0].anchor).toEqual({ u: expect.closeTo(own.children[0].anchor.u, 12), v: expect.closeTo(own.children[0].anchor.v, 12) });
    expect(made.geometry.crop).toEqual(Object.fromEntries(Object.entries(own.geometry.crop).map(([key, value]) => [key, expect.closeTo(value, 12)])));
  });

  it("flushes a run of layer edits first, a step of its own", () => {
    const { index } = h;
    h.commandCoalesced("a:text", (doc) => setWords(doc, "a", "ab", { ctx: h.contextOf(doc) }));
    take(1);
    expect(h.index).toBe(index + 2);
    h.undo();
    expect([nodesNow()[0].text, sourceIdOf(h.live.doc)]).toEqual(["ab", "s1"]);
    h.undo();
    expect(nodesNow()[0].text).toBe("a");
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
    expect(read().a).toBe(before.a);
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
    put(h, [text("a")]);
  });

  it("while another picture is seen changes the steps on the photo and none on that", () => {
    take(1);
    h.command(movedTo(h, "a", { x: 0.6 }));
    const [on, live] = [h.steps.slice(-2).map(read), read()];
    const { index, steps } = h;
    shown(RAW);
    // The table of the pictures is another object, with the photo's new shape in it.
    h.steps.slice(-2).forEach((step, i) => {
      expect(photoOf(step.doc)).toBe(photoOf(on[i].doc));
      expect(readOf(step)).toEqual(Object.fromEntries(Object.keys(readOf(step)).map((key) => [key, on[i][key]])));
      expect(step.doc.sources.s2).toBe(on[i].doc.sources.s2);
    });
    expect(Object.keys(readOf(h.live))).toEqual(expect.arrayContaining(["geometry", "a"]));
    for (const [key, own] of Object.entries(readOf(h.live))) expect(own, key).toBe(live[key]);
    expect([h.index, h.steps.length]).toEqual([index, steps.length]);
    for (const doc of allDocs()) expect(doc.sources.s1.s1Aspect).toBe(RAW.w / RAW.h);
    // Back on the photo the crop is a square of the same of it, on the new shape.
    h.undo();
    h.undo();
    const crop = cropNow();
    expect((crop.w * RAW.w) / (crop.h * RAW.h)).toBeCloseTo(1, 9);
    expect(validateDoc(h.live.doc)).toEqual([]);
  });

  it("is the shape the edit is carried back over", () => {
    take(1);
    shown(RAW);
    use("s1");
    const crop = cropNow();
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
    for (const key of ["geometry", "adjustments", "style", "size", "fill", "children", "a"]) expect(now[key], key).toBe(was[key]);
    const { length } = h.steps;
    const { x } = seen("a");
    for (const to of [0.7, x]) h.applyDoc(movedTo(h, "a", { x: to }));
    h.commitCurrent();
    expect(h.steps.length).toBe(length);
  });

  it("leaves those that shared a table of the pictures sharing one", () => {
    take(1);
    put(h, [text("b")]);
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
describe.each([["states", shownByState], ["geometries", shown]])("a picture made of the rendition before, whose crops were carried as %s", (_as, shown) => {
  const JPEG = { w: 4000, h: 4000 };
  const RAW = { w: 6000, h: 4000 };
  const SMALLER = { ...UPRIGHT, aspect: "1:1", crop: { cx: 0.5, cy: 0.5, w: 0.8, h: 0.8 } };
  const IN_RAW = expect.closeTo(2 / 3, 12); // how much of its width is in the JPEG
  // What there is to see of the text, and how large it is in that.
  const sizeInCrop = () => nodesNow()[0].fontSize / cropNow().w;
  function opened(geometry) {
    create();
    open({ ...PHOTO, s1: JPEG });
    h.record(withGeometry(geometry));
    put(h, [text("a", { fontSize: 97 })]);
    return cropNow();
  }

  it.each([["1:1", 1], ["wider", 16 / 9]])("is seen whole where the photo is, whichever rendition came between: %s", (_, shape) => {
    const whole = opened(UPRIGHT);
    const sid = take(shape);
    use("s1");
    shown(RAW, JPEG);
    // The photo's step is still of all the JPEG; the next is of all there is.
    for (const crop of [{ ...whole, w: IN_RAW }, whole]) {
      if (crop === whole) h.record(withGeometry(UPRIGHT));
      const home = cropNow();
      expect(home).toEqual(crop);
      use(sid);
      expect(cropNow()).toEqual(whole);
      use("s1");
      expect(cropNow()).toBe(home);
    }
    // One that is made of the new one is that, to its edges.
    take(1);
    expect(cropNow()).toEqual(whole);
  });

  it("is of as much of the photo as the photo's own steps are, where that is another by now", () => {
    opened(UPRIGHT);
    take(1);
    shown(RAW, JPEG);
    use("s1");
    // All of the picture is all of the JPEG.
    expect(cropNow()).toEqual({ cx: 0.5, cy: 0.5, w: IN_RAW, h: 1 });
    expect(sizeInCrop()).toBeCloseTo(97, 9);
  });

  it("has a crop over the same of it as the photo has, on the way there and back", () => {
    const crop = opened(SMALLER);
    const sid = take(1);
    expect(cropNow()).toEqual(crop);
    shown(RAW, JPEG);
    expect(cropNow()).toEqual(crop);
    use("s1");
    const home = cropNow();
    expect(home).toEqual({ ...crop, w: expect.closeTo(0.8 * (2 / 3), 12) });
    expect(sizeInCrop()).toBeCloseTo(97 / 0.8, 9);
    use(sid);
    expect(cropNow()).toEqual(crop);
    expect(sizeInCrop()).toBeCloseTo(97 / 0.8, 9);
    h.undo();
    h.undo();
    h.undo();
    expect(cropNow()).toEqual(home);
  });

  // The RAW's render was the first, and its embedded JPEG comes after: what the crops are
  // carried by is what is cut of the render, not all of it.
  it("goes by how the crops were carried to the next, and is as it was once the photo is", () => {
    create();
    open({ ...PHOTO, s1: JPEG });
    shown(RAW, JPEG);
    h.record(withGeometry({ ...SMALLER, crop: { cx: 0.5, cy: 0.5, w: 1 / 3, h: 0.5 } }));
    const sid = take(1.5);
    const on = cropNow();
    use("s1");
    shown(JPEG, RAW, false);
    expect(cropNow()).toEqual({ cx: 0.5, cy: 0.5, w: expect.closeTo(0.5, 12), h: 0.5 });
    use(sid);
    expect(cropNow()).toEqual({ ...on, w: expect.closeTo(1 / 3, 9) });
    use("s1");
    shown(RAW, JPEG);
    const crop = cropNow();
    use(sid);
    expect(cropNow()).toBe(crop);
  });
});

describe("an edit opened again on a picture made of the photo", () => {
  // As it was saved: the photo is another file by now, and s2 is what is seen.
  function saved() {
    h.record(SQUARE_CROP);
    put(h, [text("a", { fontSize: 97 })]);
    take(1);
    return deepFreeze(JSON.parse(JSON.stringify(h.live.doc)));
  }

  it("is on it, with its pictures, and the photo is the one that was opened", () => {
    const doc = saved();
    const was = [layersNow(), settingsOf(h.live)];
    h.end();
    open({ s1: { w: 3000, h: 2000 }, source: { assetId: 5, path: "/moved.jpg" } });
    h.open(doc);
    expect([sourceIdOf(h.live.doc), h.live.doc.sources.s2, h.live.doc.sources.s1.path]).toEqual(["s2", doc.sources.s2, "/moved.jpg"]);
    expect([layersNow(), settingsOf(h.live)]).toEqual(was);
    expect([h.isEdited(h.live), sourceIdOf(h.baseline.doc), sourceIdOf(h.untouched.doc)]).toEqual([false, "s2", "s1"]);
    // And back on the photo, which the edit was made on.
    use("s1");
    expect(cropNow()).toEqual({ cx: 0.45, cy: 0.5, w: expect.closeTo(2 / 3, 9), h: 1 });
    expect(seen("a").fontSize).toBe(97);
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
    put(h, [text("a")]);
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
    h.record(withGeometry({ aspect: "1:1", crop: { cx: 0.5, cy: 0.5, w: 0.75, h: 1 } }));
    put(h, [text("a", { fontSize: 97, x: 0.2 })]);
    h.copyNodes(["a"]);
    const [copy] = copied();
    expect([copy]).toEqual(layersNow());
    take(1.5);
    expect(copied()).toEqual(layersNow());
    expect(copied()[0].fontSize).toBeCloseTo(97 * (8 / 9), 9);
    // One that is copied there is on the photo what it was before it was carried.
    h.copyNodes(["a"]);
    h.undo();
    expect(copied()[0]).toEqual(copy);
  });

  // The crop there is by then says nothing of where a copy goes: the layer it is of went with
  // the crop there was.
  it("goes with the step that changes the picture, whatever is done to the crop since", () => {
    let copy;
    let sid;
    // Up to that. Each time anew: what was copied is seen by a paste, after which nothing that
    // was undone can be done again.
    function edited() {
      create();
      open({ ...PHOTO, s1: { w: 5328, h: 3996 } });
      put(h, [text("a", { fontSize: 97, x: 0.2 })]);
      h.copyNodes(["a"]);
      [copy] = layersNow();
      sid = take(1.5);
      h.record(withGeometry({ aspect: "4:5", crop: { cx: 0.5, cy: 0.5, w: 8 / 15, h: 1 } }));
    }
    // On all of the picture: of one that crop has cut off, a paste is in the middle.
    const copiedOnAll = () => {
      const { doc } = h.live;
      h.apply(withGeometry({ crop: UPRIGHT.crop }));
      const copies = copied();
      h.applyDoc(() => doc);
      return copies;
    };
    edited();
    expect(copiedOnAll()).toEqual(layersNow());
    expect(copiedOnAll()[0]).toEqual({ ...copy, fontSize: 97 });
    h.undo();
    h.undo();
    expect(copied()[0]).toEqual(copy);
    edited();
    h.undo();
    h.undo();
    h.redo();
    h.redo();
    expect(copiedOnAll()).toEqual(layersNow());
    use("s1");
    use(sid);
    expect(copiedOnAll()).toEqual(layersNow());
  });

  it("on a picture whose taking is undone is where it would be on the photo", () => {
    h.record(SQUARE_CROP);
    take(1);
    put(h, [text("a", { fontSize: 97 })]);
    h.copyNodes(["a"]);
    h.undo();
    h.undo();
    const [copy] = copied();
    const { x, y, fontSize } = copy;
    put(h, [text("a", { fontSize })]);
    h.applyDoc(movedTo(h, "a", { x, y }));
    take(1);
    expect(seen("a")).toMatchObject({ x: expect.closeTo(0.3, 9), y: expect.closeTo(0.4, 9), fontSize: expect.closeTo(97, 9) });
  });

  it("on another picture is not carried with the photo to its next rendition", () => {
    h.record(SQUARE_CROP);
    put(h, [text("a", { fontSize: 97 })]);
    take(1);
    h.copyNodes(["a"]);
    const [copy] = copied();
    shown({ w: 6000, h: 3376 });
    expect(copied()[0]).toEqual(copy);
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
  put(h, [text("a")]);
  const were = h.steps.slice(-2);
  const layouts = were.map(({ doc }) => h.layoutOf(doc));
  h.undo();
  h.undo();
  were.forEach(({ doc }, i) => expect(h.layoutOf(doc)).toBe(layouts[i]));
  h.record(SQUARE_CROP);
  were.forEach(({ doc }, i) => expect(h.layoutOf(doc)).not.toBe(layouts[i]));
});

it("a document of the photo alone keeps one transition, whatever is done to it", () => {
  // What it is read by has the photo's size, and what was laid out is there still.
  const { doc } = h.live;
  const layout = h.layoutOf(doc);
  const isByThePhoto = () => {
    expect(h.contextOf(h.live.doc).frames.s1).toEqual(S1);
    expect(h.layoutOf(doc)).toBe(layout);
  };
  h.record(SQUARE_CROP);
  h.recordGeometry(turnGeometry(photoOf(h.live.doc).geometry, 1));
  put(h, [text("a")]);
  h.undo();
  isByThePhoto();
  // As one on a picture of the photo's very own shape does, which reads as the photo.
  take(1.5);
  isByThePhoto();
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
