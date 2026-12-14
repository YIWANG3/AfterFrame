import { readFileSync, writeFileSync } from "node:fs";
import { env } from "node:process";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { drawLayersOnCanvas } from "./drawLayers";
import { OFFSETS, OUTLINE_STAMPS, drawOutline, outlineBacking, outlinePad, outlinePxAt } from "./stickerOutline";
import { recorder } from "./testing/recordingContext";
import { bakeOutline } from "../../../../features/sticker/renderer/bakeOutline";

// What the save (drawStickerLayer) and the sticker library's bake (bakeOutline) drew
// before the outline was one function, call by call: they still make these calls, to
// the last one, so a saved file and a baked sticker are what they were, byte for byte.
// R4_OUTLINE_UPDATE=1 writes them anew.
const KEPT = new URL("./testing/stickerOutline.calls.json", import.meta.url);
const UPDATE = env.R4_OUTLINE_UPDATE === "1";
const kept = UPDATE ? {} : JSON.parse(readFileSync(KEPT, "utf8"));
const seen = {};
afterAll(() => {
  const kinds = Object.entries(seen).map(([name, log]) => `  ${JSON.stringify(name)}: [\n${log.map((call) => `    ${JSON.stringify(call)}`).join(",\n")}\n  ]`);
  if (UPDATE) writeFileSync(KEPT, `{\n${kinds.join(",\n")}\n}\n`);
});
afterEach(() => vi.unstubAllGlobals());

const sticker = (fields) => ({ id: "s", type: "sticker", stickerPath: "/s.png", x: 0.4, y: 0.6, scale: 0.3, ...fields });

// Layers on a 400 × 300 canvas, a picture of 64 × 48.
const SAVED = {
  "no outline": sticker({}),
  "an outline, white by default": sticker({ outlineWidth: 8 }),
  "a coloured outline, half see-through, turned, faded": sticker({ outlineWidth: 24, outlineColor: "#ff8800", outlineOpacity: 50, rotation: 30, opacity: 70 }),
  "a thin outline at a size of no whole number": sticker({ outlineWidth: 1.5, outlineColor: "#00ff00", scale: 0.4123 }),
  "an outline with a shadow and a glow": sticker({ outlineWidth: 12, shadow: true, shadowX: 4, shadowY: 6, shadowBlur: 10, shadowColor: "#000000", glow: true, glowBlur: 6, glowColor: "#ff00ff", glowIntensity: 1 }),
};

const BAKED = {
  "baked, white": { width: 8, color: "#ffffff" },
  "baked, coloured, thick": { width: 32, color: "#12ab34" },
  "baked, no outline": { width: 0, color: "#ffffff" },
};

describe("drawStickerLayer's calls, as they were", () => {
  for (const [name, layer] of Object.entries(SAVED)) {
    it(name, () => {
      const r = recorder();
      vi.stubGlobal("document", r.document);
      const canvas = document.createElement("canvas");
      drawLayersOnCanvas(canvas.getContext("2d"), 400, 300, [layer], new Map([["/s.png", r.picture("sticker", 64, 48)]]));
      const log = JSON.parse(JSON.stringify(r.log));
      seen[name] = log;
      if (UPDATE) return;
      expect(log.filter(([, method]) => method === "drawImage").length).toBeGreaterThan(0);
      expect(log).toEqual(kept[name]);
    });
  }
});

describe("bakeOutline's calls, as they were", () => {
  for (const [name, outline] of Object.entries(BAKED)) {
    it(name, async () => {
      const r = recorder();
      const picture = r.picture("sticker", 64, 48);
      const encoded = new ArrayBuffer(3);
      vi.stubGlobal("document", {
        createElement(tag) {
          const canvas = r.document.createElement(tag);
          canvas.toBlob = (done, type) => {
            r.log.push([r.nameOf(canvas), "toBlob", type]);
            done({ arrayBuffer: async () => encoded });
          };
          return canvas;
        },
      });
      // An <img> that loads once its src is set.
      vi.stubGlobal("Image", function Image() {
        let src = "";
        Object.defineProperty(picture, "src", { configurable: true, get: () => src, set: (v) => { src = v; queueMicrotask(() => picture.onload()); } });
        return picture;
      });
      const pad = Math.ceil(outline.width) + 4;
      expect(await bakeOutline("/tmp/afterframe-sticker-1/instance_0.png", outline)).toEqual({ bytes: encoded, width: 64 + 2 * pad, height: 48 + 2 * pad });
      expect(picture.src).toBe("media:///tmp/afterframe-sticker-1/instance_0.png");
      const log = JSON.parse(JSON.stringify(r.log));
      seen[name] = log;
      if (UPDATE) return;
      expect(log).toEqual(kept[name]);
    });
  }
});

