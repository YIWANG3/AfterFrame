// The inspector of one layer, which the Text and the Frame panels show: which controls for
// which layer, and what a field writes.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import { SliderRow } from "../../../ui";
import { createDefaultLayer, createOverlayLayer, createStickerLayer, PRESETS } from "../textState";
import { PresetPreview, Section } from "./controls";
import DepthPositionSection from "./DepthPositionSection";
import LayerInspector from "./LayerInspector";
import OverlayLayerInspector from "./OverlayLayerInspector";
import { PaintRow } from "./PaintRow";
import StickerLayerInspector from "./StickerLayerInspector";

vi.mock("react", async (original) => ({
  ...(await original()), ...(await import("../../../testing/hookHost")).hooks, useEffectEvent: (fn) => fn,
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

// A template's element: over its inspector, Restore and Detach (docs/edit-document.md 3.9, U2).
describe("the inspector of a template's element", () => {
  // keyboardFocused asks whether a button has the keyboard's focus: these are clicked.
  beforeEach(() => { vi.stubGlobal("Element", class {}); });
  afterEach(() => { vi.unstubAllGlobals(); });

  const element = (detach = { ok: true, reason: null }, restorable = true) => () => ({ restorable, detach });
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
