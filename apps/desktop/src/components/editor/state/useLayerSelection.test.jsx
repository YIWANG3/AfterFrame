// The editor's selection, on React itself (StrictMode runs its effect twice): what it
// keeps of the document as that changes.

import { act, StrictMode, useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { componentFromBuiltin } from "../doc/components";
import { deleteNodes, setShown } from "../doc/layerCommands";
import { newText } from "../doc/newNodes";
import { boardPoint, opened as openedPhoto, put } from "../doc/testing/edit";
import { EXIF } from "../doc/testing/todaysFrame";
import { createEditorTestApi } from "../editorTestApi";
import { createTestHooks } from "../../../testing/createTestHooks";
import { keepable, kept, useLayerSelection } from "./useLayerSelection";

// Just enough of a document for a component that draws nothing.
function stubDocument() {
  const on = { addEventListener: () => {}, removeEventListener: () => {} };
  const document = { ...on, nodeType: 9, createElement: () => ({ ...on, style: {} }) };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { ...on, document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return { ...on, nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document };
}

const onPhoto = (id) => newText({ text: id, anchor: { u: 0.5, v: 0.5 } }, { id });

// A photo in bar-id with `a` on it and `own` on the artboard: a history, as the editor has one.
function opened() {
  const h = openedPhoto();
  h.applyTemplate(componentFromBuiltin({ id: "bar-id" }), { exif: EXIF["Canon R5"] });
  put(h, [onPhoto("a")]);
  put(h, [newText({ text: "own", at: boardPoint(h, { x: 0.5, y: 1.05 }) }, { id: "own" })]);
  return h;
}

let root;
let selection; // what the hook returned last
let show; // the document and layout it is given from now on
let drawn; // called once these are
beforeEach(() => {
  root = createRoot(stubDocument());
  drawn = null;
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

function Host({ first }) {
  const [edit, setEdit] = useState(first);
  show = (next) => act(() => setEdit(next));
  selection = useLayerSelection(edit);
  useLayoutEffect(() => drawn?.(setEdit), [edit]);
  return null;
}
function mount(first) {
  act(() => root.render(<StrictMode><Host first={first} /></StrictMode>));
}
const edit = (h) => ({ doc: h.live.doc, layout: h.layoutOf(h.live.doc) });
const selected = () => [...selection.selectedIds].sort();

describe("useLayerSelection", () => {
  it("keeps what was made and selected right after a change, before anything else of that is done", () => {
    const h = opened();
    mount(edit(h));
    put(h, [onPhoto("b")]);
    const changed = edit(h);
    put(h, [onPhoto("c")]);
    const madeNext = edit(h);
    drawn = (setEdit) => {
      drawn = null;
      setEdit(madeNext);
      selection.selectLayers(["c"]);
    };
    show(changed);
    expect(selected()).toEqual(["c"]);
  });

  it("keeps any row of the document: a hidden node, the photo, the artboard, the instance, an element", () => {
    const h = opened();
    mount(edit(h));
    const rows = ["a", "own", "photo", "artboard", "frame", "frame/model"];
    act(() => selection.selectLayers(rows));
    h.command((doc) => setShown(doc, ["a", "own"], false));
    show(edit(h));
    expect(selected()).toEqual([...rows].sort());
  });

  it("lets go of what is not there any more: an add undone, a template taken away", () => {
    const h = opened();
    mount(edit(h));
    act(() => selection.selectLayers(["a", "frame/model", "photo"]));
    h.undo();
    h.undo();
    show(edit(h));
    expect(selected()).toEqual(["frame/model", "photo"]);
    h.removeFrame();
    show(edit(h));
    expect(selected()).toEqual(["photo"]);
  });

  // The frame's panel is where a template is picked: it stays while there is none.
  it("keeps the frame alone with no template on, taken off or not there yet, and lets go of it beside another", () => {
    const h = opened();
    mount(edit(h));
    act(() => selection.selectLayers(["frame"]));
    h.removeFrame();
    show(edit(h));
    expect(selected()).toEqual(["frame"]);
    act(() => selection.selectLayers(["frame", "photo"]));
    h.command((doc) => setShown(doc, ["a"], false));
    show(edit(h));
    expect(selected()).toEqual(["photo"]);
  });

  it("is rendered by the time the test api's selectLayers returns, as after a click: a key pressed next goes by it", () => {
    mount(edit(opened()));
    const { selectLayers } = createEditorTestApi(() => selection, createTestHooks());
    let rendered;
    act(() => {
      selectLayers(["a", "own"]);
      rendered = selected(); // before act renders what is left to a task
    });
    expect(rendered).toEqual(["a", "own"]);
  });

  it("lets go of nothing while the document is not laid out", () => {
    const h = opened();
    mount({ doc: h.live.doc, layout: null });
    act(() => selection.selectLayers(["frame/model", "nothing"]));
    h.command((doc) => setShown(doc, ["a"], false));
    show({ doc: h.live.doc, layout: null });
    expect(selected()).toEqual(["frame/model", "nothing"]);
    show(edit(h));
    expect(selected()).toEqual(["frame/model"]);
  });

  it("keeps a template's elements while its instance has nothing laid out, not one deleted", () => {
    const h = opened();
    mount(edit(h));
    const parts = h.layoutOf(h.live.doc).resolved.frame.map(({ id }) => id);
    expect(parts.length).toBeGreaterThan(1);
    const [gone, stays] = parts;
    act(() => selection.selectLayers([gone, stays, "frame/nothing"]));
    // Its elements are none until it is laid out (no env yet, say).
    const unlaid = (doc) => ({ doc, layout: { ...h.layoutOf(doc), resolved: {} } });
    show(unlaid(h.live.doc));
    expect(selected()).toEqual([gone, stays].sort());
    h.command((doc) => deleteNodes(doc, [gone]));
    show(unlaid(h.live.doc));
    expect(selected()).toEqual([stays]);
    show(edit(h));
    expect(selected()).toEqual([stays]);
  });
});

describe("kept", () => {
  it("is the same set where all of it can stay", () => {
    const all = new Set(["a", "b"]);
    const of = (ids) => (id) => ids.includes(id);
    expect(kept(all, of(["a", "b", "c"]))).toBe(all);
    expect(kept(all, of(["a"]))).toEqual(new Set(["a"]));
    const none = new Set();
    expect(kept(none, of([]))).toBe(none);
  });
});

describe("keepable", () => {
  it("is any row of the document, and nothing of a template that is laid out but its elements", () => {
    const h = opened();
    const { doc } = edit(h);
    const keep = keepable(doc, h.layoutOf(doc));
    expect(["a", "own", "photo", "artboard", "frame", "frame/model"].every(keep)).toBe(true);
    expect(["nothing", "frame/nothing"].some(keep)).toBe(false);
  });
});
