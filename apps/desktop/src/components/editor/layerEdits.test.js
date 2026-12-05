import { describe, expect, it, vi } from "vitest";
import { createEditHistory } from "./doc/editHistory";
import { layersFromDisplay, layersToDisplay } from "./imageMath";
import { addLayers, moveLayers, orderLayers, patchLayers, removeLayers } from "./layerEdits";
import { BASE_STATE } from "./state/editorStateModel";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "./textState";

// 2000×1000, cropped to 1200×600, and margins around it: 1440 px wide, so a size is
// 2000 / 1440 times as large in the numbers the panels show.
const PREVIEW = { width: 2000, height: 1000 };
const CROP = { x: 0.2, y: 0.2, width: 0.6, height: 0.6 };
const PAD = { top: 0.1, right: 0.2, bottom: 0.1, left: 0.2 };
const K = 2000 / 1440;

// The numbers of a drag, which do not come through a conversion there and back.
const TEXT = {
  ...createDefaultLayer({ text: "Tokyo", x: 0.3712894736842105, y: 0.4831720430107527, fontSize: 69, strokeWidth: 3, shadowX: 2.7, shadowBlur: 7 }),
  id: "t",
};
const STICKER = { ...createStickerLayer({ stickerPath: "data:x" }, { x: 0.23, y: 0.61, scale: 0.37, shadowBlur: 13 }), id: "s" };
const WASH = createOverlayLayer({ id: "o", opacity: 40 });
const STORED = [TEXT, STICKER, WASH];
const idsOf = (layers) => layers.map(({ id }) => id);

const viewOf = (crop = CROP, pad = PAD) => ({
  toDisplay: vi.fn((layers) => layersToDisplay(layers, PREVIEW, crop, pad)),
  fromDisplay: vi.fn((layers) => layersFromDisplay(layers, PREVIEW, crop, pad)),
});
const view = viewOf();
const shown = view.toDisplay(STORED);
const [shownText, shownSticker] = shown;

describe("a patch", () => {
  it("changes the fields it has, of the layer it is for, and nothing else", () => {
    const next = patchLayers(STORED, { t: { x: 0.5, fontSize: 100 * K, text: "Kyoto" }, s: { scale: 0.2 * K } }, view);
    expect(next[0].x).toBeCloseTo((0.2 * 2000 - 0.2 * 600 + 0.5 * 1440) / 2000, 9);
    expect(next[0].fontSize).toBeCloseTo(100, 9);
    expect({ ...next[0], x: TEXT.x, fontSize: TEXT.fontSize }).toEqual({ ...TEXT, text: "Kyoto" });
    expect(next[1].scale).toBeCloseTo(0.2, 9);
    expect({ ...next[1], scale: STICKER.scale }).toEqual(STICKER);
    expect(next[2]).toBe(WASH);
    expect(Object.keys(next[0])).toEqual(Object.keys(TEXT));
  });

  it("of what is shown already, of a layer that is no more, of nothing: the same array", () => {
    const { x, fontSize, text, fillColor } = shownText;
    for (const patches of [
      {}, { t: {} }, { t: { x, fontSize, text, fillColor } }, { t: shownText, s: shownSticker }, { t: { never: undefined } },
      { gone: { x: 0.1 } }, { gone: () => ({ x: 0.1 }) }, { t: () => null },
    ]) expect(patchLayers(STORED, patches, view, STORED)).toBe(STORED);
  });

  it("does nothing for a layer that is no more, and what it has for the others", () => {
    const next = patchLayers(STORED, { gone: { x: 0.1 }, o: { opacity: 70 } }, view);
    expect(next).toEqual([TEXT, STICKER, { ...WASH, opacity: 70 }]);
    expect(next[0]).toBe(TEXT);
  });

  it("takes off what it has as undefined, and adds what the layer never had", () => {
    const [next] = patchLayers(STORED, { t: { tracking: undefined, preset: "Noir" } }, view);
    const { tracking: _t, ...rest } = TEXT;
    expect(next).toStrictEqual({ ...rest, preset: "Noir" });
  });

  // It is shown one, the default at the basis' size.
  it("writes no size the layer never had, unless that is what it changes", () => {
    const { glowBlur: _g, ...bare } = TEXT;
    expect(view.toDisplay([bare])[0].glowBlur).toBeCloseTo(24 * K, 9);
    expect(patchLayers([bare], { t: { text: "Kyoto" } }, view)).toStrictEqual([{ ...bare, text: "Kyoto" }]);
    expect(patchLayers([bare], { t: { glowBlur: 10 * K } }, view)[0].glowBlur).toBeCloseTo(10, 9);
  });

  it("is taken as it is in the basis the layers are stored in", () => {
    expect(patchLayers(STORED, { t: { x: 0.5 } }, viewOf(null, null))[0]).toStrictEqual({ ...TEXT, x: 0.5 });
  });

  it("that is a function gets the layer as it is stored by then", () => {
    const now = [{ ...TEXT, text: "Nara" }, STICKER, WASH];
    const patch = vi.fn(({ text }) => ({ text: `${text}!` }));
    expect(patchLayers(now, { t: patch }, view)[0]).toEqual({ ...TEXT, text: "Nara!" });
    expect(patch.mock.calls).toEqual([[now[0]]]);
  });

  // However many layers there are: this is every move of a drag.
  it("converts the layers it is for, each once there and back, and the head's", () => {
    const many = [...STORED, ...Array.from({ length: 50 }, (_, i) => ({ ...TEXT, id: `t${i}` }))];
    const of = viewOf();
    patchLayers(many, { t7: { x: 0.5 }, t9: { x: 0.6 } }, of, many);
    const calls = [...of.toDisplay.mock.calls, ...of.fromDisplay.mock.calls];
    expect(calls.length).toBeLessThanOrEqual(3);
    expect(calls.map(([layers]) => idsOf(layers))).toEqual(calls.map(() => ["t7", "t9"]));
  });
});

