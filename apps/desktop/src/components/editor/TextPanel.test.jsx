// What the panel changes of the layers: which fields of which of them, on the ones there
// are by then.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../testing/hookHost";
import { photoOf } from "./doc/commands";
import { createEditHistory } from "./doc/editHistory";
import { layersFromDisplay, layersToDisplay } from "./imageMath";
import { addLayers, orderLayers, patchLayers, removeLayers } from "./layerEdits";
import { BASE_STATE } from "./state/editorStateModel";
import { createDefaultLayer, createStickerLayer, PRESETS } from "./textState";
import { layerSources } from "../../../features/index.js";
import HandwritingModal from "./handwriting/HandwritingModal";
import { AlignBar, Section } from "./text/controls";
import LayerList from "./text/LayerList";
import { PaintRow } from "./text/PaintRow";
import StickerLayerInspector from "./text/StickerLayerInspector";
import StickerPickerModal from "./text/StickerPickerModal";
import TextPanel from "./TextPanel";
import api from "../../api";
import { SliderRow } from "../../ui";

// Effects run on every render while `effects.run` is so, as if what they depend on changed.
const effects = vi.hoisted(() => ({ run: false }));
vi.mock("react", async (original) => ({
  ...(await original()), ...(await import("../../testing/hookHost")).hooks, useEffectEvent: (fn) => fn,
  useEffect: (effect) => { if (effects.run) effect(); },
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key, options) => (options?.count === undefined ? key : `${key} ${options.count}`) }) }));
vi.mock("../../api", () => ({ default: { platform: "darwin", capabilities: {}, has: () => false, can: () => false } }));
const matte = vi.hoisted(() => ({ waiting: [], asked: [], encoded: 0 }));
vi.mock("./render/handwritingMatte", () => ({
  handwritingAlphaFromUrl: (url) => {
    matte.asked.push(url);
    return new Promise((resolve) => { matte.waiting.push(resolve); });
  },
  colorizeHandwriting: (alpha, fill) => {
    matte.encoded += 1;
    return { toDataURL: () => `data:${fill.mode},${fill.color},${fill.opacity}` };
  },
}));

const WHITE = { mode: "solid", color: "#ffffff", opacity: 100 };
const HANDWRITING = {
  ...createStickerLayer(
    { stickerPath: "data:solid,#ffffff,100", naturalWidth: 900, naturalHeight: 600, sourceLabel: "h" },
    { x: 0.4, y: 0.4, scale: 0.2, handwriting: { text: "h", rawPath: "/raw.png", fill: WHITE } },
  ),
  id: "h",
};
const text = (id, patch) => createDefaultLayer({ id, text: id, x: 0.3, y: 0.6, fontSize: 40, ...patch });

// The editor: its layers, in a crop of the photo's right half, and the panel on them.
const PREVIEW = { width: 3000, height: 2000 };
const CROP = { x: 0.5, y: 0, width: 0.5, height: 1 };
const view = {
  toDisplay: (layers) => layersToDisplay(layers, PREVIEW, CROP, null),
  fromDisplay: (layers) => layersFromDisplay(layers, PREVIEW, CROP, null),
};
let edits;
const write = (name, change, ...rest) => {
  const next = change(edits.layers, edits.headLayers);
  if (next !== edits.layers) edits[name](next, ...rest);
};
const panelWrites = () => ({
  onPatch: (patches) => write("commitLayers", (now, head) => patchLayers(now, patches, view, head)),
  onPatchCoalesced: (patches, signature) => write("commitLayersCoalesced", (now, head) => patchLayers(now, patches, view, head), signature),
  onAdd: (shown) => write("commitLayers", (now) => addLayers(now, shown, view)),
  onOrder: (ids) => write("commitLayers", (now) => orderLayers(now, ids)),
  onDeleteLayer: (id) => write("commitLayers", (now) => removeLayers(now, [id])),
});
function panel(selected, props = panelWrites()) {
  const host = hookHost(TextPanel, { layers: view.toDisplay(edits.layers), selectedIds: new Set(selected), onSelectionChange() {}, ...props });
  return (type) => elementsOf(host.tree).find((el) => el.type === type).props;
}
const layer = (id) => edits.layers.find((l) => l.id === id);
const at = () => [edits.index, edits.steps.length];

