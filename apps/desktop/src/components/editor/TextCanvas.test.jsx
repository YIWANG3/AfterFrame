import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../testing/hookHost";
import SelectionHandles from "./components/SelectionHandles";
import TextCanvas, { editBoxPlace, typedText } from "./TextCanvas";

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

// What stageSelection.js says of these selected, each a layer by itself, and what the editor
// answers of a press that picks them.
const movedOf = (...leaves) => ({ ids: leaves, leaves, isOne: leaves.length === 1 });
const selectionOf = (...leaves) => ({ moved: movedOf(...leaves), hasHandles: leaves.length > 0, outlined: leaves.length > 1 ? leaves : [] });
const pressed = (...leaves) => ({ drags: true, released: null, moved: movedOf(...leaves) });
const at = ([clientX, clientY], more) => ({
  clientX, clientY, button: 0, shiftKey: false, metaKey: false, ctrlKey: false, stopPropagation() {}, preventDefault() {}, ...more,
});

function canvasWith(layers, more) {
  return hookHost(TextCanvas, {
    tool: "text", layers, selection: selectionOf(), imageRect, onPick: vi.fn((id) => pressed(id)), onSelect: vi.fn(), onOpen: vi.fn(() => true),
    onPatch: vi.fn(), onLayersCommit: vi.fn(), onGestureStart: vi.fn(), onGesture: vi.fn(), onGestureEnd: vi.fn(), ...more,
  });
}
const layerEl = (canvas, id) => elementsOf(canvas.tree).find((e) => e.props.layer?.id === id);

function host(layers, more) {
  const canvas = canvasWith(layers, { selection: selectionOf(layers[0].id), ...more });
  return { canvas, props: layerEl(canvas, layers[0].id).props };
}

// Drags the layer ("move") or its `type` handle ("resize", "rotate") from `from` through each
// point, and returns how far it was by each.
function dragMoves(layer, type, from, ...points) {
  const { canvas, props } = host([layer, { ...text, id: "other", x: 0.8 }]);
  if (type === "move") props.onPress(at(from));
  else props.onHandle(at(from), type);
  for (const point of points) listeners.pointermove(at(point));
  listeners.pointerup(at(points.at(-1) ?? from));
  const { onGestureStart, onGesture, onGestureEnd, onPatch } = canvas.props;
  // It begins once it goes anywhere, and ends whether it did or not.
  expect(onGestureStart.mock.calls).toEqual(onGesture.mock.calls.length ? [[[layer.id]]] : []);
  expect(onGestureEnd).toHaveBeenCalledTimes(1);
  expect(onPatch).not.toHaveBeenCalled();
  // Only what is dragged can go to the other side.
  for (const [, options] of onGesture.mock.calls) expect(!!options?.moving).toBe(type === "move");
  return onGesture.mock.calls.map(([moves]) => moves);
}
// And the layer after each.
const movedBy = (layer, { dx = 0, dy = 0, k = 1, turn = 0 }) => ({
  ...layer, x: layer.x + dx, y: layer.y + dy, rotation: layer.rotation + turn,
  ...(layer.type === "sticker" ? { scale: layer.scale * k } : { fontSize: layer.fontSize * k }),
});
const dragLayer = (layer, ...drag) => dragMoves(layer, ...drag).map((move) => movedBy(layer, move));

