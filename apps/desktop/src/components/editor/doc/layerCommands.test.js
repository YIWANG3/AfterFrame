import { describe, expect, it } from "vitest";
import { deepFreeze, docEquals, validateDoc } from "../../../../shared/editDocument.mjs";
import { BASE_STATE } from "../state/editorStateModel";
import { createDefaultLayer, createStickerLayer } from "../textState";
import { boardOf, featherOf, patchFeather, photoOf, setNodeFields } from "./commands";
import { componentFromBuiltin, componentFromUserTemplate } from "./components";
import { createEditHistory } from "./editHistory";
import { frameOf, placedOf, removeFrame, setHidden } from "./frameCommands";
import {
  canRename, deleteNodes, deletesOf, hidesOf, kindOf, locksOf, orderSiblings, renameNode, setLocked, setShown, stepSiblings, toggleLocked, toggleShown,
} from "./layerCommands";
import { EXIF, envOf, savedTemplate } from "./testing/todaysFrame";

const ENV = { ...envOf(EXIF["Canon R5"]), version: 1 };
const text = (id, more) => createDefaultLayer({ id, text: id, x: 0.5, y: 0.5, fontSize: 40, ...more });
const sticker = (id) => createStickerLayer({ stickerPath: `data:image/png;base64,${id}`, naturalWidth: 900, naturalHeight: 300, sourceLabel: "c" }, { id, x: 0.3, y: 0.4, scale: 0.1 });

// A photo in bar-full (frame/model, frame/lens, frame/logo, frame/exif), with `a` behind
// the subject, `s` and `b` attached to it, and `own` and `mine` the user's on the artboard.
function opened({ template = "bar-full", component = template && componentFromBuiltin({ id: template }) } = {}) {
  let view = { zoom: 1 };
  const h = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => ENV });
  h.setPhoto({ s1: { w: 6000, h: 4000 }, source: { assetId: 1, path: "/a.jpg" } });
  h.setBaseline(BASE_STATE);
  h.record(BASE_STATE);
  if (component) h.applyTemplate(component, { exif: EXIF["Canon R5"] });
  h.commitLayers([...h.layers, text("a", { zPosition: 0.4 }), sticker("s"), text("b")]);
  h.commitLayers([...h.layers, text("own", { y: 1.08 }), text("mine", { x: 0.3, y: 1.08 })], { onBoard: ["own", "mine"] });
  return h;
}
const docOf = (options) => deepFreeze(opened(options).live.doc);

const idsOf = (items) => items.map(({ id }) => id);
const attachedIds = (doc) => idsOf(photoOf(doc).children);
const boardIds = (doc) => idsOf(boardOf(doc).children);
const nodeIn = (doc, id) => [...photoOf(doc).children, ...boardOf(doc).children].find((node) => node.id === id);
const sound = (doc) => expect(validateDoc(doc, { transition: true })).toEqual([]);
const NONE = ["photo", "artboard", "nothing", "frame/nothing/"];

describe("kindOf", () => {
  it("names what each row is of", () => {
    const doc = docOf();
    const kinds = ["artboard", "photo", "a", "s", "frame", "frame/model", "own", "nope"].map((id) => kindOf(doc, id));
    expect(kinds).toEqual(["artboard", "photo", "attached", "attached", "instance", "element", "placed", null]);
    expect(kindOf(docOf({ template: null }), "frame/model")).toBe(null);
  });

  it("an element is one its template has, the app's or the user's", () => {
    for (const component of [componentFromBuiltin({ id: "bar-full" }), componentFromUserTemplate(savedTemplate())]) {
      const h = opened({ component });
      const ids = h.layoutOf(h.live.doc).resolved.frame.map(({ id }) => id);
      expect(ids.length).toBeGreaterThan(3);
      for (const id of ids) expect(kindOf(h.live.doc, id)).toBe("element");
      expect(kindOf(h.live.doc, `frame/l${ids.length}`)).toBe(null);
    }
  });

  it("a template's scrim is one of its elements where it has one", () => {
    const h = opened({ template: "overlay-exif" });
    expect(idsOf(h.layoutOf(h.live.doc).resolved.frame)).toContain("frame/scrim");
    expect(kindOf(h.live.doc, "frame/scrim")).toBe("element");
    expect(kindOf(docOf(), "frame/scrim")).toBe(null);
  });
});

