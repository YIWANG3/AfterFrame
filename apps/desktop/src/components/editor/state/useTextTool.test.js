// Where the Text tool puts a new and a pasted layer: in the output on screen,
// whatever part of the photo that is.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { hookHost } from "../../../testing/hookHost";
import { layersFromDisplay, layersToDisplay } from "../imageMath";
import { useTextTool } from "./useTextTool";
import { createStickerLayer } from "../textState";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));

const PREVIEW = { width: 1200, height: 800 };
const LEFT_HALF = { x: 0, y: 0, width: 0.5, height: 1 };
const RIGHT_HALF = { x: 0.5, y: 0, width: 0.5, height: 1 };

let layers;
let host;
let basis;
const layersRef = { current: [] };
// The output the editor shows from now on.
function show(crop, pad = null) {
  basis.current = {
    toDisplay: (stored) => layersToDisplay(stored, PREVIEW, crop, pad),
    fromDisplay: (shown) => layersFromDisplay(shown, PREVIEW, crop, pad),
  };
}
const commit = (change) => {
  layers = change(layers);
  layersRef.current = layers;
  host.render({ layers });
};
const shown = (layer) => basis.current.toDisplay([layer])[0];
// The history's clipboard, of a photo nothing is done to.
let copied;
const copyLayers = (ids) => {
  const chosen = layers.filter(({ id }) => ids.has(id));
  if (chosen.length) copied = chosen;
};
const getCopiedLayers = () => copied;

beforeEach(() => {
  layers = [];
  copied = [];
  layersRef.current = layers;
  basis = { current: null };
  show(null);
  host = hookHost(useTextTool, { layers, layersRef, commit, copyLayers, getCopiedLayers, displayBasisRef: basis });
});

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

  it("with margins is in the output's middle", () => {
    const pad = { top: 0, right: 0, bottom: 0.5, left: 0 };
    show(RIGHT_HALF, pad);
    const layer = add();
    expect(shown(layer)).toMatchObject({ x: expect.closeTo(0.5, 9), y: expect.closeTo(0.5, 9) });
    expect(layer.x).toBeCloseTo(0.75, 9);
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

  it("is one of a text: of a sticker that is selected too there is no copy", () => {
    const text = add();
    const sticker = createStickerLayer({ stickerPath: "/l/cat.png", naturalWidth: 9, naturalHeight: 6 }, { id: "s" });
    commit((now) => [...now, sticker]);
    host.tree.selectLayers([text.id, "s"]);
    host.render();
    host.tree.copySelection();
    paste();
    expect(layers.map(({ type }) => type)).toEqual(["text", "sticker", "text"]);
  });

  // What was copied can be on another place of the photo by now (editHistory.js).
  it("is beside where the copied one is by the time it is pasted", () => {
    copy(add());
    copied = [{ ...copied[0], x: 0.2, y: 0.7, fontSize: 180 }];
    expect(paste()).toMatchObject({ x: expect.closeTo(0.22, 9), y: expect.closeTo(0.72, 9), fontSize: 180 });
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
  tool.deleteSelection(); // the first
  tool.moveLayer(b.id, 1);
  tool.addTextLayer("d");
  expect(texts()).toEqual(["c", "b", "a", "d"]);
  tool.deleteLayer(b.id);
  expect(texts()).toEqual(["c", "a", "d"]);
});