describe("what a gesture changes", () => {
  const [from, to] = [[700, 400], [900, 500]];

  it("is where the dragged layer is, its angle or its size, and nothing else", () => {
    expect(dragMoves(text, "move", from, to)).toEqual([{ dx: expect.closeTo(200 / 1920, 9), dy: expect.closeTo(100 / 1080, 9) }]);
    expect(dragMoves(text, "rotate", from, to)).toEqual([{ turn: expect.any(Number) }]);
    expect(dragMoves(text, "resize", from, to)).toEqual([{ k: expect.any(Number) }]);
    expect(dragMoves(sticker, "resize", from, to)).toEqual([{ k: expect.any(Number) }]);
  });

  it("is all of the way from where it was pressed, each time", () => {
    const moves = dragMoves(text, "move", from, [750, 440], [800, 480]);
    expect(moves.map(({ dx }) => dx)).toEqual([expect.closeTo(50 / 1920, 9), expect.closeTo(100 / 1920, 9)]);
    // A text is a whole size.
    const [grown] = dragLayer(text, "resize", [676, 324], [741, 324]);
    expect(grown.fontSize).toBe(119);
  });

  it("is the text that was typed, as one step, and nothing where none was", () => {
    const onPatch = vi.fn();
    const { canvas, props } = host([text], { onPatch });
    props.onEditBlur(undefined);
    expect([onPatch, canvas.props.onLayersCommit].map(({ mock }) => mock.calls.length)).toEqual([0, 0]);
    props.onEditBlur("Kyoto");
    expect(onPatch.mock.calls).toEqual([[{ t: { text: "Kyoto" } }]]);
    expect(canvas.props.onLayersCommit).toHaveBeenCalledTimes(1);
  });

  // What the inline editor's losing the focus writes is its words, whatever else changed.
  it("is the text alone, though the layer was changed while it was typed", () => {
    const onPatch = vi.fn();
    const { canvas, props } = host([text], { onPatch });
    props.onDoubleClick();
    canvas.render({ layers: [{ ...text, fontSize: 123 }] });
    props.onEditBlur("Kyoto");
    expect(onPatch.mock.calls).toEqual([[{ t: { text: "Kyoto" } }]]);
  });
});