describe.each([
  ["setShown", setShown, "visible", [false, true]],
  ["setLocked", setLocked, "locked", [true, false]],
])("%s", (_name, command, field, [set, unset]) => {
  it("of a node attached to the photo, on the artboard, or the template's instance, is the node's", () => {
    const doc = docOf();
    for (const id of ["a", "own", "frame"]) {
      const out = command(doc, [id], set);
      expect(nodeIn(out, id)[field]).toBe(set);
      sound(out);
      expect(command(out, [id], set)).toBe(out);
      expect(docEquals(command(out, [id], unset), doc)).toBe(true);
    }
    expect(command(doc, ["a"], unset)).toBe(doc);
  });

  it("of an element is in its override, and none once it is back as it was", () => {
    const doc = docOf();
    const out = command(doc, ["frame/lens", "frame/model"], set);
    expect(frameOf(out).overrides).toMatchObject({ lens: { [field]: set }, model: { [field]: set } });
    sound(out);
    const back = command(out, ["frame/lens", "frame/model"], unset);
    expect(Object.keys(frameOf(back).overrides)).toEqual(Object.keys(frameOf(doc).overrides));
    expect(docEquals(back, doc)).toBe(true);
  });

  it("with its instance an element has no say of its own, whichever comes first", () => {
    const doc = docOf();
    for (const ids of [["frame", "frame/lens"], ["frame/lens", "frame"]]) {
      const out = command(doc, ids, set);
      expect(frameOf(out)[field]).toBe(set);
      expect(frameOf(out).overrides).toBe(frameOf(doc).overrides);
    }
  });

  it("of several at once, of each kind", () => {
    const doc = docOf();
    const out = command(doc, ["s", "mine", "frame/exif"], set);
    expect([nodeIn(out, "s")[field], nodeIn(out, "mine")[field], frameOf(out).overrides.exif[field]]).toEqual([set, set, set]);
    expect([nodeIn(out, "a"), nodeIn(out, "own")]).toEqual([nodeIn(doc, "a"), nodeIn(doc, "own")]);
  });

  it("of the photo, the artboard, what is not there, or an element with no template, is nothing", () => {
    const doc = docOf();
    expect(command(doc, NONE, set)).toBe(doc);
    expect(command(doc, [], set)).toBe(doc);
    const bare = docOf({ template: null });
    expect(command(bare, ["frame/model"], set)).toBe(bare);
  });
});

