// A picture's inspector: its size, the corners of a plain one, a logo's colour; and a handwriting's
// fill, whose picture is made again of the ink cut out of the generation, which is read first, on
// what there is by then.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { docEquals } from "../../../../shared/editDocument.mjs";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import { SliderRow } from "../../../ui";
import LogoColors from "../components/frame/LogoColors";
import { deleteNodes } from "../doc/layerCommands";
import { newText } from "../doc/newNodes";
import { leavesOn, placeIn } from "../doc/nodeTree";
import { drawnPath, handwritingOf } from "../doc/pictures";
import { drag, having, onTurned, opened, put } from "../doc/testing/edit";
import { pictureOf } from "../doc/testing/overPhoto";
import { useLayerFields } from "../state/useLayerFields";
import { skipIdsOf } from "../textState";
import LayerInspector from "./LayerInspector";
import { Section } from "./controls";
import { PaintRow } from "./PaintRow";
import StickerLayerInspector from "./StickerLayerInspector";

vi.mock("react", async (original) => ({
  ...(await original()), ...(await import("../../../testing/hookHost")).hooks, useEffectEvent: (fn) => fn,
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
vi.mock("../../../api", () => ({ default: { platform: "darwin", capabilities: {}, has: () => false, can: () => false } }));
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
const handwriting = (rawPath, src) => ({
  ...pictureOf({ src, natural: { w: 900, h: 600 }, name: "h", handwriting: { text: "h", rawPath, fill: WHITE } }, {}, { id: "h" }),
  anchor: { u: 0.4, v: 0.4 }, scale: 0.2,
});
const HANDWRITING = handwriting("/raw.png", "data:solid,#ffffff,100");

// The editor: a photo of which the crop keeps the right half, what is on it, and what the
// inspector writes.
let edits;
const fieldsOf = () => hookHost(useLayerFields, {
  ...edits, doc: edits.live.doc, layout: edits.layoutOf(edits.live.doc), editRef: { get current() { return edits.live; } },
}).tree;
const layer = (id) => placeIn(edits.live.doc, id)?.node;
const layers = () => leavesOn(edits.live.doc, "photo");
// What it is drawn of, how large that is, and how it was made.
const inkOf = ({ pixels, natural, ...node }) => ({ path: drawnPath({ pixels }, edits.contextOf(edits.live.doc).blobs), natural, ...handwritingOf(node) });
const INK_OF_IT = { path: "data:solid,#ffffff,100", natural: { w: 900, h: 600 }, text: "h", rawPath: "/raw.png", fill: WHITE };
// And all else of it.
const restOf = ({ pixels: _pixels, natural: _natural, tint: _tint, ...node }) => node;
const at = () => [edits.index, edits.steps.length];
const next = ([index, length]) => [index + 1, length + 1];

beforeEach(() => {
  Object.assign(matte, { waiting: [], asked: [], encoded: 0 });
  edits = opened({ s1: { w: 3000, h: 2000 }, source: null });
  edits.record(having({ geometry: { crop: { cx: 0.75, cy: 0.5, w: 0.5, h: 1 } } }));
  put(edits, [HANDWRITING, newText({ text: "a", anchor: { u: 0.3, v: 0.6 }, fontSize: 40 }, { id: "a" })]);
});

// Of the output, half as wide as the photo is.
it("the size of a picture is its width, stored as the photo has it", () => {
  const { shownOf, onPatchCoalesced } = fieldsOf();
  const update = vi.fn((id, patch) => onPatchCoalesced(id, patch, "size"));
  const size = elementsOf(hookHost(StickerLayerInspector, { layer: shownOf("h"), update }).tree)
    .find((el) => el.type === SliderRow && el.props.label === "text.size").props;
  expect(size.value).toBe(40);
  size.onChange(60);
  expect(update.mock.calls).toEqual([["h", { width: 0.6 }]]);
  expect(layer("h").scale).toBeCloseTo(0.3, 12);
});

describe("a picture of its kind", () => {
  const PLAIN = { ...pictureOf({ src: "/s.png", natural: { w: 9, h: 6 }, name: "s" }, {}, { id: "s" }), width: 0.4 };
  const LOGO = { id: "l", type: "image", source: { kind: "brand-logo", ref: "sony" }, width: 0.2 };
  const inspector = (picture, props) => {
    const update = vi.fn();
    const elements = elementsOf(hookHost(StickerLayerInspector, { layer: picture, update, ...props }).tree);
    return { update, elements, corners: elements.find((el) => el.props.testId === "picture-radius")?.props ?? null };
  };

  it("has the corners the photo has, unless it is a logo, handwriting or a template's", () => {
    const { corners, update } = inspector({ ...PLAIN, style: { radius: 30 } });
    expect([corners.value, corners.min, corners.max, inspector(PLAIN).corners.value]).toEqual([30, 0, 100, 0]);
    corners.onChange(45);
    corners.onChange(0);
    expect(update.mock.calls.map(([id, { style }]) => [id, style?.radius ?? style])).toEqual([["s", 45], ["s", null]]);
    for (const picture of [LOGO, { ...HANDWRITING, width: 0.4 }, { ...PLAIN, element: "logo" }]) expect(inspector(picture).corners).toBeNull();
  });

  it("has a logo's colour first, where it can have another, and gives the one picked", () => {
    const VALUE = { chosen: null, color: "#141414", keepsOwn: false };
    const onColor = vi.fn();
    const { elements } = inspector(LOGO, { logoColor: { colorOf: (id) => (id === "l" ? VALUE : null), onColor } });
    expect(elements.filter((el) => el.type === Section)[0].props.label).toBe("text.color");
    const colors = elements.find((el) => el.type === LogoColors).props;
    expect(colors.value).toBe(VALUE);
    colors.onPick("#ff0000");
    expect(onColor.mock.calls).toEqual([["l", "#ff0000"]]);
    for (const logoColor of [null, { colorOf: () => null, onColor }]) {
      expect(inspector(LOGO, { logoColor }).elements.some((el) => el.type === LogoColors)).toBe(false);
    }
  });
});

describe("the colour of a handwriting, whose picture has to be read first", () => {
  const pick = (patch, { shownOf, onPatchCoalesced } = fieldsOf()) => {
    const inspector = hookHost(LayerInspector, { layer: shownOf("h"), onPatchCoalesced });
    const sticker = hookHost(StickerLayerInspector, elementsOf(inspector.tree).find((el) => el.type === StickerLayerInspector).props);
    elementsOf(sticker.tree).find((el) => el.type === PaintRow).props.onUpdate(patch);
  };
  // The ink cut out of the generation, as large as the node says it is.
  const INK = { width: 900, height: 600 };
  const read = async (ink = INK) => {
    matte.waiting.splice(0).forEach((resolve) => resolve(ink));
    await new Promise((resolve) => { setTimeout(resolve); });
    edits.flushLayerCommit();
  };

  it("leaves another layer where it was moved meanwhile, and is a step of its own", async () => {
    const before = layer("h");
    pick({ color: "#ff0000" });
    drag(edits, ["a"], { dx: 0.2, dy: 0 });
    const moved = layer("a");
    expect(moved.anchor.u).toBeCloseTo(0.4, 12);
    const was = at();
    await read();
    expect(layer("a")).toBe(moved);
    expect(inkOf(layer("h"))).toEqual({ ...INK_OF_IT, path: "data:solid,#ff0000,100", fill: { ...WHITE, color: "#ff0000" } });
    expect(restOf(layer("h"))).toEqual(restOf(before));
    expect(at()).toEqual(next(was));
    edits.undo();
    expect([layer("h"), layer("a")]).toEqual([before, moved]);
    edits.undo();
    expect(onTurned(edits, "a").x).toBe(0.3);
  });

  it("leaves the layer itself as it is by then", async () => {
    pick({ color: "#ff0000" });
    drag(edits, ["h"], { dx: 0.9, dy: 0 });
    fieldsOf().onPatchCoalesced("h", { width: 0.6 }, "h|width");
    edits.flushLayerCommit();
    const { anchor, scale } = layer("h");
    expect(scale).toBeCloseTo(0.3, 12);
    await read();
    expect(layer("h")).toMatchObject({ anchor, scale });
    expect(inkOf(layer("h")).path).toBe("data:solid,#ff0000,100");
  });

  it("comes with the size of the ink it is of", async () => {
    const before = layer("h");
    pick({ color: "#ff0000" });
    await read({ width: 640, height: 480 });
    expect(inkOf(layer("h"))).toMatchObject({ path: "data:solid,#ff0000,100", natural: { w: 640, h: 480 } });
    edits.undo();
    expect(layer("h")).toBe(before);
    expect(inkOf(before)).toEqual(INK_OF_IT);
  });

  it("is nothing for a layer that is deleted by then", async () => {
    pick({ color: "#ff0000" });
    edits.command((doc) => deleteNodes(doc, ["h"]));
    const { doc } = edits.live;
    const before = at();
    await read();
    expect(edits.live.doc).toBe(doc);
    expect(at()).toEqual(before);
    expect(matte.encoded).toBe(0);
  });

  it("is nothing on the next photo", async () => {
    pick({ color: "#ff0000" });
    edits.end();
    edits.seed({ s1: { w: 900, h: 900 }, source: null });
    await read();
    expect([layers(), at(), edits.isEdited(edits.live)]).toEqual([[], [0, 1], false]);
  });

  // Two recipes, each made in a session of its own, whose ids begin again: both have an "h".
  describe("with another document opened that has a layer of the same id", () => {
    const open = (rawPath) => {
      edits.end();
      edits.seed({ s1: { w: 900, h: 900 }, source: null });
      put(edits, [handwriting(rawPath, "data:next")]);
      skipIdsOf(edits.live.doc);
    };

    it.each([["another ink", "/next.png"], ["the same ink, another file saved of the same edit", "/raw.png"]])("is nothing on %s", async (_, rawPath) => {
      pick({ color: "#ff0000" });
      open(rawPath);
      const [{ doc }, before] = [edits.live, at()];
      expect(layers().map(inkOf)).toEqual([{ ...INK_OF_IT, path: "data:next", rawPath }]);
      await read();
      expect(docEquals(edits.live.doc, doc)).toBe(true);
      expect([at(), matte.encoded]).toEqual([before, 0]);
    });

    it("is what is picked there, of that ink", async () => {
      pick({ color: "#ff0000" });
      open("/next.png");
      pick({ opacity: 0.5 });
      expect(matte.asked.map((url) => /raw|next/.exec(url)[0])).toEqual(["raw", "next"]);
      await read();
      expect(layers().map(inkOf)).toEqual([{ ...INK_OF_IT, path: "data:solid,#ffffff,50", rawPath: "/next.png", fill: { ...WHITE, opacity: 50 } }]);
      expect(matte.encoded).toBe(1);
    });
  });

  it("goes on from the colour there is by then", async () => {
    pick({ color: "#ff0000" });
    await read();
    pick({ opacity: 0.5 });
    edits.undo();
    await read();
    expect(inkOf(layer("h")).fill).toEqual({ ...WHITE, opacity: 50 });
  });

  it("is, with all that is picked meanwhile, one picture", async () => {
    const before = at();
    const writes = fieldsOf();
    const patched = vi.spyOn(writes, "onPatchCoalesced");
    pick({ color: "#ff0000" }, writes);
    pick({ opacity: 0.4 }, writes);
    pick({ color: "#00ff00" }, writes);
    await read();
    expect(patched.mock.calls.map(([, , signature]) => signature)).toEqual(["h|pixels,tint"]);
    expect(inkOf(layer("h"))).toMatchObject({ path: "data:solid,#00ff00,40", fill: { mode: "solid", color: "#00ff00", opacity: 40 } });
    expect([matte.asked.length, matte.encoded, at()]).toEqual([1, 1, next(before)]);
  });

  // The history asks twice what a write makes, where another run of edits waits.
  it("is made once, whatever waits, and ends that: two steps", async () => {
    pick({ color: "#ff0000" });
    const before = at();
    fieldsOf().onPatchCoalesced("a", { opacity: 40 }, "a|opacity");
    await read();
    expect([matte.encoded, at()]).toEqual([1, next(next(before))]);
    edits.undo();
    expect([inkOf(layer("h")), layer("a").opacity]).toEqual([INK_OF_IT, 40]);
  });
});