describe("the box of a text that is edited", () => {
  const typed = (canvas) => layerEl(canvas, "t").props;

  // The edge as a fraction of the output's width, as a layer's x (R5's C5): where it is on the
  // stage at any zoom, and where the layer canvas grows the words typed from.
  it("goes by the edge the layer is pinned to, where it was as editing began", () => {
    const pinnedSide = vi.fn(() => "right");
    const canvas = canvasWith([text], { tool: "frame", pinnedSide });
    expect(typed(canvas).editFrom).toBe(null);
    typed(canvas).onDoubleClick(240);
    canvas.render();
    expect(pinnedSide.mock.calls).toEqual([["t"]]);
    expect([typed(canvas).isEditing, typed(canvas).editFrom]).toEqual([true, { pinned: "right", edge: 0.3 + 240 / (2 * 1920) }]);
    // Asked once: what it is pinned to now is no matter while it is edited.
    canvas.render({ layers: [{ ...text, text: "Kyoto" }] });
    expect(pinnedSide).toHaveBeenCalledTimes(1);
  });

  it("grows from that edge, and from its middle where it is pinned to its middle or turned", () => {
    expect(editBoxPlace({ px: 500, pinned: "left", edgePx: 380 })).toEqual({ left: 380, transform: "translate(0, -50%)", transformOrigin: "left center" });
    expect(editBoxPlace({ px: 500, pinned: "right", edgePx: 620 })).toEqual({ left: 620, transform: "translate(-100%, -50%)", transformOrigin: "right center" });
    const middle = { left: 500, transform: "translate(-50%, -50%) rotate(0deg)", transformOrigin: undefined };
    for (const pinned of ["center", null]) expect(editBoxPlace({ px: 500, pinned, edgePx: 380 })).toEqual(middle);
    expect(editBoxPlace({ px: 500 })).toEqual(middle);
    expect(editBoxPlace({ px: 500, pinned: "left", edgePx: null })).toEqual(middle);
    expect(editBoxPlace({ px: 500, rotation: 12, pinned: "left", edgePx: 380 })).toEqual({ ...middle, transform: "translate(-50%, -50%) rotate(12deg)" });
  });

  it("keeps that edge where it is on the output as the stage is zoomed", () => {
    const canvas = canvasWith([text], { tool: "frame", pinnedSide: () => "left" });
    typed(canvas).onDoubleClick(240);
    canvas.render({ imageRect: { ...imageRect, width: 3840, height: 2160 } });
    const { editFrom, imageWidth } = typed(canvas);
    expect(editFrom.edge * imageWidth).toBeCloseTo(2 * (0.3 * 1920 - 120), 9);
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

  it("one an agent gave no size stays without", () => {
    for (const none of [{ ...text, fontSize: 0 }, { ...sticker, scale: 0 }]) {
      expect(dragMoves(none, "resize", [676, 324], [776, 324])).toEqual([{ k: 1 }]);
    }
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
    const canvas = canvasWith([words, sticker], { selection: selectionOf("w") });
    const wrappers = () => elementsOf(canvas.tree)
      .filter((el) => el.props["data-editor-layer-wrapper"])
      .map((el) => [el.key, el.props["data-editor-layer-wrapper"]]);
    expect(wrappers()).toEqual([["w", "w"], ["s", "s"]]);
    canvas.render({ layers: [sticker, { ...words, y: 0.95, zPosition: 1 }] });
    expect(wrappers()).toEqual([["s", "s"], ["w", "w"]]);
  });
});

// What the layers panel says of a layer, on the canvas (docs/edit-document.md 8.2, 8.4), and
// what a press on it does. What is chosen by one is the editor's (layers/picking.js).
describe("a layer locked, pressed, hovered, or selected", () => {
  const canvasOf = (props) => canvasWith([text, sticker], { selection: selectionOf("t"), ...props });
  const wrapper = (canvas, id) => elementsOf(canvas.tree).find((el) => el.props["data-editor-layer-wrapper"] === id);
  // A layer's element as it is drawn, whether it has the handles that resize and turn it, and
  // its outline.
  const drawn = (canvas, id) => elementsOf(hookHost(layerEl(canvas, id).type, layerEl(canvas, id).props).tree);
  const handles = (canvas, id) => drawn(canvas, id).some((el) => el.type === SelectionHandles);
  const outline = (canvas, id) => drawn(canvas, id)[0].props.style.outline;

  it("locked, lets the pointer through to what is under it, shows no handles and is not dragged", () => {
    const canvas = canvasOf({ lockedIds: new Set(["t", "s"]), selection: selectionOf() });
    for (const id of ["t", "s"]) {
      expect(wrapper(canvas, id).props).toMatchObject({ "data-layer-locked": "true", className: "[&_*]:!pointer-events-none" });
      expect(handles(canvas, id)).toBe(false);
      layerEl(canvas, id).props.onPress(at([10, 10]));
    }
    expect(canvas.props.onPick).not.toHaveBeenCalled();
    expect(listeners.pointermove).toBeUndefined();
    const free = canvasOf();
    expect(wrapper(free, "t").props["data-layer-locked"]).toBeUndefined();
    expect(handles(free, "t")).toBe(true);
    expect(handles(canvasOf({ selection: selectionOf("s") }), "s")).toBe(true);
  });

  it("pressed, tells the editor which, and with ⇧, ⌘ (Ctrl) or both; what it took out of the selection is not dragged", () => {
    const onPick = vi.fn(() => ({ ...pressed("t"), drags: false }));
    const canvas = canvasOf({ onPick });
    for (const mods of [{}, { shiftKey: true }, { metaKey: true }, { ctrlKey: true }, { shiftKey: true, metaKey: true }]) {
      layerEl(canvas, "s").props.onPress(at([10, 10], mods));
    }
    const how = (toggle, deep) => ["s", { toggle, deep }];
    expect(onPick.mock.calls).toEqual([how(false, false), how(true, false), how(false, true), how(false, true), how(true, true)]);
    expect(listeners.pointermove).toBeUndefined();
  });

  it("let go of where it was pressed, chooses what the editor said: not once it was dragged, by another button, or taken by the page", () => {
    const only = new Set(["t"]);
    const canvas = canvasOf({ onPick: () => ({ ...pressed("t", "s"), released: only }) });
    const press = (mods) => layerEl(canvas, "t").props.onPress(at([600, 300], mods));
    press();
    expect(canvas.props.onSelect).not.toHaveBeenCalled();
    listeners.pointerup(at([600, 300]));
    expect(canvas.props.onSelect.mock.calls).toEqual([[only]]);
    press();
    listeners.pointermove(at([640, 320]));
    listeners.pointermove(at([600, 300]));
    listeners.pointerup(at([600, 300]));
    press();
    listeners.pointercancel(at([600, 300]));
    press({ button: 2 });
    listeners.pointerup(at([600, 300]));
    expect(canvas.props.onSelect).toHaveBeenCalledTimes(1);
    // Neither of a press that says nothing is to be chosen.
    canvas.render({ onPick: () => pressed("t") });
    press();
    listeners.pointerup(at([600, 300]));
    expect(canvas.props.onSelect).toHaveBeenCalledTimes(1);
  });

  it("taken by the page in the middle of a drag, stays where it is by then", () => {
    const canvas = canvasOf();
    layerEl(canvas, "t").props.onPress(at([600, 300]));
    listeners.pointermove(at([640, 320]));
    listeners.pointercancel(at([640, 320]));
    expect([canvas.props.onGesture.mock.calls.length, canvas.props.onGestureEnd.mock.calls.length, Object.keys(listeners)]).toEqual([1, 1, []]);
  });

  it("double-clicked, a text or a sticker, asks the editor, and is typed in where it says so", () => {
    const onOpen = vi.fn(() => false);
    const canvas = canvasOf({ onOpen });
    for (const id of ["t", "s"]) drawn(canvas, id)[0].props.onDoubleClick(at([10, 10]));
    canvas.render();
    expect([onOpen.mock.calls, layerEl(canvas, "t").props.isEditing]).toEqual([[["t"], ["s"]], false]);
    onOpen.mockReturnValue(true);
    drawn(canvas, "t")[0].props.onDoubleClick(at([10, 10]));
    canvas.render();
    expect(layerEl(canvas, "t").props.isEditing).toBe(true);
    expect(canvas.props.onSelect).not.toHaveBeenCalled();
  });

  it("the pointer over one says so; what is hovered is outlined, and each of several that are selected, which have no handles", () => {
    const onHover = vi.fn();
    const canvas = canvasOf({ hovered: ["s"], onHover });
    layerEl(canvas, "t").props.hover.onPointerEnter();
    layerEl(canvas, "t").props.hover.onPointerLeave();
    expect(onHover.mock.calls).toEqual([["t", true], ["t", false]]);
    expect([outline(canvas, "s"), outline(canvas, "t")]).toEqual(["1px solid rgba(210, 160, 90, 0.5)", undefined]);
    canvas.render({ hovered: [], selection: selectionOf("t", "s") });
    for (const id of ["t", "s"]) expect([outline(canvas, id), handles(canvas, id)]).toEqual(["1px solid rgb(210, 160, 90)", false]);
  });

  it("an empty place pressed lets go of all of it", () => {
    vi.stubGlobal("document", { activeElement: null });
    const canvas = canvasOf();
    canvas.tree.props.onPointerDown({ target: canvas, currentTarget: canvas });
    expect(canvas.props.onSelect.mock.calls).toEqual([[new Set()]]);
  });
});

// Several, or what is in a group: `ids` what goes, `leaves` what of it is on the stage.
describe("several dragged together", () => {
  // Two texts and a sticker of 100 px across and 96 px down, none on a line of the photo's.
  const box = (id, x, y) => ({ ...sticker, id, x: x / 1920, y: y / 1080, scale: 100 / 1920, naturalWidth: 100, naturalHeight: 96 });
  const [a, b, c] = [box("a", 300, 300), box("b", 520, 340), box("c", 1000, 700)];
  const moved = { ids: ["g"], leaves: ["a", "b"], isOne: false };
  const canvasOf = (layers, onPick = () => ({ drags: true, released: null, moved })) => canvasWith(layers, { onPick });
  const line = (canvas, axis) => elementsOf(canvas.tree).find((e) => e.props["data-snap-guide"] === axis)?.props.style[axis === "x" ? "left" : "top"];

  it("are what the editor said goes, as far as the pointer went", () => {
    const canvas = canvasOf([a, b, c]);
    layerEl(canvas, "a").props.onPress(at([300, 300]));
    listeners.pointermove(at([337, 321]));
    listeners.pointerup(at([337, 321]));
    expect(canvas.props.onGestureStart.mock.calls).toEqual([[["g"]]]);
    expect(canvas.props.onGesture.mock.calls).toEqual([[{ dx: expect.closeTo(37 / 1920, 12), dy: expect.closeTo(21 / 1080, 12) }, { moving: true }]]);
    expect(canvas.props.onGestureEnd).toHaveBeenCalledTimes(1);
  });

  it("snap by the box about them to what does not go, never to one of themselves", () => {
    // From 250 to 570 across. Its right edge 4 px left of the left edge of c (950).
    const canvas = canvasOf([a, b, c]);
    layerEl(canvas, "b").props.onPress(at([520, 340]));
    listeners.pointermove(at([520 + 376, 340 + 40]));
    canvas.render();
    expect([line(canvas, "x"), line(canvas, "y")]).toEqual([expect.closeTo(950, 9), undefined]);
    expect(canvas.props.onGesture.mock.lastCall[0].dx).toBeCloseTo(380 / 1920, 12);
    // Its middle across (410) 3 px from c's middle (1000): that of neither of the two.
    listeners.pointermove(at([520 + 587, 340 + 40]));
    canvas.render();
    expect(line(canvas, "x")).toBeCloseTo(1000, 9);
    expect(canvas.props.onGesture.mock.lastCall[0].dx).toBeCloseTo(590 / 1920, 12);
    listeners.pointerup(at([0, 0]));
    // By a px either way, where they lie on their own lines: nothing holds them there.
    canvas.props.onGesture.mockClear();
    layerEl(canvas, "b").props.onPress(at([520, 340]));
    for (const d of [1, 2, 3, 4]) listeners.pointermove(at([520 + d, 340 + d]));
    expect(canvas.props.onGesture.mock.calls.map(([{ dx }]) => Math.round(dx * 1920 * 1e6) / 1e6)).toEqual([1, 2, 3, 4]);
  });

  it("snap by where the corners of one that is turned are", () => {
    // b on its side: 96 across, 100 down, so the box ends at 568.
    const canvas = canvasOf([a, { ...b, rotation: 90 }, c]);
    layerEl(canvas, "a").props.onPress(at([300, 300]));
    listeners.pointermove(at([300 + 384, 340]));
    canvas.render();
    expect(line(canvas, "x")).toBeCloseTo(950, 9);
    expect(canvas.props.onGesture.mock.lastCall[0].dx).toBeCloseTo(382 / 1920, 12);
  });
});

// The hit boxes (R5's C4): what a layer looks like is the stage's layer canvas's
// (PlanCanvas's LayerCanvas), under them. A box holds no picture, canvas, filter or mask
// and has none of the layer's opacity; a sticker's is its picture's shape, a text's its
// words laid out, transparent. What the outline, the shadows and the depth were checked
// for here is the compositor's (render/layerCompositor.test.js) and e2e 184's.
describe("a layer's hit box and a sticker's shape", () => {
  // Its picture decoded: not the size its layer says (a library entry's, its outline not
  // counted), and loading.
  const decoded = { complete: true, naturalWidth: 924, naturalHeight: 324, decode: async () => {} };
  const loading = { complete: false, naturalWidth: 0, naturalHeight: 0, decode: () => new Promise(() => {}) };
  const outlined = { ...sticker, id: "o", stickerPath: "/cat.png", naturalWidth: 900, naturalHeight: 300, outlineWidth: 8, outlineColor: "#ff0000", outlineOpacity: 50 };
  const canvasOf = (layers, picture) => canvasWith(layers, { stickerPicture: (path) => (path === "/cat.png" ? picture : null) });
  const drawn = (layer, picture) => {
    const el = layerEl(canvasOf([layer], picture), layer.id);
    return elementsOf(hookHost(el.type, el.props).tree);
  };

  const effects = {
    opacity: 40, shadow: true, shadowX: 4, shadowY: 4, shadowBlur: 8, shadowColor: "#000000", shadowOpacity: 60,
    glow: true, glowColor: "#ffffff", glowOpacity: 80, glowBlur: 12, glowIntensity: 2, zPosition: 0.5,
  };
  const STYLE_OF_LOOKS = ["filter", "opacity", "maskImage", "WebkitMaskImage", "textShadow", "WebkitTextStrokeWidth", "backgroundImage", "textDecorationLine", "background"];
  const looks = (style) => STYLE_OF_LOOKS.filter((key) => style?.[key] !== undefined);

  it("holds no picture, canvas, filter or mask, even of a layer with an outline, shadows, a glow and a depth: a sticker's is its picture's shape", () => {
    const els = drawn({ ...outlined, ...effects }, decoded);
    expect(els.map((e) => e.type)).toEqual(["div"]);
    expect(els[0].props.style).toMatchObject({ width: "768px", height: `${(768 * 324) / 924}px` });
    expect(looks(els[0].props.style)).toEqual([]);
    // Selected: its handles, and still nothing of how it looks.
    const canvas = canvasOf([{ ...outlined, ...effects }], decoded);
    canvas.render({ selection: selectionOf("o") });
    const el = layerEl(canvas, "o");
    const selected = elementsOf(hookHost(el.type, el.props).tree);
    expect(selected.map((e) => e.type)).toEqual(["div", SelectionHandles]);
  });

  it("holds a text's words laid out and transparent, and nothing of how they look; the wrapper no mask; a wash no box", () => {
    const styled = {
      ...text, ...effects, strokeEnabled: true, strokeWidth: 4, strokeMode: "gradient", fillMode: "gradient",
      gradientFrom: "#ff0000", gradientTo: "#0000ff", bgMode: "solid", bgColor: "#102030", underline: true, italic: true, tracking: 0.1,
    };
    const els = drawn(styled, null);
    expect(els.map((e) => e.type)).toEqual(["div", "div"]);
    const [box, words] = els.map((e) => e.props.style);
    expect(looks(box)).toEqual([]);
    expect(words).toMatchObject({ color: "transparent", fontSize: "72px", fontStyle: "italic", whiteSpace: "pre", letterSpacing: `${0.1 * 72}px` });
    expect(looks(words)).toEqual([]);
    expect(els[1].props.children).toBe("Tokyo");
    const wash = { id: "w", type: "overlay", mode: "solid", color: "#000000", opacity: 50, edge: "bottom", coverage: 0.5 };
    const all = elementsOf(canvasOf([styled, wash], null).tree);
    const wrappers = all.filter((e) => e.props["data-editor-layer-wrapper"]);
    expect(wrappers.map((e) => e.props["data-editor-layer-wrapper"])).toEqual(["t"]);
    expect(looks(wrappers[0].props.style)).toEqual([]);
    expect(all.filter((e) => e.type === "img" || e.type === "canvas" || e.type === "svg" || e.props["data-editor-layer-type"])).toEqual([]);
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
    const moves = [];
    const canvas = canvasOf([moving, below], decoded);
    canvas.render({ onGesture: (move) => moves.push(move) });
    const to = 0.3 + half(324 / 924) + 0.001;
    layerEl(canvas, "t").props.onPress(at([500, 0.6 * 1080]));
    listeners.pointermove(at([500, to * 1080]));
    listeners.pointerup(at([500, to * 1080]));
    expect(0.6 + moves.at(-1).dy).toBeCloseTo(0.3 + half(324 / 924), 9);
    expect(half(1 / 3)).not.toBeCloseTo(half(324 / 924), 3);
  });
});

// Where a layer is drawn is the plan's (R5 plan 丙4): its box is there, at the plan's angle
// and size; what a drag gives is how far the pointer went (丙5), for the layer's own place to
// go as far, and it snaps by where the boxes are drawn.
describe("a layer placed by the plan", () => {
  const other = { ...text, id: "other", x: 0.8, y: 0.3 };
  // Drawn elsewhere than the layers say: a text 2/1920 of the output to the right and
  // larger, turned, a sticker smaller.
  const placed = new Map([
    ["t", { ...text, x: 0.5, y: 0.45, rotation: 10, fontSize: 80 }],
    ["s", { ...sticker, x: 0.6, y: 0.7, rotation: -5, scale: 0.3 }],
    ["other", { ...other, x: 0.8 + 2 / 1920 }],
  ]);
  const canvasOf = (layers, props = {}) => canvasWith(layers, { selection: selectionOf("t"), placed, ...props });
  const propsOf = (canvas, id) => layerEl(canvas, id).props;

  it("has its hit box where the plan draws it, at its angle and size; one the plan has not, where the layers say", () => {
    const canvas = canvasOf([text, sticker, { ...text, id: "loose", x: 0.2, y: 0.25 }]);
    expect(propsOf(canvas, "t")).toMatchObject({ px: 0.5 * 1920, py: 0.45 * 1080, fontSize: 80, layer: { rotation: 10, text: "Tokyo" } });
    expect(propsOf(canvas, "s")).toMatchObject({ px: 0.6 * 1920, py: 0.7 * 1080, layer: { rotation: -5, scale: 0.3 } });
    expect(propsOf(canvas, "loose")).toMatchObject({ px: 0.2 * 1920, py: 0.25 * 1080, fontSize: 72 });
    // What it is drawn with that is no place or size is the layer's own.
    expect(propsOf(canvas, "t").layer).toMatchObject({ x: 0.5, y: 0.45, fontSize: 80, text: "Tokyo" });
  });

  it("goes as far as the pointer went", () => {
    const moves = [];
    const canvas = canvasOf([text, other], { onGesture: (move) => moves.push(move) });
    propsOf(canvas, "t").onPress(at([960, 486]));
    listeners.pointermove(at([960 + 37, 486 + 21]));
    listeners.pointerup(at([997, 507]));
    expect(moves).toEqual([{ dx: expect.closeTo(37 / 1920, 12), dy: expect.closeTo(21 / 1080, 12) }]);
  });

  it("snaps by where the boxes are drawn, and the line is there", () => {
    const moves = [];
    const canvas = canvasOf([text, other], { onGesture: (move) => moves.push(move) });
    const otherAt = placed.get("other").x;
    // Dragged until its middle, as drawn, is 3 px left of the other's, as drawn.
    const dx = (otherAt - 0.5) * 1920 - 3;
    propsOf(canvas, "t").onPress(at([960, 486]));
    listeners.pointermove(at([960 + dx, 486]));
    canvas.render();
    const line = elementsOf(canvas.tree).find((e) => e.props.style?.width === 1);
    expect(line.props.style.left).toBeCloseTo(otherAt * 1920, 9);
    listeners.pointerup(at([960 + dx, 486]));
    // Moved as far as its drawn middle went to the other's drawn middle.
    expect(moves.at(-1).dx).toBeCloseTo(otherAt - 0.5, 12);
  });

  // Its edges are those of the box drawn, at the plan's size: drawn twice as large as its
  // own, its top snaps to the other's bottom as drawn, where its own size would be 24 px
  // from any line.
  it("snaps by its edges where it is drawn, at the size it is drawn", () => {
    const moves = [];
    const half = (fontSize) => (1.2 * fontSize) / 2; // a line's half height, in px
    const twice = new Map([
      ["t", { ...text, x: 0.5, y: 0.45, fontSize: 80 }],
      ["other", { ...other, y: 0.3 + 4 / 1080 }],
    ]);
    const canvas = canvasOf([{ ...text, fontSize: 40 }, other], { placed: twice, onGesture: (move) => moves.push(move) });
    const bottom = (0.3 * 1080 + 4) + half(72);
    // Dragged until its top, as drawn, is 3 px under the other's bottom, as drawn; 100 px
    // across, clear of every line that way.
    const dy = bottom + 3 + half(80) - 0.45 * 1080;
    propsOf(canvas, "t").onPress(at([960, 486]));
    listeners.pointermove(at([960 + 100, 486 + dy]));
    canvas.render();
    const line = elementsOf(canvas.tree).find((e) => e.props["data-snap-guide"] === "y");
    expect(line?.props.style.top).toBeCloseTo(bottom, 9);
    listeners.pointerup(at([1060, 486 + dy]));
    // Moved as far as its top, as drawn, went to the other's bottom.
    expect(moves.at(-1).dy).toBeCloseTo((bottom + half(80) - 0.45 * 1080) / 1080, 12);
  });

  it("turns and grows about where it is drawn", () => {
    const moves = [];
    const canvas = canvasOf([text], { onGesture: (move) => moves.push(move) });
    // 100 px right of where it is drawn, out to 200: twice as large, from its own size.
    propsOf(canvas, "t").onHandle(at([960 + 100, 486]), "resize");
    listeners.pointermove(at([960 + 200, 486]));
    listeners.pointerup(at([1160, 486]));
    expect(moves).toEqual([{ k: 2 }]);
    moves.length = 0;
    // A quarter turn about it, from its own angle.
    canvas.render({ layers: [{ ...text, rotation: 20 }] });
    propsOf(canvas, "t").onHandle(at([960 + 100, 486]), "rotate");
    listeners.pointermove(at([960, 486 + 100]));
    listeners.pointerup(at([960, 586]));
    expect(moves).toEqual([{ turn: 90 }]);
  });
});

// The words read back from the editor as it is typed in: its draft, and what losing the focus
// writes. The structures are those Chromium's plaintext-only editing made in R5's C5 probe P5
// (Enter, Backspace, Home and Enter, an insertText of "cd\n"), each with the number of lines
// the page showed it on: the words have as many.
describe("typedText", () => {
  const t = (data) => ({ nodeType: 3, data });
  const br = () => ({ nodeType: 1, nodeName: "BR", childNodes: [] });
  const div = (...childNodes) => ({ nodeType: 1, nodeName: "DIV", childNodes });
  const editor = (...childNodes) => ({ childNodes });
  const lines = (text) => text.split("\n").length;

  it("has the lines the page shows: a last line break makes none, nor a <br> after one", () => {
    for (const [el, shown] of [
      [editor(t("Hello")), 1],
      [editor(t("Hello"), t("\n"), t("\n")), 2],
      [editor(t("Hello"), t("\n"), t("\n"), t("\n")), 3],
      [editor(t("Hello"), t("\n"), t("\n"), t("x")), 3],
      [editor(t("Hello"), t("\n"), t("\n"), br()), 3],
      [editor(t("Hello"), t("\n"), br()), 2],
      [editor(t("Hello"), br()), 1],
      [editor(t("\n"), t("Hello"), br()), 2],
      [editor(t("\n"), t("Hello"), t("\n"), br()), 3],
      [editor(t("Abcd"), div(br())), 2],
      [editor(t("Line\n")), 1],
      [editor(t("Line\n\n")), 2],
    ]) expect(lines(typedText(el)), JSON.stringify(el)).toBe(shown);
    expect(typedText(editor(t("Hello"), t("\n"), t("\n"), t("x")))).toBe("Hello\n\nx");
    expect(typedText(editor(t("Hello"), t("\n"), t("\n")))).toBe("Hello\n");
  });

  it("puts a line break between blocks, and none before the first or after the last", () => {
    expect(typedText(editor(t("a"), div(t("b")), t("c")))).toBe("a\nb\nc");
    expect(typedText(editor(div(t("x")), div(t("y"))))).toBe("x\ny");
    expect(typedText(editor(div(t("x"))))).toBe("x");
    expect(typedText(editor())).toBe("");
  });
});
