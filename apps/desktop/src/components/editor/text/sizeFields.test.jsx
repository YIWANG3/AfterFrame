import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import GlowSection from "./GlowSection";
import LayerInspector from "./LayerInspector";
import { ShadowFieldRow, StrokeFieldRow } from "./PaintRow";
import StickerLayerInspector from "./StickerLayerInspector";
import { newText } from "../doc/newNodes";
import { pictureOf } from "../doc/testing/overPhoto";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
vi.mock("../../../api", () => ({ default: { platform: "darwin", capabilities: {}, has: () => false, can: () => false } }));

// The number fields (or the sliders) of a panel as [min, max, value], in order.
function fields(element, type = "number") {
  const html = renderToStaticMarkup(element);
  return (html.match(new RegExp(`<input[^>]*type="${type}"[^>]*>`, "g")) || []).map((tag) =>
    ["min", "max", "value"].map((name) => Number(new RegExp(` ${name}="([^"]*)"`).exec(tag)?.[1])));
}

// Layers are shown against the output, so a crop with margins can show a size
// several times the one that was set. The field's range reaches that far, or
// the first touch of it would pull the size in.
describe("a size past its field's usual range", () => {
  const paint = { mode: "solid", color: "#000000", opacity: 1, gradient: {} };
  const stroke = (width) => <StrokeFieldRow paint={paint} availableModes={["solid"]} width={width} maxWidth={50} />;

  it("a stroke", () => {
    expect(fields(stroke(64.5))).toEqual([[0, 64.5, 64.5]]);
    expect(fields(stroke(6))).toEqual([[0, 50, 6]]);
    expect(fields(stroke(undefined))).toEqual([[0, 50, 0]]);
  });

  it("a glow", () => {
    const glow = (glowBlur) => <GlowSection layer={{ glow: true, glowBlur }} update={() => {}} />;
    expect(fields(glow(180))[0]).toEqual([0, 180, 180]);
    expect(fields(glow(24))[0]).toEqual([0, 120, 24]);
  });

  it("a shadow, to either side", () => {
    const shadow = (layer) => <ShadowFieldRow layer={layer} onChange={() => {}} />;
    expect(fields(shadow({ shadowX: -75, shadowY: 60, shadowBlur: 140 }))).toEqual([[-75, 50, -75], [-50, 60, 60], [0, 140, 140]]);
    expect(fields(shadow({ shadowX: 3, shadowY: 4, shadowBlur: 8 }))).toEqual([[-50, 50, 3], [-50, 50, 4], [0, 100, 8]]);
    // A sticker from before it had a shadow.
    expect(fields(shadow({}))).toEqual([[-50, 50, 0], [-50, 50, 0], [0, 100, 0]]);
  });

  it("a sticker's size, its slider too", () => {
    const cat = pictureOf({ src: "/cat.png", natural: { w: 9, h: 6 } }, {}, { id: "s" });
    const sticker = (width) => <StickerLayerInspector layer={{ ...cat, width }} update={() => {}} />;
    for (const type of ["number", "range"]) {
      expect(fields(sticker(3.2), type)[0]).toEqual([2, 320, 320]);
      expect(fields(sticker(0.01), type)[0]).toEqual([1, 200, 1]);
      expect(fields(sticker(0.4), type)[0]).toEqual([2, 200, 40]);
    }
  });

  it("a font size", () => {
    const text = (fontSize) => <LayerInspector layer={newText({ fontSize }, { id: "t" })} onPatchCoalesced={() => {}} />;
    expect(fields(text(3000))[0]).toEqual([8, 3000, 3000]);
    expect(fields(text(6.5))[0]).toEqual([6.5, 2000, 6.5]);
    expect(fields(text(72))[0]).toEqual([8, 2000, 72]);
  });
});
