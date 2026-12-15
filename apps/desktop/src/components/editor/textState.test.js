import { describe, expect, it } from "vitest";

import { applyPreset, createDefaultLayer, createOverlayLayer, fontWeightOf, PRESETS, pickTextStyle, TEXT_STYLE_KEYS } from "./textState";

describe("a text layer's remembered style", () => {
  it("keeps the look and leaves out the content, position and depth", () => {
    const layer = applyPreset(createDefaultLayer({ text: "Hello", x: 0.2, y: 0.8, rotation: 12, zPosition: 0.4 }), PRESETS[0]);
    const style = pickTextStyle(layer);
    expect(style.fontWeight).toBe(PRESETS[0].style.fontWeight);
    expect(style.textCase).toBe("upper");
    for (const key of ["id", "type", "text", "x", "y", "rotation", "zPosition", "preset"]) {
      expect(style).not.toHaveProperty(key);
    }
  });

  it("covers every style field a new layer has", () => {
    const fresh = createDefaultLayer();
    const style = pickTextStyle(fresh);
    for (const key of Object.keys(style)) expect(TEXT_STYLE_KEYS).toContain(key);
    // A new layer built from it looks like the one it came from.
    const copy = createDefaultLayer(style);
    for (const key of Object.keys(style)) expect(copy[key]).toEqual(fresh[key]);
  });

  it("drops values that could not have come from the editor", () => {
    expect(pickTextStyle({
      fontFamily: { evil: true },
      fontSize: -4,
      fillColor: "x".repeat(500),
      strokeWidth: Number.POSITIVE_INFINITY,
      italic: true,
    })).toEqual({ italic: true });
    expect(pickTextStyle(null)).toEqual({});
    expect(pickTextStyle("Inter")).toEqual({});
  });
});

describe("an overlay layer", () => {
  // Whose it is, the photo's or the frame's, is where its node is in the document.
  it("has only its own fields, and nothing of whose it is", () => {
    const scrim = { edge: "top", from: "rgba(0,0,0,0)", to: "rgba(0,0,0,0.45)", height: 0.3 };
    const layer = createOverlayLayer({ ...scrim, sourceLabel: "Overlay", fromPreset: true, presetId: "overlay-top", presetKey: "scrim" });
    expect(layer).toMatchObject({ type: "overlay", edge: "top", coverage: 0.3 });
    expect(layer).toEqual({ ...createOverlayLayer({ ...scrim, sourceLabel: "Overlay" }), id: layer.id });
    const own = createOverlayLayer({ sourceLabel: "Overlay", x: 0.5, tokenSource: {} });
    for (const key of ["fromPreset", "presetId", "presetKey", "x", "tokenSource"]) {
      expect(layer).not.toHaveProperty(key);
      expect(own).not.toHaveProperty(key);
    }
  });
});

// R5's C4b (audit R5D-15): one rule for the weight a text is drawn in.
describe("fontWeightOf", () => {
  it("is the text's own weight, or bold's 700 and else 400 where it says none", () => {
    expect([{ fontWeight: 300, bold: true }, { bold: true }, { bold: false }, {}].map(fontWeightOf)).toEqual([300, 700, 400, 400]);
  });
});
