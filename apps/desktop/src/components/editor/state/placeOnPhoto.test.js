import { describe, expect, it } from "vitest";
import { layersFromDisplay, layersToDisplay } from "../imageMath";
import { LAYER_SIZE_FIELDS } from "../layerSizeFields";
import { placeOnPhoto } from "./placeOnPhoto";

const NO_PAD = { top: 0, right: 0, bottom: 0, left: 0 };

const text = Object.freeze({
  id: "t", type: "text", text: "Tokyo", x: 0.5, y: 0.94, align: "center", tracking: 0.05, opacity: 90, fromPreset: true,
  fontSize: 40, strokeWidth: 2, shadowX: 3, shadowY: 4, shadowBlur: 8, glow: true, glowBlur: 24, glowIntensity: 2,
});
const sticker = Object.freeze({
  id: "s", type: "sticker", x: 0.25, y: 0.9, scale: 0.2, outlineWidth: 6, opacity: 100, fromPreset: true,
  shadow: true, shadowX: 1, shadowY: 8, shadowBlur: 20, glow: true, glowBlur: 30,
});
const layers = Object.freeze([text, sticker]);

// `layer` moved to x, y with every size times k; everything else as it was.
function expectPlaced(placed, layer, { x, y, k }) {
  const sizes = LAYER_SIZE_FIELDS[layer.type];
  const expected = { ...layer, x, y };
  for (const field of sizes) expected[field] = layer[field] * k;
  if (layer.type === "sticker") expected.scale = layer.scale * k;
  expect(Object.keys(placed)).toEqual(Object.keys(layer));
  for (const [key, value] of Object.entries(expected)) {
    if (typeof value === "number") expect(placed[key], key).toBeCloseTo(value, 9);
    else expect(placed[key], key).toBe(value);
  }
}

