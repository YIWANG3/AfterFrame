// Which rows of the layers panel are open: what is selected opens what it is in, once.

import { describe, expect, it, vi } from "vitest";
import { createGroup, createTextLayer, deepFreeze } from "../../../../shared/editDocument.mjs";
import { hookHost } from "../../../testing/hookHost";
import { boardOf, setBoardChildren } from "../doc/commands";
import { applyTemplate } from "../doc/frameCommands";
import { photoDoc } from "../doc/photoDoc";
import { builtin } from "../doc/testing/boardEdit";
import { resolveArtboard } from "../doc/layout";
import { EXIF, envOf } from "../doc/testing/todaysFrame";
import { useLayerTree } from "./useLayerTree";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));

const at = { place: { h: { edge: "left", d: 0.1 }, v: { edge: "top", d: 0.1 }, of: "parent" } };
const text = (id, where = at) => createTextLayer({ id, text: id, fontSize: 0.1, ...where });
const group = (id, ...children) => createGroup({ id, children });

// On the photo H [h]; over it the template, `others`.
function docOf(...others) {
  const photo = photoDoc({ s1: { w: 3, h: 2 }, photo: { children: [group("H", text("h", { anchor: { u: 0.5, v: 0.5 }, occlusion: null }))] } });
  const framed = applyTemplate(photo, builtin("bar-id"), { exif: {} });
  return deepFreeze(setBoardChildren(framed, [...boardOf(framed).children, ...others]));
}
const [a, b, c] = ["a", "b", "c"].map((id) => text(id));
const LOOSE = docOf(a, b, c);
const GROUPED = docOf(group("G", a, group("I", b)), c);
const LAYOUT = resolveArtboard(LOOSE, { ...envOf(EXIF["Canon R5"]), version: 1 });

// The hook in a panel: as React has it, drawn again once what it set in its drawing is set.
function tree(doc, selected = []) {
  const host = hookHost((props) => useLayerTree(props), { doc, layout: LAYOUT, selectedIds: new Set(selected), t: (key) => key });
  const draw = (patch) => {
    host.render(patch);
    return host.render();
  };
  draw();
  return {
    draw,
    select: (...ids) => draw({ selectedIds: new Set(ids) }),
    do: (name, id) => {
      host.tree[name](id);
      draw();
    },
    get open() { return host.tree.rows.filter(({ kind, expanded }) => expanded && ["group", "instance"].includes(kind)).map(({ id }) => id); },
    get ids() { return host.tree.rows.map(({ id }) => id); },
  };
}

describe("what is open in the tree", () => {
  it("is nothing at first, but what the selection is in", () => {
    expect(tree(GROUPED).open).toEqual([]);
    expect(tree(GROUPED, ["b"]).open).toEqual(["G", "I"]);
  });

  it("is each group around what comes to be selected, on the photo too, and its instance around an element; not the group selected", () => {
    const panel = tree(GROUPED);
    panel.select("I");
    expect(panel.open).toEqual(["G"]);
    panel.select("b", "h");
    expect(panel.open).toEqual(["G", "I", "H"]);
    expect(panel.ids).toEqual(expect.arrayContaining(["b", "h"]));
    const other = tree(GROUPED);
    other.select("G", "H", "c");
    expect(other.open).toEqual([]);
    other.select("frame/model");
    expect(other.open).toEqual(["frame"]);
  });

  it("stays as it is closed with that still selected, whatever else changes, till something in it is selected anew", () => {
    const panel = tree(GROUPED);
    panel.select("a");
    panel.do("toggle", "G");
    expect(panel.open).toEqual([]);
    panel.draw({ doc: deepFreeze({ ...GROUPED }) });
    expect(panel.open).toEqual([]);
    panel.select("a");
    expect(panel.open).toEqual(["G"]);
  });

  it("is not a group just made and selected, but one that what is selected is in all at once: an undo of an Ungroup, a row dropped into it", () => {
    const made = tree(LOOSE, ["a", "b"]);
    made.draw({ doc: GROUPED, selectedIds: new Set(["G"]) });
    expect(made.open).toEqual([]);
    const undone = tree(LOOSE, ["a"]);
    undone.draw({ doc: GROUPED });
    expect(undone.open).toEqual(["G"]);
    undone.do("close", "G");
    undone.draw({ doc: LOOSE });
    undone.draw({ doc: GROUPED });
    expect(undone.open).toEqual(["G"]);
  });

  it("is only what the selection has come to be in: another it was in, closed since, stays closed", () => {
    const panel = tree(docOf(group("G", a), c), ["a", "c"]);
    expect(panel.open).toEqual(["G"]);
    panel.do("close", "G");
    panel.draw({ doc: docOf(group("G", a), group("K", c)) });
    expect(panel.open).toEqual(["K"]);
  });

  it("opens and closes by its row's arrow and its keys, and has no rows without a document", () => {
    const panel = tree(GROUPED);
    panel.do("open", "G");
    panel.do("toggle", "H");
    panel.do("toggle", "I");
    expect(panel.open).toEqual(["G", "I", "H"]);
    panel.do("close", "G");
    expect(panel.open).toEqual(["H"]);
    expect(tree(null, ["a"]).ids).toEqual([]);
  });
});
