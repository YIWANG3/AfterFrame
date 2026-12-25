// Several layers lined up by their edges, and made as opaque as one another, on the editor's
// own history: which of what is selected can be, where each is, and that each is one step.

import { describe, expect, it, vi } from "vitest";
import { validateDoc } from "../../../../shared/editDocument.mjs";
import { hookHost } from "../../../testing/hookHost";
import { componentFromBuiltin } from "../doc/components";
import { createEditHistory } from "../doc/editHistory";
import { frameOf } from "../doc/frameCommands";
import { groupNodes } from "../doc/groupCommands";
import { setLocked, setOpacity, setShown } from "../doc/layerCommands";
import { placeIn } from "../doc/nodeTree";
import { EXIF, envOf } from "../doc/testing/todaysFrame";
import { BASE_STATE } from "../doc/testing/v1Edit";
import { startGesture } from "../doc/transformNodes";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import { boxesOf, opacitiesOf, useSelectionEdits } from "./useSelectionEdits";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../testing/hookHost")).hooks }));

const ENV = { ...envOf(EXIF["Canon R5"]), version: 1 };
const text = (id, more) => createDefaultLayer({ id, text: id.repeat(3), x: 0.5, y: 0.5, fontSize: 40, ...more });
const sticker = (id, more) => createStickerLayer(
  { stickerPath: `data:image/png;base64,${id}`, naturalWidth: 900, naturalHeight: 300, sourceLabel: "c" }, { id, x: 0.5, y: 0.5, scale: 0.1, ...more },
);

// A photo in a template with `layers`, those named in `onBoard` on the artboard around it, and
// `change` made of its document.
function edited(layers, { template = "bar-full", onBoard = [], change = (doc) => doc } = {}) {
  let view = { zoom: 1 };
  const h = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => ENV });
  h.setPhoto({ s1: { w: 6000, h: 4000 }, source: { assetId: 1, path: "/a.jpg" } });
  h.setBaseline(BASE_STATE);
  h.record(BASE_STATE);
  h.applyTemplate(componentFromBuiltin({ id: template }), { exif: EXIF["Canon R5"] });
  h.commitLayers([...h.layers, ...layers], { onBoard });
  h.command((doc) => change(doc, h.contextOf(doc)));
  return h;
}

// What the panels have for these selected, as the hook gives it now.
const several = (h, ...ids) => hookHost(useSelectionEdits, {
  ...h, doc: h.live.doc, layout: h.layoutOf(h.live.doc), ids: new Set(ids), editRef: { get current() { return h.live; } },
}).tree;
const boxedOf = (h, ids) => boxesOf(startGesture(h.live.doc, ids, h.contextOf(h.live.doc)));
const boxOf = (h, id) => boxedOf(h, [id])[0].box;
const nodeOf = (h, id) => placeIn(h.live.doc, id).node;
// `ids` in a group, and what `then` makes of that.
const grouped = (ids, then = (doc) => doc) => ({ change: (doc, ctx) => then(groupNodes(doc, ids, ctx, { id: "g" })) });

describe("what can be lined up", () => {
  const h = edited([text("a"), text("b", { x: 0.2 }), { ...createOverlayLayer({ sourceLabel: "w" }), id: "w" }, text("own", { y: 1.1 })], { onBoard: ["own"] });
  // What a button would line up, as many as the panel is told there are.
  const itemsOf = (...ids) => {
    const { align } = several(h, ...ids);
    const items = boxedOf(h, ids).map(({ id }) => id);
    expect(align?.count ?? null, String(ids)).toBe(items.length > 1 ? items.length : null);
    return align && items;
  };

  it("is two layers or more, a template's element too; not a wash, the photo, the artboard or the template", () => {
    expect(itemsOf("a", "own")).toEqual(["a", "own"]);
    expect(itemsOf("a", "frame/model").sort()).toEqual(["a", "frame/model"]);
    expect(itemsOf("a", "b", "w", "photo", "artboard", "frame", "frame/none").sort()).toEqual(["a", "b"]);
    for (const ids of [["a"], ["a", "w"], ["photo", "artboard"], ["a", "frame"]]) expect(itemsOf(...ids), String(ids)).toBeNull();
  });

  it("is only counted until a button is pressed: no text is measured for it", () => {
    const measured = vi.spyOn(ENV, "measure");
    try {
      const { align } = several(h, "a", "b", "own");
      expect([align.count, measured.mock.calls.length]).toEqual([3, 0]);
      align.onAlign("left");
      expect(measured).toHaveBeenCalled();
      h.undo();
    } finally {
      measured.mockRestore();
    }
  });

  it("is each with its box, in shares of the artboard as a file has them", () => {
    const { size, photo } = h.layoutOf(h.live.doc);
    const { x, y, w, h: tall } = boxOf(h, "a");
    // In the middle of the photo, 40 / 1920 of its width times 1.2 high.
    expect([x + w / 2, y + tall / 2]).toEqual([expect.closeTo((photo.box.x + photo.box.w / 2) / size.w, 9), expect.closeTo((photo.box.y + photo.box.h / 2) / size.h, 9)]);
    expect(tall * size.h).toBeCloseTo((40 * 1.2 / 1920) * photo.box.w, 9);
    // A template's own is where it is drawn.
    const quad = h.layoutOf(h.live.doc).boxes["frame/model"].quad;
    expect(boxOf(h, "frame/model").x * size.w).toBeCloseTo(Math.min(...quad.map(([at]) => at)), 9);
  });

  it("is a group as one, around what is seen in it; around all of it where nothing is", () => {
    const make = (hidden) => edited([text("a"), text("b", { x: 0.2 }), text("c", { x: 0.8 })], grouped(["a", "b"], (doc) => setShown(doc, hidden, false)));
    const [one, none] = [make(["b"]), make(["a", "b"])];
    expect(boxOf(one, "g")).toEqual(boxOf(one, "a"));
    const [a, b, g] = ["a", "b", "g"].map((id) => boxOf(none, id));
    expect([g.x, g.x + g.w]).toEqual([b.x, expect.closeTo(a.x + a.w, 12)]);
    // With one of its own, which is in it already.
    expect([several(one, "g", "a", "c").align.count, boxedOf(one, ["g", "a", "c"]).map(({ id }) => id)]).toEqual([2, ["g", "c"]]);
  });
});

