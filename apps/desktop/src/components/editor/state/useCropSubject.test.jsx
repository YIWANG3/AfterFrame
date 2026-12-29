// The added picture as Crop has it in the photo's place: how large it is, its own zoom, what is
// drawn of it under the box, and the crop tool's gestures on it, which write that picture alone.

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./useViewportWheel", () => ({ useViewportWheel: () => ({ flushCommit() {}, cancelCommit() {} }) }));

import { DEFAULT_GEOMETRY } from "../../../../shared/editDocument.mjs";
import { turnGeometry } from "../../../../shared/editGeometry.mjs";
import { photoOf } from "../doc/commands";
import { deleteNodes } from "../doc/layerCommands";
import { geometryOfPicture, pictureIn, setPictureCrop, setPictureLut } from "../doc/pictureEdits";
import { openBoard, ownSticker } from "../doc/testing/boardEdit";
import { stubbedDocument } from "../doc/testing/todaysFrame";
import { getBasePlacement } from "../imageMath";
import { originalAt } from "../render/stickerPictures";
import { editOf, panCrop, resizeCrop, turnEdit } from "./cropGestures";
import { useCropSubject, useUneditedPicture } from "./useCropSubject";
import { useCropTool } from "./useCropTool";

const SIZE = { w: 900, h: 300 }; // ownSticker's
const CUT = { ...DEFAULT_GEOMETRY, crop: { cx: 0.6, cy: 0.45, w: 0.4, h: 0.5 } };
const TURNED = { ...DEFAULT_GEOMETRY, orient: { q: 1, flop: true } };
const viewportSize = { width: 1440, height: 860 };

class Picture {
  complete = false;
  naturalWidth = 0;
  naturalHeight = 0;
  decode = vi.fn(() => new Promise((resolve, reject) => { Object.assign(this, { resolve, reject }); }));
  comes({ w, h } = SIZE) {
    Object.assign(this, { complete: true, naturalWidth: w, naturalHeight: h });
    this.resolve?.();
  }
}

let edit; // boardEdit's: the document there is
let given; // what the subject gave the history with each write
let commits;
let root;
let subject;
let tool;
let original;
const editRef = { get current() { return { doc: edit.doc }; } };
const contextOf = (doc) => ({ ...edit.board.contextOf(doc), env: edit.env, layoutOf: edit.board.layoutOf });

function Host({ id, loaded = null }) {
  original = useUneditedPicture(pictureIn(edit.doc, id), edit.blobs);
  subject = useCropSubject({
    picture: pictureIn(edit.doc, id), original: loaded, blobs: edit.blobs, editRef, contextOf,
    apply: (make, how) => {
      given.push(["apply", how]);
      edit.set(make(edit.doc, { head: edit.head }));
    },
    record: (make, how) => {
      given.push(["record", how]);
      edit.run((doc, head) => make(doc, { head }));
    },
  });
  // As the editor has it (EditorOverlay's `cropped`).
  tool = useCropTool({
    crops: subject?.crops, open: true, previewSource: subject?.source, transformedPreview: subject?.turned, viewportSize,
    placement: subject && getBasePlacement(viewportSize, subject.turned), viewportRef: { current: null },
    cropViewRef: subject?.viewRef, setCropView: subject?.setView, geometryRef: subject?.geometryRef, editRef,
    pointFromClient: (x, y) => ({ x, y }), apply: subject?.apply, record: subject?.record,
    recordGeometry: () => { throw new Error("the photo's"); },
    commitCurrent: () => {
      commits += 1;
      edit.commit();
    },
  });
  return null;
}
const show = (props = { id: "cat" }) => act(async () => root.render(<Host {...props} />));
const node = (id = "cat") => pictureIn(edit.doc, id);
const geometry = (id) => geometryOfPicture(node(id));
const crop = (to, id = "cat") => edit.run((doc) => setPictureCrop(doc, id, to, { ctx: contextOf(doc) }));

