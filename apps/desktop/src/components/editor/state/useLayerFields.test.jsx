// What the inspector shows and writes of one layer, and the words typed on the canvas, on the
// editor's own history, on React itself: what is a step and what is none, and of what is hidden.
// (What a write makes of a document: doc/fieldCommands.test.js.)

import { act, StrictMode, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { componentFromBuiltin } from "../doc/components";
import { deleteNodes, setShown } from "../doc/layerCommands";
import { newText } from "../doc/newNodes";
import { placeIn } from "../doc/nodeTree";
import { S1, grab, having, put } from "../doc/testing/edit";
import { EXIF, envOf, measure, stubbedDocument } from "../doc/testing/todaysFrame";
import { useEditDocument } from "./useEditDocument";
import { useEditorView } from "./useEditorView";
import { useLayerFields } from "./useLayerFields";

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
let root;
let env; // what it is laid out with, in a ref as the editor has it
let h; // the edit, with `fields` of it, as of the last render
function Host() {
  const envRef = useRef(null);
  envRef.current = env;
  const edit = useEditDocument(useEditorView(), { envRef, measureRef: useRef(measure) });
  const layout = edit.layoutOf(edit.edit.doc);
  h = { ...edit, fields: useLayerFields({ ...edit, doc: edit.edit.doc, layout }) };
  return null;
}
const render = () => act(() => root.render(<StrictMode><Host /></StrictMode>));
const run = (write) => act(() => { write(h); });
const doc = () => h.editRef.current.doc;
const nodeOf = (id) => placeIn(doc(), id)?.node ?? null;
const at = () => [h.historyIndex, h.history.length];
const further = ([index, length], count = 1) => [index + count, length + count];
const field = (id, patch) => run(() => h.fields.onPatchCoalesced(id, patch, `${id}|${Object.keys(patch).sort().join(",")}`));
const typed = (id, text) => run(() => h.fields.onWords(id, text));
const settle = () => run(() => h.flushLayerCommit());
const hide = (id, isShown = false) => run(() => h.command((now) => setShown(now, [id], isShown)));

// Two texts on the photo, of which the crop keeps the right half: a size is shown twice as large
// as it is stored. The second says what its camera is.
beforeEach(() => {
  vi.useFakeTimers();
  env = ENV;
  root = createRoot(stubDocument());
  render();
  run(() => h.seed({ s1: S1, source: { assetId: 1, path: "/a.jpg" } }));
  run(() => h.record(having({ geometry: { crop: { cx: 0.75, cy: 0.5, w: 0.5, h: 1 } } })));
  run(() => put(h, [
    newText({ text: "a", fontSize: 40, anchor: { u: 0.7, v: 0.5 } }, { id: "a" }),
    newText({ text: "Canon", bind: { content: "{camera_model}" }, fontSize: 40, anchor: { u: 0.8, v: 0.8 } }, { id: "bound" }),
  ]));
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("what a panel shows", () => {
  it("is the node in the numbers of the output, the same one for as long as it is laid out so", () => {
    const shown = h.fields.shownOf("a");
    expect(shown).toMatchObject({ id: "a", type: "text", text: "a", fontSize: 80, side: "photo" });
    render();
    expect(h.fields.shownOf("a")).toBe(shown);
    field("a", { opacity: 30 });
    expect(h.fields.shownOf("a")).toEqual({ ...shown, opacity: 30 });
  });

  it("is read anew where the same document is laid out otherwise", () => {
    run(() => h.applyTemplate(componentFromBuiltin({ id: "bar-id" }), { exif: ENV.exif.s1 }));
    const [before, { text }] = [doc(), h.fields.shownOf("frame/model")];
    env = { ...ENV, exif: { s1: { ...ENV.exif.s1, camera_model: "Leica Q3" } } };
    render();
    expect(doc()).toBe(before);
    expect([text, h.fields.shownOf("frame/model").text]).toEqual(["Canon EOS R5", "Leica Q3"]);
  });

  it("is what is hidden too, and none of what has no inspector or is gone", () => {
    const shown = h.fields.shownOf("a");
    hide("a");
    expect(h.fields.shownOf("a")).toEqual({ ...shown, visible: false });
    const board = doc().artboards[0];
    for (const id of [board.id, board.driver, "nothing"]) expect(h.fields.shownOf(id), id).toBeNull();
    run(() => h.command((now) => deleteNodes(now, ["a"])));
    expect(h.fields.shownOf("a")).toBeNull();
  });
});

describe("what the inspector writes", () => {
  it("is a step with what follows of the same fields, and another of others", () => {
    const before = at();
    field("a", { fontSize: 90 });
    field("a", { fontSize: 100 });
    expect([at(), nodeOf("a").fontSize]).toEqual([before, 50]);
    field("a", { opacity: 40 });
    settle();
    expect(at()).toEqual(further(before, 2));
    run(() => h.undo());
    expect(nodeOf("a")).toMatchObject({ fontSize: 50, opacity: 100 });
    run(() => h.undo());
    expect(nodeOf("a").fontSize).toBe(40);
  });

  it("is a step by itself once nothing follows for a while", () => {
    const before = at();
    field("a", { fontSize: 90 });
    act(() => { vi.runOnlyPendingTimers(); });
    expect(at()).toEqual(further(before));
  });

  it("of nothing ends no run of another field, where it is drawn", () => {
    const before = at();
    field("a", { fontSize: 90 });
    field("bound", { opacity: 100 });
    field("a", { fontSize: 100 });
    settle();
    expect(at()).toEqual(further(before));
  });

  it("of nothing ends it where it is hidden", () => {
    hide("bound");
    const before = at();
    field("a", { fontSize: 90 });
    field("bound", { opacity: 100 });
    expect(at()).toEqual(further(before));
    field("a", { fontSize: 100 });
    settle();
    expect(at()).toEqual(further(before, 2));
  });

  it("of what is hidden stays hidden, and is undone", () => {
    hide("a");
    const before = at();
    field("a", { fontSize: 100, text: "b" });
    settle();
    expect(at()).toEqual(further(before));
    expect(nodeOf("a")).toMatchObject({ visible: false, fontSize: 50, text: "b" });
    run(() => h.undo());
    expect(nodeOf("a")).toMatchObject({ visible: false, fontSize: 40, text: "a" });
  });

  // They are the user's words, not the photo's data again as soon as it is read.
  it.each([["hidden", true], ["shown", false]])("typed for a text of the photo's data that is %s, stays", (_name, isHidden) => {
    if (isHidden) hide("bound");
    const before = at();
    for (const text of ["M", "Mi", "Mine"]) field("bound", { text });
    settle();
    expect(at()).toEqual(further(before));
    expect(h.fields.shownOf("bound")).toMatchObject({ text: "Mine", bind: null, visible: !isHidden });
    if (isHidden) hide("bound", true);
    expect(h.fields.shownOf("bound")).toMatchObject({ text: "Mine", bind: null, visible: true });
  });

  it("undone while a slider goes on, goes on from where that leaves it", () => {
    const before = at();
    field("a", { text: "typed" });
    field("a", { fontSize: 90 });
    run(() => h.undo()); // of the size
    expect([at(), nodeOf("a").fontSize, nodeOf("a").text]).toEqual([[before[0] + 1, before[1] + 2], 40, "typed"]);
    field("a", { fontSize: 110 });
    settle();
    expect(at()).toEqual(further(before, 2));
    expect(nodeOf("a")).toMatchObject({ fontSize: 55, text: "typed" });
  });

  it("there and back is no step", () => {
    const [before, node] = [at(), nodeOf("a")];
    for (const fontSize of [90, 100, 80]) field("a", { fontSize });
    settle();
    expect(at()).toEqual(before);
    expect(nodeOf("a")).toBe(node);
  });

  it("of what is gone is nothing", () => {
    run(() => h.command((now) => deleteNodes(now, ["a"])));
    const [before, was] = [at(), doc()];
    field("a", { fontSize: 90 });
    typed("a", "b");
    settle();
    expect(at()).toEqual(before);
    expect(doc()).toBe(was);
  });
});

describe("the words typed on the canvas", () => {
  it("are a step, and those that are there already none", () => {
    const before = at();
    typed("a", "b");
    expect([at(), nodeOf("a").text]).toEqual([further(before), "b"]);
    typed("a", "b");
    expect(at()).toEqual(further(before));
  });

  it("of a text of the photo's data are the user's", () => {
    expect(h.fields.shownOf("bound").text).toBe("Canon EOS R5");
    typed("bound", "Mine");
    expect(nodeOf("bound")).toMatchObject({ text: "Mine", bind: null });
  });

  it("are one step with a run of edits that waits, also where they are the same", () => {
    const before = at();
    field("a", { fontSize: 90 });
    typed("a", "b");
    expect([at(), nodeOf("a").fontSize, nodeOf("a").text]).toEqual([further(before), 45, "b"]);
    field("a", { fontSize: 100 });
    typed("a", "b");
    expect(at()).toEqual(further(before, 2));
  });

  it("typed back over others that wait are the step's own again, and no step", () => {
    const [before, node] = [at(), nodeOf("a")];
    field("a", { text: "others" });
    typed("a", "a");
    expect(at()).toEqual(before);
    expect(nodeOf("a")).toBe(node);
  });

  it("are nothing of a text that was hidden while it was typed in; what waits is a step", () => {
    hide("a");
    const before = at();
    typed("a", "b");
    expect([at(), nodeOf("a").text]).toEqual([before, "a"]);
    field("bound", { opacity: 30 });
    typed("a", "b");
    expect([at(), nodeOf("a").text]).toEqual([further(before), "a"]);
  });

  it("of a template's element are its own, in the line the photo's data were in", () => {
    run(() => h.applyTemplate(componentFromBuiltin({ id: "bar-id" }), { exif: ENV.exif.s1 }));
    const before = at();
    typed("frame/model", "Mine");
    expect(at()).toEqual(further(before));
    expect(h.fields.shownOf("frame/model")).toMatchObject({ text: "Mine", bind: null });
    run(() => h.undo());
    expect(h.fields.shownOf("frame/model").text).toBe("Canon EOS R5");
  });

  it("while it is dragged, are where the drag has it", () => {
    const before = at();
    let move;
    run(() => { move = grab(h, ["a"]); });
    run(() => move({ dx: 0.1, dy: 0 }));
    typed("a", "b");
    expect(at()).toEqual(further(before));
    expect(nodeOf("a")).toMatchObject({ text: "b", anchor: { u: expect.closeTo(0.75, 12), v: 0.5 } });
  });
});
