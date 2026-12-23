import { describe, expect, it } from "vitest";
import { createGroup, createShapeLayer, createTextLayer, deepFreeze, validateDoc } from "../../../../shared/editDocument.mjs";
import { boardOf, setBoardChildren, setNodeFields } from "../doc/commands";
import { applyTemplate, frameOf, patchOverride } from "../doc/frameCommands";
import { photoDoc } from "../doc/photoDoc";
import { builtin } from "../doc/testing/boardEdit";
import { hoveredOf, movedOf, stageSelectionOf } from "./stageSelection";

const at = { place: { h: { edge: "left", d: 0.1 }, v: { edge: "top", d: 0.1 }, of: "parent" } };
const on = { anchor: { u: 0.5, v: 0.5 }, occlusion: null };
const text = (id, where) => createTextLayer({ id, text: id, fontSize: 0.1, ...where });
const group = (id, ...children) => createGroup({ id, children });

// On the photo P and H [h]; on the artboard a template, G [a, b, I [c]], T and a wash W.
const DOC = (() => {
  const photo = photoDoc({ s1: { w: 3, h: 2 }, photo: { children: [text("P", on), group("H", text("h", on))] } });
  const framed = applyTemplate(photo, builtin("bar-id"), { exif: {} });
  return deepFreeze(setBoardChildren(framed, [
    ...boardOf(framed).children,
    group("G", text("a", at), text("b", at), group("I", text("c", at))), text("T", at),
    createShapeLayer({ id: "W", fill: { kind: "solid", color: "#000000", opacity: 50 }, of: "parent" }),
  ]));
})();
const ELEMENT = "frame/model";
const PHOTO = boardOf(DOC).driver;
const BOARD = boardOf(DOC).id;
const LEAVES = ["P", "h", ELEMENT, "a", "b", "c", "T"];
const onStage = (...hidden) => new Set(LEAVES.filter((id) => !hidden.includes(id)));
const S = (...ids) => new Set(ids);

it("the document is a sound one", () => {
  expect(validateDoc(DOC)).toEqual([]);
});

describe("what a drag, a handle and the arrow keys move", () => {
  const moved = (ids, doc = DOC, shown = onStage()) => movedOf(doc, ids, shown);

  it("is each thing once, a group with all that is in it, in the order they are drawn", () => {
    expect(moved(["T"])).toEqual({ ids: ["T"], leaves: ["T"], isOne: true });
    expect(moved(["T", "P"])).toEqual({ ids: ["P", "T"], leaves: ["P", "T"], isOne: false });
    expect(moved(["T", "c", "G"])).toEqual({ ids: ["G", "T"], leaves: ["a", "b", "c", "T"], isOne: false });
    expect(moved(["H"])).toEqual({ ids: ["H"], leaves: ["h"], isOne: false });
    expect(moved([])).toEqual({ ids: [], leaves: [], isOne: false });
  });

  it("is not the photo, the artboard, a template or a wash, but for a template's elements", () => {
    expect(moved([PHOTO, BOARD, frameOf(DOC).id, "W"])).toEqual({ ids: [], leaves: [], isOne: false });
    expect(moved([frameOf(DOC).id, "T"])).toEqual({ ids: ["T"], leaves: ["T"], isOne: true });
    expect(moved([ELEMENT, frameOf(DOC).id])).toEqual({ ids: [ELEMENT], leaves: [ELEMENT], isOne: true });
  });

  it("is not what is locked or hidden, by itself or by its group; in a group that goes, that goes along", () => {
    const locked = setNodeFields(DOC, "a", { locked: true });
    expect(moved(["a", "T"], locked).ids).toEqual(["T"]);
    expect(moved(["G"], locked)).toEqual({ ids: ["G"], leaves: ["a", "b", "c"], isOne: false });
    const lockedGroup = setNodeFields(DOC, "G", { locked: true });
    expect(moved(["c", "G"], lockedGroup).ids).toEqual([]);
    expect(moved(["c"], lockedGroup).ids).toEqual([]);
    expect(moved([ELEMENT], patchOverride(DOC, "model", { locked: true })).ids).toEqual([]);

    const hidden = setNodeFields(DOC, "a", { visible: false });
    expect(moved(["a", "T"], hidden, onStage("a")).ids).toEqual(["T"]);
    expect(moved(["G"], hidden, onStage("a"))).toEqual({ ids: ["G"], leaves: ["b", "c"], isOne: false });
    const hiddenGroup = setNodeFields(DOC, "G", { visible: false });
    expect(moved(["G", "T"], hiddenGroup, onStage("a", "b", "c")).ids).toEqual(["T"]);
  });
});

describe("how the stage shows what is selected", () => {
  const shown = (selected, doc = DOC) => {
    const { moved, hasHandles, outlined } = stageSelectionOf(doc, selected, onStage());
    return [moved.isOne, hasHandles, outlined];
  };

  it("one layer has its own handles, several or a group one box; each of several is outlined", () => {
    expect(shown(S("T"))).toEqual([true, true, []]);
    expect(shown(S("G"))).toEqual([false, true, []]);
    expect(shown(S("T", "P"))).toEqual([false, true, ["P", "T"]]);
    expect(shown(S("T", "G"))).toEqual([false, true, ["a", "b", "c", "T"]]);
    expect(shown(S())).toEqual([false, false, []]);
  });

  it("with what stays where it is, the one that can go has its own; what is locked is outlined", () => {
    const locked = setNodeFields(DOC, "a", { locked: true });
    expect(shown(S("T", "a"), locked)).toEqual([true, true, ["a"]]);
    expect(shown(S("a"), locked)).toEqual([false, false, []]);
    expect(shown(S("T", frameOf(DOC).id))).toEqual([true, true, []]);
  });

  it("with the photo or the artboard nothing has handles", () => {
    expect(shown(S(PHOTO, "T", "P"))).toEqual([false, false, ["P", "T"]]);
    expect(shown(S(BOARD, "T"))).toEqual([true, false, ["T"]]);
  });
});

describe("what is outlined for the pointer", () => {
  const onRow = (id, ...selected) => hoveredOf(DOC, S(...selected), { id, onStage: false }, onStage());
  const over = (id, ...selected) => hoveredOf(DOC, S(...selected), { id, onStage: true }, onStage());

  it("on the stage is what a press there would choose, on a row what the row is", () => {
    expect([over("c"), over("c", "a"), over("c", "c"), over("T")]).toEqual([["a", "b", "c"], ["c"], [], ["T"]]);
    expect([onRow("c"), onRow("I"), onRow("G"), onRow("T")]).toEqual([["c"], ["c"], ["a", "b", "c"], ["T"]]);
    expect([onRow("G", "G"), onRow("c", "G"), over("a", "G")]).toEqual([[], ["c"], []]);
  });

  it("is nothing for what has no box, what is not there any more, and no pointer", () => {
    expect([onRow(PHOTO), onRow(frameOf(DOC).id), onRow("gone"), over("gone"), hoveredOf(DOC, S(), null, onStage())]).toEqual([[], [], [], [], []]);
  });
});