describe("lining up", () => {
  it("takes a group as one: each in it as far, what is hidden and locked too, in one step", () => {
    const h = edited([text("a", { x: 0.3, fontSize: 90 }), text("b", { x: 0.6 }), sticker("c", { x: 0.7, y: 0.4 }), text("d", { x: 0.8 })],
      grouped(["b", "c", "d"], (doc) => setLocked(setShown(doc, ["c"], false), ["d"], true)));
    const { index } = h;
    const ids = ["b", "c", "d"];
    const was = new Map(ids.map((id) => [id, nodeOf(h, id).anchor.u]));
    const { align } = several(h, "a", "g");
    align.onAlign("left");
    expect(h.index).toBe(index + 1);
    expect(boxOf(h, "g").x).toBeCloseTo(boxOf(h, "a").x, 9);
    const ways = ids.map((id) => nodeOf(h, id).anchor.u - was.get(id));
    expect(ways[0]).toBeLessThan(-0.1);
    expect(ways).toEqual(ids.map(() => expect.closeTo(ways[0], 9)));
    expect([nodeOf(h, "c").visible, nodeOf(h, "d").locked]).toEqual([false, true]);
    expect(validateDoc(h.live.doc)).toEqual([]);
  });

  it("is no step where they are lined up already", () => {
    const h = edited([text("a"), text("b", { y: 0.7 })]);
    const { align } = several(h, "a", "b");
    const { index } = h;
    align.onAlign("centerH");
    expect(h.index).toBe(index);
  });

  it("takes one off the photo as a drag does: it is the artboard's, and a drag back gives it to the photo", () => {
    const h = edited([text("a", { x: 0.3 }), text("own", { y: 1.06 })], { onBoard: ["own"] });
    const { align } = several(h, "a", "own");
    align.onAlign("bottom");
    expect([placeIn(h.live.doc, "a").side, h.crossings.wasDragged("a")]).toEqual(["board", true]);
  });

  it("puts none that is the user's own on the artboard on the photo, though it is all on it then", () => {
    const h = edited([text("a", { y: 0.3 }), text("own", { y: 1.06 })], { onBoard: ["own"] });
    const { align } = several(h, "a", "own");
    align.onAlign("top");
    expect(boxOf(h, "own").y).toBeCloseTo(boxOf(h, "a").y, 9);
    expect(placeIn(h.live.doc, "own").side).toBe("board");
  });
});

describe("the opacity of several", () => {
  const h = edited([text("a", { opacity: 30 }), text("b", { opacity: 70 }), { ...createOverlayLayer({ sourceLabel: "w" }), id: "w", opacity: 70 }]);
  const valueOf = (...ids) => several(h, ...ids).opacity?.value;

  it("is where two and more have one: null where it differs", () => {
    expect([valueOf("a", "b"), valueOf("b", "w"), valueOf("b", "frame/model")]).toEqual([null, 70, null]);
    for (const ids of [["a"], ["a", "photo"], ["a", "frame"], ["photo", "artboard"], []]) expect(valueOf(...ids), String(ids)).toBeUndefined();
  });

  it("is one group's too", () => {
    const g = edited([text("a"), text("b")], grouped(["a", "b"], (doc) => setOpacity(doc, ["g"], 40)));
    const { align, opacity } = several(g, "g");
    expect([align, opacity.value]).toEqual([null, 40]);
    opacity.onChange(80);
    opacity.onCommit();
    expect([nodeOf(g, "g").opacity, nodeOf(g, "a").opacity]).toEqual([80, 100]);
  });

  it("is written to all of them, in one step for all the way, and to none that has it already", () => {
    const g = edited([text("a", { opacity: 30 }), text("b", { opacity: 70 })]);
    const { index } = g;
    const { opacity } = several(g, "a", "b", "frame/model");
    for (const value of [60, 90, 100]) opacity.onChange(value);
    opacity.onCommit();
    expect([g.index, nodeOf(g, "a").opacity, nodeOf(g, "b").opacity]).toEqual([index + 1, 100, 100]);
    g.undo();
    const { opacity: whole } = several(g, "a", "frame/model");
    whole.onChange(100);
    whole.onCommit();
    expect([nodeOf(g, "a").opacity, frameOf(g.live.doc).overrides]).toEqual([100, {}]);
    whole.onChange(50);
    whole.onCommit();
    expect([nodeOf(g, "a").opacity, frameOf(g.live.doc).overrides]).toEqual([50, { model: { opacity: 50 } }]);
    expect(opacitiesOf(g.live.doc, ["a", "frame/model"], g.layoutOf(g.live.doc))).toEqual([{ id: "a", opacity: 50 }, { id: "frame/model", opacity: 50 }]);
  });
});
