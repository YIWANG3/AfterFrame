// Which look is kept for the next text (textStyleMemory.js), on the editor's own history, on
// React itself: the one a text on the photo is given, and not the same look in other numbers.

import { act, StrictMode, useLayoutEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { componentFromBuiltin } from "../doc/components";
import { setShown } from "../doc/layerCommands";
import { newText, newWash } from "../doc/newNodes";
import { placeIn } from "../doc/nodeTree";
import { switchSource, takeSource } from "../doc/photoSources";
import { drag, having, put } from "../doc/testing/edit";
import { pictureOf } from "../doc/testing/overPhoto";
import { EXIF, envOf, measure, stubbedDocument } from "../doc/testing/todaysFrame";
import { useCarriedCrop } from "../state/useCarriedCrop";
import { useEditDocument } from "../state/useEditDocument";
import { useEditorView } from "../state/useEditorView";
import { useLayerFields } from "../state/useLayerFields";
import { ownLookOf, TEXT_STYLE_PREF, useRememberTextStyle } from "./textStyleMemory";

const kept = vi.hoisted(() => []);
vi.mock("../../../utils/prefs", () => ({ readPref: (_key, fallback) => fallback, writePref: (key, value) => { kept.push([key, value]); } }));

// Just enough of a document for a component that draws nothing.
function stubDocument() {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = { ...on, nodeType: 9, createElement: stubbedDocument().createElement };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}

const ENV = envOf(EXIF["Canon R5"]);
// A RAW's embedded JPEG, and its own render, which is of another shape.
const EMBEDDED = { width: 2200, height: 1238 };
const RENDER = { width: 2200, height: 1467 };
// The photo at full size, whose preview is `preview`.
const photoOf = ({ width, height }, assetId = 1) => ({ s1: { w: width * 3, h: height * 3 }, source: { assetId, path: `/${assetId}.dng` } });

let root;
let props; // { selected, previewSource }
let h; // the edit, with `fields` of it, as of the last render
function Editor({ selected, previewSource }) {
  const edit = useEditDocument(useEditorView(), { envRef: useRef(ENV), measureRef: useRef(measure) });
  const { editRef, apply, mapHistory, hasBegunRef, setPhoto } = edit;
  const { doc } = edit.edit;
  const carried = useCarriedCrop({ previewSource, editRef, apply, mapHistory });
  useLayoutEffect(() => {
    if (hasBegunRef.current && previewSource) setPhoto(photoOf(previewSource));
  }, [previewSource]); // eslint-disable-line react-hooks/exhaustive-deps
  const fields = useLayerFields({ ...edit, doc, layout: edit.layoutOf(doc) });
  const shown = selected && fields.shownOf(selected);
  useRememberTextStyle(shown, shown && ownLookOf(doc, selected, edit.contextOf(doc)));
  h = { ...edit, fields, carried };
  return null;
}
const render = (more) => act(() => {
  props = { ...props, ...more };
  root.render(<StrictMode><Editor {...props} /></StrictMode>);
});
const run = (write) => act(() => { write(h); });
const field = (id, patch) => run(() => h.fields.onPatchCoalesced(id, patch, `${id}|${Object.keys(patch).sort().join(",")}`));
const crop = (more) => run(() => h.record(having({ geometry: { crop: { cx: 0.75, cy: 0.5, w: 0.5, h: 1 }, ...more } })));
// What was kept since this was asked last.
const keptNow = () => kept.splice(0).map(([key, value]) => {
  expect(key).toBe(TEXT_STYLE_PREF);
  return value;
});
const sizes = () => keptNow().map(({ fontSize }) => fontSize);

function open(photo) {
  run(() => {
    h.carried.end();
    h.end();
    h.seed(photo);
    h.carried.begin(props.previewSource);
  });
  run(() => put(h, [
    newText({ text: "a", fontSize: 40, shadowX: 3, anchor: { u: 0.7, v: 0.5 } }, { id: "a" }),
    newText({ text: "b", fontSize: 60, anchor: { u: 0.8, v: 0.8 } }, { id: "b" }),
    newText({ text: "own", fontSize: 40, at: [0.2, 0.2] }, { id: "own" }),
  ]));
}
beforeEach(() => {
  vi.useFakeTimers();
  root = createRoot(stubDocument());
  props = { selected: null, previewSource: EMBEDDED };
  render();
  open(photoOf(EMBEDDED));
  kept.length = 0;
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the look kept for the next text", () => {
  it("is the one a text on the photo is given, in the numbers its panel shows, without its words or its place", () => {
    crop();
    render({ selected: "a" });
    field("a", { fontSize: 100 });
    const [look, ...more] = keptNow();
    expect(more).toEqual([]);
    expect(look).toMatchObject({ fontSize: 100, shadowX: 6, fontFamily: "Plus Jakarta Sans", fillColor: "#ffffff" });
    for (const name of ["id", "text", "bind", "anchor", "rotation", "name", "side", "visible"]) expect(look).not.toHaveProperty(name);
    // The one it is stored as is of another width.
    expect(placeIn(h.editRef.current.doc, "a").node.fontSize).toBe(50);
  });

  it("is that of each change, and of an undo and a redo of it", () => {
    render({ selected: "a" });
    for (const fontSize of [50, 60]) field("a", { fontSize });
    run(() => h.flushLayerCommit());
    expect(sizes()).toEqual([50, 60]);
    run(() => h.undo());
    expect(sizes()).toEqual([40]);
    run(() => h.redo());
    expect(sizes()).toEqual([60]);
  });

  it("is none of a text that is only selected, nor of one that is after another", () => {
    render({ selected: "a" });
    render({ selected: "b" });
    render({ selected: null });
    field("a", { fontSize: 50 });
    render({ selected: "a" });
    expect(keptNow()).toEqual([]);
    render({ selected: null });
    field("a", { fontSize: 60 });
    render({ selected: "a" });
    expect(keptNow()).toEqual([]);
  });

  it("is none of a picture or a wash on the photo", () => {
    const cat = { ...pictureOf({ src: "data:cat", natural: { w: 9, h: 6 } }, {}, { id: "cat" }), anchor: { u: 0.7, v: 0.5 } };
    run(() => put(h, [cat, newWash({}, { id: "wash" })]));
    for (const id of ["cat", "wash"]) {
      render({ selected: id });
      field(id, { opacity: 30, shadow: true });
      expect(h.fields.shownOf(id).opacity, id).toBe(30);
    }
    expect(keptNow()).toEqual([]);
  });

  it("is none of other words, an angle or a place, nor of what is changed of another", () => {
    render({ selected: "a" });
    field("a", { text: "Words" });
    field("a", { rotation: 20 });
    run(() => drag(h, ["a"], { dx: 0.05, dy: 0 }));
    field("b", { fontSize: 90 });
    expect(keptNow()).toEqual([]);
  });

  it("is that of a hidden text too", () => {
    render({ selected: "a" });
    run(() => h.command((doc) => setShown(doc, ["a"], false)));
    expect(keptNow()).toEqual([]);
    field("a", { fontSize: 50 });
    expect(sizes()).toEqual([50]);
  });

  it("is none of a text on the artboard, the user's or a template's", () => {
    run(() => h.applyTemplate(componentFromBuiltin({ id: "bar-id" }), { exif: ENV.exif.s1 }));
    for (const id of ["own", "frame/model"]) {
      render({ selected: id });
      field(id, { fontSize: 90 });
      expect(h.fields.shownOf(id).fontSize, id).toBeCloseTo(90, 9);
    }
    expect(keptNow()).toEqual([]);
  });

  it("is none of another crop, other margins, a turn or an angle: the same look in other numbers", () => {
    render({ selected: "a" });
    const { fontSize } = h.fields.shownOf("a");
    crop();
    expect(h.fields.shownOf("a").fontSize).toBeCloseTo(fontSize * 2, 9);
    run(() => h.record(having({ pad: { top: 0.1, right: 0.2, bottom: 0.3, left: 0.2 } })));
    crop({ orient: { q: 1, flop: false }, crop: { cx: 0.5, cy: 0.5, w: 1, h: 0.4 } });
    crop({ angle: 5, crop: { cx: 0.5, cy: 0.5, w: 0.3, h: 0.3 } });
    run(() => h.undo());
    expect(keptNow()).toEqual([]);
  });

  // A drag of the crop with a field changed in it, taken back in one.
  it("is none of a look that is another in the same breath as the crop", () => {
    render({ selected: "a" });
    run(() => {
      h.record(having({ geometry: { crop: { cx: 0.75, cy: 0.5, w: 0.5, h: 1 } } }));
      h.fields.onPatchCoalesced("a", { opacity: 41 }, "a|opacity");
    });
    expect(h.fields.shownOf("a")).toMatchObject({ opacity: 41, fontSize: 80 });
    expect(keptNow()).toEqual([]);
    field("a", { opacity: 42 });
    expect(keptNow()).toEqual([expect.objectContaining({ opacity: 42, fontSize: 80 })]);
  });

  // On one that is as high and not as wide its sizes are other numbers, the panel's and its own.
  it("is none of another rendition of the photo, shown at once or after nothing for a while", () => {
    const [was, is] = [EMBEDDED, RENDER].map(({ width, height }) => ({ width: height, height: width }));
    render({ previewSource: was });
    open(photoOf(was));
    render({ selected: "a" });
    const { fontSize } = placeIn(h.editRef.current.doc, "a").node;
    for (const previewSource of [is, was, null, is, { ...is, width: is.width + 1 }]) render({ previewSource });
    expect(placeIn(h.editRef.current.doc, "a").node.fontSize).toBeCloseTo((fontSize * was.width) / is.width, 9);
    expect(keptNow()).toEqual([]);
    field("a", { fontSize: 50 });
    expect(sizes()).toEqual([50]);
  });

  it("is none of a picture made of the photo, and back, by its step or by an undo", () => {
    render({ selected: "a" });
    const made = { sid: "s2", source: { assetId: 1, path: "/made.png", s1Aspect: 1.2 }, via: "repaint", at: null };
    run(() => h.changeSource((doc) => takeSource(doc, made)));
    expect(keptNow()).toEqual([]);
    field("a", { fontSize: 50 });
    run(() => h.flushLayerCommit());
    expect(sizes()).toEqual([50]);
    run(() => h.changeSource((doc) => switchSource(doc, "s1")));
    expect(keptNow()).toEqual([]);
    run(() => h.undo());
    expect(keptNow()).toEqual([]);
  });

  // Ids begin again with the app: a text opened with another photo can have this one's.
  it("is none of another photo's text of that id", () => {
    render({ selected: "a" });
    open(photoOf(RENDER, 2));
    expect(keptNow()).toEqual([]);
  });
});
