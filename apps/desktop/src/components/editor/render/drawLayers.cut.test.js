// drawLayersOnCanvas with a text or a sticker whose own picture is past what a canvas draws
// (layerCut.js). The rest of drawLayers is in drawLayers.test.js.

import { afterEach, describe, expect, it, vi } from "vitest";
import { drawLayersOnCanvas } from "./drawLayers";
import { createDefaultLayer } from "../textState";
import { recorder } from "./testing/recordingContext";
import { CANVAS_LIMIT, fitsCanvas } from "./canvasLimit";
import { LayerTooLarge, setLayerCanvasLimit } from "./layerCut";

// Past 65535 px a side or 268,435,456 in all a canvas draws nothing, and drawing from it
// does not throw: a text or a sticker whose own picture was that large was missing from
// the file, which was saved all the same. The recorder measures a character 0.55 em wide.
describe("a text or a sticker whose picture is past what a canvas draws", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setLayerCanvasLimit(null);
  });

  // The layer drawn on a target W × H: the log, each canvas made at the size it was made
  // (c0 the target), the target's draws, and what it threw.
  function drawn(layer, W, H, pictures = {}) {
    const r = recorder();
    vi.stubGlobal("document", r.document);
    const target = document.createElement("canvas");
    target.width = W;
    target.height = H;
    const cache = new Map(Object.entries(pictures).map(([name, [w, h]]) => [name, r.picture(name, w, h)]));
    let error = null;
    try {
      drawLayersOnCanvas(target.getContext("2d"), W, H, [layer], cache);
    } catch (e) {
      error = e;
    }
    const made = new Map();
    for (const [on, key, v] of r.log) {
      if (on === "c0" || !/^c\d+$/.test(on) || (key !== "width" && key !== "height") || made.get(on)?.[key] !== undefined) continue;
      made.set(on, { ...made.get(on), [key]: v });
    }
    return { log: r.log, made, error, onTarget: r.log.filter(([on]) => on === "c0.ctx") };
  }
  const allFit = (made) => [...made.values()].every(({ width, height }) => fitsCanvas({ w: width, h: height }, CANVAS_LIMIT));
  // Where the glyphs' canvas is moved by: c1's translate, (x, y).
  const movedBy = (log) => log.filter(([on, m]) => on === "c1.ctx" && m === "translate").map(([, , x, y]) => [x + 0, y + 0]);

  // Each point of the target, on a grid, that the whole picture would cover (`whole`, its
  // corner and size in the layer's own px) is covered by the canvas drawn on the target
  // (`at`: [x, y, width, height] there), the layer turned by `deg` about (px, py).
  function expectCovers({ whole, at: [dx, dy, w, h], place: [px, py, deg], W, H }) {
    const a = (deg * Math.PI) / 180;
    let inside = 0;
    for (let i = 0; i <= 80; i++) {
      for (let j = 0; j <= 16; j++) {
        const x = (W * i) / 80 - px, y = (H * j) / 16 - py;
        const u = x * Math.cos(a) + y * Math.sin(a), v = -x * Math.sin(a) + y * Math.cos(a);
        if (u < whole.x || u > whole.x + whole.width || v < whole.y || v > whole.y + whole.height) continue;
        inside += 1;
        expect(u, `(${i}, ${j})`).toBeGreaterThanOrEqual(dx);
        expect(u, `(${i}, ${j})`).toBeLessThanOrEqual(dx + w);
        expect(v, `(${i}, ${j})`).toBeGreaterThanOrEqual(dy);
        expect(v, `(${i}, ${j})`).toBeLessThanOrEqual(dy + h);
      }
    }
    expect(inside).toBeGreaterThan(100);
  }

  // 260 characters at 120 on 8000 px (500.00000000000006 px, 8000 / 1920 of 120): a block
  // 71,500.00000000001 wide, its canvas 71,509 × 608 (4 px a side, 0.6 em and 4 px above
  // and below), its corner at (-35754.5, -304) about the layer's place.
  const red = (rest) => createDefaultLayer({ text: "W".repeat(260), fontFamily: "Inter", fillColor: "#ff0000", ...rest });
  const BLOCK = { x: -35754.5, y: -304, width: 71509, height: 608 };

  it("draws a line too long for a canvas as the part on the target: every canvas fits, the glyphs land", () => {
    const { made, log, onTarget, error } = drawn(red(), 8000, 1536);
    expect(error).toBe(null);
    expect(allFit(made), JSON.stringify([...made])).toBe(true);
    // The part over the target, a pixel more each way, in whole px: 8003 of the block's 71,509.
    expect([...made]).toEqual([["c1", { width: 8003, height: 608 }]]);
    expect(movedBy(log)).toEqual([[-31753, 0]]);
    // The glyphs where they were on the whole block, and that part of it where it was.
    expect(log.filter(([on, m]) => on === "c1.ctx" && m === "fillText")).toEqual([["c1.ctx", "fillText", "W".repeat(260), 35754.5, 304]]);
    expect(onTarget).toContainEqual(["c0.ctx", "drawImage", "c1", BLOCK.x + 31753, -304]);
    expectCovers({ whole: BLOCK, at: [BLOCK.x + 31753, -304, 8003, 608], place: [4000, 768, 0], W: 8000, H: 1536 });
  });

  it("the same turned 30 degrees, and with a glow and a shadow cast from what is drawn", () => {
    const turned = drawn(red({ rotation: 30 }), 8000, 1536);
    expect(turned.error).toBe(null);
    expect(allFit(turned.made), JSON.stringify([...turned.made])).toBe(true);
    expect(turned.onTarget).toContainEqual(["c0.ctx", "rotate", Math.PI / 6]);
    const [[mx, my]] = movedBy(turned.log);
    const { width, height } = turned.made.get("c1");
    expect(width).toBeLessThan(8003); // the target turned back is narrower along the line
    expect(turned.onTarget).toContainEqual(["c0.ctx", "drawImage", "c1", BLOCK.x - mx, BLOCK.y - my]);
    expectCovers({ whole: BLOCK, at: [BLOCK.x - mx, BLOCK.y - my, width, height], place: [4000, 768, 30], W: 8000, H: 1536 });

    // Grown by the shadows' reach: glyphs off the target that cast onto it are drawn.
    const lit = drawn(red({ rotation: 30, glow: true, shadow: true }), 8000, 1536);
    expect(lit.error).toBe(null);
    expect(allFit(lit.made), JSON.stringify([...lit.made])).toBe(true);
    const [[lx, ly]] = movedBy(lit.log);
    const glyphs = lit.made.get("c1");
    expect(glyphs.width).toBeGreaterThan(width);
    // The last of the shadows' canvases, the glyphs on it as far in as it reaches past them.
    const [, , last, , , w, h, x, y] = lit.onTarget.find(([, m]) => m === "drawImage");
    const reach = (lit.made.get(last).width - glyphs.width) / 2;
    expect([w, h, x + reach, y + reach]).toEqual([lit.made.get(last).width, lit.made.get(last).height, BLOCK.x - lx, BLOCK.y - ly]);
    expect(glyphs.width - width).toBeLessThanOrEqual(2 * reach + 2);
    expectCovers({ whole: BLOCK, at: [BLOCK.x - lx, BLOCK.y - ly, glyphs.width, glyphs.height], place: [4000, 768, 30], W: 8000, H: 1536 });
  });

  // 64 × 96 at twice the target's width: 16,000 × 24,000, its canvas 16,008 × 24,008 (384
  // million px), its corner at (-8004, -12004). The outline's mask is as large as the canvas
  // it is for.
  it("draws a sticker too large for a canvas as the part on the target, its outline's mask too", () => {
    const sticker = { id: "s", type: "sticker", stickerPath: "p", scale: 2, x: 0.5, y: 0.5, opacity: 100, rotation: 0, outlineWidth: 0 };
    const plain = drawn(sticker, 8000, 1536, { p: [64, 96] });
    expect(plain.error).toBe(null);
    expect([...plain.made]).toEqual([["c1", { width: 8002, height: 1538 }]]);
    expect(plain.log).toContainEqual(["c1.ctx", "drawImage", "p", 4 - 4003, 4 - 11235, 16000, 24000]);
    expect(plain.onTarget).toContainEqual(["c0.ctx", "drawImage", "c1", -8004 + 4003, -12004 + 11235]);
    expectCovers({ whole: { x: -8004, y: -12004, width: 16008, height: 24008 }, at: [-4001, -769, 8002, 1538], place: [4000, 768, 0], W: 8000, H: 1536 });

    // An outline of 4 px of the picture's: 1000 px here, 1004 of room a side.
    const outlined = drawn({ ...sticker, outlineWidth: 4, outlineColor: "#ffffff", outlineOpacity: 100 }, 8000, 1536, { p: [64, 96] });
    expect(outlined.error).toBe(null);
    expect([...outlined.made]).toEqual([["c1", { width: 8002, height: 1538 }], ["c2", { width: 8002, height: 1538 }]]);
    expect(outlined.log).toContainEqual(["c1.ctx", "drawImage", "c2", 0, 0]);
    expect(outlined.log).toContainEqual(["c1.ctx", "drawImage", "p", 1004 - 5003, 1004 - 12235, 16000, 24000]);
    expect(outlined.onTarget).toContainEqual(["c0.ctx", "drawImage", "c1", -9004 + 5003, -13004 + 12235]);
  });

  it("draws nothing of one wholly off the target, but its background", () => {
    const off = drawn(red({ y: 3 }), 8000, 1536);
    expect(off.error).toBe(null);
    expect(off.made.size).toBe(0);
    expect(off.onTarget.filter(([, m]) => m === "drawImage" || m === "fill")).toEqual([]);
    expect(off.onTarget.at(-1)).toEqual(["c0.ctx", "restore"]);
    const boxed = drawn(red({ y: 3, bgMode: "solid", bgColor: "#000000" }), 8000, 1536);
    expect(boxed.made.size).toBe(0);
    expect(boxed.onTarget.filter(([, m]) => m === "fill")).toHaveLength(1);
  });

  it("draws a text with a background: the box on the target, the words on the part", () => {
    const { made, onTarget } = drawn(red({ bgMode: "solid", bgColor: "#000000" }), 8000, 1536);
    expect(onTarget.map(([, m]) => m).filter((m) => m === "fill" || m === "drawImage")).toEqual(["fill", "drawImage"]);
    expect(made.get("c1")).toEqual({ width: 8003, height: 608 });
    expect(onTarget).toContainEqual(["c0.ctx", "drawImage", "c1", BLOCK.x + 31753, -304]);
  });

  // A text of several lines past the limit is cut the same way: its block is the lines'.
  it("cuts a text of several lines as one block", () => {
    const { made, log, onTarget, error } = drawn(red({ text: `${"W".repeat(260)}\n${"W".repeat(100)}` }), 8000, 1536);
    expect(error).toBe(null);
    // Two lines 600 apart: 1208 tall, all of it on the target's 1536.
    expect([...made]).toEqual([["c1", { width: 8003, height: 1208 }]]);
    expect(movedBy(log)).toEqual([[-31753, 0]]);
    expect(log.filter(([on, m]) => on === "c1.ctx" && m === "fillText")).toEqual([
      ["c1.ctx", "fillText", "W".repeat(260), 35754.5, 304], ["c1.ctx", "fillText", "W".repeat(100), 35754.5, 904],
    ]);
    expect(onTarget).toContainEqual(["c0.ctx", "drawImage", "c1", BLOCK.x + 31753, -604]);
  });

  // A part on the target that is past it as well: LayerTooLarge, and nothing drawn on the
  // target, which is left as it was. A huge sticker turned on a target close to the limit.
  it("throws LayerTooLarge where the part on the target does not fit either, and draws nothing", () => {
    const sticker = { id: "s", type: "sticker", stickerPath: "p", scale: 2, x: 0.5, y: 0.5, opacity: 100, rotation: 45, outlineWidth: 0 };
    const turned = drawn(sticker, 16000, 16000, { p: [64, 64] });
    expect(turned.error).toBeInstanceOf(LayerTooLarge);
    expect(turned.error.cut.width).toBeGreaterThan(22600);
    expect(turned.made.size).toBe(0);
    expect(turned.onTarget).toEqual([]);

    // A text, past a limit lowered to a million px (the e2e's backdoor): its target put back.
    setLayerCanvasLimit(1_000_000);
    const text = drawn(red(), 8000, 1536);
    expect(text.error).toBeInstanceOf(LayerTooLarge);
    expect(text.error.cut).toEqual({ x: 31753, y: 0, width: 8003, height: 608 });
    expect(text.made.size).toBe(0);
    const calls = text.onTarget.map(([, m]) => m).filter((m) => !["font", "textAlign", "textBaseline", "letterSpacing"].includes(m));
    expect(calls).toEqual(["save", "translate", "restore"]);
  });

  // What fits is drawn whole, as it always was: 128 characters, a canvas 35,209 wide.
  it("draws a layer that fits whole, as before", () => {
    const { made, log, onTarget } = drawn(red({ text: "W".repeat(128) }), 8000, 1536);
    expect([...made]).toEqual([["c1", { width: 35209, height: 608 }]]);
    expect(movedBy(log)).toEqual([]);
    expect(onTarget).toContainEqual(["c0.ctx", "drawImage", "c1", -17604.5, -304]);
    const sticker = drawn({ id: "s", type: "sticker", stickerPath: "p", scale: 1.5, x: 0.5, y: 0.5, opacity: 100, rotation: 0, outlineWidth: 0 }, 8000, 1536, { p: [64, 96] });
    expect([...sticker.made]).toEqual([["c1", { width: 12008, height: 18008 }]]);
    expect(sticker.log).toContainEqual(["c1.ctx", "drawImage", "p", 4, 4, 12000, 18000]);
    expect(sticker.onTarget).toContainEqual(["c0.ctx", "drawImage", "c1", -6004, -9004]);
  });
});
