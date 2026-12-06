// The inspector of one layer, which the Text and the Frame panels show: which controls for
// which layer, and what a field writes.

import { describe, expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../testing/hookHost";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import { Section } from "./controls";
import LayerInspector from "./LayerInspector";
import OverlayLayerInspector from "./OverlayLayerInspector";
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

describe("the inspector of a layer", () => {
  it("is a text's sections for a text, a sticker's or a wash's inspector for those, nothing for none", () => {
    expect(sections(TEXT)).toEqual(["text.content", "text.font", "text.fill", "text.stroke", "text.background", "text.shadow"]);
    expect(opened({ layer: STICKER }).map((el) => el.type)).toEqual([StickerLayerInspector]);
    expect(opened({ layer: WASH }).map((el) => el.type)).toEqual([OverlayLayerInspector]);
    expect(opened({ layer: null })).toEqual([]);
  });

  it("lets a sticker be set in the depth only as it is told", () => {
    const of = (hasSceneDepth) => opened({ layer: STICKER, hasSceneDepth })[0].props.hasSceneDepth;
    expect([of(true), of(false), opened({ layer: STICKER })[0].props.hasSceneDepth]).toEqual([true, false, false]);
  });

  it("writes a field of its one layer as one step with what follows of the same fields", () => {
    const onPatchCoalesced = vi.fn();
    const { update } = opened({ layer: STICKER, onPatchCoalesced })[0].props;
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
});
