import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultLayer, createStickerLayer } from "../textState";
import { blurOf, pressEffects, pressedBox, pressShadows, shadowReach, shadowScale, stickerShadows, textShadows } from "./layerShadows";
import { recorder } from "./testing/recordingContext";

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

  it("a text with its fill off has the text-shadow of a solid one, whatever the fill was", () => {
    const list = textShadows(createDefaultLayer({ ...glowing, ...shadowed, fillMode: "gradient", fillEnabled: false }), 2);
    expect(list.map((s) => s.std)).toEqual([8, 48, 48]);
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

// R5's C6: the stage's compositor puts a node's glow and shadows under a cut of its glyphs
// made at another density; they are pressShadows' passes without the glyphs.
describe("pressEffects and blurOf (the stage's, R5's C6)", () => {
  afterEach(() => vi.unstubAllGlobals());
  const SHADOWS = [
    { x: 0, y: 0, std: 12, color: "rgba(255,255,255,0.8)" },
    { x: 0, y: 0, std: 12, color: "rgba(255,255,255,0.8)" },
    { x: 3, y: 5, std: 4, color: "rgba(0,0,0,0.9)" },
  ];
  // A picture `width` × `height` on a recording canvas, and the log from after it.
  const pictured = (width, height) => {
    const r = recorder();
    vi.stubGlobal("document", r.document);
    const picture = document.createElement("canvas");
    picture.width = width;
    picture.height = height;
    return { r, picture, from: r.log.length };
  };
  const callsOf = (r, from, names) => r.log.slice(from).filter(([on]) => names.has(on.replace(/\.ctx$/, "")));
  // Canvas names, in order, numbered from the first made after `from`.
  const renamed = (calls, order) => JSON.parse(JSON.stringify(calls)).map((entry) => entry.map((v) => (typeof v === "string" && /^c\d+/.test(v) ? v.replace(/^c\d+/, (c) => `#${order.indexOf(c)}`) : v)));
  const madeAfter = (r, from) => [...new Set(r.log.slice(from).filter(([on, key]) => /^c\d+$/.test(on) && key === "width").map(([on]) => on))];

  for (const [name, size] of [["at full size", [200, 80]], ["made smaller (k < 1)", [15000, 6000]]]) {
    it(`presses the canvases pressShadows does, its below the same, ${name}`, () => {
      const a = pictured(...size);
      const pressed = pressShadows(a.picture, SHADOWS);
      const theirs = madeAfter(a.r, a.from);
      const b = pictured(...size);
      const effected = pressEffects(b.picture, SHADOWS);
      const made = madeAfter(b.r, b.from);
      expect({ pad: effected.pad, k: effected.k }).toEqual({ pad: pressed.pad, k: pressed.k });
      // The below chain: the first canvas, then every second one (the effects' casts between).
      const chain = [made[0], ...SHADOWS.map((_, i) => made[2 + 2 * i])];
      expect(b.r.nameOf(effected.below)).toBe(chain.at(-1));
      expect(renamed(callsOf(b.r, b.from, new Set(chain)), chain)).toEqual(renamed(callsOf(a.r, a.from, new Set(theirs)), theirs));
    });

    it(`casts each pass's shadow alone, from what pressShadows casts it from, the passes before over it, ${name}`, () => {
      const { r, picture, from } = pictured(...size);
      const { effects, k } = pressEffects(picture, SHADOWS);
      const { W, H } = pressedBox(...size, SHADOWS);
      const made = madeAfter(r, from);
      expect(r.nameOf(effects)).toBe(made.at(-2));
      SHADOWS.forEach((s, i) => {
        const fell = made[1 + 2 * i];
        const castFrom = made[2 * i];
        const calls = callsOf(r, from, new Set([fell])).filter(([, key]) => key !== "getContext");
        const cast = [
          [`${fell}`, "width", W], [`${fell}`, "height", H], [`${fell}.ctx`, "imageSmoothingQuality", "high"],
          [`${fell}.ctx`, "shadowColor", s.color], [`${fell}.ctx`, "shadowBlur", 2 * s.std * k],
          [`${fell}.ctx`, "shadowOffsetX", s.x * k + W], [`${fell}.ctx`, "shadowOffsetY", s.y * k],
          [`${fell}.ctx`, "drawImage", castFrom, -W, 0],
        ];
        // The passes before, over this one's shadow, with none of their own.
        const before = i === 0 ? [] : [[`${fell}.ctx`, "shadowColor", "rgba(0, 0, 0, 0)"], [`${fell}.ctx`, "drawImage", made[1 + 2 * (i - 1)], 0, 0]];
        expect(calls.slice(0, cast.length + before.length)).toEqual(JSON.parse(JSON.stringify([...cast, ...before])));
      });
    });
  }

  it("lets go of every canvas it made but below and effects", () => {
    const { r, picture, from } = pictured(200, 80);
    const { below, effects } = pressEffects(picture, SHADOWS);
    const made = madeAfter(r, from);
    const kept = new Set([r.nameOf(below), r.nameOf(effects)]);
    const zeroed = new Set(r.log.slice(from).filter(([on, key, v]) => /^c\d+$/.test(on) && key === "width" && v === 0).map(([on]) => on));
    expect(made.filter((c) => !kept.has(c))).toEqual([...zeroed]);
    expect(made.length).toBe(1 + 2 * SHADOWS.length);
    expect(zeroed.has(r.nameOf(picture))).toBe(false);
  });

  it("blurOf: the narrowest deviation; 0 with a hard shadow; Infinity with none", () => {
    expect(blurOf(SHADOWS)).toBe(4);
    expect(blurOf([...SHADOWS, { x: 5, y: 5, std: 0, color: "#000" }])).toBe(0);
    expect(blurOf([])).toBe(Infinity);
    expect(blurOf(textShadows(createDefaultLayer({ ...glowing, ...shadowed }), 2))).toBe(8);
  });
});
