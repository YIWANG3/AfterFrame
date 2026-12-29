// Copy and paste of what is selected, on the edit's own history. Where a copy goes, what it
// takes along and the groups it is in are doc/clipboard.test.js's.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { createGroup } from "../../../../shared/editDocument.mjs";
import { hookHost } from "../../../testing/hookHost";
import { boardOf, photoOf, setNodeFields } from "../doc/commands";
import { newShape } from "../doc/newNodes";
import { gathered, placeIn } from "../doc/nodeTree";
import { margins, opened, put } from "../doc/testing/edit";
import { stubbedDocument } from "../doc/testing/todaysFrame";
import { WASH_LOOK } from "../textState";
import { useLayerSelection } from "./useLayerSelection";
import { useTextTool } from "./useTextTool";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));
vi.stubGlobal("document", stubbedDocument());

const MIDDLE = { u: 0.5, v: 0.5 };
const words = (id, place) => ({ id, type: "text", text: id, fontSize: 120, ...place });

let h;
let host;
beforeEach(() => {
  h = opened();
  host = hookHost(useTool, { copyNodes: h.copyNodes, paste: h.paste });
});

// The tool with the selection the editor gives it.
function useTool(props) {
  const selection = useLayerSelection({});
  return { ...selection, ...useTextTool({ ...props, ...selection }) };
}
const onPhoto = () => photoOf(h.live.doc).children;
const nodeOf = (id) => placeIn(h.live.doc, id).node;
const selected = () => {
  host.render();
  return [...host.tree.selectedIds];
};
function copy(...ids) {
  host.tree.selectLayers(ids);
  host.render();
  host.tree.copySelection();
}
const paste = () => host.tree.pasteClipboard();

// What is selected is the layers panel's rows, of every kind (docs/edit-document.md 8.2).
it("what is selected is copied, of every kind, and what is pasted is of that kind and selected", () => {
  put(h, [
    words("t", { anchor: MIDDLE }),
    { id: "s", type: "image", src: "/l/cat.png", natural: { w: 9, h: 6 }, name: "cat", anchor: { u: 0.3, v: 0.4 }, scale: 0.2 },
    { ...WASH_LOOK, id: "w", type: "shape", shape: "wash", name: "Dusk", edge: "bottom", coverage: 0.4, color: "#123456", opacity: 70 },
    words("left", { anchor: MIDDLE }),
  ]);
  put(h, [{ ...newShape({ shape: "star" }, { id: "star", width: 300 }), anchor: MIDDLE }]);
  copy("t", "s", "w", "star");
  const { index } = h;
  paste();
  expect(h.index).toBe(index + 1);
  expect(onPhoto().map(({ type }) => type)).toEqual(["text", "image", "shape", "text", "shape", "text", "image", "shape", "shape"]);
  const [ofText, ofPicture, ofWash, ofStar] = onPhoto().slice(-4);
  expect(ofText).toMatchObject({ id: expect.stringMatching(/^text-\d+$/), anchor: { u: 0.52, v: 0.52 }, text: "t", fontSize: 120 });
  expect(ofPicture).toMatchObject({ id: expect.stringMatching(/^sticker-\d+$/), source: { kind: "file", path: "/l/cat.png" }, natural: { w: 9, h: 6 }, name: "cat", scale: 0.2 });
  expect(ofPicture.anchor).toEqual({ u: expect.closeTo(0.32, 9), v: expect.closeTo(0.42, 9) });
  expect(ofWash.id).toMatch(/^overlay-\d+$/);
  expect({ ...ofWash, id: "w" }).toEqual(nodeOf("w"));
  expect(ofStar).toMatchObject({ id: expect.stringMatching(/^shape-\d+$/), shape: "star" });
  expect(selected()).toEqual([ofText.id, ofPicture.id, ofWash.id, ofStar.id]);
});

it("it is pasted with nothing selected too, on the side it is a copy of", () => {
  margins(h, { bottom: 0.5 });
  put(h, [words("a", { anchor: MIDDLE }), words("b", { at: [0.4, 0.9], fontSize: 40 })]);
  copy("a", "b");
  host.tree.selectLayers([]);
  host.render();
  paste();
  const ids = [onPhoto(), boardOf(h.live.doc).children].map((nodes) => nodes.at(-1).id);
  expect(selected()).toEqual(ids);
  expect(ids.map((id) => nodeOf(id).text)).toEqual(["a", "b"]);
});

describe("a group with a layer beside it", () => {
  it("is in a group like it, which is selected with the layer, and in one of its own each time", () => {
    put(h, ["a", "b", "c"].map((id) => words(id, { anchor: MIDDLE })));
    h.command((doc) => gathered(doc, ["a"], createGroup({ id: "in" })));
    h.command((doc) => gathered(setNodeFields(doc, "b", { visible: false, locked: true }), ["in", "b"], createGroup({ id: "g", name: "Sky", opacity: 40, visible: false, locked: true })));
    copy("g", "c");
    paste();
    const [group, layer] = selected();
    expect(nodeOf(group)).toMatchObject({ id: expect.stringMatching(/^group-\d+$/), name: "Sky", opacity: 40, visible: true, locked: false });
    expect(nodeOf(layer)).toMatchObject({ type: "text", text: "c" });
    const [inner, b] = nodeOf(group).children;
    expect(inner).toMatchObject({ type: "group", id: expect.stringMatching(/^group-\d+$/), children: [expect.objectContaining({ text: "a", visible: true, locked: false })] });
    expect(b).toMatchObject({ text: "b", visible: false, locked: true });
    paste();
    const [next] = selected();
    expect(new Set(["g", "in", group, inner.id, next, nodeOf(next).children[0].id]).size).toBe(6);
  });
});

it("nothing is pasted where nothing was copied, and what is selected stays so", () => {
  put(h, [words("a", { anchor: MIDDLE })]);
  host.tree.selectLayers(["a"]);
  host.render();
  const { live, index } = h;
  paste();
  expect([h.live, h.index, selected()]).toEqual([live, index, ["a"]]);
  // Nor is what there is nothing of to copy taken for what was.
  copy("photo");
  paste();
  expect([h.live, h.index, selected()]).toEqual([live, index, ["photo"]]);
});

// Two edits can come before the editor has rendered the first of them.
it("it goes on from the document there is, rendered or not", () => {
  put(h, [words("a", { anchor: MIDDLE }), words("b", { anchor: MIDDLE })]);
  copy("a");
  const tool = host.tree; // of this render, all the way
  put(h, [words("c", { anchor: MIDDLE })]);
  tool.pasteClipboard();
  tool.pasteClipboard();
  expect(onPhoto().map(({ text }) => text)).toEqual(["a", "b", "c", "a", "a"]);
});
