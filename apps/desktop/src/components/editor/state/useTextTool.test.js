// Where a new and a pasted layer go: in the middle of what the crop keeps of the photo, and
// in the output on screen, whatever part of the photo that is.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { hookHost } from "../../../testing/hookHost";
import { shownView } from "../doc/testing/shownView";
import { createDefaultLayer, createOverlayLayer, createStickerLayer, PRESETS } from "../textState";
import { useLayerSelection } from "./useLayerSelection";
import { useTextTool } from "./useTextTool";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));

const PHOTO = { w: 1200, h: 800 };
const LEFT_HALF = { x: 0, y: 0, width: 0.5, height: 1 };
const RIGHT_HALF = { x: 0.5, y: 0, width: 0.5, height: 1 };
const WHOLE = { cx: 0.5, cy: 0.5, w: 1, h: 1 };

let layers;
let host;
let basis;
const layersRef = { current: [] };
// The output the editor shows from now on.
function show(crop, pad = null) {
  basis.current = shownView({ s1: PHOTO, crop, pad });
}
// Likewise, of the editor's own crop, as it gives it.
function showCrop(crop, { pad = null, freeAngle = 0 } = {}) {
  basis.current = shownView({ s1: PHOTO, crop, pad, freeAngle });
}
let options; // what the last write said besides the layers (commitLayers' onBoard, regroup)
const commit = (change, given) => {
  layers = change(layers);
  layersRef.current = layers;
  options = given;
  host.render();
};
const shown = (layer) => basis.current.toDisplay([layer])[0];
// The history's clipboard, of a photo nothing is done to (editHistory.copyNodes: the ids of
// the layers panel's rows).
let copied;
const copyNodes = (ids) => {
  const chosen = layers.filter(({ id }) => ids.includes(id));
  if (chosen.length) copied = chosen;
};
const getCopiedLayers = () => copied;
// Of which of it was on the artboard, and in groups: none, unless a test says so.
const getCopiedOnBoard = () => new Set();
const getCopiedTrees = () => copied.map((_, leaf) => ({ leaf, visible: true, locked: false }));

beforeEach(() => {
  layers = [];
  copied = [];
  options = undefined;
  layersRef.current = layers;
  basis = { current: null };
  show(null);
  host = hookHost(useTool, { layersRef, commit, copyNodes, getCopiedLayers, getCopiedOnBoard, getCopiedTrees, displayBasisRef: basis });
});

// The tool with the selection the editor gives it.
function useTool(props) {
  const selection = useLayerSelection({});
  return { ...selection, ...useTextTool({ ...props, ...selection }) };
}

function add(text = "Hello") {
  const { id, count } = host.tree.addTextLayer(text);
  expect(count).toBe(layers.length);
  return layers.find((l) => l.id === id);
}
// Copies the layer, with the output as it is shown then.
function copy(layer) {
  host.tree.selectLayers([layer.id]);
  host.render();
  host.tree.copySelection();
}
function paste() {
  host.render();
  host.tree.pasteClipboard();
  return layers.at(-1);
}
// Texts shown at these places, copied together.
function copyAll(places) {
  const added = places.map(() => add());
  const at = new Map(added.map((l, i) => [l.id, basis.current.fromDisplay([{ ...shown(l), ...places[i] }])[0]]));
  commit((now) => now.map((l) => at.get(l.id) || l));
  host.tree.selectLayers([...at.keys()]);
  host.render();
  host.tree.copySelection();
}
function pasteAll(count) {
  paste();
  return basis.current.toDisplay(layers.slice(-count)).map(({ x, y }) => ({ x, y }));
}
const closeTo = (places) => places.map(({ x, y }) => ({ x: expect.closeTo(x, 9), y: expect.closeTo(y, 9) }));

