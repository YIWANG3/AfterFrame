// Groups in the layers panel's tree, on the photo and on the artboard: their rows, closed and
// open, one in another, and what is locked with them. Apart from layerTree.test.js, whose
// document has none.

import { describe, expect, it } from "vitest";
import { createGroup, createImageLayer, createTextLayer, deepFreeze, validateDoc } from "../../../../shared/editDocument.mjs";
import en from "../../../i18n/locales/en/editor.json";
import zh from "../../../i18n/locales/zh-CN/editor.json";
import { boardOf, setBoardChildren, setOcclusion } from "../doc/commands";
import { applyTemplate } from "../doc/frameCommands";
import { renameNode, setLocked, setShown } from "../doc/layerCommands";
import { photoDoc } from "../doc/photoDoc";
import { builtin } from "../doc/testing/boardEdit";
import { layerTreeOf, lockedIds } from "./layerTree";

const at = { place: { h: { edge: "left", d: 0.1 }, v: { edge: "top", d: 0.1 }, of: "parent" } };
const on = { anchor: { u: 0.5, v: 0.5 }, occlusion: null };
const text = (id, where) => createTextLayer({ id, text: id, fontSize: 0.1, ...where });
const picture = (id) => createImageLayer({ id, source: { kind: "blob", sha1: "b1" }, natural: { w: 3, h: 1 }, width: 0.3, height: 0.1, ...at });
const group = (id, children) => createGroup({ id, children });

// On the photo H [h1, h2], h1 behind its subject, and P; over it the template, T and G [a, I [p, b], c].
const DOC = (() => {
  const photo = photoDoc({ s1: { w: 3, h: 2 }, photo: { children: [group("H", [text("h1", on), text("h2", on)]), text("P", on)] } });
  const framed = applyTemplate(setOcclusion(photo, "h1", 0.4), builtin("bar-id"), { exif: {} });
  return deepFreeze(setBoardChildren(framed, [
    ...boardOf(framed).children, text("T", at), group("G", [text("a", at), group("I", [picture("p"), text("b", at)]), text("c", at)]),
  ]));
})();
const ALL = new Set(["G", "I", "H"]);

const lines = (rows) => rows.map(({ id, depth, parentId }) => [id, depth, parentId]);
const rowOf = (rows, id) => rows.find((row) => row.id === id);

it("the document is a sound one", () => {
  expect(validateDoc(DOC)).toEqual([]);
});

describe("a group's row", () => {
  it("is closed, and what is in it is not listed; it can be opened and dragged", () => {
    const rows = layerTreeOf(DOC, null);
    expect(lines(rows)).toEqual([
      ["artboard", 0, null], ["G", 1, "artboard"], ["T", 1, "artboard"], ["frame", 1, "artboard"], ["photo", 1, "artboard"], ["P", 2, "photo"], ["H", 2, "photo"],
    ]);
    for (const id of ["G", "H"]) {
      expect(rowOf(rows, id)).toMatchObject({ kind: "group", type: "group", icon: "group", label: "Group", name: null, hasChildren: true, expanded: false, draggable: true });
    }
  });

  it("open, has what is in it under it, the last drawn first, one level in; so on in a group in it", () => {
    expect(lines(layerTreeOf(DOC, null, { expanded: new Set(["G", "H"]) }))).toEqual([
      ["artboard", 0, null],
      ["G", 1, "artboard"], ["c", 2, "G"], ["I", 2, "G"], ["a", 2, "G"],
      ["T", 1, "artboard"], ["frame", 1, "artboard"], ["photo", 1, "artboard"], ["P", 2, "photo"], ["H", 2, "photo"], ["h2", 3, "H"], ["h1", 3, "H"],
    ]);
    const rows = layerTreeOf(DOC, null, { expanded: ALL });
    expect(lines(rows).slice(3, 6)).toEqual([["I", 2, "G"], ["b", 3, "I"], ["p", 3, "I"]]);
    expect([rowOf(rows, "I").expanded, rowOf(rows, "p").icon, rowOf(rows, "p").draggable]).toEqual([true, "sticker", true]);
    // One that is open in a group that is closed is not listed.
    expect(rowOf(layerTreeOf(DOC, null, { expanded: new Set(["I"]) }), "b")).toBeUndefined();
  });

  it("says what is on top in it, listed or not, for what is dropped into it; the photo and the artboard too, nothing else", () => {
    const tops = (rows) => Object.fromEntries(rows.filter(({ top }) => top !== undefined).map(({ id, top }) => [id, top]));
    expect(tops(layerTreeOf(DOC, null))).toEqual({ artboard: "G", G: "c", photo: "P", H: "h2" });
    expect(tops(layerTreeOf(DOC, null, { expanded: ALL }))).toEqual({ artboard: "G", G: "c", I: "b", photo: "P", H: "h2" });
    expect(tops(layerTreeOf(photoDoc({ s1: { w: 3, h: 2 } }), null))).toEqual({ artboard: null, photo: null });
  });

  it("is called by its name, else a group, in the editor's words; what is in it says how deep it is behind the subject", () => {
    const rows = layerTreeOf(renameNode(DOC, "H", "Title"), null, { expanded: ALL });
    expect(rowOf(rows, "H")).toMatchObject({ label: "Title", auto: "Group", name: "Title" });
    const words = (strings) => (key, options) => key.split(".").reduce((now, part) => now?.[part], strings) ?? options?.defaultValue ?? key;
    expect([en, zh].map((strings) => rowOf(layerTreeOf(DOC, null, { t: words(strings) }), "G").label)).toEqual(["Group", "编组"]);
    expect([rowOf(rows, "h1").marks.z, rowOf(rows, "h2").marks.z, rowOf(rows, "H").marks.z]).toEqual([0.4, null, null]);
  });
});

describe("a group hidden or locked", () => {
  it("keeps what is in it as it is of its own; what is locked with it says with which, the nearest", () => {
    const doc = setLocked(setLocked(setShown(DOC, ["G"], false), ["G"], true), ["a"], true);
    const of = (rows, key) => Object.fromEntries(rows.map((row) => [row.id, row[key]]));
    const rows = layerTreeOf(doc, null, { expanded: ALL });
    expect(of(rows, "visible")).toMatchObject({ G: false, a: true, I: true, b: true });
    expect(of(rows, "locked")).toMatchObject({ G: true, a: true, I: false, b: false });
    expect(of(rows, "lockedBy")).toMatchObject({ G: null, a: "G", I: "G", b: "G", c: "G", T: null, h1: null });
    const both = of(layerTreeOf(setLocked(doc, ["I"], true), null, { expanded: ALL }), "lockedBy");
    expect([both.I, both.b, both.p, both.c]).toEqual(["G", "I", "I", "G"]);
  });

  it("locked, locks all that is in it", () => {
    expect(lockedIds(DOC, null)).toEqual(new Set());
    expect(lockedIds(setLocked(DOC, ["I"], true), null)).toEqual(new Set(["I", "p", "b"]));
    expect(lockedIds(setLocked(DOC, ["G", "h1"], true), null)).toEqual(new Set(["G", "a", "I", "p", "b", "c", "h1"]));
  });
});
