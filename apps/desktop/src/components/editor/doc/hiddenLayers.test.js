// What the inspector writes of a node its eye hides (U2) is what it would write were the
// node shown: shown, written through today's tools, and hidden again.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createGroup, createTextLayer, deepFreeze, docEquals, validateDoc } from "../../../../shared/editDocument.mjs";
import { patchLayers } from "../layerEdits";
import { BASE_STATE } from "../state/editorStateModel";
import { createDefaultLayer } from "../textState";
import { createBlobStore } from "./blobStore";
import { photoOf, setNodeFields } from "./commands";
import { componentFromBuiltin } from "./components";
import { addPlaced, applyTemplate, frameOf, patchOverride, setHidden } from "./frameCommands";
import { nodeLayerOf, writeHiddenNode } from "./hiddenLayers";
import { docFromLegacy } from "./legacy";
import { gathered, placeIn } from "./nodeTree";
import { shownView } from "./testing/shownView";
import { EXIF, envOf, stubbedDocument } from "./testing/todaysFrame";
import { createTransition } from "./transition";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const S1 = { w: 6000, h: 4000 };
const ENV = Object.freeze({ ...envOf(EXIF["Canon R5"]), version: 1 });
// The left half of the photo on screen: what is shown is twice as large as it is stored.
const VIEW = shownView({ s1: S1, crop: { x: 0, y: 0, width: 0.5, height: 1 } });
const place = { h: { edge: "left", d: 0.1 }, v: { edge: "bottom", d: 0.05 }, of: "parent" };

// A text attached to the photo, one of the user's on the artboard, and bar-full: each hidden.
// Another of either in a group: that on the photo is shown in a group that is not, that on
// the artboard is hidden in a hidden group, which is in one that is shown.
function open() {
  const blobs = createBlobStore();
  const T = createTransition({ s1: S1, blobs, env: () => ENV });
  const attached = (id, x) => createDefaultLayer({ id, text: id, x, y: 0.6, fontSize: 120 });
  let doc = docFromLegacy({ editorState: BASE_STATE, layers: [attached("t", 0.3), attached("gt", 0.7)] }, { s1: S1, blobs, env: ENV });
  doc = applyTemplate(doc, componentFromBuiltin({ id: "bar-full" }), { exif: ENV.exif.s1 });
  doc = addPlaced(doc, createTextLayer({ id: "p", text: "Mine", fontSize: 40, autoColor: true, place }));
  doc = addPlaced(doc, createTextLayer({ id: "gp", text: "Mine too", fontSize: 40, autoColor: true, visible: false, place }));
  doc = gathered(doc, ["gt"], createGroup({ id: "g", visible: false }));
  doc = gathered(gathered(doc, ["gp"], createGroup({ id: "inner", visible: false, opacity: 50 })), ["inner"], createGroup({ id: "outer", name: "Two" }));
  doc = patchOverride(setNodeFields(setNodeFields(doc, "t", { visible: false }), "p", { visible: false }), "model", { visible: false });
  return { T, doc: deepFreeze(doc) };
}

// Each hidden node, and what shows and hides it as the layers panel's eye does, those of the
// groups around it too.
const inGroups = (id, hidden) => {
  const eyes = (visible) => (doc) => hidden.reduce((out, own) => setNodeFields(out, own, { visible }), doc);
  return { id, show: eyes(true), hide: eyes(false) };
};
const KINDS = {
  "attached to the photo": { id: "t", show: (doc) => setNodeFields(doc, "t", { visible: true }), hide: (doc) => setNodeFields(doc, "t", { visible: false }) },
  "on the artboard": { id: "p", show: (doc) => setNodeFields(doc, "p", { visible: true }), hide: (doc) => setNodeFields(doc, "p", { visible: false }) },
  "attached to the photo in a hidden group": inGroups("gt", ["g"]),
  "on the artboard, hidden in a hidden group in another": inGroups("gp", ["inner", "gp"]),
  "a template's element": {
    id: "frame/model", show: (doc) => patchOverride(doc, "model", { visible: true }), hide: (doc) => patchOverride(doc, "model", { visible: false }),
  },
};
const EACH = Object.entries(KINDS);