beforeEach(() => {
  Object.assign(matte, { waiting: [], asked: [], encoded: 0 });
  let zoom = 1;
  edits = createEditHistory({ get: () => ({ zoom }), set: (next) => { zoom = next.zoom; } });
  edits.setPhoto({ s1: { w: 3000, h: 2000 }, source: null });
  edits.record(BASE_STATE);
  edits.commitLayers([HANDWRITING, text("a"), text("b", { x: 0.8 })]);
});

describe("a field of the panel", () => {
  it("is of one layer, and one step with what follows of the same fields", () => {
    const onPatchCoalesced = vi.fn();
    const { update } = panel(["h"], { onPatchCoalesced })(StickerLayerInspector);
    update("h", { scale: 0.5 });
    update("h", { shadowY: 1, shadowX: 2 });
    const fill = () => ({});
    update("h", fill, ["stickerPath", "handwriting"]);
    expect(onPatchCoalesced.mock.calls).toEqual([
      [{ h: { scale: 0.5 } }, "h|scale"],
      [{ h: { shadowY: 1, shadowX: 2 } }, "h|shadowX,shadowY"],
      [{ h: fill }, "h|handwriting,stickerPath"],
    ]);
  });
});

describe("what it adds", () => {
  function opened(selected) {
    const calls = { onAddText: [], onAdd: [], onPatchCoalesced: [], onSelectionChange: [] };
    const writes = Object.fromEntries(Object.entries(calls).map(([name, list]) => [name, (...args) => { list.push(args); }]));
    const host = hookHost(TextPanel, { layers: view.toDisplay(edits.layers), selectedIds: new Set(selected), ...writes });
    // What is in a section's heading too, where the buttons that add are.
    const elements = () => elementsOf(host.tree).flatMap((el) => [el, ...(el.type === Section ? elementsOf(el.props.action) : [])]);
    return {
      calls,
      press(is) { elements().find(is).props.onClick(); host.render(); },
      find: (type) => elements().find((el) => el.type === type).props,
    };
  }
  // One the platform has not got says so after its name.
  const titled = (title) => (el) => el.props.title?.startsWith(title);
  const preset = ({ name }) => (el) => el.type === "button" && el.key === name;

  // Where it goes is the editor's to say (useTextTool.addText).
  it("is a text, for the editor to place and select", () => {
    const { calls, press } = opened(["a"]);
    press(titled("text.addTextLayer"));
    expect(calls).toEqual({ onAddText: [[expect.objectContaining({ type: "text", text: "New Text", fontSize: 120 })]], onAdd: [], onPatchCoalesced: [], onSelectionChange: [] });
  });

  it("is a text in the look of a preset, if there is no one layer selected to have it", () => {
    const { name, style } = PRESETS[0];
    for (const selected of [[], ["a", "b"]]) {
      const { calls, press } = opened(selected);
      press(preset(PRESETS[0]));
      expect(calls).toEqual({ onAddText: [[expect.objectContaining({ type: "text", text: "New Title", preset: name, ...style })]], onAdd: [], onPatchCoalesced: [], onSelectionChange: [] });
    }
    const { calls, press } = opened(["a"]);
    press(preset(PRESETS[0]));
    expect([calls.onAddText, calls.onAdd, calls.onPatchCoalesced]).toEqual([[], [], [[{ a: { ...style, preset: name } }, expect.any(String)]]]);
  });

  it("is a wash, or a sticker in the middle of the output", () => {
    const { calls, press, find } = opened([]);
    press(titled("text.addOverlayLayer"));
    press(titled("text.addHandwriting"));
    find(HandwritingModal).onAdd({ stickerPath: "data:x", naturalWidth: 9, naturalHeight: 6, sourceLabel: "h", handwriting: HANDWRITING.handwriting });
    press(titled(layerSources[0].labelKey));
    find(StickerPickerModal).onPick({ path: "/a.png", width: 9, height: 6, name: "a" });
    const middle = { type: "sticker", x: 0.5, y: 0.5 };
    expect(calls.onAdd.map(([layers]) => layers)).toMatchObject([[{ type: "overlay" }], [{ ...middle, stickerPath: "data:x" }], [{ ...middle, stickerPath: "/a.png" }]]);
    expect(calls.onAddText).toEqual([]);
  });
});

