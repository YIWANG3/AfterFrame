import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../testing/hookHost";
import SelectionHandles from "./components/SelectionHandles";
import StickerOutlineCanvas from "./components/StickerOutlineCanvas";
import TextCanvas, { editBoxPlace } from "./TextCanvas";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../testing/hookHost")).hooks }));

// 1920 px wide, so a size is shown at its own number of pixels.
const imageRect = { x: 0, y: 0, width: 1920, height: 1080 };
const text = { id: "t", type: "text", text: "Tokyo", x: 0.3, y: 0.3, rotation: 0, fontSize: 72 };
const sticker = { id: "s", type: "sticker", stickerPath: "", naturalWidth: 10, naturalHeight: 10, x: 0.3, y: 0.3, rotation: 0, scale: 0.4 };

let listeners;
beforeEach(() => {
  listeners = {};
  vi.stubGlobal("window", {
    addEventListener: (name, fn) => { listeners[name] = fn; },
    removeEventListener: (name) => { delete listeners[name]; },
  });
});
afterEach(() => vi.unstubAllGlobals());

function host(layers, onPatch) {
  const canvas = hookHost(TextCanvas, {
    tool: "text", layers, selectedIds: new Set([layers[0].id]), imageRect,
    onSelectionChange() {}, onPatch, onLayersCommit: vi.fn(),
  });
  const { props } = elementsOf(canvas.tree).find((e) => e.props.layer?.id === layers[0].id);
  return { canvas, props };
}

// Drags the layer's `type` handle ("move", "resize", "rotate") from `at`
// through each point, and returns what it changed on the way: id → fields.
function dragPatches(layer, type, at, ...points) {
  const patches = [];
  const { canvas, props } = host([layer, { ...text, id: "other", x: 0.8 }], (patch) => patches.push(patch));
  const pointer = ([clientX, clientY]) => ({ clientX, clientY, stopPropagation() {}, preventDefault() {} });
  props.onDragStart(pointer(at), type);
  for (const point of points) listeners.pointermove(pointer(point));
  listeners.pointerup(pointer(points.at(-1) ?? at));
  expect(canvas.props.onLayersCommit).toHaveBeenCalledTimes(1);
  return patches;
}
const dragLayer = (layer, ...drag) => dragPatches(layer, ...drag).map((patches) => ({ ...layer, ...patches[layer.id] }));

describe("what a gesture changes", () => {
  const [from, to] = [[700, 400], [900, 500]];

  it("is where the dragged layer is, its angle or its size, and nothing else", () => {
    expect(dragPatches(text, "move", from, to)).toEqual([{ t: { x: expect.closeTo(0.3 + 200 / 1920, 9), y: expect.closeTo(0.3 + 100 / 1080, 9) } }]);
    expect(dragPatches(text, "rotate", from, to)).toEqual([{ t: { rotation: expect.any(Number) } }]);
    expect(dragPatches(text, "resize", from, to)).toEqual([{ t: { fontSize: expect.any(Number) } }]);
    expect(dragPatches(sticker, "resize", from, to)).toEqual([{ s: { scale: expect.any(Number) } }]);
  });

  it("is the text that was typed, as one step, and nothing where none was", () => {
    const onPatch = vi.fn();
    const { canvas, props } = host([text], onPatch);
    props.onEditBlur(undefined);
    expect([onPatch, canvas.props.onLayersCommit].map(({ mock }) => mock.calls.length)).toEqual([0, 0]);
    props.onEditBlur("Kyoto");
    expect(onPatch.mock.calls).toEqual([[{ t: { text: "Kyoto" } }]]);
    expect(canvas.props.onLayersCommit).toHaveBeenCalledTimes(1);
  });

  // The inline editor is not rendered again: it ends with the handler it began with.
  it("is the text alone, though the layer was changed while it was typed", () => {
    const onPatch = vi.fn();
    const { canvas, props } = host([text], onPatch);
    props.onDoubleClick();
    canvas.render({ layers: [{ ...text, fontSize: 123 }] });
    props.onEditBlur("Kyoto");
    expect(onPatch.mock.calls).toEqual([[{ t: { text: "Kyoto" } }]]);
  });
});

