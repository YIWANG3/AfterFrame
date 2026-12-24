// A handwriting sticker's fill in its inspector: its picture is made again of the ink cut out
// of the generation, which is read first, on the layers there are by then.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import { createEditHistory } from "../doc/editHistory";
import { deleteNodes } from "../doc/layerCommands";
import { shownView } from "../doc/testing/shownView";
import { patchLayers } from "../layerEdits";
import { BASE_STATE } from "../state/editorStateModel";
import { createDefaultLayer, createStickerLayer, skipIdsOf } from "../textState";
import LayerInspector from "./LayerInspector";
import { PaintRow } from "./PaintRow";
import StickerLayerInspector from "./StickerLayerInspector";

vi.mock("react", async (original) => ({
  ...(await original()), ...(await import("../../../testing/hookHost")).hooks, useEffectEvent: (fn) => fn,
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
const matte = vi.hoisted(() => ({ waiting: [], asked: [], encoded: 0 }));
vi.mock("../render/handwritingMatte", () => ({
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

// The editor: its layers, in a crop of the photo's right half, and what the inspector writes.
const view = shownView({ s1: { w: 3000, h: 2000 }, crop: { x: 0.5, y: 0, width: 0.5, height: 1 } });
let edits;
const write = (name, change, ...rest) => {
  const next = change(edits.layers, edits.headLayers);
  if (next !== edits.layers) edits[name](next, ...rest);
};
const inspectorWrites = () => ({
  onPatchCoalesced: (patches, signature) => write("commitLayersCoalesced", (now, head) => patchLayers(now, patches, view, head), signature),
});
const layer = (id) => edits.layers.find((l) => l.id === id);
const at = () => [edits.index, edits.steps.length];

beforeEach(() => {
  Object.assign(matte, { waiting: [], asked: [], encoded: 0 });
  let zoom = 1;
  edits = createEditHistory({ get: () => ({ zoom }), set: (next) => { zoom = next.zoom; } });
  edits.setPhoto({ s1: { w: 3000, h: 2000 }, source: null });
  edits.record(BASE_STATE);
  edits.commitLayers([HANDWRITING, createDefaultLayer({ id: "a", text: "a", x: 0.3, y: 0.6, fontSize: 40 })]);
});

describe("the colour of a handwriting, whose picture has to be read first", () => {
  const pick = (patch, writes = inspectorWrites()) => {
    const inspector = hookHost(LayerInspector, { layer: view.toDisplay([layer("h")])[0], ...writes });
    const sticker = hookHost(StickerLayerInspector, elementsOf(inspector.tree).find((el) => el.type === StickerLayerInspector).props);
    elementsOf(sticker.tree).find((el) => el.type === PaintRow).props.onUpdate(patch);
  };
  // The ink cut out of the generation, as large as the layer says it is.
  const INK = { width: HANDWRITING.naturalWidth, height: HANDWRITING.naturalHeight };
  const read = async (ink = INK) => {
    matte.waiting.splice(0).forEach((resolve) => resolve(ink));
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
    write("commitLayers", (now, head) => patchLayers(now, { h: { x: 0.9, scale: 0.6 } }, view, head));
    const { x, scale } = layer("h");
    await read();
    expect(layer("h")).toMatchObject({ x, scale, stickerPath: "data:solid,#ff0000,100" });
  });

  it("comes with the size of the ink it is of", async () => {
    pick({ color: "#ff0000" });
    await read({ width: 640, height: 480 });
    expect(layer("h")).toMatchObject({ stickerPath: "data:solid,#ff0000,100", naturalWidth: 640, naturalHeight: 480 });
    edits.undo();
    expect(layer("h")).toEqual(HANDWRITING);
  });

  it("is nothing for a layer that is deleted by then", async () => {
    pick({ color: "#ff0000" });
    edits.command((doc) => deleteNodes(doc, ["h"]));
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

  // Two recipes, each made in a session of its own, whose ids begin again: both have an "h".
  describe("with another document opened that has a layer of the same id", () => {
    const inkOf = (rawPath) => ({ ...HANDWRITING, stickerPath: "data:next", handwriting: { ...HANDWRITING.handwriting, rawPath } });
    const open = (sticker) => {
      edits.end();
      edits.setPhoto({ s1: { w: 900, h: 900 }, source: null });
      edits.record(BASE_STATE);
      edits.commitLayers([sticker]);
      skipIdsOf(edits.live.doc);
    };

    it.each([["another ink", "/next.png"], ["the same ink, another file saved of the same edit", "/raw.png"]])("is nothing on %s", async (_, rawPath) => {
      pick({ color: "#ff0000" });
      open(inkOf(rawPath));
      const before = at();
      await read();
      expect([edits.layers, at(), matte.encoded]).toEqual([[inkOf(rawPath)], before, 0]);
    });

    it("is what is picked there, of that ink", async () => {
      pick({ color: "#ff0000" });
      open(inkOf("/next.png"));
      pick({ opacity: 0.5 });
      expect(matte.asked.map((url) => /raw|next/.exec(url)[0])).toEqual(["raw", "next"]);
      await read();
      expect(layer("h")).toEqual({ ...inkOf("/next.png"), stickerPath: "data:solid,#ffffff,50", handwriting: { ...HANDWRITING.handwriting, rawPath: "/next.png", fill: { ...WHITE, opacity: 50 } } });
      expect(matte.encoded).toBe(1);
    });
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
    const writes = inspectorWrites();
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