describe("the colour of a handwriting, whose picture has to be read first", () => {
  const pick = (patch, writes = panelWrites()) => {
    const { layer: shown, update } = panel(["h"], writes)(StickerLayerInspector);
    const inspector = hookHost(StickerLayerInspector, { layer: shown, update, hasSceneDepth: false });
    elementsOf(inspector.tree).find((el) => el.type === PaintRow).props.onUpdate(patch);
  };
  const read = async () => {
    matte.waiting.splice(0).forEach((resolve) => resolve({}));
    await new Promise((resolve) => { setTimeout(resolve); });
    edits.flushLayerCommit();
  };

  it("leaves another layer where it was moved meanwhile, and is a step of its own", async () => {
    pick({ color: "#ff0000" });
    const { x } = view.toDisplay([layer("a")])[0];
    write("applyLayers", (now, head) => patchLayers(now, { a: { x: x + 0.2 } }, view, head));
    edits.commitCurrent();
    const moved = layer("a");
    const before = at();
    await read();
    expect(layer("a")).toBe(moved);
    expect(layer("h")).toEqual({ ...HANDWRITING, stickerPath: "data:solid,#ff0000,100", handwriting: { ...HANDWRITING.handwriting, fill: { ...WHITE, color: "#ff0000" } } });
    expect(at()).toEqual(before.map((n) => n + 1));
    edits.undo();
    expect([layer("h"), layer("a")]).toEqual([HANDWRITING, moved]);
    edits.undo();
    expect(layer("a").x).toBe(0.3);
  });

  it("leaves the layer itself as it is by then", async () => {
    pick({ color: "#ff0000" });
    panelWrites().onPatch({ h: { x: 0.9, scale: 0.6 } });
    const { x, scale } = layer("h");
    await read();
    expect(layer("h")).toMatchObject({ x, scale, stickerPath: "data:solid,#ff0000,100" });
  });

  it("is nothing for a layer that is deleted by then", async () => {
    pick({ color: "#ff0000" });
    panel(["h"])(LayerList).onDelete("h");
    const before = [edits.layers, edits.live, at()];
    await read();
    expect([edits.layers, edits.live, at()]).toEqual(before);
    expect(edits.layers).toBe(before[0]);
    expect(matte.encoded).toBe(0);
  });

  it("is nothing on the next photo", async () => {
    pick({ color: "#ff0000" });
    edits.end();
    edits.setPhoto({ s1: { w: 900, h: 900 }, source: null });
    edits.record(BASE_STATE);
    await read();
    expect([edits.layers, at(), edits.isEdited(edits.live)]).toEqual([[], [0, 1], false]);
  });

  it("goes on from the colour there is by then", async () => {
    pick({ color: "#ff0000" });
    await read();
    pick({ opacity: 0.5 });
    edits.undo();
    await read();
    expect(layer("h").handwriting.fill).toEqual({ ...WHITE, opacity: 50 });
  });

  it("is, with all that is picked meanwhile, one picture", async () => {
    const writes = panelWrites();
    const patched = vi.spyOn(writes, "onPatchCoalesced");
    pick({ color: "#ff0000" }, writes);
    pick({ opacity: 0.4 }, writes);
    pick({ color: "#00ff00" }, writes);
    await read();
    expect(patched.mock.calls.map(([, signature]) => signature)).toEqual(["h|handwriting,stickerPath"]);
    expect(layer("h")).toMatchObject({ stickerPath: "data:solid,#00ff00,40", handwriting: { fill: { mode: "solid", color: "#00ff00", opacity: 40 } } });
    expect([matte.asked.length, matte.encoded, at()]).toEqual([1, 1, [2, 3]]);
  });
});