describe("a field that is back to what it was in the history's current step", () => {
  const moved = patchLayers(STORED, { t: { x: 0.61, fontSize: 200 }, s: { scale: 0.9 } }, view, STORED);
  const back = { t: { x: shownText.x, fontSize: shownText.fontSize }, s: { scale: shownSticker.scale } };

  it("is that step's own number, which the conversion alone is not", () => {
    expect(patchLayers(moved, back, view, STORED)).toStrictEqual(STORED);
    const [text, sticker] = patchLayers(moved, back, view);
    expect([text.x, text.fontSize, sticker.scale]).not.toEqual([TEXT.x, TEXT.fontSize, STICKER.scale]);
  });

  it("is the live one's where the step has no such layer", () => {
    expect(patchLayers(moved, { t: { x: 0.5 } }, view, [STICKER])[0].x).toBeCloseTo((0.2 * 2000 - 0.2 * 600 + 0.5 * 1440) / 2000, 9);
  });
});

describe("new layers", () => {
  it("come on top, as they are displayed", () => {
    const added = { ...shownText, id: "n" };
    const next = addLayers(STORED, [added], view);
    expect(idsOf(next)).toEqual(["t", "s", "o", "n"]);
    STORED.forEach((layer, i) => expect(next[i]).toBe(layer));
    expect(next[3]).toEqual(layersFromDisplay([added], PREVIEW, CROP, PAD)[0]);
    expect(next[3].x).toBeCloseTo(TEXT.x, 9);
  });

  it("or at a point as it is stored, to the bit, as large as they are displayed", () => {
    const added = { ...shownText, id: "n" };
    const at = { x: 0.1 + 0.2, y: 0.7 };
    const [, , , layer] = addLayers(STORED, [added], view, at);
    expect(layer).toEqual({ ...layersFromDisplay([added], PREVIEW, CROP, PAD)[0], ...at });
    expect(addLayers(STORED, [added], viewOf(null, null), at)[3]).toEqual({ ...added, ...at });
    expect(added).toEqual({ ...shownText, id: "n" });
  });
});

