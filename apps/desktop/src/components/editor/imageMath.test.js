import { describe, expect, it } from "vitest";
import { bakeLayersIntoCrop, layersFromDisplay, layersToDisplay } from "./imageMath";
import { LAYER_SIZE_FIELDS } from "./layerSizeFields";

// 2000×1000, cropped to 1200×600: the composed output with these margins is
// 1200 + 0.4 × 600 = 1440 px wide, so a stored size is 2000 / 1440 as big there.
const preview = { width: 2000, height: 1000 };
const crop = { x: 0.2, y: 0.2, width: 0.6, height: 0.6 };
const pad = { top: 0.1, right: 0.2, bottom: 0.1, left: 0.2 };
const K = 2000 / 1440;

const text = {
  id: "t", type: "text", text: "Tokyo", x: 0.5, y: 0.5, tracking: 0.05, opacity: 90,
  fontSize: 100, strokeWidth: 2, shadowX: 3, shadowY: 4, shadowBlur: 8, glow: true, glowBlur: 24, glowIntensity: 2,
};
const sticker = {
  id: "s", type: "sticker", x: 0.4, y: 0.6, scale: 0.2, outlineWidth: 6, opacity: 100,
  shadowX: 1, shadowY: 8, shadowBlur: 20, glow: true, glowBlur: 30,
};
const overlay = { id: "o", type: "overlay", mode: "solid", opacity: 40 };

describe("a layer's sizes against the output it is laid out on", () => {
  it("a margin and a crop rescale every size together, the glow and a sticker's shadow too", () => {
    const [t, s, o] = layersToDisplay([text, sticker, overlay], preview, crop, pad);
    for (const field of LAYER_SIZE_FIELDS.text) expect(t[field], field).toBeCloseTo(text[field] * K, 9);
    for (const field of LAYER_SIZE_FIELDS.sticker) expect(s[field], field).toBeCloseTo(sticker[field] * K, 9);
    expect(s.scale).toBeCloseTo(sticker.scale * K, 9);
    // Nothing else is a size: not a share of the font size, not the outline
    // (in pixels of the sticker's picture).
    expect(t).toMatchObject({ tracking: 0.05, opacity: 90, glowIntensity: 2, text: "Tokyo" });
    expect(s).toMatchObject({ outlineWidth: 6, opacity: 100 });
    expect(s).not.toHaveProperty("fontSize");
    expect(o).toEqual(overlay);
  });

  it("what the panels edit comes back to storage as it was", () => {
    const back = layersFromDisplay(layersToDisplay([text, sticker, overlay], preview, crop, pad), preview, crop, pad);
    [text, sticker].forEach((layer, i) => {
      for (const [key, value] of Object.entries(layer)) {
        if (typeof value === "number") expect(back[i][key], key).toBeCloseTo(value, 9);
        else expect(back[i][key], key).toBe(value);
      }
    });
    expect(back[2]).toEqual(overlay);
  });

  it("without margins the output is the photo: sizes stay as they are, crop or not", () => {
    for (const c of [null, crop]) {
      const [t, s] = layersToDisplay([text, sticker], preview, c, null);
      expect(t).toEqual(text);
      expect(s).toEqual(sticker);
    }
  });

  it("a layer without a glow radius gets the one it is drawn with", () => {
    const { glowBlur: _t, ...bareText } = text;
    const { glowBlur: _s, shadowBlur: _b, scale: _c, ...bareSticker } = sticker;
    const [t, s] = layersToDisplay([bareText, bareSticker], preview, crop, pad);
    expect(t.glowBlur).toBeCloseTo(24 * K, 9);
    expect(s.glowBlur).toBeCloseTo(24 * K, 9);
    expect(s.shadowBlur).toBe(0);
    expect(s.scale).toBeCloseTo(0.4 * K, 9);
  });

  it("baked into a crop, the sizes are against the crop's width", () => {
    const [t, s, o] = bakeLayersIntoCrop([text, sticker, overlay], preview, crop, {});
    for (const field of LAYER_SIZE_FIELDS.text) expect(t[field], field).toBeCloseTo(text[field] / 0.6, 9);
    for (const field of LAYER_SIZE_FIELDS.sticker) expect(s[field], field).toBeCloseTo(sticker[field] / 0.6, 9);
    expect(s.scale).toBeCloseTo(sticker.scale / 0.6, 9);
    expect(o).toEqual(overlay);
  });
});