describe("the layer list", () => {
  // The source's row dragged over the target's, its lower half, and dropped there.
  function drop(list, source, target) {
    vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
    const host = hookHost(LayerList, list);
    const row = (id) => elementsOf(host.tree).find((el) => el.props["data-layer-row"] === id).props;
    const event = {
      dataTransfer: { setData() {} }, preventDefault() {}, clientY: 9,
      currentTarget: { getBoundingClientRect: () => ({ top: 0, height: 10 }) },
    };
    row(source).onDragStart(event);
    row(target).onDragOver(event);
    host.render();
    row(target).onDrop(event);
    vi.unstubAllGlobals();
  }

  it("says the order of its own layers: the others, and one that came meanwhile, stay in their places", () => {
    edits.commitLayers([text("a"), text("f1"), text("b"), text("f2"), text("c")], { onBoard: ["f1", "f2"] });
    const isAttached = (id) => photoOf(edits.live.doc).children.some((node) => node.id === id);
    const list = panel([], { ...panelWrites(), isAttached })(LayerList);
    expect(list.layers.map(({ id }) => id)).toEqual(["a", "b", "c"]);
    const onOrder = vi.fn(list.onOrder);
    panelWrites().onAdd([text("new")]);
    drop({ ...list, onOrder }, "c", "a");
    expect(onOrder.mock.calls).toEqual([[["c", "a", "b"]]]);
    // The frame's are on the artboard, over all of the photo's, in their own order.
    expect(edits.layers.map(({ id }) => id)).toEqual(["c", "a", "b", "new", "f1", "f2"]);
  });
});

