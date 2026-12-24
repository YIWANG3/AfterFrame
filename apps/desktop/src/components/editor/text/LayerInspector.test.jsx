// The inspector of one layer, which the Text and the Frame panels show: which controls for
// which layer, and what a field writes.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import { SliderRow } from "../../../ui";
import { createEditHistory } from "../doc/editHistory";
import { writeHiddenNode } from "../doc/hiddenLayers";
import { setShown } from "../doc/layerCommands";
import { RESTORE_GROUPS } from "../doc/overrides";
import { shownView } from "../doc/testing/shownView";
import { inspectedOf } from "../inspect/inspected";
import { BASE_STATE } from "../state/editorStateModel";
import { createDefaultLayer, createOverlayLayer, createStickerLayer, PRESETS } from "../textState";
import { PresetPreview, Section } from "./controls";
import DepthPositionSection from "./DepthPositionSection";
import LayerInspector from "./LayerInspector";
import OverlayLayerInspector from "./OverlayLayerInspector";
import { PaintRow } from "./PaintRow";
import RestoreDot from "./RestoreDot";
import StickerLayerInspector from "./StickerLayerInspector";

// The layout effects of a render, run by a test that asks for them (`commit`).
const layout = vi.hoisted(() => ({ effects: [] }));
vi.mock("react", async (original) => ({
  ...(await original()), ...(await import("../../../testing/hookHost")).hooks, useEffectEvent: (fn) => fn,
  useLayoutEffect: (effect) => { layout.effects.push(effect); },
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));

const TEXT = createDefaultLayer({ id: "a", text: "a" });
const STICKER = { ...createStickerLayer({ stickerPath: "/s.png", naturalWidth: 9, naturalHeight: 6, sourceLabel: "s" }), id: "s" };
const WASH = { ...createOverlayLayer({ sourceLabel: "w" }), id: "w" };

const opened = (props) => elementsOf(hookHost(LayerInspector, { onPatchCoalesced() {}, ...props }).tree);
const sections = (layer) => opened({ layer }).filter((el) => el.type === Section).map((el) => el.props.label);
const ofType = (props, type) => opened(props).find((el) => el.type === type);
const byTestId = (elements, testId) => elements.find((el) => el.props?.["data-testid"] === testId);

describe("the inspector of a layer", () => {
  it("is a text's sections for a text, a sticker's or a wash's inspector for those, nothing for none", () => {
    expect(sections(TEXT)).toEqual(["text.content", "text.font", "text.fill", "text.stroke", "text.background", "text.shadow"]);
    expect(opened({ layer: STICKER }).map((el) => el.type)).toEqual(["div", StickerLayerInspector]);
    expect(opened({ layer: WASH }).map((el) => el.type)).toEqual(["div", OverlayLayerInspector]);
    expect(opened({ layer: TEXT })[0].props["data-layer-inspector"]).toBe("a");
    expect(opened({ layer: null })).toEqual([]);
  });

  it("lets a sticker be set in the depth only as it is told", () => {
    const of = (hasSceneDepth) => ofType({ layer: STICKER, hasSceneDepth }, StickerLayerInspector).props.hasSceneDepth;
    expect([of(true), of(false), ofType({ layer: STICKER }, StickerLayerInspector).props.hasSceneDepth]).toEqual([true, false, false]);
    const [onDepthPosition, onDepthCommit] = [() => {}, () => {}];
    expect(ofType({ layer: STICKER, hasSceneDepth: true, onDepthPosition, onDepthCommit }, StickerLayerInspector).props)
      .toMatchObject({ onDepthPosition, onDepthCommit });
    const sticker = (hasSceneDepth) => elementsOf(hookHost(StickerLayerInspector, { layer: STICKER, update() {}, hasSceneDepth, onDepthPosition }).tree);
    expect(sticker(true).find((el) => el.type === DepthPositionSection).props).toEqual({ layer: STICKER, onDepthPosition, onDepthCommit: undefined });
    expect(sticker(false).some((el) => el.type === DepthPositionSection)).toBe(false);
  });

  // Where the photo has its depth and the text is on it, as whoever shows the inspector says
  // (hasSceneDepth): not by whether this version can make one, a depth loaded counts.
  it("has a text's place in the depth after its words, as it is told", () => {
    const withDepth = opened({ layer: TEXT, hasSceneDepth: true }).filter((el) => el.type === Section || el.type === DepthPositionSection);
    expect(withDepth.map((el) => (el.type === Section ? el.props.label : "depth"))).toEqual([
      "text.content", "depth", "text.font", "text.fill", "text.stroke", "text.background", "text.shadow",
    ]);
    expect(opened({ layer: TEXT, hasSceneDepth: false }).some((el) => el.type === DepthPositionSection)).toBe(false);
    expect(opened({ layer: WASH, hasSceneDepth: true }).some((el) => el.type === DepthPositionSection)).toBe(false);
  });

  it("writes a place in the depth by the layer's id, from 0 to 1, a drag one step its release ends", () => {
    const [onDepthPosition, onDepthCommit] = [vi.fn(), () => {}];
    const at = (zPosition) => elementsOf(hookHost(DepthPositionSection, { layer: { ...TEXT, zPosition }, onDepthPosition, onDepthCommit }).tree)
      .find((el) => el.type === SliderRow).props;
    expect(at(0.4)).toMatchObject({ min: 0, max: 100, value: 40, suffix: "%", testId: "depth-position", ariaLabel: "text.depthPosition", onCommit: onDepthCommit });
    expect(at(undefined).value).toBe(100);
    at(1).onChange(25);
    expect(onDepthPosition.mock.calls).toEqual([["a", 0.25]]);
  });

  it("writes a field of its one layer as one step with what follows of the same fields", () => {
    const onPatchCoalesced = vi.fn();
    const { update } = ofType({ layer: STICKER, onPatchCoalesced }, StickerLayerInspector).props;
    update("s", { scale: 0.5 });
    update("s", { shadowY: 1, shadowX: 2 });
    const fill = () => ({});
    update("s", fill, ["stickerPath", "handwriting"]);
    expect(onPatchCoalesced.mock.calls).toEqual([
      [{ s: { scale: 0.5 } }, "s|scale"],
      [{ s: { shadowY: 1, shadowX: 2 } }, "s|shadowX,shadowY"],
      [{ s: fill }, "s|handwriting,stickerPath"],
    ]);
  });

  it("turns a text's fill off and on, its opacity still there with it off", () => {
    const onPatchCoalesced = vi.fn();
    const fillOf = (layer) => opened({ layer, onPatchCoalesced })
      .find((el) => el.type === Section && el.props.label === "text.fill").props;
    const on = fillOf(TEXT);
    expect([on.right.props.on, on.children.type]).toEqual([true, PaintRow]);
    on.right.props.onChange();
    const off = fillOf({ ...TEXT, fillEnabled: false, opacity: 70 });
    expect([off.right.props.on, off.children.type, off.children.props.value]).toEqual([false, SliderRow, 70]);
    off.children.props.onChange(30);
    off.right.props.onChange();
    expect(onPatchCoalesced.mock.calls.map(([patch]) => patch.a)).toEqual([{ fillEnabled: false }, { opacity: 30 }, { fillEnabled: true }]);
  });
});

// A text the user hid is still one to edit (inspect/inspected.js), in the numbers the panel
// shows.
describe("the inspector of a hidden text", () => {
  it("is a text's, and what is written there is of the text, which stays hidden", () => {
    const view = shownView({ s1: { w: 3000, h: 2000 }, crop: { x: 0.5, y: 0, width: 0.5, height: 1 } });
    let zoom = 1;
    const edits = createEditHistory({ get: () => ({ zoom }), set: (next) => { zoom = next.zoom; } });
    edits.setPhoto({ s1: { w: 3000, h: 2000 }, source: null });
    edits.record(BASE_STATE);
    edits.commitLayers([createDefaultLayer({ id: "a", text: "a", x: 0.3, y: 0.6, fontSize: 40 })]);
    const [shown] = view.toDisplay(edits.layers);
    edits.command((doc) => setShown(doc, ["a"], false));
    const layerOf = () => view.toDisplay([inspectedOf(edits.live.doc, "a", edits.live.transition)])[0];
    expect(layerOf()).toEqual(shown);
    expect(sections(layerOf())).toEqual(sections(TEXT));
    const onPatchCoalesced = (patches, signature) => edits.commandCoalesced(signature, (doc, head) => (
      writeHiddenNode(doc, "a", patches.a, { view, head, transition: edits.live.transition })
    ));
    const [content] = opened({ layer: layerOf(), onPatchCoalesced }).filter((el) => el.type === Section);
    content.props.children.props.onChange("Typed");
    edits.flushLayerCommit();
    expect(layerOf()).toEqual({ ...shown, text: "Typed" });
    expect(edits.layers).toEqual([]);
  });
});

// A template's element: over its inspector, Restore and Detach (docs/edit-document.md 3.9, U2).
describe("the inspector of a template's element", () => {
  // keyboardFocused asks whether a button has the keyboard's focus: these are clicked.
  beforeEach(() => { vi.stubGlobal("Element", class {}); });
  afterEach(() => { vi.unstubAllGlobals(); });

  const element = (detach = { ok: true, reason: null }, restorable = true) => () => ({ restorable, changed: [], detach });
  const row = (props) => {
    const elements = opened(props);
    return { restore: byTestId(elements, "instance-restore"), detach: byTestId(elements, "instance-detach"), elements };
  };

  it("has Restore and Detach over its controls, and any other layer has neither", () => {
    const { restore, detach, elements } = row({ layer: TEXT, elementOf: (id) => (id === "a" ? element()() : null) });
    expect([restore.props.children[1], detach.props.children[1]]).toEqual(["instance.restore", "instance.detach"]);
    // The row is the first thing in it, before its first section.
    const root = elements[0];
    expect(elementsOf(root.props.children[0]).some((el) => el === restore)).toBe(true);
    expect(elements.indexOf(restore)).toBeLessThan(elements.findIndex((el) => el.type === Section));
    for (const layer of [TEXT, STICKER, WASH]) {
      expect(row({ layer }).restore).toBeUndefined();
      expect(row({ layer, elementOf: () => null }).detach).toBeUndefined();
    }
    expect(row({ layer: STICKER, elementOf: element() }).restore).toBeDefined();
    expect(row({ layer: WASH, elementOf: element() }).detach).toBeDefined();
  });

  it("restores only what is changed, and says why what can't be restored or detached can't", () => {
    const unchanged = row({ layer: TEXT, elementOf: element(undefined, false) }).restore.props;
    expect(unchanged).toMatchObject({ disabled: true, title: "instance.restoreNone" });
    expect(unchanged.className).not.toContain("pointer-events-none");
    expect(row({ layer: TEXT, elementOf: element() }).restore.props).toMatchObject({ disabled: false, title: undefined });
    const titled = (reason) => row({ layer: TEXT, elementOf: element({ ok: false, reason }) }).detach.props;
    expect(titled("scrim")).toMatchObject({ disabled: true, title: "instance.detachScrim" });
    expect(titled("logo-on-photo")).toMatchObject({ disabled: true, title: "instance.detachLogo" });
    expect(titled("not-laid-out")).toMatchObject({ disabled: true, title: "instance.detachNotReady" });
    expect(row({ layer: TEXT, elementOf: element() }).detach.props).toMatchObject({ disabled: false, title: undefined });
    // Greyed, it still takes the pointer, or its title would not show.
    expect(titled("scrim").className).not.toContain("pointer-events-none");
  });

  it("restores and detaches the element it is of", () => {
    const [onRestoreElement, onDetachElement] = [vi.fn(), vi.fn(() => true)];
    const { restore, detach } = row({ layer: TEXT, elementOf: element(), onRestoreElement, onDetachElement });
    restore.props.onClick({ currentTarget: {} });
    detach.props.onClick({ currentTarget: {} });
    expect([onRestoreElement.mock.calls, onDetachElement.mock.calls]).toEqual([[["a"]], [["a"]]]);
  });
});

// Beside a control of a template's element, a dot where its field is changed, which puts it
// back (doc/overrides.js RESTORE_GROUPS).
describe("the dots of a template's element", () => {
  const LOGO = { ...STICKER, id: "frame/logo" };
  const TEXT_GROUPS = ["words", "font", "weight", "decoration", "size", "tracking", "lineHeight", "fill", "opacity", "stroke", "background", "shadow", "glow"];
  const LOGO_GROUPS = ["logo", "height", "opacity", "outline", "shadow", "glow"];
  const element = (changed) => () => ({ restorable: true, changed, detach: { ok: true, reason: null } });
  // The dots in a tree, in a heading, a label or a row's end too.
  const dotsIn = (node) => {
    if (Array.isArray(node)) return node.flatMap(dotsIn);
    if (!node?.props) return [];
    return node.type === RestoreDot ? [node.props] : Object.values(node.props).flatMap(dotsIn);
  };
  const dotsOf = (props) => {
    const { tree } = hookHost(LayerInspector, { onPatchCoalesced() {}, onRestoreField() {}, ...props });
    const sticker = elementsOf(tree).find((el) => el.type === StickerLayerInspector);
    return dotsIn(sticker ? hookHost(StickerLayerInspector, sticker.props).tree : tree);
  };
  const groups = (dots) => dots.map(({ group }) => group);
  const drawn = (props) => hookHost(RestoreDot, { group: "size", field: "Size", isShown: true, onRestore() {}, ...props }).tree;

  beforeEach(() => { layout.effects = []; });

  it("has one for each group of its fields: a text's by its controls, a logo's by its", () => {
    expect([...new Set([...TEXT_GROUPS, ...LOGO_GROUPS])].sort()).toEqual(Object.keys(RESTORE_GROUPS).sort());
    for (const layer of [TEXT, { ...TEXT, fillEnabled: false }]) expect(groups(dotsOf({ layer, elementOf: element([]) }))).toEqual(TEXT_GROUPS);
    expect(groups(dotsOf({ layer: LOGO, elementOf: element([]) }))).toEqual(LOGO_GROUPS);
  });

  it("shows those of what is changed, and says which field each puts back", () => {
    const shown = (layer, changed) => dotsOf({ layer, elementOf: element(changed) }).filter(({ isShown }) => isShown).map(({ group, field }) => [group, field]);
    expect(shown(TEXT, ["words", "size", "glow"])).toEqual([["words", "text.content"], ["size", "text.size"], ["glow", "text.glow"]]);
    expect(shown(TEXT, ["weight", "decoration", "tracking", "lineHeight"])).toEqual([
      ["weight", "text.weight"], ["decoration", "text.decoration"], ["tracking", "text.letterSpacing"], ["lineHeight", "text.lineHeight"],
    ]);
    expect(shown(LOGO, ["height", "logo"])).toEqual([["logo", "layers.names.logo"], ["height", "text.size"]]);
    expect(shown(TEXT, [])).toEqual([]);
  });

  it("has none for any other layer, nor where no field can be restored alone", () => {
    for (const layer of [TEXT, STICKER]) {
      expect(dotsOf({ layer })).toEqual([]);
      expect(dotsOf({ layer, elementOf: element(["size", "height"]), onRestoreField: undefined })).toEqual([]);
    }
  });

  it("is a button only where it is shown, titled by the field, and gives its group and itself", () => {
    const onRestore = vi.fn();
    expect(drawn({ isShown: false })).toBeNull();
    const button = drawn({ onRestore }).props;
    expect([button["data-testid"], button.title]).toEqual(["restore-size", "instance.restoreField"]);
    const currentTarget = {};
    button.onClick({ currentTarget });
    expect(onRestore.mock.calls).toEqual([["size", currentTarget]]);
  });

  // The page's: which control has the focus, and those there are in the inspector.
  function page() {
    class Control {
      constructor(name) { Object.assign(this, { name, disabled: false, byPointer: false }); }
      hasAttribute() { return this.byPointer; }
      focus() { globalThis.document.activeElement = this; }
    }
    vi.stubGlobal("Element", Control);
    vi.stubGlobal("document", { activeElement: null });
    const root = {
      controls: ["textarea", "dot", "disabled", "font", "size"].map((name) => new Control(name)),
      contains: (control) => root.controls.includes(control),
      querySelectorAll: () => root.controls.filter(({ disabled }) => !disabled),
      querySelector: () => root.querySelectorAll()[0] ?? null,
    };
    return { root, of: (name) => root.controls.find((control) => control.name === name), focused: () => globalThis.document.activeElement?.name ?? null };
  }
  afterEach(() => { vi.unstubAllGlobals(); });

  // The dot pressed, and what it did drawn: the dot is gone, and so is what `gone` names.
  function press(on, gone = []) {
    const { root, of, focused } = on;
    const calls = [];
    const host = hookHost(LayerInspector, {
      layer: TEXT, onPatchCoalesced() {}, elementOf: element(["words", "size"]), onRestoreField: (...args) => calls.push(args),
    });
    host.tree.props.ref.current = root;
    const dot = of("dot");
    dotsIn(host.tree).find(({ group }) => group === "words").onRestore("words", dot);
    root.controls = root.controls.filter((control) => control !== dot && !gone.includes(control.name));
    if (globalThis.document.activeElement === dot) globalThis.document.activeElement = null;
    layout.effects = [];
    host.render();
    layout.effects.forEach((effect) => effect());
    return { calls, focused: focused() };
  }

  it("puts back its group of the element; pressed from the keys, the focus goes on to the control after it", () => {
    const on = page();
    on.of("dot").focus();
    on.of("disabled").disabled = true;
    expect(press(on)).toEqual({ calls: [["a", "words"]], focused: "font" });
  });

  it("goes on to the next one still there, and with none to the first of the inspector", () => {
    const next = page();
    next.of("dot").focus();
    expect(press(next, ["disabled", "font"]).focused).toBe("size");
    const none = page();
    none.of("dot").focus();
    expect(press(none, ["disabled", "font", "size"]).focused).toBe("textarea");
  });

  it("pressed with the pointer, leaves the focus where that puts it", () => {
    const on = page();
    on.of("dot").focus();
    on.of("dot").byPointer = true;
    expect(press(on)).toEqual({ calls: [["a", "words"]], focused: null });
  });
});

describe("a preset's tile", () => {
  it("has hollow letters where the preset's fill is off (Ghost), and its colour or its gradient's clear letters else", () => {
    const colourOf = (preset) => elementsOf(hookHost(PresetPreview, { preset }).tree).map((el) => el.props?.style?.color).find(Boolean);
    for (const preset of PRESETS) {
      const { fillEnabled, fillMode, fillColor } = preset.style;
      expect(colourOf(preset), preset.name).toBe(!fillEnabled || fillMode === "gradient" ? "transparent" : fillColor);
    }
    expect(PRESETS.filter(({ style }) => !style.fillEnabled).map(({ name }) => name)).toEqual(["Ghost"]);
  });
});
