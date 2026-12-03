// What the panel changes of the layers: which fields of which of them, on the ones there
// are by then.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../testing/hookHost";
import { createEditHistory } from "./doc/editHistory";
import { layersFromDisplay, layersToDisplay } from "./imageMath";
import { addLayers, orderLayers, patchLayers, removeLayers } from "./layerEdits";
import { BASE_STATE } from "./state/editorStateModel";
import { createDefaultLayer, createStickerLayer } from "./textState";
import { AlignBar } from "./text/controls";
import LayerList from "./text/LayerList";
import { PaintRow } from "./text/PaintRow";
import StickerLayerInspector from "./text/StickerLayerInspector";
import TextPanel from "./TextPanel";

vi.mock("react", async (original) => ({
  ...(await original()), ...(await import("../../testing/hookHost")).hooks, useEffectEvent: (fn) => fn,
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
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
    edits.commitLayers([text("a"), { ...text("f1"), fromPreset: true }, text("b"), { ...text("f2"), fromPreset: true }, text("c")]);
    const list = panel([])(LayerList);
    expect(list.layers.map(({ id }) => id)).toEqual(["a", "b", "c"]);
    const onOrder = vi.fn(list.onOrder);
    panelWrites().onAdd([text("new")]);
    drop({ ...list, onOrder }, "c", "a");
    expect(onOrder.mock.calls).toEqual([[["c", "a", "b"]]]);
    expect(edits.layers.map(({ id }) => id)).toEqual(["c", "f1", "a", "f2", "b", "new"]);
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