describe("the box of a text that is edited", () => {
  const layerEl = (canvas) => elementsOf(canvas.tree).find((e) => e.props.layer?.id === "t").props;

  it("goes by the edge the layer is pinned to, and its width, as editing began", () => {
    const pinnedSide = vi.fn(() => "right");
    const canvas = hookHost(TextCanvas, {
      tool: "frame", layers: [text], selectedIds: new Set(), imageRect, onSelectionChange() {}, onPatch() {}, pinnedSide,
    });
    expect(layerEl(canvas).editFrom).toBe(null);
    layerEl(canvas).onDoubleClick(240);
    canvas.render();
    expect(pinnedSide.mock.calls).toEqual([["t"]]);
    expect([layerEl(canvas).isEditing, layerEl(canvas).editFrom]).toEqual([true, { pinned: "right", width: 240 }]);
    // Asked once: what it is pinned to now is no matter while it is edited.
    canvas.render({ layers: [{ ...text, text: "Kyoto" }] });
    expect(pinnedSide).toHaveBeenCalledTimes(1);
  });

  it("grows from that edge, and from its middle where it is pinned to its middle or turned", () => {
    expect(editBoxPlace({ px: 500, pinned: "left", width: 240 })).toEqual({ left: 380, transform: "translate(0, -50%)", transformOrigin: "left center" });
    expect(editBoxPlace({ px: 500, pinned: "right", width: 240 })).toEqual({ left: 620, transform: "translate(-100%, -50%)", transformOrigin: "right center" });
    const middle = { left: 500, transform: "translate(-50%, -50%) rotate(0deg)", transformOrigin: undefined };
    for (const pinned of ["center", null]) expect(editBoxPlace({ px: 500, pinned, width: 240 })).toEqual(middle);
    expect(editBoxPlace({ px: 500 })).toEqual(middle);
    expect(editBoxPlace({ px: 500, rotation: 12, pinned: "left", width: 240 })).toEqual({ ...middle, transform: "translate(-50%, -50%) rotate(12deg)" });
  });
});

describe("a press on a layer that goes nowhere", () => {
  it("does not round a resized text to a whole size", () => {
    expect(dragLayer({ ...text, fontSize: 72 / 0.37 }, "resize", [700, 400], [700, 400])).toEqual([]);
  });

  it("does not snap a layer that is near a guide, or a rotation near a right angle", () => {
    expect(dragLayer({ ...text, x: 0.501 }, "move", [960, 324], [960, 324])).toEqual([]);
    expect(dragLayer({ ...text, rotation: 1.5 }, "rotate", [576, 200], [576, 200])).toEqual([]);
  });

  it("a drag that comes back to where it began puts the layer back", () => {
    const applied = dragLayer({ ...text, x: 0.31, y: 0.4 }, "move", [600, 400], [640, 440], [600, 400]);
    expect(applied).toHaveLength(2);
    expect(applied[1]).toMatchObject({ x: 0.31, y: 0.4 });
  });
});

describe("resizing a layer shown past the usual limits", () => {
  // From 100 px right of the layer's centre (576, 324), in to 90 px of it.
  const inward = (layer) => dragLayer(layer, "resize", [676, 324], [666, 324]).at(-1);
  const outward = (layer) => dragLayer(layer, "resize", [676, 324], [776, 324]).at(-1);

  it("a large text shrinks from its own size", () => {
    expect(inward({ ...text, fontSize: 3000 }).fontSize).toBe(2700);
    expect(outward({ ...text, fontSize: 3000 }).fontSize).toBe(3000);
  });

  it("a large sticker shrinks from its own size", () => {
    expect(inward({ ...sticker, scale: 3 }).scale).toBeCloseTo(2.7, 9);
    expect(outward({ ...sticker, scale: 3 }).scale).toBe(3);
  });

  it("a small one does not grow when it is made smaller", () => {
    expect(inward({ ...text, fontSize: 6.5 }).fontSize).toBe(6.5);
    expect(inward({ ...sticker, scale: 0.01 }).scale).toBe(0.01);
  });

  it("the usual limits hold for every other layer", () => {
    expect(outward({ ...text, fontSize: 1500 }).fontSize).toBe(2000);
    expect(outward({ ...sticker, scale: 1.5 }).scale).toBe(2);
    expect(inward({ ...text, fontSize: 8 }).fontSize).toBe(8);
    expect(inward({ ...sticker, scale: 0.02 }).scale).toBe(0.02);
  });
});

