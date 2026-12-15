import { readFileSync, writeFileSync } from "node:fs";
import { env } from "node:process";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { drawLayersOnCanvas } from "./drawLayers";
import { beginLayer, drawWash, finishLayer, pictureOf, rasterLayer } from "./layerRaster";
import { GRADIENT_ANGLE, createDefaultLayer, createOverlayLayer } from "../textState";
import { recorder } from "./testing/recordingContext";

// What drawLayersOnCanvas drew at R5's C1, call by call, for each kind of layer: R5's C2
// splits it into beginLayer, rasterLayer and finishLayer (layerRaster.js), and the file's
// drawing calls them in this order, so the calls stay these, to the last one.
// R5_RASTER_UPDATE=1 writes them anew.
const KEPT = new URL("./testing/layerRaster.calls.json", import.meta.url);
const UPDATE = env.R5_RASTER_UPDATE === "1";
const kept = UPDATE ? {} : JSON.parse(readFileSync(KEPT, "utf8"));
const seen = {};
afterAll(() => {
  const kinds = Object.entries(seen).map(([name, log]) => `  ${JSON.stringify(name)}: [\n${log.map((call) => `    ${JSON.stringify(call)}`).join(",\n")}\n  ]`);
  if (UPDATE) writeFileSync(KEPT, `{\n${kinds.join(",\n")}\n}\n`);
});
afterEach(() => vi.unstubAllGlobals());

// On a target of 1920 × 1080: a layer's sizes are its own.
const W = 1920;
const H = 1080;
const text = (fields) => createDefaultLayer({ id: "t", x: 0.4, y: 0.55, ...fields });
const sticker = (fields) => ({ id: "s", type: "sticker", stickerPath: "/s.png", x: 0.6, y: 0.4, scale: 0.3, rotation: 0, opacity: 100, ...fields });
const glow = { glow: true, glowColor: "#ffd76a", glowOpacity: 80, glowBlur: 12, glowIntensity: 2 };
const shadow = { shadow: true, shadowColor: "#000000", shadowOpacity: 60, shadowX: 6, shadowY: 8, shadowBlur: 10 };

const LAYERS = {
  "a text, two lines, centred": text({ text: "Hello\nWorld", fontFamily: "Inter", fontSize: 64 }),
  "a text, left, uppercase, spaced, a gradient stroke, underlined and struck through": text({
    text: "left words\nsecond", align: "left", textCase: "upper", tracking: 0.08, lineHeight: 1.45,
    strokeEnabled: true, strokeWidth: 3, strokeMode: "gradient", strokeGradFrom: "#ff0000", strokeGradTo: "#0000ff", strokeGradAngle: 45,
    underline: true, strikethrough: true, italic: true, fontWeight: 700,
  }),
  "a text, right, a gradient fill, a solid background, a glow and a shadow": text({
    text: "Right\naligned", align: "right", fillMode: "gradient", gradientFrom: "#ffffff", gradientTo: "#d2a05a", gradientAngle: 120,
    bgMode: "solid", bgColor: "#102030", bgOpacity: 70, ...glow, ...shadow,
  }),
  "a text, turned, faded, a gradient background, a shadow": text({
    text: "Turned", rotation: 30, opacity: 60, bgMode: "gradient", bgGradFrom: "#000000", bgGradTo: "#ffffff", bgGradAngle: 30, ...shadow,
  }),
  "a text too large for its glow's canvases, opaque (k < 1)": text({ text: "x".repeat(30), fontSize: 1000, ...glow }),
  "a text too large for its glow's canvases, faded (k < 1)": text({ text: "x".repeat(30), fontSize: 1000, opacity: 50, ...glow }),
  "an empty text": text({ text: "" }),
  "a sticker": sticker({}),
  "a sticker outlined, turned, faded, with a glow and a shadow": sticker({
    outlineWidth: 12, outlineColor: "#ff8800", outlineOpacity: 50, rotation: -20, opacity: 70, ...glow, ...shadow,
  }),
  "a sticker too large for its glow's canvases (k < 1)": sticker({ scale: 7, ...glow }),
  "a sticker whose picture has not loaded": sticker({ stickerPath: "/missing.png" }),
  "a wash": createOverlayLayer({ id: "w" }),
  "a wash, turned": { ...createOverlayLayer({ id: "w" }), rotation: 12, overlayRect: { x: 0.1, y: 0.2, width: 0.5, height: 0.4 } },
};

// A recorder with the document stubbed, a target of W × H and the stickers' pictures.
function recording() {
  const r = recorder();
  vi.stubGlobal("document", r.document);
  const target = document.createElement("canvas");
  target.width = W;
  target.height = H;
  const pictures = new Map([["/s.png", r.picture("sticker", 64, 48)], ["/missing.png", { complete: false, naturalWidth: 0 }]]);
  return { r, ctx: target.getContext("2d"), pictures, from: r.log.length };
}

describe("drawLayersOnCanvas's calls, as they were at R5's C1", () => {
  for (const [name, layer] of Object.entries(LAYERS)) {
    it(name, () => {
      const { r, ctx, pictures, from } = recording();
      drawLayersOnCanvas(ctx, W, H, [layer], pictures);
      const log = JSON.parse(JSON.stringify(r.log.slice(from)));
      seen[name] = log;
      if (UPDATE) return;
      expect(log).toEqual(kept[name]);
    });
  }

  it("all of them, one after the other", () => {
    const { r, ctx, pictures, from } = recording();
    drawLayersOnCanvas(ctx, W, H, Object.values(LAYERS), pictures);
    const log = JSON.parse(JSON.stringify(r.log.slice(from)));
    seen["all of them"] = log;
    if (UPDATE) return;
    expect(log).toEqual(kept["all of them"]);
  });

  it("keeps none it does not make", () => {
    if (UPDATE) return;
    expect(Object.keys(kept).sort()).toEqual([...Object.keys(LAYERS), "all of them"].sort());
  });
});