// The arrow keys' (EditorOverlay's nudge): by so much of what the layers are displayed in.
describe("a move", () => {
  it("is of the layers named, from where each is, as displayed; nothing else of them changes", () => {
    const next = moveLayers(STORED, ["t", "s", "gone"], { dx: 0.01, dy: -0.02 }, view);
    const [movedText, movedSticker] = view.toDisplay(next);
    expect(movedText.x).toBeCloseTo(shownText.x + 0.01, 12);
    expect(movedText.y).toBeCloseTo(shownText.y - 0.02, 12);
    expect(movedSticker.x).toBeCloseTo(shownSticker.x + 0.01, 12);
    expect({ ...next[0], x: TEXT.x, y: TEXT.y }).toEqual(TEXT);
    expect({ ...next[1], x: STICKER.x, y: STICKER.y }).toEqual(STICKER);
  });

  it("goes on from the last, written before a render or not", () => {
    const once = moveLayers(STORED, ["t"], { dx: 0.01, dy: 0 }, view);
    const twice = moveLayers(once, ["t"], { dx: 0.01, dy: 0 }, view);
    expect(view.toDisplay(twice)[0].x).toBeCloseTo(shownText.x + 0.02, 12);
  });

  it("of a wash, which has no place, or of none there is: the same array", () => {
    expect(moveLayers(STORED, ["o", "gone"], { dx: 0.01, dy: 0.01 }, view)).toBe(STORED);
  });
});

describe("removed layers", () => {
  it("leave the others as they were, and are nothing where they are no more", () => {
    expect(removeLayers(STORED, ["s", "gone"])).toEqual([TEXT, WASH]);
    expect(removeLayers(STORED, new Set(["t", "o"]))[0]).toBe(STICKER);
    expect(removeLayers(STORED, ["gone"])).toBe(STORED);
  });
});

describe("an order", () => {
  const of = (...ids) => ids.map((id) => ({ id }));
  const order = (stored, ids) => idsOf(orderLayers(of(...stored), ids));

  // A tool lists its own layers, which another's can be in between.
  it("is of the layers that are named, in the places they had", () => {
    expect(order(["a", "b", "c"], ["c", "a", "b"])).toEqual(["c", "a", "b"]);
    expect(order(["a", "f1", "b", "f2", "c"], ["c", "a", "b"])).toEqual(["c", "f1", "a", "f2", "b"]);
  });

  it("leaves one that came meanwhile where it is, and passes over one that is gone", () => {
    expect(order(["a", "b", "new"], ["b", "a"])).toEqual(["b", "a", "new"]);
    expect(order(["new", "a", "b"], ["b", "gone", "a"])).toEqual(["new", "b", "a"]);
  });

  it("there is already is the same array", () => {
    const stored = of("a", "b", "c");
    for (const ids of [["a", "b", "c"], ["a", "c"], ["b"], ["gone"], []]) expect(orderLayers(stored, ids)).toBe(stored);
    expect(orderLayers(stored, ["b", "a"])[2]).toBe(stored[2]);
  });
});

// What a drag began with can be another edit by the time of its next move.
describe("a patch that was made before another edit", () => {
  const begin = () => {
    let zoom = 1;
    const edits = createEditHistory({ get: () => ({ zoom }), set: (next) => { zoom = next.zoom; } });
    edits.setPhoto({ s1: { w: 2000, h: 1000 }, source: null });
    edits.record({ ...BASE_STATE, crop: { cx: 0.5, cy: 0.5, w: 0.6, h: 0.6 } });
    edits.commitLayers(STORED);
    return edits;
  };

  it.each([
    ["a turn", (edits) => edits.record({ ...edits.state, quarterTurns: 1 })],
    ["a straightening", (edits) => edits.record({ ...edits.state, freeAngle: 7 })],
    ["another layer that was moved", (edits) => edits.commitLayers(patchLayers(edits.layers, { s: { x: 0.9 } }, view))],
    ["an undo of one", (edits) => {
      edits.commitLayers(patchLayers(edits.layers, { s: { x: 0.9 }, t: { text: "Nara" } }, view));
      edits.undo();
    }],
    ["another layer that was taken out", (edits) => edits.commitLayers(removeLayers(edits.layers, ["s"]))],
  ])("leaves all that is not its own as it is after %s", (what, edit) => {
    const edits = begin();
    edits.applyLayers(patchLayers(edits.layers, { t: { x: 0.4 } }, view, edits.headLayers));
    edit(edits);
    const before = edits.layers;
    edits.applyLayers(patchLayers(before, { t: { x: 0.45, y: 0.4 } }, view, edits.headLayers));
    const after = edits.layers;
    expect(idsOf(after)).toEqual(idsOf(before));
    before.forEach((layer, i) => {
      if (layer.id !== "t") expect(after[i]).toBe(layer);
      else expect({ ...after[i], x: layer.x, y: layer.y }).toEqual(layer);
    });
    expect(view.toDisplay(after)[0]).toMatchObject({ x: expect.closeTo(0.45, 9), y: expect.closeTo(0.4, 9) });
  });
});
