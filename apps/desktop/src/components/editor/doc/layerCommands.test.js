import { describe, expect, it } from "vitest";
import { createGroup, createShapeLayer, deepFreeze, docEquals, validateDoc } from "../../../../shared/editDocument.mjs";
import { addAttached, boardOf, featherOf, patchFeather, photoOf, setNodeFields } from "./commands";
import { copyOf, pasted } from "./clipboard";
import { componentFromBuiltin, componentFromUserTemplate } from "./components";
import { setWords } from "./fieldCommands";
import { detachElement, frameOf, removeFrame, setHidden } from "./frameCommands";
import {
  canRename, deleteNodes, deletesOf, hidesOf, kindOf, locksOf, moveSiblings, orderSiblings, renameNode, setLocked, setOpacity, setShown, stepSiblings,
  toggleLocked, toggleShown,
} from "./layerCommands";
import { anchoredAt, attachNode, newText, placeNew, placedAt } from "./newNodes";
import { childrenOf, gathered, placeIn, withChildren } from "./nodeTree";
import { seenLeaves } from "./seenNodes";
import { grab, onOutput, opened as openedPhoto, placedOf } from "./testing/edit";
import { attach, pictureOf, place } from "./testing/overPhoto";
import { EXIF, measure, savedTemplate } from "./testing/todaysFrame";
import { startGesture, transformed } from "./transformNodes";

// A thing and where it goes, over the photo.
const text = (id, { x = 0.5, y = 0.5, depth } = {}) => ({ node: newText({ text: id, fontSize: 40 }, { id }), at: { x, y }, depth });
const sticker = (id) => ({ node: pictureOf({ src: `data:image/png;base64,${id}`, natural: { w: 900, h: 300 }, name: "c" }, { scale: 0.1 }, { id }), at: { x: 0.3, y: 0.4 } });

// A photo in bar-full (frame/model, frame/lens, frame/logo, frame/exif), with `a` behind
// the subject, `s` and `b` attached to it, and `own` and `mine` the user's on the artboard.
function opened({ template = "bar-full", component = template && componentFromBuiltin({ id: template }) } = {}) {
  const h = openedPhoto();
  if (component) h.applyTemplate(component, { exif: EXIF["Canon R5"] });
  attach(h, text("a", { depth: 0.4 }), sticker("s"), text("b"));
  place(h, text("own", { y: 1.08 }), text("mine", { x: 0.3, y: 1.08 }));
  return h;
}
const docOf = (options) => deepFreeze(opened(options).live.doc);

const idsOf = (items) => items.map(({ id }) => id);
const attachedIds = (doc) => idsOf(photoOf(doc).children);
const boardIds = (doc) => idsOf(boardOf(doc).children);
const nodeIn = (doc, id) => [...photoOf(doc).children, ...boardOf(doc).children].find((node) => node.id === id);
const sound = (doc) => expect(validateDoc(doc)).toEqual([]);
const NONE = ["photo", "artboard", "nothing", "frame/nothing/"];

// The same with groups: on the photo `g1` with `a` and `g2` (`s`) in it, under `b`; on the
// artboard `g3` with `own` and `mine` in it, over the template's instance.
function groupedDoc(options) {
  const inGroup = (doc, ids, id, more) => gathered(doc, ids, createGroup({ id, ...more }));
  let doc = inGroup(docOf(options), ["s"], "g2");
  doc = inGroup(inGroup(doc, ["a", "g2"], "g1"), ["own", "mine"], "g3");
  sound(doc);
  return deepFreeze(doc);
}
// And with the template's camera name a node of its own, `model-now`.
function detachedDoc() {
  const h = opened();
  const { doc } = h.live;
  const { env, blobs, layout: seen } = h.contextOf(doc);
  const out = deepFreeze(detachElement(doc, "model", { env, blobs, seen, id: "model-now" }));
  sound(out);
  return out;
}
const childIds = (doc, parentId) => idsOf(childrenOf(doc, parentId));
const nodeAt = (doc, id) => placeIn(doc, id).node;