// ⇧⌘H and ⇧⌘L, the eye and the lock of a row, the menu's Show or Hide, Lock or Unlock.
describe("toggleShown, toggleLocked", () => {
  it("hide all of them where one is shown, else show them all", () => {
    const doc = docOf();
    expect(hidesOf(doc, ["a", "own", "frame/lens"])).toBe(true);
    const hidden = toggleShown(doc, ["a", "own", "frame/lens"]);
    expect([nodeIn(hidden, "a").visible, nodeIn(hidden, "own").visible, frameOf(hidden).overrides.lens.visible]).toEqual([false, false, false]);
    const one = setShown(doc, ["a"], false);
    expect(hidesOf(one, ["a", "s"])).toBe(true);
    expect(nodeIn(toggleShown(one, ["a", "s"]), "s").visible).toBe(false);
    expect(hidesOf(hidden, ["a", "own", "frame/lens"])).toBe(false);
    expect(docEquals(toggleShown(hidden, ["a", "own", "frame/lens"]), doc)).toBe(true);
  });

  it("lock all of them where one is not, else unlock them all", () => {
    const base = docOf();
    const doc = setLocked(base, ["a"], true);
    expect(locksOf(doc, ["a", "s"])).toBe(true);
    const locked = toggleLocked(doc, ["a", "s"]);
    expect([nodeIn(locked, "a").locked, nodeIn(locked, "s").locked]).toEqual([true, true]);
    expect(locksOf(locked, ["a", "s"])).toBe(false);
    expect(docEquals(toggleLocked(locked, ["a", "s"]), base)).toBe(true);
  });

  it("go by the instance, not by its elements, where both are chosen", () => {
    const doc = setShown(docOf(), ["frame/lens"], false);
    expect(hidesOf(doc, ["frame", "frame/lens"])).toBe(true);
    const out = toggleShown(doc, ["frame/lens", "frame"]);
    expect([frameOf(out).visible, frameOf(out).overrides.lens.visible]).toEqual([false, false]);
    expect(hidesOf(doc, ["frame/lens"])).toBe(false);
  });

  it("of the photo and the artboard are nothing: they skip them among others", () => {
    const doc = docOf();
    for (const toggle of [toggleShown, toggleLocked]) expect(toggle(doc, ["photo", "artboard", "nothing"])).toBe(doc);
    expect([hidesOf(doc, ["photo", "artboard"]), locksOf(doc, ["photo"]), hidesOf(doc, [])]).toEqual([null, null, null]);
    const out = toggleShown(doc, ["photo", "a"]);
    expect([nodeIn(out, "a").visible, photoOf(out).visible]).toEqual([false, photoOf(doc).visible]);
  });
});

describe("canRename, deletesOf", () => {
  it("the photo and every node can be named, not an element or the artboard", () => {
    const doc = docOf();
    expect(["photo", "a", "own", "frame", "frame/model", "artboard", "nothing"].map((id) => canRename(doc, id))).toEqual([true, true, true, true, false, false, false]);
  });

  it("a Delete takes something away where one of them is a node or an element", () => {
    const doc = docOf();
    expect([["photo", "artboard"], ["photo", "a"], ["frame/model"], ["frame"], ["nothing"], []].map((ids) => deletesOf(doc, ids))).toEqual([false, true, true, true, false, false]);
  });
});

describe("renameNode", () => {
  it("names a node without the spaces around the name; none is no name", () => {
    const doc = docOf();
    for (const id of ["a", "own", "frame", "photo"]) {
      const out = renameNode(doc, id, "  Sky  ");
      expect(nodeIn(out, id).name).toBe("Sky");
      sound(out);
      expect(renameNode(out, id, "Sky")).toBe(out);
      for (const none of ["", "   ", null, undefined]) expect(docEquals(renameNode(out, id, none), doc)).toBe(true);
    }
    expect(renameNode(doc, "a", "")).toBe(doc);
  });

  it("not an element, the artboard, or what is not there", () => {
    const doc = docOf();
    for (const id of ["frame/model", "artboard", "nothing"]) expect(renameNode(doc, id, "Mine")).toBe(doc);
  });
});