// A text dragged into a margin is the artboard's, and back onto the photo the photo's
// (docs/edit-document.md 13.3 item 8): it comes in another place among the others and
// without its depth, and is the element it was, so nothing of it is drawn anew.
describe("a layer that changes hands", () => {
  it("is drawn by the element it was drawn by, once, keyed by its id", () => {
    const words = { ...text, id: "w", zPosition: 0.5 };
    const canvas = hookHost(TextCanvas, {
      tool: "text", layers: [words, sticker], selectedIds: new Set(["w"]), imageRect, onSelectionChange() {}, onPatch() {},
    });
    const wrappers = () => elementsOf(canvas.tree)
      .filter((el) => el.props["data-editor-layer-wrapper"])
      .map((el) => [el.key, el.props["data-editor-layer-wrapper"]]);
    expect(wrappers()).toEqual([["w", "w"], ["s", "s"]]);
    canvas.render({ layers: [sticker, { ...words, y: 0.95, zPosition: 1 }] });
    expect(wrappers()).toEqual([["s", "s"], ["w", "w"]]);
  });
});

// What the layers panel says of a layer, on the canvas (docs/edit-document.md 8.2, 8.4).
describe("a layer locked, hovered, or toggled into the selection", () => {
  const canvasOf = (props) => hookHost(TextCanvas, {
    tool: "text", layers: [text, sticker], selectedIds: new Set(["t", "s"]), imageRect, onSelectionChange: vi.fn(), onPatch() {}, ...props,
  });
  const wrapper = (canvas, id) => elementsOf(canvas.tree).find((el) => el.props["data-editor-layer-wrapper"] === id);
  const layerEl = (canvas, id) => elementsOf(canvas.tree).find((el) => el.props.layer?.id === id);
  // A layer's element as it is drawn, and whether it has the handles that resize and turn it.
  const handles = (element) => elementsOf(hookHost(element.type, element.props).tree).some((el) => el.type === SelectionHandles);
  const pointer = (mods = {}) => ({ clientX: 10, clientY: 10, stopPropagation: vi.fn(), preventDefault: vi.fn(), ...mods });

  it("locked, lets the pointer through to what is under it, shows no handles and is not dragged", () => {
    const canvas = canvasOf({ lockedIds: new Set(["t", "s"]) });
    for (const id of ["t", "s"]) {
      expect(wrapper(canvas, id).props).toMatchObject({ "data-layer-locked": "true", className: "[&_*]:!pointer-events-none" });
      expect(handles(layerEl(canvas, id))).toBe(false);
      layerEl(canvas, id).props.onDragStart(pointer(), "move");
    }
    expect(listeners.pointermove).toBeUndefined();
    const free = canvasOf();
    expect(wrapper(free, "t").props["data-layer-locked"]).toBeUndefined();
    expect([handles(layerEl(free, "t")), handles(layerEl(free, "s"))]).toEqual([true, true]);
  });

  it("⌘ or Ctrl click adds a layer to the selection or takes it away, as ⇧ does; a plain one selects it alone", () => {
    for (const mod of ["shiftKey", "metaKey", "ctrlKey"]) {
      const canvas = canvasOf({ selectedIds: new Set(["t"]) });
      layerEl(canvas, "s").props.onSelect(pointer({ [mod]: true }));
      layerEl(canvas, "t").props.onSelect(pointer({ [mod]: true }));
      expect(canvas.props.onSelectionChange.mock.calls).toEqual([[new Set(["t", "s"])], [new Set()]]);
      // The drag it begins does not take the selection back to the one.
      layerEl(canvas, "s").props.onDragStart(pointer({ [mod]: true }), "move");
      expect(canvas.props.onSelectionChange).toHaveBeenCalledTimes(2);
      listeners.pointerup(pointer());
    }
    const canvas = canvasOf({ selectedIds: new Set(["t"]) });
    layerEl(canvas, "s").props.onSelect(pointer());
    expect(canvas.props.onSelectionChange.mock.calls).toEqual([[new Set(["s"])]]);
  });

  it("the pointer over one says so; one hovered, here or on its row, is outlined unless it is selected", () => {
    const onHover = vi.fn();
    const canvas = canvasOf({ selectedIds: new Set(["t"]), hoverId: "s", onHover });
    layerEl(canvas, "t").props.hover.onPointerEnter();
    layerEl(canvas, "t").props.hover.onPointerLeave();
    expect(onHover.mock.calls).toEqual([["t", true], ["t", false]]);
    expect([layerEl(canvas, "s").props.hovered, layerEl(canvas, "t").props.hovered]).toEqual([true, false]);
    canvas.render({ hoverId: "t" });
    expect([layerEl(canvas, "s").props.hovered, layerEl(canvas, "t").props.hovered]).toEqual([false, false]);
    const drawn = hookHost(layerEl(canvas, "s").type, { ...layerEl(canvas, "s").props, hovered: true }).tree;
    expect(drawn.props.style.outline).toBe("1px solid rgba(210, 160, 90, 0.5)");
  });
});