describe("the kept calls", () => {
  it("are none it does not make", () => {
    if (UPDATE) return;
    expect(Object.keys(kept).sort()).toEqual([...Object.keys(SAVED), ...Object.keys(BAKED)].sort());
  });
});

describe("the outline", () => {
  it("is the picture drawn in 24 directions, one a 15°, from the right on", () => {
    expect(OUTLINE_STAMPS).toBe(24);
    expect(OFFSETS).toHaveLength(24);
    for (const [i, { dx, dy }] of OFFSETS.entries()) {
      expect(Math.hypot(dx, dy)).toBeCloseTo(1, 12);
      expect(Math.atan2(dy, dx)).toBeCloseTo(i < 13 ? (i * Math.PI) / 12 : ((i - 24) * Math.PI) / 12, 12);
    }
  });

  it("has room of its width, to the next whole px, and 4 px", () => {
    expect([0, 1, 1.5, 8, 24.01].map(outlinePad)).toEqual([4, 5, 6, 12, 29]);
  });

  it("is as wide as it is of the picture's own px, at the size it is drawn", () => {
    expect(outlinePxAt(8, 200, 100)).toBe(16);
    expect(outlinePxAt(8, 50, 100)).toBe(4);
    expect([outlinePxAt(0, 200, 100), outlinePxAt(undefined, 200, 100), outlinePxAt(-3, 200, 100)]).toEqual([0, 0, 0]);
  });

  it("alone, as the stage has it, is the save's without the picture over it", () => {
    const r = recorder();
    const canvas = r.document.createElement("canvas");
    canvas.width = 120;
    canvas.height = 90;
    const ctx = canvas.getContext("2d");
    const at = r.log.length;
    drawOutline(ctx, r.picture("sticker", 64, 48), { x: 20, y: 21, width: 80, height: 60 }, { px: 6, color: "rgba(255,0,0,0.5)" });
    const calls = r.log.slice(at);
    expect(calls.slice(0, 24)).toEqual(OFFSETS.map(({ dx, dy }) => ["c0.ctx", "drawImage", "sticker", 20 + dx * 6, 21 + dy * 6, 80, 60]));
    expect(calls.slice(24)).toEqual([
      ["c0.ctx", "globalCompositeOperation", "source-in"],
      ["c0.ctx", "fillStyle", "rgba(255,0,0,0.5)"],
      ["c0.ctx", "fillRect", 0, 0, 120, 90],
      ["c0.ctx", "globalCompositeOperation", "source-over"],
    ]);
    const none = r.log.length;
    drawOutline(ctx, r.picture("sticker", 64, 48), { x: 20, y: 21, width: 80, height: 60 }, { px: 0, color: "#fff" });
    expect(r.log.length).toBe(none);
  });
});

describe("the stage's canvas for an outline", () => {
  it("has the screen's pixels, with room for the outline", () => {
    const made = outlineBacking({ width: 100, height: 50, outlineWidth: 8, pictureWidth: 400, dpr: 2 });
    // The picture 200 px wide on it, the outline 8 × 200 / 400 = 4 px: room of 8.
    expect(made).toEqual({ W: 216, H: 116, scale: 2, pad: 8, px: 4, box: { x: 8, y: 8, width: 200, height: 100 } });
  });

  it("is no more than 4096 px on a side, nor 16 MP, and stretched past that", () => {
    const long = outlineBacking({ width: 6000, height: 500, outlineWidth: 64, pictureWidth: 600, dpr: 2 });
    expect(long.W).toBeLessThanOrEqual(4096);
    expect(long.W).toBeGreaterThan(4000);
    expect(long.scale).toBeLessThan(1);
    expect(long.px).toBeCloseTo(outlinePxAt(64, 6000 * long.scale, 600), 9);
    expect(long.box.width).toBeCloseTo(6000 * long.scale, 9);
    const large = outlineBacking({ width: 4000, height: 4000, outlineWidth: 64, pictureWidth: 600, dpr: 2 });
    expect(large.W * large.H).toBeLessThanOrEqual(16e6);
    expect(large.W * large.H).toBeGreaterThan(15.8e6);
  });

  it("has the room for an outline round a picture of next to no size", () => {
    expect(outlineBacking({ width: 0.1, height: 0.1, outlineWidth: 0, pictureWidth: 600 })).toMatchObject({ W: 9, H: 9, pad: 4, px: 0 });
  });
});
