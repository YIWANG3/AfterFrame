// The inspector of one layer: which controls for which layer, and what a field writes.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import { SliderRow } from "../../../ui";
import { setLook } from "../doc/fieldCommands";
import { setShown } from "../doc/layerCommands";
import { newText, newWash } from "../doc/newNodes";
import { RESTORE_GROUPS } from "../doc/overrides";
import { seenLeaves, shownNode } from "../doc/seenNodes";
import { having, opened as openedEdit, put } from "../doc/testing/edit";
import { pictureOf } from "../doc/testing/overPhoto";
import { lookOfKind } from "../shapes";
import { PRESETS } from "../textState";
import { PresetPreview, Section } from "./controls";
import DepthSection from "./DepthSection";
import LayerInspector from "./LayerInspector";
import OverlayLayerInspector from "./OverlayLayerInspector";
import { PaintRow } from "./PaintRow";
import RestoreDot from "./RestoreDot";
import ShapeLayerInspector from "./ShapeLayerInspector";
import StickerLayerInspector from "./StickerLayerInspector";

// The layout effects of a render, run by a test that asks for them (`commit`).
const layout = vi.hoisted(() => ({ effects: [] }));
vi.mock("react", async (original) => ({
  ...(await original()), ...(await import("../../../testing/hookHost")).hooks, useEffectEvent: (fn) => fn,
  useLayoutEffect: (effect) => { layout.effects.push(effect); },
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
vi.mock("../../../api", () => ({ default: { platform: "darwin", capabilities: {}, has: () => false, can: () => false } }));

const TEXT = newText({ text: "a" }, { id: "a" });
const STICKER = { ...pictureOf({ src: "/s.png", natural: { w: 9, h: 6 }, name: "s" }, {}, { id: "s" }), width: 0.4 };
const WASH = newWash({}, { id: "w", name: "w" });
const RECT = { id: "r", type: "shape", ...lookOfKind("rect", 200), shape: "rect" };

const opened = (props) => elementsOf(hookHost(LayerInspector, { onPatchCoalesced() {}, ...props }).tree);
const sections = (layer) => opened({ layer }).filter((el) => el.type === Section).map((el) => el.props.label);
const ofType = (props, type) => opened(props).find((el) => el.type === type);
const byTestId = (elements, testId) => elements.find((el) => el.props?.["data-testid"] === testId);

describe("the inspector of a layer", () => {
  it("is a text's sections for a text, a sticker's, a shape's or a wash's inspector for those, nothing for none", () => {
    expect(sections(TEXT)).toEqual(["text.content", "text.font", "text.fill", "text.stroke", "text.background", "text.shadow"]);
    expect(opened({ layer: STICKER }).map((el) => el.type)).toEqual(["div", StickerLayerInspector]);
    expect(opened({ layer: RECT }).map((el) => el.type)).toEqual(["div", ShapeLayerInspector]);
    expect(opened({ layer: WASH }).map((el) => el.type)).toEqual(["div", OverlayLayerInspector]);
    expect(opened({ layer: TEXT })[0].props["data-layer-inspector"]).toBe("a");
    expect(opened({ layer: null })).toEqual([]);
  });

  // Where it is on the photo, as whoever shows the inspector says: not by whether this version
  // can make a depth, one loaded counts.
  it("has the depth of the photo for a text, a sticker or a shape, as it is told, and none for a wash", () => {
    const depth = { hasSceneDepth: true, onDepthPosition() {}, onDepthCommit() {} };
    const inspectors = { text: LayerInspector, sticker: StickerLayerInspector, shape: ShapeLayerInspector };
    const sectionOf = (kind, layer, props) => {
      const elements = opened({ layer, ...props });
      const own = kind === "text" ? elements : elementsOf(hookHost(inspectors[kind], elements.find((el) => el.type === inspectors[kind]).props).tree);
      return own.filter((el) => el.type === DepthSection).map((el) => el.props);
    };
    for (const [kind, layer] of [["text", TEXT], ["sticker", STICKER], ["shape", RECT]]) {
      expect(sectionOf(kind, layer, { depth }), kind).toEqual([{ layer, ...depth }]);
      expect([sectionOf(kind, layer, { depth: null }), sectionOf(kind, layer)], kind).toEqual([[], []]);
    }
    expect(Object.keys(ofType({ layer: WASH, depth }, OverlayLayerInspector).props).sort()).toEqual(["layer", "update"]);
  });

  it("has a text's after its words, where it is seen without scrolling", () => {
    const order = opened({ layer: TEXT, depth: {} }).filter((el) => el.type === Section || el.type === DepthSection);
    expect(order.map((el) => (el.type === Section ? el.props.label : "depth"))).toEqual([
      "text.content", "depth", "text.font", "text.fill", "text.stroke", "text.background", "text.shadow",
    ]);
  });

  it("gives a picture what a logo's colour is set with", () => {
    const logoColor = { colorOf: () => null, onColor() {} };
    expect([ofType({ layer: STICKER, logoColor }, StickerLayerInspector).props.logoColor, ofType({ layer: STICKER }, StickerLayerInspector).props.logoColor]).toEqual([logoColor, null]);
  });

  it("writes a field of its one layer as one step with what follows of the same fields", () => {
    const onPatchCoalesced = vi.fn();
    const { update } = ofType({ layer: STICKER, onPatchCoalesced }, StickerLayerInspector).props;
    update("s", { width: 0.5 });
    update("s", { shadowY: 1, shadowX: 2 });
    const fill = () => ({});
    update("s", fill, ["tint", "pixels"]);
    expect(onPatchCoalesced.mock.calls).toEqual([
      ["s", { width: 0.5 }, "s|width"],
      ["s", { shadowY: 1, shadowX: 2 }, "s|shadowX,shadowY"],
      ["s", fill, "s|pixels,tint"],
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
    expect(onPatchCoalesced.mock.calls.map(([, patch]) => patch)).toEqual([{ fillEnabled: false }, { opacity: 30 }, { fillEnabled: true }]);
  });
});

// A text the user hid is still one to edit (doc/seenNodes.js shownNode), in the numbers the
// panel shows.
describe("the inspector of a hidden text", () => {
  it("is a text's, and what is written there is of the text, which stays hidden", () => {
    const edits = openedEdit({ s1: { w: 3000, h: 2000 } });
    edits.record(having({ geometry: { crop: { cx: 0.75, cy: 0.5, w: 0.5, h: 1 } } }));
    put(edits, [newText({ text: "a", anchor: { u: 0.8, v: 0.6 }, fontSize: 40 }, { id: "a" })]);
    const layerOf = () => shownNode(edits.live.doc, "a", edits.contextOf(edits.live.doc));
    const shown = layerOf();
    // Half as wide a picture: twice as large a text.
    expect(shown.fontSize).toBe(80);
    edits.command((doc) => setShown(doc, ["a"], false));
    expect(layerOf()).toEqual({ ...shown, visible: false });
    expect(sections(layerOf())).toEqual(sections(TEXT));
    const onPatchCoalesced = (id, patch, signature) => edits.commandCoalesced(signature, (doc, head) => (
      setLook(doc, id, patch, { ctx: edits.contextOf(doc), head })
    ));
    const [content] = opened({ layer: layerOf(), onPatchCoalesced }).filter((el) => el.type === Section);
    content.props.children.props.onChange("Typed");
    edits.flushLayerCommit();
    expect(layerOf()).toEqual({ ...shown, visible: false, text: "Typed" });
    expect(seenLeaves(edits.live.doc, edits.contextOf(edits.live.doc).layout)).toEqual([]);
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
  const SHAPE_GROUPS = { rect: ["fill", "stroke", "corner", "opacity", "shadow"], star: ["fill", "stroke", "corner", "corners", "inner", "opacity", "shadow"], line: ["stroke", "opacity", "shadow"] };
  const element = (changed) => () => ({ restorable: true, changed, detach: { ok: true, reason: null } });
  // The dots in a tree, in a heading, a label or a row's end too.
  const dotsIn = (node) => {
    if (Array.isArray(node)) return node.flatMap(dotsIn);
    if (!node?.props) return [];
    return node.type === RestoreDot ? [node.props] : Object.values(node.props).flatMap(dotsIn);
  };
  const dotsOf = (props) => {
    const { tree } = hookHost(LayerInspector, { onPatchCoalesced() {}, onRestoreField() {}, ...props });
    const own = elementsOf(tree).find((el) => [StickerLayerInspector, ShapeLayerInspector].includes(el.type));
    return dotsIn(own ? hookHost(own.type, own.props).tree : tree);
  };
  const groups = (dots) => dots.map(({ group }) => group);
  const drawn = (props) => hookHost(RestoreDot, { group: "size", field: "Size", isShown: true, onRestore() {}, ...props }).tree;

  beforeEach(() => { layout.effects = []; });

  it("has one for each group of its fields: a text's by its controls, a logo's and a shape's by theirs", () => {
    for (const layer of [TEXT, { ...TEXT, fillEnabled: false }]) expect(groups(dotsOf({ layer, elementOf: element([]) }))).toEqual(TEXT_GROUPS);
    expect(groups(dotsOf({ layer: LOGO, elementOf: element([]) }))).toEqual(LOGO_GROUPS);
    for (const [shape, own] of Object.entries(SHAPE_GROUPS)) {
      expect(groups(dotsOf({ layer: { id: "frame/shape", type: "shape", ...lookOfKind(shape, 200), shape }, elementOf: element([]) })), shape).toEqual(own);
    }
    // A logo's colour is put back by the first of its colours (LogoColors).
    const all = new Set([...TEXT_GROUPS, ...LOGO_GROUPS, ...SHAPE_GROUPS.star, "logoColor"]);
    expect([...all].sort()).toEqual(Object.keys(RESTORE_GROUPS).sort());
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