const shownOf = (layer) => VIEW.toDisplay([layer])[0];
const PATCHES = {
  "fields": { fontSize: 80, fillColor: "#ff0000" },
  "a function of the layer": (layer) => ({ fontSize: shownOf(layer).fontSize * 1.5, fillColor: "#00ff00" }),
};

// Shown, written as a layer that is shown, and hidden again.
function viaShown(T, doc, { id, show, hide }, patch, head = null) {
  const shown = show(doc);
  return hide(T.writeLayers(shown, patchLayers(T.layers(shown), { [id]: patch }, VIEW, null), head));
}

const nodeOf = (doc, id) => placeIn(doc, id).node;

describe("writeHiddenNode", () => {
  it.each(EACH.flatMap(([kind, of]) => Object.entries(PATCHES).map(([what, patch]) => [kind, what, of, patch])))(
    "%s, %s: is what the tools write of it shown, and it stays hidden", (_kind, _what, of, patch) => {
      const { T, doc } = open();
      expect(T.layers(doc).some(({ id }) => id === of.id)).toBe(false);
      const out = deepFreeze(writeHiddenNode(doc, of.id, patch, { view: VIEW, transition: T }));
      expect(out).not.toBe(doc);
      expect(docEquals(out, viaShown(T, doc, of, patch))).toBe(true);
      expect(T.layers(out).some(({ id }) => id === of.id)).toBe(false);
      expect(validateDoc(out)).toEqual([]);
    },
  );

  it.each(EACH)("%s: writes the size as it is stored, and the colour", (_kind, of) => {
    const { T, doc } = open();
    const out = writeHiddenNode(doc, of.id, { fontSize: 80, fillColor: "#ff0000" }, { view: VIEW, transition: T });
    const read = T.layers(of.show(out)).find(({ id }) => id === of.id);
    expect(shownOf(read).fontSize).toBeCloseTo(80, 9);
    expect(read.fillColor).toBe("#ff0000");
    if (of.id === "frame/model") expect(frameOf(out).overrides.model).toMatchObject({ visible: false, fillColor: "#ff0000" });
    else expect(nodeOf(out, of.id)).toMatchObject({ visible: nodeOf(doc, of.id).visible, fillColor: "#ff0000" });
  });

  it.each(EACH)("%s: back to what the current step shows is that step's own again", (_kind, of) => {
    const { T, doc } = open();
    const was = shownOf(T.layers(of.show(doc)).find(({ id }) => id === of.id)).fontSize;
    const changed = deepFreeze(writeHiddenNode(doc, of.id, { fontSize: 80 }, { view: VIEW, transition: T }));
    const back = writeHiddenNode(changed, of.id, { fontSize: was }, { view: VIEW, head: doc, transition: T });
    expect(docEquals(back, doc)).toBe(true);
  });

  it.each(EACH)("%s: is the document itself where nothing is changed", (_kind, of) => {
    const { T, doc } = open();
    const was = shownOf(T.layers(of.show(doc)).find(({ id }) => id === of.id));
    expect(writeHiddenNode(doc, of.id, { fontSize: was.fontSize }, { view: VIEW, transition: T })).toBe(doc);
  });

  it("writes an element of a template that is hidden, which stays hidden", () => {
    const { T, doc: opened } = open();
    const doc = deepFreeze(setNodeFields(opened, "frame", { visible: false }));
    const of = { id: "frame/lens", show: (d) => setNodeFields(d, "frame", { visible: true }), hide: (d) => setNodeFields(d, "frame", { visible: false }) };
    const out = writeHiddenNode(doc, "frame/lens", { fontSize: 80 }, { view: VIEW, transition: T });
    expect(docEquals(out, viaShown(T, doc, of, { fontSize: 80 }))).toBe(true);
    expect(frameOf(out).visible).toBe(false);
    expect(frameOf(out).overrides.lens.fontSize).toBeDefined();
  });

  it("a text given another size keeps its pins where it is told to, and is about its middle where not", () => {
    const { T, doc } = open();
    const sized = (id, keepsPins) => deepFreeze(writeHiddenNode(doc, id, { fontSize: 160 }, { view: VIEW, transition: T, keepsPins }));
    expect(nodeOf(sized("p", true), "p").fontSize).not.toBe(40);
    expect(nodeOf(sized("p", true), "p").place).toEqual(place);
    expect(nodeOf(sized("p"), "p").place).not.toEqual(place);
    expect(Object.keys(frameOf(sized("frame/model", true)).overrides.model).sort()).toEqual(["fontSize", "visible"]);
    expect(frameOf(sized("frame/model")).overrides.model).toHaveProperty("place");
  });

  it("writes one that is shown as the tools do", () => {
    const { T, doc } = open();
    const shown = deepFreeze(setNodeFields(doc, "t", { visible: true }));
    const out = writeHiddenNode(shown, "t", { fontSize: 80 }, { view: VIEW, transition: T });
    expect(docEquals(out, T.writeLayers(shown, patchLayers(T.layers(shown), { t: { fontSize: 80 } }, VIEW, null)))).toBe(true);
  });

  it("has nothing to write of what is not there, nor of an element deleted", () => {
    const { T, doc } = open();
    const deleted = deepFreeze(setHidden(doc, "lens", true));
    for (const [from, id] of [[doc, "nothing"], [doc, "frame/never"], [deleted, "frame/lens"], [doc, "frame"], [doc, "g"], [doc, "outer"]]) {
      expect(() => writeHiddenNode(from, id, { fontSize: 80 }, { view: VIEW, transition: T })).toThrow(RangeError);
    }
  });
});