// R5's C4b (audit CR-2): a gradient's angle where the layer says none is GRADIENT_ANGLE, a
// new text's, for the fill as for the stroke and the background (the fill's threw: NaN).
describe("a gradient that says no angle", () => {
  it.each([
    ["fill", { fillMode: "gradient" }, "gradientAngle"],
    ["stroke", { strokeEnabled: true, strokeWidth: 3, strokeMode: "gradient" }, "strokeGradAngle"],
    ["background", { bgMode: "gradient" }, "bgGradAngle"],
  ])("is drawn at a new text's angle: its %s", (_kind, fields, angle) => {
    const drawnWith = (layer) => {
      const { r, ctx, pictures, from } = recording();
      drawLayersOnCanvas(ctx, W, H, [layer], pictures);
      return JSON.parse(JSON.stringify(r.log.slice(from)));
    };
    const { [angle]: _given, ...none } = text({ text: "Fade", ...fields });
    expect(GRADIENT_ANGLE).toBe(90);
    expect(drawnWith(none)).toEqual(drawnWith(text({ text: "Fade", ...fields, [angle]: GRADIENT_ANGLE })));
    expect(drawnWith(none)).not.toEqual(drawnWith(text({ text: "Fade", ...fields, [angle]: 30 })));
  });
});

// The calls on the target alone (with the gradients made on it), a canvas or gradient
// named as any: the stage's pictures are other canvases than the file's.
function onTarget(log) {
  const made = new Set(log.filter(([on, method]) => on === "c0.ctx" && method === "createLinearGradient").map(([, , id]) => id));
  return log.filter(([on]) => on === "c0.ctx" || made.has(on))
    .map((entry) => entry.map((v) => (typeof v !== "string" ? v : /^c\d+$/.test(v) ? "a canvas" : /^g\d+$/.test(v) ? "a gradient" : v)));
}
// What a log drew anywhere but there.
const elsewhere = (log) => {
  const made = new Set(log.filter(([on, method]) => on === "c0.ctx" && method === "createLinearGradient").map(([, , id]) => id));
  return log.filter(([on]) => on !== "c0.ctx" && !made.has(on));
};

describe("beginLayer, rasterLayer and finishLayer", () => {
  const drawn = Object.entries(LAYERS).filter(([, layer]) => layer.type !== "overlay");

  for (const [name, layer] of Object.entries(LAYERS)) {
    it(`called one after the other make drawLayersOnCanvas's calls: ${name}`, () => {
      if (UPDATE) return;
      const { r, ctx, pictures, from } = recording();
      if (layer.type === "overlay") {
        drawWash(ctx, layer, W, H);
      } else if (layer.type !== "sticker" || pictureOf(layer, pictures)) {
        const [px, py] = [layer.x * W, layer.y * H];
        const head = beginLayer(ctx, layer, W, px, py);
        finishLayer(ctx, rasterLayer(layer, W, { ...head, pictures, press: false }), layer, px, py, { release: true });
      }
      expect(JSON.parse(JSON.stringify(r.log.slice(from)))).toEqual(kept[name]);
    });
  }

  for (const [name, layer] of drawn) {
    it(`a picture kept and placed again draws on the target alone, as the file does: ${name}`, () => {
      if (UPDATE) return;
      const { r, ctx, pictures } = recording();
      const [px, py] = [layer.x * W, layer.y * H];
      const head = beginLayer(ctx, layer, W, px, py);
      // The stage's: pressed in rasterLayer, and kept.
      const raster = rasterLayer(layer, W, { ...head, pictures });
      if (!raster) {
        expect(pictureOf(layer, pictures)).toBe(null);
        return;
      }
      finishLayer(ctx, raster, layer, px, py);
      const from = r.log.length;
      beginLayer(ctx, layer, W, px, py, { measured: head.measured });
      finishLayer(ctx, raster, layer, px, py);
      const again = JSON.parse(JSON.stringify(r.log.slice(from)));
      expect(again.length).toBeGreaterThan(0);
      expect(elsewhere(again)).toEqual([]);
      expect(onTarget(again)).toEqual(onTarget(kept[name]));
      // Moved and turned: still nothing drawn but on the target.
      const moved = { ...layer, x: 0.21, rotation: 15 };
      const at = r.log.length;
      beginLayer(ctx, moved, W, moved.x * W, py, { measured: head.measured });
      finishLayer(ctx, raster, moved, moved.x * W, py);
      expect(elsewhere(r.log.slice(at))).toEqual([]);
    });
  }

  it("draws a text's glyphs on offscreens only, never on the target (丙8)", () => {
    if (UPDATE) return;
    const all = Object.values(kept).flat();
    expect(all.some(([on, method]) => on !== "c0.ctx" && method === "fillText")).toBe(true);
    expect(all.filter(([on, method]) => on === "c0.ctx" && (method === "fillText" || method === "strokeText"))).toEqual([]);
  });

  it("gives where its picture draws, with its shadows, the same as what it drew", () => {
    if (UPDATE) return;
    for (const [, layer] of drawn) {
      const { ctx, pictures } = recording();
      const head = beginLayer(ctx, layer, W, 0, 0);
      const raster = rasterLayer(layer, W, { ...head, pictures });
      if (!raster) continue;
      const { box, at, below, pad, k } = raster;
      const [pw, ph] = [raster.picture.width, raster.picture.height];
      const drawn = below
        ? { x: at.x - pad, y: at.y - pad, width: below.width / k, height: below.height / k }
        : { x: at.x, y: at.y, width: pw, height: ph };
      expect(box).toEqual(drawn);
    }
  });
});