// The Text tool lists what is attached to the photo, the Frame tool what is on the artboard
// around it: a template's elements, which keep their order, and the user's own.
describe("what each tool lists", () => {
  const LAYERS = [text("a"), text("b"), text("frame/model"), text("frame/lens"), text("own")];
  const where = { isAttached: (id) => ["a", "b"].includes(id), isPlaced: (id) => id === "own" };
  // The Frame tool's panel is there with what it sets of the canvas.
  const opened = (mode, layers = LAYERS) => elementsOf(hookHost(TextPanel, {
    ...panelWrites(), layers, selectedIds: new Set(), onSelectionChange() {}, mode, ...where, onCanvasPad() {},
  }).tree);
  const listOf = (mode) => {
    const list = opened(mode).find((el) => el.type === LayerList).props;
    return list.layers.map(({ id }) => [id, list.canOrder(id)]);
  };
  const hintOf = (mode, layers) => opened(mode, layers).find((el) => el.props["data-frame-layers-hint"])?.props.children ?? null;

  it("is where it adds, and a row is dragged among the user's own", () => {
    expect(listOf("text")).toEqual([["a", true], ["b", true]]);
    expect(listOf("frame")).toEqual([["frame/model", false], ["frame/lens", false], ["own", true]]);
  });

  it("in the Text tool, says how many the Frame tool lists", () => {
    expect(hintOf("text")).toBe("frame.inFrameTool 3");
    expect(hintOf("text", LAYERS.slice(0, 2))).toBe(null);
    expect(hintOf("frame")).toBe(null);
  });

  it("drops no row of the template's, and none on one", () => {
    vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
    try {
      const onOrder = vi.fn();
      const host = hookHost(LayerList, { layers: LAYERS.slice(2), selectedIds: new Set(), onSelect() {}, onOrder, onDelete() {}, canOrder: where.isPlaced });
      const row = (id) => elementsOf(host.tree).find((el) => el.props["data-layer-row"] === id).props;
      const event = () => ({
        dataTransfer: { setData() {} }, preventDefault: vi.fn(), clientY: 9,
        currentTarget: { getBoundingClientRect: () => ({ top: 0, height: 10 }) },
      });
      // The line a drop would go at.
      const hasDropLine = () => elementsOf(host.tree).some((el) => String(el.props.className ?? "").includes("h-0.5"));
      expect(["frame/model", "frame/lens", "own"].map((id) => row(id).draggable)).toEqual([false, false, true]);
      const refused = event();
      row("frame/model").onDragStart(refused);
      expect(refused.preventDefault).toHaveBeenCalledTimes(1);
      row("own").onDragStart(event());
      // Over a template's row a drop is not taken (no preventDefault), and no line is drawn.
      const overTemplate = event();
      row("frame/model").onDragOver(overTemplate);
      expect(overTemplate.preventDefault).not.toHaveBeenCalled();
      host.render();
      expect(hasDropLine()).toBe(false);
      // Over one of the user's own it is, and the line is drawn.
      const overOwn = event();
      row("own").onDragOver(overOwn);
      expect(overOwn.preventDefault).toHaveBeenCalledTimes(1);
      host.render();
      expect(hasDropLine()).toBe(true);
      row("frame/model").onDrop(event());
      expect(onOrder).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

// "+ Text" starts from the look of the text the user last styled (utils/prefs.js).
describe("the look a next text starts with", () => {
  const LOOK = "text.style";
  // The family remembered when the selected text is given another, in a tool.
  function remembered(mode, isAttached) {
    const stored = new Map();
    vi.stubGlobal("localStorage", { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem() {} });
    effects.run = true;
    try {
      const host = hookHost(TextPanel, { ...panelWrites(), layers: view.toDisplay(edits.layers), selectedIds: new Set(["a"]), onSelectionChange() {}, mode, isAttached });
      host.render({ layers: view.toDisplay(edits.layers.map((l) => (l.id === "a" ? { ...l, fontFamily: "Space Mono" } : l))) });
      return [...stored].filter(([key]) => key.endsWith(LOOK)).map(([, value]) => JSON.parse(value).fontFamily);
    } finally {
      effects.run = false;
      vi.unstubAllGlobals();
    }
  }

  it("is of a text on the photo, in either tool, and not of one on the artboard", () => {
    expect(remembered("text", () => true)).toEqual(["Space Mono"]);
    expect(remembered("frame", () => true)).toEqual(["Space Mono"]);
    expect(remembered("text", () => false)).toEqual([]);
    expect(remembered("frame", () => false)).toEqual([]);
  });
});

describe("where a layer is in the photo's depth", () => {
  const depth = { ...panelWrites(), hasSceneDepth: true };
  const onTheArtboard = (...ids) => (id) => !ids.includes(id);

  it("is set for a sticker on the photo, and not for one on the artboard around it", () => {
    expect(panel(["h"], depth)(StickerLayerInspector).hasSceneDepth).toBe(true);
    expect(panel(["h"], { ...depth, isAttached: onTheArtboard("h") })(StickerLayerInspector).hasSceneDepth).toBe(false);
  });

  it("is set for a text on the photo, and not for one on the artboard around it", () => {
    Object.assign(api, { has: () => true, can: () => true });
    try {
      const sliders = (props) => {
        const find = hookHost(TextPanel, { layers: view.toDisplay(edits.layers), selectedIds: new Set(["a"]), onSelectionChange() {}, ...props });
        return elementsOf(find.tree).filter((el) => el.type === SliderRow).map((el) => el.props.label);
      };
      expect(sliders(depth)).toContain("text.position");
      expect(sliders({ ...depth, isAttached: onTheArtboard("a") })).not.toContain("text.position");
      expect(sliders({ ...depth, isAttached: onTheArtboard("a") })).toContain("text.soft");
    } finally {
      Object.assign(api, { has: () => false, can: () => false });
    }
  });
});

describe("the align bar", () => {
  it("moves the selected texts and nothing else of them", () => {
    const { layers, onPatch } = panel(["a", "b"])(AlignBar);
    const spy = vi.fn(onPatch);
    const bar = hookHost(AlignBar, { layers, onPatch: spy });
    panelWrites().onPatch({ a: { text: "meanwhile" } });
    elementsOf(bar.tree).find((el) => el.props.title === "text.align.left").props.onClick();
    expect(spy.mock.calls).toEqual([[{ a: { x: layers[0].x, y: layers[0].y }, b: { x: layers[0].x, y: layers[1].y } }]]);
    expect(layer("a")).toEqual(text("a", { text: "meanwhile" }));
    expect(layer("b")).toEqual(text("b", { x: expect.closeTo(0.3, 12) }));
    expect(layer("h")).toBe(edits.headLayers[0]);
  });
});

// The layers panel selects what is no layer of the Text tool (the photo, the artboard, the
// frame's instance, a hidden text): no other text stands in for it to be typed into.
describe("the text the inspector is of", () => {
  const sections = (selected) => {
    const host = hookHost(TextPanel, { ...panelWrites(), layers: view.toDisplay(edits.layers), selectedIds: new Set(selected), onSelectionChange() {} });
    return elementsOf(host.tree).filter((el) => el.type === Section).map((el) => el.props.label);
  };

  it("with nothing selected, or a text, is a text", () => {
    expect(sections([])).toContain("text.content");
    expect(sections(["a"])).toContain("text.content");
    expect(sections(["a", "photo"])).toContain("text.content");
  });

  it("is none for a row that is no layer here", () => {
    for (const id of ["photo", "artboard", "frame", "hidden"]) expect(sections([id])).not.toContain("text.content");
  });
});