describe("nodeLayerOf", () => {
  it.each(EACH)("%s: is the layer the tools read of it shown, the same one again, and what a write starts from", (_kind, of) => {
    const { T, doc } = open();
    const layer = nodeLayerOf(doc, of.id, T);
    expect(layer).toEqual(T.layers(of.show(doc)).find(({ id }) => id === of.id));
    expect(nodeLayerOf(doc, of.id, T)).toBe(layer);
    // Written back as it is read: nothing changed.
    expect(writeHiddenNode(doc, of.id, { fontSize: shownOf(layer).fontSize }, { view: VIEW, transition: T })).toBe(doc);
  });

  it("is the very layer the tools read of one that is shown", () => {
    const { T, doc } = open();
    const shown = deepFreeze(setNodeFields(doc, "t", { visible: true }));
    expect(nodeLayerOf(shown, "t", T)).toBe(T.layers(shown).find(({ id }) => id === "t"));
  });

  // What it is laid out with comes after it was read: the words of the photo's EXIF, which the
  // tools read anew of the same document (transition.layers by env's version).
  it("reads anew what comes after it was read: the EXIF's words of an element hidden", () => {
    const full = ENV;
    let env = { ...full, exif: { s1: {} }, version: 0 };
    const T = createTransition({ s1: S1, blobs: createBlobStore(), env: () => env });
    let doc = docFromLegacy({ editorState: BASE_STATE, layers: [] }, { s1: S1, blobs: createBlobStore(), env });
    doc = applyTemplate(doc, componentFromBuiltin({ id: "bar-full" }), { exif: full.exif.s1 });
    const shown = deepFreeze(doc);
    const hidden = deepFreeze(patchOverride(doc, "model", { visible: false }));
    const model = (layers) => layers.find(({ id }) => id === "frame/model");
    expect(nodeLayerOf(hidden, "frame/model", T)?.text ?? null).toBe(model(T.layers(shown))?.text ?? null);
    env = full;
    const now = model(T.layers(shown));
    expect(now.text).toBe("Canon EOS R5");
    expect(nodeLayerOf(hidden, "frame/model", T)).toEqual(now);
    expect(nodeLayerOf(hidden, "frame/model", T)).toBe(nodeLayerOf(hidden, "frame/model", T));
  });

  it("is none of what is not there, an element deleted, the photo, the artboard, the instance or a group", () => {
    const { T, doc } = open();
    const deleted = deepFreeze(setHidden(doc, "lens", true));
    for (const [from, id] of [[doc, "nothing"], [doc, "frame/never"], [deleted, "frame/lens"], [doc, "frame"], [doc, photoOf(doc).id], [doc, doc.artboards[0].id], [doc, "g"], [doc, "inner"]]) {
      expect(nodeLayerOf(from, id, T), id).toBeNull();
    }
  });
});