describe("a new text", () => {
  it("on the whole photo is in its middle, to the bit", () => {
    expect(add()).toMatchObject({ x: 0.5, y: 0.5, fontSize: 120, shadowBlur: 8, glowBlur: 24 });
  });

  it("in a crop is in the crop's middle, as large against it as on a whole photo", () => {
    show(LEFT_HALF);
    const layer = add();
    expect([layer.x, layer.y]).toEqual([expect.closeTo(0.25, 9), expect.closeTo(0.5, 9)]);
    expect(layer.fontSize).toBeCloseTo(60, 9);
    expect(shown(layer)).toMatchObject({ x: expect.closeTo(0.5, 9), y: expect.closeTo(0.5, 9), fontSize: expect.closeTo(120, 9) });
  });

  // Not in the output's: that of a 600 × 1100 one here, the photo its upper 800.
  it("with margins is in the middle of what the crop keeps", () => {
    show(RIGHT_HALF, { top: 0, right: 0, bottom: 0.5, left: 0 });
    const layer = add();
    expect([layer.x, layer.y]).toEqual([0.75, 0.5]);
    expect(layer.fontSize).toBeCloseTo(60, 9);
    expect(shown(layer)).toMatchObject({ x: expect.closeTo(0.5, 9), y: expect.closeTo(400 / 1100, 9), fontSize: expect.closeTo(120, 9) });
  });

  it("with margins on the whole photo is in its middle, to the bit, as large on the output as without", () => {
    showCrop(WHOLE, { pad: { top: 0.1, right: 0.05, bottom: 0.3, left: 0.6 } });
    const layer = add();
    expect([layer.x, layer.y]).toEqual([0.5, 0.5]);
    expect(shown(layer).fontSize).toBeCloseTo(120, 9);
  });

  it("with the same margins on both sides is in the output's middle too", () => {
    showCrop({ cx: 0.4, cy: 0.62, w: 0.5, h: 0.3 }, { pad: { top: 0.2, right: 0.1, bottom: 0.2, left: 0.1 } });
    expect(shown(add())).toMatchObject({ x: expect.closeTo(0.5, 9), y: expect.closeTo(0.5, 9) });
  });

  // The upright box of a straightened crop can reach past the photo.
  it("in a straightened crop is in its middle", () => {
    const crop = { cx: 0.5, cy: 0.45, w: 1.12, h: 0.28 };
    for (const pad of [null, { top: 0.2, right: 0, bottom: 0.5, left: 0.1 }]) {
      showCrop(crop, { pad, freeAngle: 12 });
      const layer = add();
      expect([layer.x, layer.y]).toEqual([0.5, 0.45]);
      const [width, height] = [1.12 * 1200, 0.28 * 800];
      const { top = 0, right = 0, bottom = 0, left = 0 } = pad ?? {};
      expect(shown(layer)).toMatchObject({
        x: expect.closeTo((left * height + width / 2) / (width + (left + right) * height), 9),
        y: expect.closeTo((top + 0.5) / (1 + top + bottom), 9),
      });
    }
  });

  // What the insert bar adds: a text of the look last used, which can be a preset's, and a sticker.
  it("of a look is there too, as a sticker is, and is the selected one", () => {
    show(RIGHT_HALF, { top: 0, right: 0, bottom: 0.5, left: 0 });
    const preset = PRESETS.find(({ style }) => style.rotation);
    const sticker = createStickerLayer({ stickerPath: "/leaf.png", naturalWidth: 300, naturalHeight: 200 });
    for (const styled of [createDefaultLayer({ fontSize: 90, italic: true }), createDefaultLayer({ ...preset.style, preset: preset.name }), sticker]) {
      host.tree.addLayer(styled);
      const layer = layers.at(-1);
      expect(layer).toEqual({ ...basis.current.fromDisplay([styled])[0], x: 0.75, y: 0.5 });
      const size = styled === sticker ? "scale" : "fontSize";
      expect(shown(layer)[size]).toBeCloseTo(styled[size], 9);
      host.render();
      expect([...host.tree.selectedIds]).toEqual([styled.id]);
    }
  });
});