beforeEach(async () => {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = { ...on, nodeType: 9, ...stubbedDocument() };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("Image", Picture);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  edit = openBoard().attach(ownSticker({ x: 0.4, y: 0.4, scale: 0.3, rotation: 20 })).attach(ownSticker({ id: "dog", x: 0.6, y: 0.6, scale: 0.2 }));
  given = [];
  commits = 0;
  root = createRoot({ ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

describe("what Crop is of", () => {
  it("is no picture where none is chosen, or nobody knows how large it is", async () => {
    await show({ id: null });
    expect(subject).toBe(null);
    edit.attach({ ...ownSticker({ id: "new" }), natural: { w: 0, h: 0 } });
    await show({ id: "new" });
    expect(subject).toBe(null);
    await show({ id: "new", loaded: { naturalWidth: 80, naturalHeight: 60 } });
    expect(subject.source).toEqual({ width: 80, height: 60 });
  });

  it("is as large as it is, turned, and what its crop keeps of it", async () => {
    await show();
    expect(subject).toMatchObject({ id: "cat", geometry: DEFAULT_GEOMETRY, source: { width: 900, height: 300 }, turned: { width: 900, height: 300 }, kept: SIZE });
    crop(CUT);
    await show();
    expect(subject.geometry).toEqual({ ...CUT, warp: null });
    expect([subject.kept, subject.turned]).toEqual([{ w: 360, h: 150 }, { width: 900, height: 300 }]);
    crop(TURNED);
    await show();
    expect([subject.source, subject.turned]).toEqual([{ width: 900, height: 300 }, { width: 300, height: 900 }]);
  });

  it("is said by its own document as that is by then, before anything is rendered", async () => {
    await show();
    const whole = edit.doc;
    crop(CUT);
    expect(subject.geometry).toEqual(DEFAULT_GEOMETRY);
    expect(subject.geometryRef.current).toEqual(geometry());
    expect([subject.crops.isSame(whole, edit.doc), subject.crops.isSame(edit.doc, { ...edit.doc })]).toEqual([false, true]);
    edit.undo();
    expect(subject.geometryRef.current).toEqual(DEFAULT_GEOMETRY);
  });

  it("deleted, is none, and what still holds it writes nothing", async () => {
    await show();
    const { crops, geometryRef } = subject;
    edit.run((doc) => deleteNodes(doc, ["cat"]));
    const { doc } = edit;
    expect(crops.crop(doc, CUT)).toBe(doc);
    expect(geometryRef.current).toEqual(DEFAULT_GEOMETRY);
    await show();
    expect(subject).toBe(null);
  });
});

describe("its zoom", () => {
  it("is its own: whole as Crop opens on each, and the history hears nothing of it", async () => {
    await show();
    expect(subject.view).toEqual({ zoom: 1 });
    await act(async () => subject.setView({ zoom: 2 }));
    expect([subject.view, subject.viewRef.current]).toEqual([{ zoom: 2 }, { zoom: 2 }]);
    await show({ id: "dog" });
    expect(subject.view).toEqual({ zoom: 1 });
    await show();
    expect(subject.view).toEqual({ zoom: 1 });
  });

  it("goes with a gesture's, there by the next one before anything is rendered", async () => {
    await show();
    await act(async () => {
      subject.apply((doc) => doc, { zoom: 1.5, stash: true, from: edit.doc });
      expect(subject.viewRef.current).toEqual({ zoom: 1.5 });
      subject.apply((doc) => doc, { stash: false });
      subject.record((doc) => doc, { zoom: 3 });
    });
    expect(subject.view).toEqual({ zoom: 3 });
    expect(given).toEqual([["apply", { stash: true }], ["apply", { stash: false }], ["record", undefined]]);
  });
});

describe("what is drawn under the box", () => {
  it("is all of it as it was put there, whatever its crop and its corners", async () => {
    await show();
    const { shown } = subject;
    expect(shown).toBe(originalAt("data:cat"));
    crop(CUT);
    await show();
    expect(subject.shown).toBe(shown);
  });

  it("is all of it turned, in its LUT: one picture for all the steps of a crop's drag", async () => {
    crop({ ...CUT, orient: TURNED.orient, angle: 3 });
    edit.run((doc, head) => setPictureLut(doc, "cat", { id: "a", name: "a", strength: 0.6 }, head));
    await show();
    const { shown } = subject;
    expect(shown.picture).toBe(originalAt("data:cat"));
    expect(shown.look).toMatchObject({ geometry: { orient: TURNED.orient, angle: 0, crop: DEFAULT_GEOMETRY.crop }, lut: { id: "a", strength: 0.6 }, radius: 0 });
    crop({ ...geometry(), angle: 5, crop: { ...CUT.crop, w: 0.2 } });
    await show();
    expect(subject.shown).toBe(shown);
    // A LUT at nothing is none.
    edit.run((doc, head) => setPictureLut(doc, "cat", { id: "a", name: "a", strength: 0 }, head));
    await show();
    expect(subject.shown.look).toMatchObject({ geometry: { orient: TURNED.orient }, lut: null });
  });
});

describe("the crop tool on it", () => {
  const pointer = (x, y) => ({ pointerId: 1, clientX: x, clientY: y, currentTarget: {}, preventDefault() {}, stopPropagation() {} });
  const drag = async (begin, ...to) => {
    await act(async () => begin(pointer(700, 400)));
    for (const [x, y] of to) await act(async () => tool.handlePointerMove(pointer(x, y)));
    await act(async () => tool.handlePointerEnd(pointer(...to.at(-1))));
    await show();
  };

  it("drags its box and the picture under it, one step each, and nothing else of the edit", async () => {
    crop(CUT);
    await show();
    const [placement, photo, dog, { steps }] = [getBasePlacement(viewportSize, subject.turned), photoOf(edit.doc).geometry, node("dog"), edit];
    const start = editOf(subject.geometry, subject.view);
    await drag((event) => tool.beginCropResize("e", event), [900, 400], [760, 400]);
    const resized = resizeCrop(start, "e", { x: 760, y: 400 }, CUT, subject.turned, placement);
    expect([geometry().crop, subject.view.zoom, edit.steps - steps, commits]).toEqual([resized.crop, resized.zoom, 1, 1]);
    const from = editOf(subject.geometry, subject.view);
    await drag((event) => tool.beginImagePan(event), [730, 390]);
    expect(geometry().crop).toEqual(panCrop(from, 30, -10, subject.turned, placement).crop);
    expect([photoOf(edit.doc).geometry, node("dog"), edit.steps - steps]).toEqual([photo, dog, 2]);
  });

  it("a drag back to where it began is no step, and the picture where it was, to the bit", async () => {
    crop(CUT);
    await show();
    const { doc, steps } = edit;
    await drag((event) => tool.beginImagePan(event), [760, 420], [900, 300], [700, 400]);
    expect([edit.steps, commits]).toEqual([steps, 0]);
    expect(edit.doc).toEqual(doc);
  });

  it("turns it by one step from its own zoom, which goes with it", async () => {
    crop(CUT);
    await show();
    await act(async () => subject.setView({ zoom: 1.5 }));
    const { steps } = edit;
    const to = turnEdit({ geometry: geometry(), zoom: 1.5 }, turnGeometry(geometry(), 1), { width: 900, height: 300 }, viewportSize);
    await act(async () => tool.commitTurn((of) => turnGeometry(of, 1)));
    await show();
    expect(geometry()).toMatchObject({ orient: to.geometry.orient, crop: to.geometry.crop });
    expect([subject.view, edit.steps - steps, given.at(-1)]).toEqual([{ zoom: to.zoom }, 1, ["record", undefined]]);
  });

  it("gives its ratio as the photo's is given, of the picture's own sides", async () => {
    await show();
    await act(async () => tool.commitAspect("1:1"));
    await show();
    const { crop: square, aspect } = geometry();
    expect([aspect, square.w * SIZE.w]).toEqual(["1:1", square.h * SIZE.h]);
    expect(subject.kept.w).toBeCloseTo(subject.kept.h, 9);
  });

  it("is of the picture chosen by then: what it was handed on another writes this one", async () => {
    await show();
    const { crops, apply, geometryRef } = subject;
    await show({ id: "dog" });
    expect([subject.crops, subject.apply, subject.geometryRef]).toEqual([crops, apply, geometryRef]);
    await act(async () => subject.record((doc, { head }) => subject.crops.crop(doc, CUT, { head })));
    expect([geometry("dog").crop, geometry("cat").crop]).toEqual([CUT.crop, DEFAULT_GEOMETRY.crop]);
  });
});

describe("the picture as it was put there", () => {
  it("is had once it is loaded, whatever is done to it, and none before, or where it can't be read", async () => {
    crop(CUT);
    const picture = originalAt("data:cat");
    Object.assign(picture, { complete: false, naturalWidth: 0, naturalHeight: 0 });
    await show();
    expect(original).toBe(null);
    await act(async () => picture.comes());
    expect(original).toBe(picture);
    await show({ id: null });
    expect(original).toBe(null);
    Object.assign(picture, { naturalWidth: 0 }); // its file is gone
    await show();
    expect(original).toBe(null);
  });
});