describe("orderSiblings", () => {
  it("what is attached to the photo, hidden ones too", () => {
    const doc = deepFreeze(setShown(docOf(), ["s"], false));
    const out = orderSiblings(doc, "photo", ["b", "s", "a"]);
    expect(attachedIds(out)).toEqual(["b", "s", "a"]);
    expect(nodeIn(out, "s")).toBe(nodeIn(doc, "s"));
    sound(out);
    expect(orderSiblings(doc, "photo", ["a", "s", "b"])).toBe(doc);
    for (const ids of [["b", "a"], ["b", "a", "s", "s"], ["b", "a", "own"]]) expect(() => orderSiblings(doc, "photo", ids)).toThrow(RangeError);
  });

  it("what is on the artboard, the photo staying at the bottom", () => {
    const doc = deepFreeze(setShown(docOf(), ["own"], false));
    expect(boardIds(doc)).toEqual(["photo", "frame", "own", "mine"]);
    for (const ids of [["mine", "own", "frame"], ["photo", "mine", "own", "frame"], ["mine", "photo", "own", "frame"]]) {
      const out = orderSiblings(doc, "artboard", ids);
      expect(boardIds(out)).toEqual(["photo", "mine", "own", "frame"]);
      sound(out);
    }
    expect(orderSiblings(doc, "artboard", ["frame", "own", "mine"])).toBe(doc);
    for (const ids of [["mine", "frame"], ["mine", "own", "frame", "a"], ["mine", "own", "own"]]) {
      expect(() => orderSiblings(doc, "artboard", ids)).toThrow(RangeError);
    }
  });

  it("not a template's elements, which are in its order", () => {
    const doc = docOf();
    expect(orderSiblings(doc, "frame", ["frame/lens", "frame/model"])).toBe(doc);
  });
});

describe("stepSiblings", () => {
  it("one place up or down among the photo's, a hidden one being a place", () => {
    const doc = deepFreeze(setShown(docOf(), ["s"], false));
    expect(attachedIds(stepSiblings(doc, ["a"], 1))).toEqual(["s", "a", "b"]);
    expect(attachedIds(stepSiblings(doc, ["b"], -1))).toEqual(["a", "b", "s"]);
    expect(attachedIds(stepSiblings(doc, ["a", "s"], 1))).toEqual(["b", "a", "s"]);
    expect(attachedIds(stepSiblings(doc, ["a", "b"], 1))).toEqual(["s", "a", "b"]);
    sound(stepSiblings(doc, ["a"], 1));
  });

  it("at the end it stays, with those of the chosen right behind it", () => {
    const doc = docOf();
    expect(stepSiblings(doc, ["b"], 1)).toBe(doc);
    expect(stepSiblings(doc, ["s", "b"], 1)).toBe(doc);
    expect(stepSiblings(doc, ["a"], -1)).toBe(doc);
    expect(stepSiblings(doc, ["mine"], 1)).toBe(doc);
    expect(stepSiblings(doc, ["frame"], -1)).toBe(doc);
  });

  it("among what is on the artboard, never under the photo; the photo's and the artboard's at once", () => {
    const doc = docOf();
    expect(boardIds(stepSiblings(doc, ["frame"], 1))).toEqual(["photo", "own", "frame", "mine"]);
    expect(boardIds(stepSiblings(doc, ["own"], -1))).toEqual(["photo", "own", "frame", "mine"]);
    const both = stepSiblings(doc, ["a", "own"], 1);
    expect([attachedIds(both), boardIds(both)]).toEqual([["s", "a", "b"], ["photo", "frame", "mine", "own"]]);
    sound(both);
  });

  it("not the photo, the artboard, an element, or what is not there", () => {
    const doc = docOf();
    for (const by of [1, -1]) expect(stepSiblings(doc, [...NONE, "frame/model"], by)).toBe(doc);
  });
});

