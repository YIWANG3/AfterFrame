import { describe, expect, it } from "vitest";
import { createDefaultLayer, createStickerLayer } from "../textState";
import { pressedBox, shadowReach, shadowScale, stickerShadows, textShadows } from "./layerShadows";

const sticker = (rest) => createStickerLayer({ stickerPath: "/a.png", naturalWidth: 10, naturalHeight: 10 }, rest);
const glowing = { glow: true, glowBlur: 24, glowIntensity: 2, glowColor: "#ffffff", glowOpacity: 100 };
const shadowed = { shadow: true, shadowX: 3, shadowY: 4, shadowBlur: 8, shadowColor: "#000000", shadowOpacity: 50 };

describe("a layer's shadows, as the editor's CSS stacks them", () => {
  it("none without a glow or a shadow", () => {
    expect(stickerShadows(sticker({}), 2)).toEqual([]);
    expect(textShadows(createDefaultLayer({}), 2)).toEqual([]);
  });

  it("a glow is one drop-shadow per pass, its radius the deviation itself", () => {
    for (const list of [stickerShadows(sticker(glowing), 2), textShadows(createDefaultLayer(glowing), 2)]) {
      expect(list.map((s) => [s.x, s.y, s.std])).toEqual([[0, 0, 48], [0, 0, 48]]);
    }
  });

  it("a sticker's shadow falls from the sticker and its glow", () => {
    const list = stickerShadows(sticker({ ...glowing, ...shadowed }), 2);
    expect(list.map((s) => s.std)).toEqual([48, 48, 16]);
    expect(list[2]).toMatchObject({ x: 6, y: 8, color: "rgba(0,0,0,0.5)" });
  });

  it("a text's text-shadow, half as soft for the same blur, is part of what glows", () => {
    expect(textShadows(createDefaultLayer({ ...glowing, ...shadowed }), 2).map((s) => s.std)).toEqual([8, 48, 48]);
  });

  it("a gradient text has a drop-shadow, from the text and its glow", () => {
    const list = textShadows(createDefaultLayer({ ...glowing, ...shadowed, fillMode: "gradient" }), 2);
    expect(list.map((s) => s.std)).toEqual([48, 48, 16]);
  });

  it("reaches out by the blurs together and the offsets", () => {
    expect(shadowReach([{ x: 0, y: 0, std: 10 }])).toBe(41);
    expect(shadowReach([{ x: 0, y: 0, std: 30 }, { x: -12, y: 5, std: 40 }])).toBe(213);
  });

  it("is stacked at full size, unless that is more than a canvas can be", () => {
    expect(shadowScale(6000, 4000)).toBe(1);
    expect(shadowScale(24000, 1000)).toBeCloseTo(0.5, 9);
    const k = shadowScale(16000, 16000);
    expect(16000 * k * (16000 * k)).toBeLessThanOrEqual(64e6 + 1);
  });
});

// R5's C4b (audit R5D-13): the one place the canvas pressShadows makes is worked out, which
// layerRaster's layerBox reads.
describe("pressedBox", () => {
  it("is the picture with its shadows' reach all round, made as large as shadowScale has it, in whole px", () => {
    const shadows = [{ x: 3, y: 5, std: 6, color: "#000" }];
    const pad = shadowReach(shadows);
    expect(pad).toBeGreaterThan(0);
    expect(pressedBox(100, 40, shadows)).toEqual({ pad, k: 1, W: 100 + 2 * pad, H: 40 + 2 * pad });
    const huge = pressedBox(15000, 5001, shadows);
    const k = shadowScale(15000 + 2 * pad, 5001 + 2 * pad);
    expect(k).toBeLessThan(1);
    expect(huge).toEqual({ pad, k, W: Math.ceil((15000 + 2 * pad) * k), H: Math.ceil((5001 + 2 * pad) * k) });
  });
});
