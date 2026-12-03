import { describe, expect, it } from "vitest";
import { bakeLayersIntoCrop, foldDisplayEdits, layersFromDisplay, layersToDisplay } from "./imageMath";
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

describe("layers in the basis they are stored in", () => {
  it("come back as the array they are, no conversion", () => {
    const layers = [text, sticker, overlay];
    for (const p of [null, {}, { top: 0, right: 0, bottom: 0, left: 0 }]) {
      expect(layersToDisplay(layers, preview, crop, p)).toBe(layers);
      expect(layersFromDisplay(layers, preview, crop, p)).toBe(layers);
    }
  });

  it("a margin too small to see is a basis of its own", () => {
    const layers = [text];
    const [t] = layersToDisplay(layers, preview, null, { left: 1e-6 });
    expect(t).not.toBe(text);
    expect(t.x).not.toBe(text.x);
  });
});

describe("folding an edit made on the shown layers into the stored ones", () => {
  // Sizes and places whose conversion there and back is off in the last bit.
  const stored = [
    { ...text, x: 0.88, y: 0.93, fontSize: 70, strokeWidth: 8, shadowBlur: 7, glowBlur: 11 },
    { ...sticker, x: 0.23, y: 0.61, scale: 0.37, shadowBlur: 13 },
    overlay,
  ];
  const convert = (layers) => layersFromDisplay(layers, preview, crop, pad);
  const shown = layersToDisplay(stored, preview, crop, pad);
  const fold = (next) => foldDisplayEdits(next, shown, stored, convert);
  const edited = (id, patch) => shown.map((l) => (l.id === id ? { ...l, ...patch } : l));

  it("the conversion alone is not exact here", () => {
    const [t] = convert(shown);
    for (const field of ["x", "y", "fontSize", "strokeWidth"]) expect(t[field], field).not.toBe(stored[0][field]);
  });

  it("nothing edited: every layer is the stored one", () => {
    fold(shown).forEach((layer, i) => expect(layer).toBe(stored[i]));
    // Rebuilt, as the panels do with the layer they edit, but not changed.
    expect(JSON.stringify(fold(shown.map((l) => ({ ...l }))))).toBe(JSON.stringify(stored));
    expect(JSON.stringify(fold(edited("t", { text: stored[0].text })))).toBe(JSON.stringify(stored));
  });

  it("a new text leaves every other field, and their order, as they were", () => {
    const next = fold(edited("t", { text: "Kyoto" }));
    expect(JSON.stringify(next)).toBe(JSON.stringify([{ ...stored[0], text: "Kyoto" }, stored[1], stored[2]]));
    expect(next[1]).toBe(stored[1]);
    expect(next[2]).toBe(stored[2]);
  });

  it("only the fields that were edited are converted", () => {
    const [t] = fold(edited("t", { x: 0.5, fontSize: 100 * K }));
    expect(t.x).toBeCloseTo((0.2 * 2000 - 0.2 * 600 + 0.5 * 1440) / 2000, 9);
    expect(t.fontSize).toBeCloseTo(100, 9);
    expect({ ...t, x: stored[0].x, fontSize: stored[0].fontSize }).toEqual(stored[0]);
    const [, s] = fold(edited("s", { scale: 0.2 * K, shadowX: 5 * K }));
    expect(s.scale).toBeCloseTo(0.2, 9);
    expect(s.shadowX).toBeCloseTo(5, 9);
    expect({ ...s, scale: stored[1].scale, shadowX: stored[1].shadowX }).toEqual(stored[1]);
    const [, , o] = fold(edited("o", { opacity: 70 }));
    expect(o).toEqual({ ...overlay, opacity: 70 });
  });

  it("a size the layer never had is not written into it, unless it is edited", () => {
    const { glowBlur: _g, ...bare } = stored[0];
    const bareShown = layersToDisplay([bare], preview, crop, pad);
    expect(bareShown[0].glowBlur).toBeCloseTo(24 * K, 9);
    const [renamed] = foldDisplayEdits([{ ...bareShown[0], text: "Kyoto" }], bareShown, [bare], convert);
    expect(renamed).toEqual({ ...bare, text: "Kyoto" });
    const [glowing] = foldDisplayEdits([{ ...bareShown[0], glowBlur: 10 * K }], bareShown, [bare], convert);
    expect(glowing.glowBlur).toBeCloseTo(10, 9);
  });

  it("a field taken off the layer goes, a new one comes", () => {
    const { tracking: _t, ...rest } = shown[0];
    const [t] = fold([{ ...rest, preset: "Noir" }, shown[1], shown[2]]);
    const { tracking: _s, ...expected } = stored[0];
    expect(t).toEqual({ ...expected, preset: "Noir" });
  });

  it("follows added, removed and reordered layers", () => {
    const added = { ...shown[0], id: "n", text: "New" };
    const next = fold([shown[2], added, shown[0]]);
    expect(next.map((l) => l.id)).toEqual(["o", "n", "t"]);
    expect(next[0]).toBe(stored[2]);
    expect(next[2]).toBe(stored[0]);
    expect(next[1]).toEqual(convert([added])[0]);
  });

  it("in the basis they are stored in, an edit is taken as it is", () => {
    const [t] = foldDisplayEdits([{ ...stored[0], x: 0.5 }], [stored[0]], [stored[0]], (l) => layersFromDisplay(l, preview, crop, null));
    expect(t).toEqual({ ...stored[0], x: 0.5 });
  });
});