describe("placeOnPhoto: a frame's layers into stored, full-photo coords", () => {
  it("no margins, cropped to the left half: the crop's fractions become the photo's, sizes halve once", () => {
    const preview = { width: 1600, height: 1000 };
    const [t, s] = placeOnPhoto(layers, preview, { x: 0, y: 0, width: 0.5, height: 1 }, NO_PAD);
    expectPlaced(t, text, { x: 0.25, y: 0.94, k: 0.5 });
    expectPlaced(s, sticker, { x: 0.125, y: 0.9, k: 0.5 });
    expect(t.fontSize).toBeCloseTo(20, 9);
    expect(s.scale).toBeCloseTo(0.1, 9);
  });

  it("no margins, an off-centre crop: sizes are the crop's width, not its height and not twice", () => {
    const preview = { width: 2000, height: 1000 };
    const [t, s] = placeOnPhoto(layers, preview, { x: 0.2, y: 0.1, width: 0.6, height: 0.8 }, NO_PAD);
    expectPlaced(t, text, { x: 0.5, y: 0.852, k: 0.6 });
    expectPlaced(s, sticker, { x: 0.35, y: 0.82, k: 0.6 });
    // Converted a second time it would be 14.4.
    expect(t.fontSize).toBeCloseTo(24, 9);
  });

  it("no margins, a full-width crop: positions move, sizes stay", () => {
    // 1000×2000 cropped to a square in the middle, as 1:1 crops a portrait.
    const preview = { width: 1000, height: 2000 };
    const [t, s] = placeOnPhoto(layers, preview, { x: 0, y: 0.25, width: 1, height: 0.5 }, NO_PAD);
    expectPlaced(t, text, { x: 0.5, y: 0.72, k: 1 });
    expectPlaced(s, sticker, { x: 0.25, y: 0.7, k: 1 });
    // The same cut off the bottom only: the crop starts at the photo's corner.
    const [top] = placeOnPhoto([text], preview, { x: 0, y: 0, width: 1, height: 0.5 }, NO_PAD);
    expectPlaced(top, text, { x: 0.5, y: 0.47, k: 1 });
  });

  it("no margins and nothing cropped: the output is the photo, so the layers stay as they are", () => {
    const preview = { width: 1600, height: 1000 };
    for (const crop of [null, { x: 0, y: 0, width: 1, height: 1 }]) {
      const [t, s] = placeOnPhoto(layers, preview, crop, NO_PAD);
      expectPlaced(t, text, { x: text.x, y: text.y, k: 1 });
      expectPlaced(s, sticker, { x: sticker.x, y: sticker.y, k: 1 });
    }
  });

  // 2000×1000 cropped to 1200×600; with these margins the output is 1440×720,
  // the content at (120, 60) in it.
  describe("with margins", () => {
    const preview = { width: 2000, height: 1000 };
    const crop = { x: 0.2, y: 0.2, width: 0.6, height: 0.6 };
    const pad = { top: 0.1, right: 0.2, bottom: 0.1, left: 0.2 };

    it("the composed output's fractions become the photo's", () => {
      const [t, s] = placeOnPhoto(layers, preview, crop, pad);
      expectPlaced(t, text, { x: (400 + 720 - 120) / 2000, y: (200 + 676.8 - 60) / 1000, k: 0.72 });
      expectPlaced(s, sticker, { x: (400 + 360 - 120) / 2000, y: (200 + 648 - 60) / 1000, k: 0.72 });
    });

    it("is layersFromDisplay, with a crop and without, with margins and without", () => {
      for (const c of [null, crop, { x: 0, y: 0, width: 1, height: 1 }]) {
        for (const p of [pad, NO_PAD, null]) {
          expect(placeOnPhoto(layers, preview, c, p)).toEqual(layersFromDisplay(layers, preview, c, p));
        }
      }
    });

    it("shows where the frame laid it out", () => {
      const shown = layersToDisplay(placeOnPhoto(layers, preview, crop, pad), preview, crop, pad);
      expectPlaced(shown[0], text, { x: text.x, y: text.y, k: 1 });
      expectPlaced(shown[1], sticker, { x: sticker.x, y: sticker.y, k: 1 });
    });
  });

  it("a margin on any one edge is a margin", () => {
    // 1600×1000 cropped to 800×1000: 10% of the short edge is 80 px.
    const preview = { width: 1600, height: 1000 };
    const crop = { x: 0, y: 0, width: 0.5, height: 1 };
    const at = (edge) => placeOnPhoto([text], preview, crop, { ...NO_PAD, [edge]: 0.1 })[0];
    expectPlaced(at("left"), text, { x: (440 - 80) / 1600, y: 0.94, k: 0.55 });
    expectPlaced(at("right"), text, { x: 440 / 1600, y: 0.94, k: 0.55 });
    expectPlaced(at("top"), text, { x: 0.25, y: (0.94 * 1080 - 80) / 1000, k: 0.5 });
    expectPlaced(at("bottom"), text, { x: 0.25, y: (0.94 * 1080) / 1000, k: 0.5 });
    // Text in a bottom bar lands below the crop, off the photo.
    expect(at("bottom").y).toBeGreaterThan(1);
  });

  it("an overlay covers the content whatever the crop: left as it is, with margins and without", () => {
    const overlay = { id: "o", type: "overlay", mode: "solid", opacity: 40, fromPreset: true };
    const preview = { width: 2000, height: 1000 };
    const crop = { x: 0.2, y: 0.2, width: 0.6, height: 0.6 };
    for (const pad of [NO_PAD, { top: 0.1, right: 0.2, bottom: 0.1, left: 0.2 }]) {
      // toStrictEqual: no x or y on it either, not even undefined ones.
      expect(placeOnPhoto([overlay], preview, crop, pad)).toStrictEqual([overlay]);
    }
  });

  it("a layer without a glow radius or a scale is placed with the ones it is drawn with", () => {
    const { glowBlur: _t, ...bareText } = text;
    const { glowBlur: _g, scale: _s, ...bareSticker } = sticker;
    const crop = { x: 0.2, y: 0.1, width: 0.6, height: 0.8 };
    const [t, s] = placeOnPhoto([bareText, bareSticker], { width: 2000, height: 1000 }, crop, NO_PAD);
    expect(t.glowBlur).toBeCloseTo(24 * 0.6, 9);
    expect(s.glowBlur).toBeCloseTo(24 * 0.6, 9);
    expect(s.scale).toBeCloseTo(0.4 * 0.6, 9);
  });

  it("leaves the layers it is given alone", () => {
    // Frozen above: an assignment to one throws.
    const before = JSON.stringify(layers);
    const crop = { x: 0.2, y: 0.1, width: 0.6, height: 0.8 };
    placeOnPhoto(layers, { width: 2000, height: 1000 }, crop, NO_PAD);
    placeOnPhoto(layers, { width: 2000, height: 1000 }, crop, { ...NO_PAD, top: 0.1 });
    expect(JSON.stringify(layers)).toBe(before);
  });
});