describe("kindOf", () => {
  it("names what each row is of", () => {
    const doc = docOf();
    const kinds = ["artboard", "photo", "a", "s", "frame", "frame/model", "own", "nope"].map((id) => kindOf(doc, id));
    expect(kinds).toEqual(["artboard", "photo", "attached", "attached", "instance", "element", "placed", null]);
    expect(kindOf(docOf({ template: null }), "frame/model")).toBe(null);
  });

  it("names what is in groups by the side it is on, and a group on either", () => {
    const doc = groupedDoc();
    expect(["a", "s", "b", "own", "mine", "g1", "g2", "g3", "frame"].map((id) => kindOf(doc, id))).toEqual([
      "attached", "attached", "attached", "placed", "placed", "group", "group", "group", "instance",
    ]);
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

  it("an element is one that was deleted too, and none of the id it had once it is detached", () => {
    expect(kindOf(setHidden(docOf(), "model", true), "frame/model")).toBe("element");
    const doc = detachedDoc();
    expect([kindOf(doc, "frame/model"), kindOf(doc, "model-now"), kindOf(doc, "frame/lens")]).toEqual([null, "placed", "element"]);
  });
});

// Whoever had it chosen has the id it had: a command that waits, a drag that goes on.
describe("the id an element had before it was detached", () => {
  it.each([
    ["deleteNodes", deleteNodes], ["setShown", (doc, ids) => setShown(doc, ids, false)], ["setLocked", (doc, ids) => setLocked(doc, ids, true)],
    ["setOpacity", (doc, ids) => setOpacity(doc, ids, 40)], ["toggleShown", toggleShown], ["toggleLocked", toggleLocked],
  ])("is nothing to %s, alone or with others", (_name, command) => {
    const doc = detachedDoc();
    expect(command(doc, ["frame/model"])).toBe(doc);
    const out = command(doc, ["frame/model", "frame/lens", "s"]);
    sound(out);
    expect(docEquals(out, command(doc, ["frame/lens", "s"]))).toBe(true);
  });

  it("is nothing that is shown, locked or deleted", () => {
    const doc = detachedDoc();
    expect([hidesOf(doc, ["frame/model"]), locksOf(doc, ["frame/model"]), deletesOf(doc, ["frame/model"])]).toEqual([null, null, false]);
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

  it("of a group is the group's: what is in it keeps its own", () => {
    const doc = groupedDoc();
    for (const id of ["g1", "g2", "g3", "s", "mine"]) {
      const out = command(doc, [id], set);
      expect(nodeAt(out, id)[field]).toBe(set);
      for (const other of ["a", "g1", "g2", "g3", "s", "own", "mine"].filter((it) => it !== id)) expect(nodeAt(out, other)[field]).toBe(unset);
      sound(out);
      expect(docEquals(command(out, [id], unset), doc)).toBe(true);
    }
    expect(command(doc, ["g1", "g3"], unset)).toBe(doc);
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

  it("of a group go by the group, not by what is in it", () => {
    const doc = setLocked(setShown(groupedDoc(), ["a"], false), ["a"], true);
    expect([hidesOf(doc, ["g1"]), locksOf(doc, ["g1"]), hidesOf(doc, ["a"]), locksOf(doc, ["a"])]).toEqual([true, true, false, false]);
    expect(nodeAt(toggleShown(doc, ["g1"]), "g1").visible).toBe(false);
    expect(nodeAt(toggleLocked(doc, ["g1"]), "a")).toBe(nodeAt(doc, "a"));
  });

  it("of the photo and the artboard are nothing: they skip them among others", () => {
    const doc = docOf();
    for (const toggle of [toggleShown, toggleLocked]) expect(toggle(doc, ["photo", "artboard", "nothing"])).toBe(doc);
    expect([hidesOf(doc, ["photo", "artboard"]), locksOf(doc, ["photo"]), hidesOf(doc, [])]).toEqual([null, null, null]);
    const out = toggleShown(doc, ["photo", "a"]);
    expect([nodeIn(out, "a").visible, photoOf(out).visible]).toEqual([false, photoOf(doc).visible]);
  });
});

describe("setOpacity", () => {
  it("of a layer and a group is its own, of an element its override's", () => {
    const doc = groupedDoc();
    const out = setOpacity(doc, ["a", "g1", "mine", "g3", "frame/model"], 40);
    expect(["a", "g1", "mine", "g3"].map((id) => nodeAt(out, id).opacity)).toEqual([40, 40, 40, 40]);
    expect(frameOf(out).overrides.model).toEqual({ opacity: 40 });
    // What else is in a group is seen through with it, and stays as it is.
    for (const id of ["s", "g2", "own", "b"]) expect(nodeAt(out, id).opacity).toBe(100);
    sound(out);
    expect(setOpacity(out, ["a", "g1", "mine", "g3", "frame/model"], 40)).toBe(out);
  });

  it("of a wash, of what is hidden or locked, and of an element chosen with its instance", () => {
    const wash = createShapeLayer({ id: "w", mode: "solid", color: "#000000", gradient: null, edge: "bottom", coverage: 1 });
    const doc = setLocked(setShown(addAttached(docOf(), { layerId: "photo", node: wash }), ["a"], false), ["b"], true);
    const out = setOpacity(doc, ["w", "a", "b", "frame", "frame/lens"], 0);
    expect(["w", "a", "b"].map((id) => nodeAt(out, id).opacity)).toEqual([0, 0, 0]);
    expect([frameOf(out).opacity, frameOf(out).overrides.lens]).toEqual([frameOf(doc).opacity, { opacity: 0 }]);
    sound(out);
  });

  it("of an element is written also where it is the template's: the document does not say what that is", () => {
    const doc = groupedDoc();
    const out = setOpacity(doc, ["frame/model"], 100);
    expect(frameOf(out).overrides.model).toEqual({ opacity: 100 });
    expect(setOpacity(out, ["frame/model"], 100)).toBe(out);
  });

  it("is a whole percent at least where it is more than none", () => {
    const doc = groupedDoc();
    expect([0.5, 0.001, 1, 1.5, 99.9].map((value) => nodeAt(setOpacity(doc, ["g1"], value), "g1").opacity)).toEqual([1, 1, 1, 1.5, 99.9]);
  });

  it("of the photo, the artboard, the instance, and what is not there, is nothing", () => {
    const doc = docOf();
    expect(setOpacity(doc, [...NONE, "frame"], 40)).toBe(doc);
    expect(setOpacity(doc, ["a", "own"], 100)).toBe(doc);
    for (const value of [-1, 101, Number.NaN, "40", null]) expect(() => setOpacity(doc, ["a"], value)).toThrow(RangeError);
  });
});

describe("canRename, deletesOf", () => {
  it("the photo and every node can be named, not an element or the artboard", () => {
    const doc = docOf();
    expect(["photo", "a", "own", "frame", "frame/model", "artboard", "nothing"].map((id) => canRename(doc, id))).toEqual([true, true, true, true, false, false, false]);
  });

  it("a group can be named and deleted, and what is in it", () => {
    const doc = groupedDoc();
    for (const id of ["g1", "g2", "s", "g3", "mine"]) expect([canRename(doc, id), deletesOf(doc, [id])]).toEqual([true, true]);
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

  it("names a group, and what is in one", () => {
    const doc = groupedDoc();
    for (const id of ["g1", "g2", "a", "g3", "own"]) {
      const out = renameNode(doc, id, " Title ");
      expect(nodeAt(out, id).name).toBe("Title");
      sound(out);
      for (const none of ["", "  ", null]) expect(docEquals(renameNode(out, id, none), doc)).toBe(true);
    }
    expect(renameNode(doc, "g1", " ")).toBe(doc);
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

  it("what is in a group, on either side", () => {
    const doc = groupedDoc();
    expect(childIds(orderSiblings(doc, "g1", ["g2", "a"]), "g1")).toEqual(["g2", "a"]);
    expect(childIds(orderSiblings(doc, "g3", ["mine", "own"]), "g3")).toEqual(["mine", "own"]);
    expect(orderSiblings(doc, "g1", ["a", "g2"])).toBe(doc);
    for (const ids of [["a"], ["a", "s"], ["a", "g2", "b"]]) expect(() => orderSiblings(doc, "g1", ids)).toThrow(RangeError);
  });

  it("not a template's elements, which are in its order", () => {
    const doc = docOf();
    expect(orderSiblings(doc, "frame", ["frame/lens", "frame/model"])).toBe(doc);
  });
});

describe("moveSiblings", () => {
  const moved = (doc, ids, parentId, above) => {
    const out = moveSiblings(doc, ids, { parentId, above });
    sound(out);
    return childIds(out, parentId);
  };

  it("puts them right over one of the others, in the order they are drawn, or under them all", () => {
    const doc = docOf();
    expect(moved(doc, ["b", "a"], "photo", "s")).toEqual(["s", "a", "b"]);
    expect(moved(doc, ["a"], "photo", "s")).toEqual(["s", "a", "b"]);
    expect(moved(doc, ["b"], "photo", null)).toEqual(["b", "a", "s"]);
    expect(moved(doc, ["mine"], "artboard", "frame")).toEqual(["photo", "frame", "mine", "own"]);
    // Under them all on the artboard is over its photo.
    for (const under of [null, "photo"]) expect(moved(doc, ["mine", "own"], "artboard", under)).toEqual(["photo", "own", "mine", "frame"]);
  });

  it("over one that moves itself is over the next under it that does not", () => {
    const doc = docOf();
    expect(moved(doc, ["a", "b"], "photo", "b")).toEqual(["s", "a", "b"]);
    expect(moved(doc, ["a", "s"], "photo", "s")).toEqual(["a", "s", "b"]);
    expect(moveSiblings(doc, ["a", "s"], { parentId: "photo", above: "s" })).toBe(doc);
  });

  it("in a group, and a group among the others", () => {
    const doc = groupedDoc();
    expect(moved(doc, ["a"], "g1", "g2")).toEqual(["g2", "a"]);
    expect(moved(doc, ["mine"], "g3", null)).toEqual(["mine", "own"]);
    expect(moved(doc, ["g1"], "photo", "b")).toEqual(["b", "g1"]);
    expect(moved(doc, ["g3"], "artboard", null)).toEqual(["photo", "g3", "frame"]);
  });

  it("only what is in it: nothing comes in or leaves, and where there is no such place nothing moves", () => {
    const doc = groupedDoc();
    for (const [ids, to] of [
      [["b"], { parentId: "g1", above: "a" }], [["a"], { parentId: "photo", above: "b" }], [["a"], { parentId: "g1", above: "b" }],
      [["photo"], { parentId: "artboard", above: "g3" }], [["frame/lens"], { parentId: "frame", above: null }], [["a"], { parentId: "nothing", above: null }],
      [["g2"], { parentId: "g1", above: "a" }], [["g2"], { parentId: "g1", above: "b" }], [[], { parentId: "photo", above: null }],
      // The photo is among the artboard's alone.
      [["b"], { parentId: "photo", above: "photo" }], [["g2"], { parentId: "g1", above: "photo" }], [["mine"], { parentId: "g3", above: "photo" }],
    ]) expect(moveSiblings(doc, ids, to)).toBe(doc);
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

  it("a group among the others, and what is in one among what is in it: it does not leave it", () => {
    const doc = groupedDoc();
    expect(childIds(stepSiblings(doc, ["g1"], 1), "photo")).toEqual(["b", "g1"]);
    expect(childIds(stepSiblings(doc, ["g3"], -1), "artboard")).toEqual(["photo", "g3", "frame"]);
    expect(childIds(stepSiblings(doc, ["a"], 1), "g1")).toEqual(["g2", "a"]);
    const both = stepSiblings(doc, ["a", "mine"], 1);
    expect([childIds(both, "g1"), childIds(both, "g3")]).toEqual([["g2", "a"], ["own", "mine"]]);
    sound(both);
    for (const [id, by] of [["a", -1], ["g2", 1], ["s", 1], ["s", -1], ["mine", 1], ["own", -1], ["g1", -1], ["g3", 1]]) {
      expect(stepSiblings(doc, [id], by)).toBe(doc);
    }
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

  it("takes away a group with what is in it, and one that is left with nothing", () => {
    const doc = groupedDoc();
    const without = (ids) => {
      const out = deleteNodes(doc, ids);
      sound(out);
      return out;
    };
    expect(childIds(without(["g1"]), "photo")).toEqual(["b"]);
    expect(childIds(without(["g3"]), "artboard")).toEqual(["photo", "frame"]);
    expect(childIds(without(["s"]), "g1")).toEqual(["a"]);
    // The ones around it go too, once there is nothing else in them.
    expect(childIds(without(["s", "a"]), "photo")).toEqual(["b"]);
    expect(childIds(without(["mine", "own"]), "artboard")).toEqual(["photo", "frame"]);
    // One in a group that goes as well is not looked for after it.
    expect(docEquals(without(["s", "g1", "a"]), without(["g1"]))).toBe(true);
    expect(childIds(without(["frame", "own"]), "g3")).toEqual(["mine"]);
  });

  it("takes away one in a group in another, with each that leaves empty, and no other that was", () => {
    let doc = gathered(gathered(docOf(), ["s"], createGroup({ id: "inner" })), ["inner"], createGroup({ id: "outer" }));
    doc = deepFreeze(withChildren(doc, "outer", [...childrenOf(doc, "outer"), createGroup({ id: "empty" })]));
    const out = deleteNodes(doc, ["s"]);
    expect([attachedIds(out), childIds(out, "outer")]).toEqual([["a", "outer", "b"], ["empty"]]);
    sound(out);
  });

  it("leaves a group that had nothing in it", () => {
    const doc = deepFreeze(withChildren(groupedDoc(), "g2", []));
    expect(childIds(deleteNodes(doc, ["b"]), "g1")).toEqual(["a", "g2"]);
    expect(childIds(deleteNodes(doc, ["a"]), "g1")).toEqual(["g2"]);
    expect(childIds(deleteNodes(doc, ["g2"]), "g1")).toEqual(["a"]);
  });

  it("takes the depth mask with the last layer behind the subject, in a group too", () => {
    const doc = groupedDoc();
    for (const ids of [["s"], ["g2"], ["b"], ["g3"]]) expect(photoOf(deleteNodes(doc, ids)).masks).toBe(photoOf(doc).masks);
    for (const ids of [["a"], ["g1"]]) expect(photoOf(deleteNodes(doc, ids)).masks).toEqual([]);
  });

  it("takes the depth mask with the last layer behind the subject, but not a softness that was set", () => {
    const doc = docOf();
    expect(photoOf(deleteNodes(doc, ["s"])).masks).toBe(photoOf(doc).masks);
    expect(photoOf(deleteNodes(doc, ["a"])).masks).toEqual([]);
    const soft = deepFreeze(patchFeather(doc, 0.3));
    expect(featherOf(deleteNodes(soft, ["a"]))).toBe(0.3);
  });

  // Shown again, it is behind the subject again.
  it("keeps the depth mask of one behind the subject that is hidden, by its own eye or its group's", () => {
    const [doc, inGroups] = [deepFreeze(setShown(docOf(), ["a"], false)), deepFreeze(setShown(groupedDoc(), ["g1"], false))];
    for (const [from, id] of [[doc, "b"], [doc, "s"], [inGroups, "b"]]) {
      expect(photoOf(from).masks).toHaveLength(1);
      expect(photoOf(deleteNodes(from, [id])).masks).toBe(photoOf(from).masks);
    }
  });

  it("takes away a hidden one, and keeps those hidden that it does not name", () => {
    const doc = deepFreeze(setShown(docOf(), ["s", "mine"], false));
    const out = deleteNodes(doc, ["s", "own"]);
    expect([attachedIds(out), idsOf(placedOf(out))]).toEqual([["a", "b"], ["mine"]]);
  });

  // `s`, hidden, is over `a` and under `b`.
  it("what is hidden stays as it is, above what it was above, whatever is written of the others", () => {
    const h = openedPhoto();
    attach(h, text("a"), sticker("s"), text("b"));
    h.command((doc) => setShown(doc, ["s"], false));
    const { doc } = h.live;
    const options = { ctx: h.contextOf(doc), head: doc };
    const dragged = (move) => transformed(doc, startGesture(doc, ["a"], options.ctx), { a: move }, { judges: "drag" });
    const cases = [
      [setWords(doc, "a", "A", options), ["a", "s", "b"]],
      [dragged({ dx: 0.1, dy: -0.4 }), ["a", "s", "b"]],
      [moveSiblings(doc, ["b"], { parentId: "photo", above: null }), ["b", "a", "s"]],
      [deleteNodes(doc, ["b"]), ["a", "s"]],
      [deleteNodes(doc, ["a"]), ["s", "b"]],
      [deleteNodes(doc, ["a", "b"]), ["s"]],
      [pasted(doc, copyOf(doc, ["b"], options.ctx), { ...options, idOf: () => "pasted", groupIdOf: () => "g" }).doc, ["a", "s", "b", "pasted"]],
      [attachNode(doc, anchoredAt(newText({ text: "new" }, { id: "new" }), { u: 0.5, v: 0.5 })), ["a", "s", "b", "new"]],
    ];
    for (const [out, order] of cases) {
      expect(out).not.toBe(doc);
      sound(out);
      expect(nodeIn(out, "s")).toBe(nodeIn(doc, "s"));
      expect(attachedIds(out)).toEqual(order);
    }
  });

  // `own`, hidden, is over the template and under `mine`.
  it("what is hidden on the artboard stays as it is too", () => {
    const doc = deepFreeze(setShown(docOf(), ["own"], false));
    const placed = newText({ text: "new" }, { id: "new" });
    const cases = [
      [orderSiblings(doc, "artboard", ["mine", "own", "frame"]), ["photo", "mine", "own", "frame"]],
      [deleteNodes(doc, ["mine"]), ["photo", "frame", "own"]],
      [placeNew(doc, placedAt(placed, { x: 0.5, y: 0.5 }, { w: 1.5, h: 1 }, { measure })), ["photo", "frame", "own", "mine", "new"]],
    ];
    for (const [out, order] of cases) {
      sound(out);
      expect(nodeIn(out, "own")).toBe(nodeIn(doc, "own"));
      expect(boardIds(out)).toEqual(order);
    }
  });

  it("what is hidden behind the subject keeps the depth mask, whatever is written of the others", () => {
    const h = openedPhoto();
    attach(h, text("a", { depth: 0.4 }), text("b"));
    h.command((doc) => setShown(doc, ["a"], false));
    const { doc } = h.live;
    const out = setWords(doc, "b", "B", { ctx: h.contextOf(doc), head: doc });
    expect(photoOf(out).masks).toBe(photoOf(doc).masks);
    expect(photoOf(out).masks).toHaveLength(1);
  });

  // Theirs leaves what they had not chosen: the user's own without these, the template with these
  // of its elements hidden, and no depth mask once `a`, which it is of, is gone.
  it("of what today's tools can choose, is the document their Delete makes", () => {
    const { doc } = opened().live;
    const ids = ["a", "s", "own", "frame/model", "frame/logo"];
    const without = (chosen) => {
      const left = (nodes) => nodes.filter(({ id }) => !chosen.includes(id));
      const hidden = ["model", "logo"].filter((element) => chosen.includes(`frame/${element}`));
      const children = left(boardOf(doc).children).map((node) => {
        if (node.type === "instance") return { ...node, hidden };
        return node === photoOf(doc) ? { ...node, children: left(node.children), masks: chosen.includes("a") ? [] : node.masks } : node;
      });
      return { ...doc, artboards: [{ ...boardOf(doc), children }] };
    };
    expect(photoOf(doc).masks).toHaveLength(1);
    for (let mask = 1; mask < 2 ** ids.length; mask += 1) {
      const chosen = ids.filter((_, i) => mask & (2 ** i));
      expect(docEquals(deleteNodes(doc, chosen), without(chosen)), chosen.join()).toBe(true);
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

// A tool writes of what it read: a drag of where a thing was as it began. What was hidden or
// deleted since is not for that write to change.
describe("a template hidden after a tool read the layers", () => {
  it("is not changed by the write of what it read: an element deleted since stays deleted", () => {
    const h = opened();
    const shownIds = () => idsOf(seenLeaves(h.live.doc, h.layoutOf(h.live.doc)));
    expect(shownIds()).toContain("frame/model");
    const gesture = startGesture(h.live.doc, ["frame/model"], h.contextOf(h.live.doc));
    h.command((doc) => deleteNodes(doc, ["frame/model"]));
    h.command((doc) => setShown(doc, ["frame"], false));
    const frame = frameOf(h.live.doc);
    for (const dx of [0, 0.05]) {
      h.command((doc) => transformed(doc, gesture, { "frame/model": { dx, dy: 0 } }, { judges: "drag" }));
      expect(frameOf(h.live.doc)).toBe(frame);
    }
    expect(frameOf(h.live.doc).hidden).toEqual(["model"]);
    h.command((doc) => setShown(doc, ["frame"], true));
    expect(shownIds()).not.toContain("frame/model");
  });

  // What is hidden in the middle of a drag is moved by the rest of it, unseen (transformNodes.js):
  // shown again, it is where it was let go of.
  it.each([
    ["an element of it", "frame/lens", ["frame"]], ["the user's own, itself hidden", "own", ["own"]],
  ])("does not keep %s from being moved by a drag that goes on", (_what, id, hide) => {
    const h = opened();
    const shownAgain = () => onOutput(h, id, setShown(h.live.doc, hide, true));
    const was = shownAgain();
    const by = grab(h, [id]);
    by({ dx: 0.02, dy: 0 });
    h.command((doc) => setShown(doc, hide, false));
    by({ dx: 0.05, dy: 0 });
    h.commitCurrent();
    expect(shownAgain()).toEqual({ x: expect.closeTo(was.x + 0.05, 12), y: expect.closeTo(was.y, 12) });
    expect(placeIn(h.live.doc, hide[0]).node.visible).toBe(false);
  });
});