describe("a pasted text", () => {
  it("is a little off the one it is a copy of, by the output on screen", () => {
    const layer = add();
    copy(layer);
    expect(paste()).toMatchObject({ x: 0.52, y: 0.52, text: "Hello", fontSize: 120 });

    show(LEFT_HALF);
    const inCrop = add("In the crop");
    copy(inCrop);
    const pasted = paste();
    expect(pasted.id).not.toBe(inCrop.id);
    expect(shown(pasted)).toMatchObject({ x: expect.closeTo(0.52, 9), y: expect.closeTo(0.52, 9) });
    // Its size is the copied one's, to the bit.
    expect(pasted.fontSize).toBe(inCrop.fontSize);
  });

  it("that would land off the output is in its middle instead", () => {
    show(LEFT_HALF);
    const left = add(); // at 0.25 of the photo
    copy(left);
    show(RIGHT_HALF);
    const pasted = paste();
    expect([pasted.x, pasted.y]).toEqual([expect.closeTo(0.75, 9), expect.closeTo(0.5, 9)]);
    expect(shown(pasted)).toMatchObject({ x: expect.closeTo(0.5, 9), y: expect.closeTo(0.5, 9) });
  });

  it("on a margin stays there: that is the output too", () => {
    show(null, { top: 0, right: 0, bottom: 0.5, left: 0 });
    const bar = { ...add(), y: 1.2 }; // in the margin below the photo
    commit(() => [bar]);
    copy(bar);
    const pasted = paste();
    expect(pasted.y).toBeGreaterThan(1.2);
    expect(shown(pasted).y).toBeCloseTo(shown(bar).y + 0.02, 9);
  });

  it("several keep their layout: beside the copied ones, or all of them in the middle", () => {
    show(LEFT_HALF);
    copyAll([{ x: 0.3, y: 0.5 }, { x: 0.8, y: 0.2 }]);
    expect(pasteAll(2)).toEqual(closeTo([{ x: 0.32, y: 0.52 }, { x: 0.82, y: 0.22 }]));
    expect(layers).toHaveLength(4);

    // Off the right half, both: the middle of the two goes to its middle.
    show(RIGHT_HALF);
    expect(pasteAll(2)).toEqual(closeTo([{ x: 0.25, y: 0.65 }, { x: 0.75, y: 0.35 }]));
  });

  it("several, one of them at the edge of the output: none is left on another", () => {
    copyAll([{ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.985 }, { x: 0.3, y: 0.7 }]);
    expect(pasteAll(3)).toEqual(closeTo([{ x: 0.6, y: 0.2575 }, { x: 0.6, y: 0.7425 }, { x: 0.4, y: 0.4575 }]));
  });

  it("pastes nothing when nothing was copied", () => {
    host.tree.pasteClipboard();
    expect(layers).toEqual([]);
  });

  // What is selected is the layers panel's rows, of every kind (docs/edit-document.md 8.2).
  it("is of the kind of what was copied: a sticker is a sticker, a wash a wash", () => {
    const text = add();
    const sticker = createStickerLayer({ stickerPath: "/l/cat.png", naturalWidth: 9, naturalHeight: 6, sourceLabel: "cat" }, { id: "s", x: 0.3, y: 0.4, scale: 0.2 });
    const wash = createOverlayLayer({ id: "w", edge: "bottom", coverage: 0.4, color: "#123456", opacity: 70 });
    commit((now) => [...now, sticker, wash]);
    host.tree.selectLayers([text.id, "s", "w"]);
    host.render();
    host.tree.copySelection();
    paste();
    expect(layers.map(({ type }) => type)).toEqual(["text", "sticker", "overlay", "text", "sticker", "overlay"]);
    const [ofText, ofSticker, ofWash] = layers.slice(-3);
    expect(ofText).toMatchObject({ x: 0.52, y: 0.52, text: "Hello" });
    expect(ofSticker.id).toMatch(/^sticker-/);
    expect(ofSticker).toMatchObject({ stickerPath: "/l/cat.png", naturalWidth: 9, naturalHeight: 6, sourceLabel: "cat", scale: 0.2 });
    expect([ofSticker.x, ofSticker.y]).toEqual([expect.closeTo(0.32, 9), expect.closeTo(0.42, 9)]);
    expect(["text", "fontSize", "fontFamily"].filter((field) => field in ofSticker)).toEqual([]);
    // A wash has no place: it is where the one copied is, over the photo from its edge.
    expect(ofWash.id).toMatch(/^overlay-/);
    expect({ ...ofWash, id: "w" }).toEqual(wash);
    host.render();
    expect(host.tree.selectedIds).toEqual(new Set([ofText.id, ofSticker.id, ofWash.id]));
  });

  it("of a wash alone is one more of it", () => {
    commit(() => [createOverlayLayer({ id: "w", edge: "top", coverage: 0.3 })]);
    host.tree.selectLayers(["w"]);
    host.render();
    host.tree.copySelection();
    expect(paste()).toEqual({ ...layers[0], id: expect.stringMatching(/^overlay-/) });
    expect(layers).toHaveLength(2);
  });

  it("is pasted with nothing selected too, where what was copied was", () => {
    copy(add());
    host.tree.selectLayers([]);
    const pasted = paste();
    expect(pasted).toMatchObject({ x: 0.52, y: 0.52 });
    expect(options).toEqual({ onBoard: [], regroup: [] });
    host.render();
    expect(host.tree.selectedIds).toEqual(new Set([pasted.id]));
  });

  // What was copied can be on another place of the photo by now (editHistory.js).
  it("is beside where the copied one is by the time it is pasted", () => {
    copy(add());
    copied = [{ ...copied[0], x: 0.2, y: 0.7, fontSize: 180 }];
    expect(paste()).toMatchObject({ x: expect.closeTo(0.22, 9), y: expect.closeTo(0.72, 9), fontSize: 180 });
  });
});