describe("deleteNodes", () => {
  it("takes away a node attached to the photo or on the artboard, and hides an element of the template", () => {
    const doc = docOf();
    const out = deleteNodes(doc, ["s", "own", "frame/lens"]);
    expect([attachedIds(out), idsOf(placedOf(out)), frameOf(out).hidden]).toEqual([["a", "b"], ["mine"], ["lens"]]);
    sound(out);
  });

  it("the template with its margins, what the user put on the artboard staying", () => {
    const doc = docOf();
    const out = deleteNodes(doc, ["frame"]);
    expect(docEquals(out, removeFrame(doc, { keepPlaced: true }))).toBe(true);
    expect(idsOf(placedOf(out))).toEqual(["own", "mine"]);
  });

  it("the template and an element of it, in either order: the template, as one step", () => {
    const h = opened();
    const doc = h.live.doc;
    const gone = removeFrame(doc, { keepPlaced: true });
    for (const ids of [["frame", "frame/lens"], ["frame/lens", "frame"], ["frame/model", "frame", "frame/lens"]]) {
      const { index } = h;
      h.command((now) => deleteNodes(now, ids));
      expect(h.index).toBe(index + 1);
      expect(docEquals(h.live.doc, gone)).toBe(true);
      h.undo();
      expect(h.live.doc).toBe(doc);
    }
    const bare = docOf({ template: null });
    expect(deleteNodes(bare, ["frame/lens"])).toBe(bare);
  });

  it("of the photo, the artboard or what is not there, is nothing", () => {
    const doc = docOf();
    expect(deleteNodes(doc, NONE)).toBe(doc);
    expect(deleteNodes(doc, [])).toBe(doc);
  });

  it("takes the depth mask with the last layer behind the subject, but not a softness that was set", () => {
    const doc = docOf();
    expect(photoOf(deleteNodes(doc, ["s"])).masks).toBe(photoOf(doc).masks);
    expect(photoOf(deleteNodes(doc, ["a"])).masks).toEqual([]);
    const soft = deepFreeze(patchFeather(doc, 0.3));
    expect(featherOf(deleteNodes(soft, ["a"]))).toBe(0.3);
  });

  it("takes away a hidden one, and keeps those hidden that it does not name", () => {
    const doc = deepFreeze(setShown(docOf(), ["s", "mine"], false));
    const out = deleteNodes(doc, ["s", "own"]);
    expect([attachedIds(out), idsOf(placedOf(out))]).toEqual([["a", "b"], ["mine"]]);
  });

  // The Delete of today's tools: a write of the layers without them.
  it("of what today's tools can choose, is the document their Delete makes", () => {
    const h = opened();
    const doc = h.live.doc;
    const ids = ["a", "s", "own", "frame/model", "frame/logo"];
    for (let mask = 1; mask < 2 ** ids.length; mask += 1) {
      const chosen = ids.filter((_, i) => mask & (2 ** i));
      h.commitLayers(h.layers.filter(({ id }) => !chosen.includes(id)));
      const out = deleteNodes(doc, chosen);
      expect(docEquals(out, h.live.doc), chosen.join()).toBe(true);
      h.undo();
      expect(h.live.doc).toBe(doc);
    }
  });
});

describe("a command that changes nothing", () => {
  it("is the document itself, by every kind of id", () => {
    const doc = docOf();
    const hidden = deepFreeze(setNodeFields(setHidden(doc, "lens", true), "own", { visible: false }));
    expect(setShown(hidden, ["s", "a"], true)).toBe(hidden);
    expect(setLocked(hidden, ["s", "frame", "frame/model"], false)).toBe(hidden);
    expect(renameNode(hidden, "b", null)).toBe(hidden);
    expect(orderSiblings(hidden, "artboard", boardIds(hidden))).toBe(hidden);
  });
});

// A tool writes the layers it read (layerEdits); what was hidden or deleted since is not
// for that write to change (transition.writeLayers, boardTransition.write).
describe("a template hidden after a tool read the layers", () => {
  it("is not changed by the write of what it read: an element deleted since stays deleted", () => {
    const h = opened();
    const read = h.layers;
    expect(idsOf(read)).toContain("frame/model");
    h.command((doc) => deleteNodes(doc, ["frame/model"]));
    h.command((doc) => setShown(doc, ["frame"], false));
    const frame = frameOf(h.live.doc);
    const moved = read.map((layer) => (layer.id === "frame/lens" ? { ...layer, x: layer.x + 0.05 } : layer));
    for (const given of [read, moved]) {
      h.commitLayers(given);
      expect(frameOf(h.live.doc)).toBe(frame);
    }
    expect(frameOf(h.live.doc).hidden).toEqual(["model"]);
    h.command((doc) => setShown(doc, ["frame"], true));
    expect(idsOf(h.layers)).not.toContain("frame/model");
  });
});