// A sticker's outline as the save draws it (render/stickerOutline): a canvas under its
// picture, which is the <img> it was; and the sticker is its picture's shape.
describe("a sticker's outline and shape", () => {
  // Its picture decoded: not the size its layer says (a library entry's, its outline not
  // counted), and loading.
  const decoded = { complete: true, naturalWidth: 924, naturalHeight: 324, decode: async () => {} };
  const loading = { complete: false, naturalWidth: 0, naturalHeight: 0, decode: () => new Promise(() => {}) };
  const outlined = { ...sticker, id: "o", stickerPath: "/cat.png", naturalWidth: 900, naturalHeight: 300, outlineWidth: 8, outlineColor: "#ff0000", outlineOpacity: 50 };
  const canvasOf = (layers, picture) => hookHost(TextCanvas, {
    tool: "text", layers, selectedIds: new Set(), imageRect, onSelectionChange() {}, onPatch: vi.fn(), onLayersCommit: vi.fn(),
    stickerPicture: (path) => (path === "/cat.png" ? picture : null),
  });
  const drawn = (layer, picture) => {
    const el = elementsOf(canvasOf([layer], picture).tree).find((e) => e.props.layer?.id === layer.id);
    return elementsOf(hookHost(el.type, el.props).tree);
  };

  it("is a canvas under the sticker's picture, of the picture decoded, and no filter", () => {
    const els = drawn(outlined, decoded);
    const outline = els.findIndex((e) => e.type === StickerOutlineCanvas);
    const img = els.findIndex((e) => e.type === "img");
    expect(els[outline].props).toEqual({ picture: decoded, width: 768, height: (768 * 324) / 924, outlineWidth: 8, color: "rgba(255,0,0,0.5)" });
    expect(outline).toBeLessThan(img);
    expect(els[img].props).toMatchObject({ src: "media:///cat.png", style: { position: "relative", objectFit: "contain" } });
    expect(els.filter((e) => ["svg", "filter", "feMorphology", "image"].includes(e.type))).toEqual([]);
  });

  it("is none without a width, and none until the picture is decoded: the <img> is all there is", () => {
    for (const [layer, picture] of [[{ ...outlined, outlineWidth: 0 }, decoded], [outlined, loading], [outlined, null]]) {
      const els = drawn(layer, picture);
      expect(els.map((e) => e.type).filter((type) => type !== "div")).toEqual(["img"]);
    }
  });

  it("the sticker is its picture's shape, and until that is decoded the shape its layer says", () => {
    const box = (picture) => drawn(outlined, picture)[0].props.style;
    expect(box(decoded)).toMatchObject({ width: "768px", height: `${(768 * 324) / 924}px` });
    expect(box(loading)).toMatchObject({ width: "768px", height: `${768 / 3}px` });
  });

  it("another is snapped to by the edges of its picture's shape", () => {
    // Dragged down from a text at the photo's middle line, by a px less than to where the
    // sticker's bottom edge would be by the shape its layer says.
    const below = { ...outlined, y: 0.3, scale: 0.2 };
    const half = (h) => (0.2 * 1920 * h) / 2 / 1080;
    const moving = { ...text, id: "t", y: 0.6 };
    const patches = [];
    const canvas = canvasOf([moving, below], decoded);
    canvas.render({ onPatch: (patch) => patches.push(patch), selectedIds: new Set(["t"]) });
    const { props } = elementsOf(canvas.tree).find((e) => e.props.layer?.id === "t");
    const to = 0.3 + half(324 / 924) + 0.001;
    props.onDragStart({ clientX: 500, clientY: 0.6 * 1080, stopPropagation() {}, preventDefault() {} }, "move");
    listeners.pointermove({ clientX: 500, clientY: to * 1080, stopPropagation() {}, preventDefault() {} });
    listeners.pointerup({ clientX: 500, clientY: to * 1080 });
    expect(patches.at(-1).t.y).toBeCloseTo(0.3 + half(324 / 924), 9);
    expect(half(1 / 3)).not.toBeCloseTo(half(324 / 924), 3);
  });
});
