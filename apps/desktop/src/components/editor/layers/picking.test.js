import { describe, expect, it } from "vitest";
import { createGroup, createImageLayer, createTextLayer, deepFreeze, validateDoc } from "../../../../shared/editDocument.mjs";
import { boardOf, setBoardChildren } from "../doc/commands";
import { applyTemplate } from "../doc/frameCommands";
import { photoDoc } from "../doc/photoDoc";
import { builtin } from "../doc/testing/boardEdit";
import { entered, escaped, press, targetOf } from "./picking";

const at = { place: { h: { edge: "left", d: 0.1 }, v: { edge: "top", d: 0.1 }, of: "parent" } };
const on = { anchor: { u: 0.5, v: 0.5 }, occlusion: null };
const text = (id, where) => createTextLayer({ id, text: id, fontSize: 0.1, ...where });
const picture = (id) => createImageLayer({ id, source: { kind: "blob", sha1: "b1" }, natural: { w: 3, h: 1 }, width: 0.3, height: 0.1, ...at });
const group = (id, ...children) => createGroup({ id, children });

// On the artboard G1 [a, c, G3 [d, p]], T, U and G2 [b], over a template; on the photo H [h], P.
const DOC = (() => {
  const photo = photoDoc({ s1: { w: 3, h: 2 }, photo: { children: [group("H", text("h", on)), text("P", on)] } });
  const framed = applyTemplate(photo, builtin("bar-id"), { exif: {} });
  return deepFreeze(setBoardChildren(framed, [
    ...boardOf(framed).children,
    group("G1", text("a", at), text("c", at), group("G3", text("d", at), picture("p"))), text("T", at), text("U", at), group("G2", text("b", at)),
  ]));
})();
const S = (...ids) => new Set(ids);
const ids = (set) => set && [...set];

it("the document is a sound one", () => {
  expect(validateDoc(DOC)).toEqual([]);
});

describe("a press", () => {
  const SHIFT = { toggle: true };
  const CMD = { deep: true };
  const BOTH = { toggle: true, deep: true };
  it.each([
    // What is selected, what is hit, with which keys; what is selected then, whether it drags, and when it is let go of.
    [[], "a", {}, ["G1"], true, null],
    [["G1"], "c", {}, ["G1"], true, null],
    [["a"], "c", {}, ["c"], true, null],
    [["a"], "d", {}, ["G3"], true, null],
    [["a"], "b", {}, ["G2"], true, null],
    [["a", "T"], "a", {}, ["a", "T"], true, ["a"]],
    [["a", "T"], "a", SHIFT, ["T"], false, null],
    [["a", "b"], "b", {}, ["a", "b"], true, ["b"]],
    [["T"], "b", SHIFT, ["T", "G2"], true, null],
    [["T", "G2"], "b", {}, ["T", "G2"], true, ["G2"]],
    [["T", "G2"], "b", SHIFT, ["T"], false, null],
    [[], "a", CMD, ["a"], true, null],
    [["G1"], "a", BOTH, ["a"], true, null],
    [["a", "c"], "c", BOTH, ["a"], false, null],
    [["a", "T"], "c", {}, ["G1"], true, null],
    [["T", "U"], "T", {}, ["T", "U"], true, ["T"]],
    // Two groups in, and out again by one.
    [["d"], "p", {}, ["p"], true, null],
    [["d"], "a", {}, ["a"], true, null],
    [["G3"], "d", {}, ["G3"], true, null],
    // From one side to the other, and a template's element with a group.
    [["h"], "P", {}, ["P"], true, null],
    [["P"], "h", {}, ["H"], true, null],
    [["frame/model"], "a", SHIFT, ["frame/model", "G1"], true, null],
    [["a"], "frame/model", {}, ["frame/model"], true, null],
    [["frame", "G1"], "frame/model", {}, ["frame/model"], true, null],
    [["a"], "photo", {}, ["photo"], true, null],
  ])("with %j, on %s, %j", (selected, leaf, keys, next, drags, released) => {
    const before = new Set(selected);
    const made = press(DOC, before, leaf, keys);
    expect([ids(made.next), made.drags, ids(made.released)]).toEqual([next, drags, released]);
    expect(ids(before)).toEqual(selected);
    // The very Set where nothing is chosen anew: no render for it.
    if (String(next) === String(selected)) expect(made.next).toBe(before);
    if (!keys.toggle && !keys.deep) expect(made.next.has(targetOf(DOC, before, leaf))).toBe(true);
  });
});

describe("a double click", () => {
  it.each([
    [["G1"], "a", ["a"], false], // the group first, by the press that came before it
    [["a"], "a", null, true],
    [["G1"], "d", ["G3"], false],
    [["G3"], "d", ["d"], false],
    [["G3"], "p", ["p"], false],
    [["p"], "p", null, false], // a picture has no words
    [["T"], "T", null, true],
    [["T", "U"], "T", ["T"], true],
    [["h"], "h", null, true],
    [["frame/model"], "frame/model", null, true],
    [["frame/logo"], "frame/logo", null, false],
    [["photo"], "photo", null, false],
    [[], "a", ["G1"], false],
    [["a"], "c", ["c"], false],
  ])("with %j, on %s", (selected, leaf, select, edit) => {
    const made = entered(DOC, new Set(selected), leaf);
    expect([ids(made.select), made.edit]).toEqual([select, edit]);
  });

  it("again and again is in the words of the innermost", () => {
    let selected = press(DOC, S(), "d").next;
    const way = [ids(selected)];
    for (let made; !made?.edit;) {
      made = entered(DOC, selected, "d");
      selected = made.select ?? selected;
      way.push(made.edit ? "typing" : ids(selected));
    }
    expect(way).toEqual([["G1"], ["G3"], ["d"], "typing"]);
  });
});

describe("Esc", () => {
  it.each([
    [["d"], ["G3"]], [["G3"], ["G1"]], [["G1"], []], [["a", "c"], ["G1"]], [["a", "d"], ["G1"]], [["d", "p"], ["G3"]],
    [["a", "T"], []], [["a", "b"], []], [["T"], []], [["h"], ["H"]], [["frame/model"], []], [["photo"], []], [[], null],
  ])("with %j", (selected, next) => {
    expect(ids(escaped(DOC, new Set(selected)))).toEqual(next);
  });
});
