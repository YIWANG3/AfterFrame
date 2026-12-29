import { readFileSync, writeFileSync } from "node:fs";
import { env } from "node:process";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { drawLayersOnCanvas } from "./drawLayers";
import { OFFSETS, OUTLINE_STAMPS, outlinePad, outlinePxAt } from "./stickerOutline";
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

const sticker = (fields) => ({ id: "s", type: "image", src: "/s.png", x: 0.4, y: 0.6, scale: 0.3, ...fields });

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

  it("is of a picture with its edits as that draws itself: its shape alone in each direction, and then it", () => {
    const r = recorder();
    vi.stubGlobal("document", r.document);
    const drawn = [];
    const edited = { complete: true, naturalWidth: 64, naturalHeight: 48, draw: (_ctx, box, options) => drawn.push([box, options]) };
    drawLayersOnCanvas(document.createElement("canvas").getContext("2d"), 400, 300, [sticker({ outlineWidth: 8 })], new Map([["/s.png", edited]]));
    const [box, options] = drawn.pop();
    expect([box.width, box.height, options?.silhouette ?? false]).toEqual([0.3 * 400, 0.3 * 400 * (48 / 64), false]);
    const px = outlinePxAt(8, box.width, 64);
    expect(drawn).toHaveLength(OUTLINE_STAMPS);
    for (const [i, [at, { silhouette }]] of drawn.entries()) {
      expect(silhouette).toBe(true);
      expect([at.width, at.height]).toEqual([box.width, box.height]);
      expect(at.x - box.x).toBeCloseTo(OFFSETS[i].dx * px, 9);
      expect(at.y - box.y).toBeCloseTo(OFFSETS[i].dy * px, 9);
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
});