// A copy goes where what it is a copy of was (editHistory.copiedOnBoard).
describe("a paste", () => {
  it("is put on the artboard of what was there, and on the photo of what was on it", () => {
    const [a, b] = [add("a"), add("b")];
    host.tree.selectLayers([a.id, b.id]);
    host.render({ getCopiedOnBoard: () => new Set([b.id]) });
    host.tree.copySelection();
    host.tree.pasteClipboard();
    const [ofA, ofB] = layers.slice(-2);
    expect([ofA.text, ofB.text]).toEqual(["a", "b"]);
    expect(options).toEqual({ onBoard: [ofB.id], regroup: [] });
    host.tree.pasteClipboard();
    expect(options.onBoard).toEqual([layers.at(-1).id]);
  });

  it("of a template's line is a text of the user's own, with what it says bound", () => {
    copied = [createDefaultLayer({ id: "frame/model", text: "Canon EOS R5", tokenSource: { content: "{camera_model}" } })];
    host.render({ getCopiedOnBoard: () => new Set(["frame/model"]) });
    const pasted = paste();
    expect(pasted.id).not.toMatch(/^frame\//);
    expect(pasted.tokenSource).toEqual({ content: "{camera_model}" });
    expect(options).toEqual({ onBoard: [pasted.id], regroup: [] });
  });

  it("of a group with a layer beside it is in a group like it, which is selected with the layer", () => {
    copyAll([{ x: 0.3, y: 0.5 }, { x: 0.5, y: 0.5 }, { x: 0.6, y: 0.2 }]);
    const group = { name: "Sky", opacity: 40, visible: false, locked: true };
    const [a, b, c] = [0, 1, 2].map((leaf) => ({ leaf, visible: leaf !== 1, locked: leaf === 1 }));
    host.render({ getCopiedTrees: () => [{ group, children: [b, { group, children: [a] }] }, c] });
    expect(pasteAll(3)).toEqual(closeTo([{ x: 0.32, y: 0.52 }, { x: 0.52, y: 0.52 }, { x: 0.62, y: 0.22 }]));
    const [ofA, ofB, ofC] = layers.slice(-3).map(({ id }) => id);
    const [inner, outer] = options.regroup;
    expect(inner).toEqual({ id: expect.stringMatching(/^group-\d+$/), ids: [ofA], group, leaves: { [ofA]: { visible: true, locked: false } } });
    expect(outer).toEqual({
      id: expect.stringMatching(/^group-\d+$/), ids: [ofB, inner.id], group: { ...group, visible: true, locked: false }, leaves: { [ofB]: { visible: false, locked: true } },
    });
    expect(inner.id).not.toBe(outer.id);
    host.render();
    expect(host.tree.selectedIds).toEqual(new Set([outer.id, ofC]));
    // Each paste has groups of its own.
    host.tree.pasteClipboard();
    expect([inner.id, outer.id]).not.toContain(options.regroup[1].id);
  });

  it("is on the photo where none of what was copied was on the artboard", () => {
    copy(add());
    paste();
    expect(options).toEqual({ onBoard: [], regroup: [] });
  });
});

// Two edits can come before the editor has rendered the first of them.
it("goes on from the layers there are, rendered or not", () => {
  const [a, b] = [add("a"), add("b")];
  copy(a);
  host.render({ commit: (change) => { layers = change(layers); layersRef.current = layers; } });
  const tool = host.tree; // of this render, all the way
  const texts = () => layers.map(({ text }) => text);
  tool.addTextLayer("c");
  tool.pasteClipboard();
  expect(texts()).toEqual(["a", "b", "c", "a"]);
  tool.moveLayer(b.id, 1);
  tool.addTextLayer("d");
  expect(texts()).toEqual(["a", "c", "b", "a", "d"]);
});
