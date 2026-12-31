import { readFileSync, writeFileSync } from "node:fs";
import { env } from "node:process";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { drawLayersOnCanvas } from "./drawLayers";
import { beginLayer, drawWash, finishLayer, lineBaselines, pictureBox, pictureOf, rasterLayer, textFill } from "./layerRaster";
import { paintFromFields, paintToFields } from "../text/textPanelLogic";
import { GRADIENT_ANGLE, PRESETS } from "../textState";
import { parseCssColor } from "./canvasHelpers";
import { drawnText, drawnWash } from "./testing/drawn";
import { recorder } from "./testing/recordingContext";

// What drawLayersOnCanvas draws, call by call, for each kind of layer: beginLayer, rasterLayer
// and finishLayer (layerRaster.js) one after the other, to the last call.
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
const text = (fields) => drawnText({ id: "t", x: 0.4, y: 0.55, ...fields });
const sticker = (fields) => ({ id: "s", type: "image", src: "/s.png", x: 0.6, y: 0.4, scale: 0.3, rotation: 0, opacity: 100, ...fields });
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
  "a sticker whose picture has not loaded": sticker({ src: "/missing.png" }),
  "a wash": drawnWash({ id: "w" }),
  "a wash, turned": { ...drawnWash({ id: "w" }), rotation: 12, rect: { x: 0.1, y: 0.2, width: 0.5, height: 0.4 } },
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

describe("drawLayersOnCanvas's calls", () => {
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

// Made Linear in the panel, a stroke and a background have no ends of their own yet: the
// second, and a first that was saved in three digits, were drawn as a colour that is none
// (#fff or #000 read as six digits), which threw, and took the app's window with it.
describe("a gradient that says no ends", () => {
  const stroke = { strokeEnabled: true, strokeWidth: 3, strokeMode: "gradient" };
  const ground = { bgMode: "gradient", bgOpacity: 50 };
  it.each([
    ["stroke", { ...stroke, strokeColor: "#ff0000" }, "stroke", ["rgba(255,0,0,1)", "rgba(255,255,255,1)"]],
    ["stroke, whose colour is three digits", { ...stroke, strokeColor: "#0f0" }, "stroke", ["rgba(0,255,0,1)", "rgba(255,255,255,1)"]],
    ["fill, whose colours are", { fillMode: "gradient", gradientFrom: "#f00", gradientTo: "#00f" }, "fill", ["rgba(255,0,0,1)", "rgba(0,0,255,1)"]],
    ["background", { ...ground, bgColor: "#ff0000" }, "bg", ["rgba(255,0,0,0.5)", "rgba(255,255,255,0.5)"]],
    ["background, whose colour is three digits", { ...ground, bgColor: "#0f0" }, "bg", ["rgba(0,255,0,0.5)", "rgba(255,255,255,0.5)"]],
    ["background, which has no colour either", { ...ground, bgColor: undefined }, "bg", ["rgba(0,0,0,0.5)", "rgba(255,255,255,0.5)"]],
  ])("is drawn with those the panel shows: its %s", (_name, fields, kind, ends) => {
    const drawnWith = (layer) => {
      const { r, ctx, pictures, from } = recording();
      drawLayersOnCanvas(ctx, W, H, [layer], pictures);
      return JSON.parse(JSON.stringify(r.log.slice(from)));
    };
    const layer = text({ text: "Fade", ...fields });
    const { gradient } = paintFromFields(layer, kind);
    const drawn = drawnWith(layer);
    expect(drawn).toEqual(drawnWith({ ...layer, ...paintToFields({ gradient }, kind) }));
    expect(drawn.filter((call) => call.includes("addColorStop")).map((call) => call.at(-1))).toEqual(ends);
  });
});

// textFill is how rasterText paints a text's fill, and editedLook decides by it (R5's C5c):
// a fill that is off (the Ghost preset's), and the colour "transparent" that said so before
// there was a switch, is painted clear at any opacity, so textFill gives it none, or a typed
// Ghost lost its stroke too.
describe("textFill, a text's fill as rasterText paints it", () => {
  const ghost = text({ text: "Ghost", ...PRESETS.find(({ name }) => name === "Ghost").style, preset: "Ghost" });

  it("gives the colour \"transparent\" an opacity of 0 whatever it is given, solid or a gradient's end; any other its own, 100 where it has none", () => {
    expect([ghost.fillEnabled, ghost.fillColor, ghost.fillOpacity]).toEqual([false, "#ffffff", 100]);
    expect(textFill(ghost)).toEqual({ gradient: false, stops: [{ color: "transparent", opacity: 0 }] });
    expect(textFill(text({ fillEnabled: false, fillMode: "gradient", gradientFrom: "#d2a05a", gradientTo: "#ffffff" })), "a gradient that is off")
      .toEqual({ gradient: false, stops: [{ color: "transparent", opacity: 0 }] });
    expect(textFill({ type: "text", fillColor: "transparent" }).stops).toEqual([{ color: "transparent", opacity: 0 }]);
    expect(textFill(text({ fillColor: "#ffffff", fillOpacity: 40 })).stops).toEqual([{ color: "#ffffff", opacity: 40 }]);
    expect(textFill({ type: "text", fillColor: "#ffffff" }).stops).toEqual([{ color: "#ffffff", opacity: 100 }]);
    expect(textFill({ type: "text" }).stops).toEqual([{ color: undefined, opacity: 100 }]);
    expect(textFill(text({ fillMode: "gradient", gradientFrom: "transparent", gradientTo: "#d2a05a", gradientToOpacity: 70 }))).toEqual({
      gradient: true, stops: [{ color: "transparent", opacity: 0 }, { color: "#d2a05a", opacity: 70 }],
    });
  });

  // What the offscreen's fill is set to before its glyphs: a colour, or a gradient's stops.
  const fillPainted = (log) => {
    const glyphs = log.findIndex(([, method]) => method === "fillText");
    const [, , style] = log.slice(0, glyphs).filter(([on, key]) => on !== "c0.ctx" && key === "fillStyle").at(-1);
    return /^g\d+$/.test(style) ? log.filter(([on, method]) => on === style && method === "addColorStop").map(([, , , color]) => color) : [style];
  };

  it("is what rasterText paints: each stop at the opacity textFill gives it, \"transparent\" clear", () => {
    const cases = [
      [ghost, ["rgba(0,0,0,0)"]],
      [text({ text: "Off", fillEnabled: false, fillMode: "gradient", gradientFrom: "#d2a05a", gradientTo: "#ffffff" }), ["rgba(0,0,0,0)"]],
      [text({ text: "Half", fillMode: "gradient", gradientFrom: "transparent", gradientTo: "#d2a05a", gradientToOpacity: 70 }), ["rgba(0,0,0,0)", "rgba(210,160,90,0.7)"]],
      [text({ text: "Both", fillMode: "gradient", gradientFrom: "transparent", gradientTo: "transparent" }), ["rgba(0,0,0,0)", "rgba(0,0,0,0)"]],
      [text({ text: "White", fillColor: "#ffffff", fillOpacity: 60 }), ["rgba(255,255,255,0.6)"]],
      [text({ text: "Black", fillColor: undefined }), ["rgba(0,0,0,1)"]],
    ];
    for (const [layer, painted] of cases) {
      const { r, ctx, pictures, from } = recording();
      drawLayersOnCanvas(ctx, W, H, [layer], pictures);
      const seen = fillPainted(r.log.slice(from));
      expect(seen, layer.text).toEqual(painted);
      expect(seen.map((color) => Math.round(parseCssColor(color).opacity * 1000) / 10), layer.text).toEqual(textFill(layer).stops.map(({ opacity }) => opacity));
    }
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
  const drawn = Object.entries(LAYERS).filter(([, layer]) => layer.type !== "shape");

  for (const [name, layer] of Object.entries(LAYERS)) {
    it(`called one after the other make drawLayersOnCanvas's calls: ${name}`, () => {
      if (UPDATE) return;
      const { r, ctx, pictures, from } = recording();
      if (layer.type === "shape") {
        drawWash(ctx, layer, W, H);
      } else if (layer.type !== "image" || pictureOf(layer, pictures)) {
        const [px, py] = [layer.x * W, layer.y * H];
        const head = beginLayer(ctx, layer, W, px, py);
        finishLayer(ctx, rasterLayer(layer, W, { ...head, pictures }), layer, px, py, { release: true });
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

  // As a template's thumbnail is drawn: a canvas on the GPU drawn on it would be read back.
  it("makes every canvas in memory for a target in memory", () => {
    for (const [name, layer] of drawn) {
      const { r, pictures } = recording();
      const target = document.createElement("canvas");
      const ctx = target.getContext("2d", { willReadFrequently: true });
      const from = r.log.length;
      drawLayersOnCanvas(ctx, W, H, [layer], pictures);
      const made = new Map();
      for (const [on, method, , options] of r.log.slice(from)) if (method === "getContext" && !made.has(on)) made.set(on, options);
      expect([...made.values()].every((options) => options === JSON.stringify({ willReadFrequently: true })), name).toBe(true);
    }
  });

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

// R5's C6: the stage's compositor draws a node past its cap as a cut of its picture, a piece
// of the view, at the stage's density; its stand-in, the whole made smaller, laid out to scale.
describe("a cut, a stand-in's layout and pictureBox (the stage's, R5's C6)", () => {
  // The calls on a raster's own canvas (and its gradients), the canvas and gradients named
  // as any, without the canvas's size: what it drew and how.
  const drawnOn = (log, canvas) => {
    const made = new Set(log.filter(([on, method]) => on === `${canvas}.ctx` && method === "createLinearGradient").map(([, , id]) => id));
    return log.filter(([on]) => on === `${canvas}.ctx` || made.has(on))
      .map((entry) => entry.map((v) => (typeof v !== "string" ? v : /^g\d+$/.test(v) ? "a gradient" : v.replace(/^c\d+\.ctx$/, "it"))));
  };
  const raster = (layer, options = {}) => {
    const { r, ctx, pictures } = recording();
    const head = beginLayer(ctx, layer, W, layer.x * W, layer.y * H);
    const from = r.log.length;
    const made = rasterLayer(layer, W, { ...head, pictures, press: false, ...options });
    return { made, log: since(r, from), name: r.nameOf(made.picture), head, pictures };
  };
  const since = (r, from) => JSON.parse(JSON.stringify(r.log.slice(from)));
  const TEXTS = {
    solid: text({ text: "Solid\nlines", fontSize: 80 }),
    gradient: text({ text: "Grad", fillMode: "gradient", gradientFrom: "#ff0000", gradientTo: "#0000ff", gradientAngle: 30 }),
    stroke: text({ text: "Stroke", strokeEnabled: true, strokeWidth: 4, strokeMode: "gradient", strokeGradFrom: "#00ff00", strokeGradTo: "#000000" }),
    spaced: text({ text: "Spaced", tracking: 0.2, align: "left" }),
    rules: text({ text: "Ruled\ntwice", underline: true, strikethrough: true, align: "right" }),
    turned: text({ text: "Turned", rotation: 30 }),
  };

  for (const [name, layer] of Object.entries(TEXTS)) {
    it(`draws a cut of a text with the whole's calls after one whole px translate: ${name}`, () => {
      const whole = raster(layer);
      const { width, height } = whole.made.picture;
      for (const cut of [{ x: 7, y: 3, width: 40, height: 20 }, { x: -30, y: -12, width: width + 60, height: height + 24 }]) {
        const piece = raster(layer, { cut });
        expect([piece.made.picture.width, piece.made.picture.height]).toEqual([cut.width, cut.height]);
        const [first, ...rest] = drawnOn(piece.log, piece.name).filter(([, method]) => method !== "getContext");
        expect(first).toEqual(["it", "translate", -cut.x, -cut.y]);
        expect(rest).toEqual(drawnOn(whole.log, whole.name).filter(([, method]) => method !== "getContext"));
        expect(rest.some(([, method]) => method === "fillText")).toBe(true);
        // With no shadows; where it is, and the box of the whole's.
        expect(piece.made).toMatchObject({ cut, below: null, pad: 0, k: 1, at: whole.made.at, box: whole.made.box });
      }
    });
  }

  it("draws a cut of a text with a glow and a shadow unpressed where asked, the shadows left for the stage", () => {
    const layer = text({ text: "Lit", ...glow, ...shadow });
    const piece = raster(layer, { cut: { x: 0, y: 0, width: 10, height: 10 }, press: false });
    expect(piece.made.shadows.length).toBe(3);
    expect(piece.made.below).toBe(null);
    expect(piece.log.some(([, key]) => key === "shadowBlur")).toBe(false);
  });

  it.each([["a text", text({ text: "Lit", ...glow, ...shadow })], ["a sticker", sticker({ ...glow, ...shadow })]])("presses the shadows of a cut of %s under that part, as a whole picture's, and draws the two where it is", (_, layer) => {
    const { r, ctx, pictures } = recording();
    const [px, py] = [layer.x * W, layer.y * H];
    const cut = { x: 7, y: 3, width: 40, height: 20 };
    const made = rasterLayer(layer, W, { ...beginLayer(ctx, layer, W, px, py), pictures, cut });
    const { below, pad, k, picture } = made;
    expect([picture.width, picture.height, k]).toEqual([cut.width, cut.height, 1]);
    expect([below.width, below.height]).toEqual([cut.width + 2 * pad, cut.height + 2 * pad]);
    const from = r.log.length;
    const corner = finishLayer(ctx, made, layer, px, py, { release: true });
    const draws = r.log.slice(from).filter(([, method]) => method === "drawImage");
    const [w, h] = [cut.width + 2 * pad, cut.height + 2 * pad];
    expect(draws).toEqual([["c0.ctx", "drawImage", r.nameOf(below), 0, 0, w, h, corner.x + cut.x - pad, corner.y + cut.y - pad, w, h]]);
    expect(below.width).toBe(0);
  });

  it("draws a cut of a sticker, its outline and picture moved by the cut on a canvas its size, with no transform", () => {
    const layer = sticker({ outlineWidth: 12, outlineColor: "#ff8800" });
    const whole = raster(layer);
    const cut = { x: 9, y: -5, width: 30, height: 25 };
    const piece = raster(layer, { cut });
    expect([piece.made.picture.width, piece.made.picture.height]).toEqual([cut.width, cut.height]);
    expect(piece.log.some(([, method]) => ["translate", "scale", "setTransform", "rotate"].includes(method))).toBe(false);
    const draws = (log) => log.filter(([, method]) => method === "drawImage" || method === "fillRect");
    // The tint over all of the mask (its size the canvas's), the stamps and the picture moved.
    const moved = draws(whole.log).map(([, method, src, ...args]) => {
      if (method === "fillRect") return [method, src, args[0]];
      return src === "sticker" ? [method, src, args[0] - cut.x, args[1] - cut.y, ...args.slice(2)] : [method, "mask", ...args];
    });
    const got = draws(piece.log).map(([, method, src, ...args]) => (method === "fillRect" ? [method, src, args[0]] : [method, src === "sticker" ? src : "mask", ...args]));
    expect(got).toEqual(moved);
    // Its outline's mask, the canvas's size.
    const masks = piece.log.filter(([on, side, v]) => /^c\d+$/.test(on) && on !== piece.name && side === "width" && v > 0).map(([, , v]) => v);
    expect(masks).toEqual([cut.width]);
  });

  it("gives the canvas rasterLayer makes, and its corner: pictureBox", () => {
    for (const layer of [...Object.values(TEXTS), sticker({}), sticker({ outlineWidth: 12 }), text({ text: "Lit", ...glow, ...shadow })]) {
      for (const layout of [null, "exact"]) {
        const { made, head, pictures } = raster(layer, { layout });
        const box = pictureBox(layer, W, { measured: head.measured, picture: pictureOf(layer, pictures), layout });
        expect({ width: box.width, height: box.height, at: box.at }).toEqual({ width: made.picture.width, height: made.picture.height, at: made.at });
      }
    }
  });

  it("lays a text out to scale where asked: baselines neither floored nor rounded, the same at any density but for the scale", () => {
    const layer = text({ text: "One\ntwo\nthree", fontSize: 53, lineHeight: 1.37 });
    const { r, ctx } = recording();
    const at = (Wd) => {
      const head = beginLayer(ctx, layer, Wd, 0, 0);
      return { head, page: pictureBox(layer, Wd, head), exact: pictureBox(layer, Wd, { ...head, layout: "exact" }) };
    };
    const { head } = at(W);
    const { lines, lineH, ascent, descent } = head.measured;
    expect(lineBaselines(lines.length, lineH, ascent, descent, { exact: true }))
      .toEqual([0, 1, 2].map((i) => i * lineH + (lineH - (ascent + descent)) / 2 + ascent));
    expect(lineBaselines(lines.length, lineH, ascent, descent)).toEqual(head.measured.baselines);
    // The glyphs' origins about the place, at a target `Wd` wide, as rasterLayer puts them.
    const origins = (Wd, layout) => {
      const head2 = beginLayer(ctx, layer, Wd, 0, 0);
      const from = r.log.length;
      const made = rasterLayer(layer, Wd, { ...head2, press: false, layout });
      const name = r.nameOf(made.picture);
      return r.log.slice(from).filter(([on, method]) => on === `${name}.ctx` && method === "fillText").map(([, , , x, y]) => [made.at.x + x, made.at.y + y]);
    };
    const big = 9 * W + 17;
    const stage = origins(big, null);
    const standIn = origins(W, "exact").map(([x, y]) => [(x * big) / W, (y * big) / W]);
    // Across: the same where the text is, at any density.
    stage.forEach(([x], i) => expect(standIn[i][0]).toBeCloseTo(x, 6));
    // Down: moved by the first line's difference, the first the stage's to 1e-6, the others
    // within a px (the stage's own rounding of each line).
    const delta = at(big).page.baseline - (at(W).exact.baseline * big) / W;
    expect(standIn[0][1] + delta).toBeCloseTo(stage[0][1], 6);
    stage.forEach(([, y], i) => expect(Math.abs(standIn[i][1] + delta - y)).toBeLessThanOrEqual(1));
    expect(at(W).page.baseline).toBeCloseTo(-head.measured.th / 2 + head.measured.baselines[0], 9);
  });

  it("draws a cut where that part of the whole would be: on the whole px the whole goes on, stretched too, and gives the whole's corner", () => {
    const layer = text({ text: "Cut", x: 0.40013, y: 0.5507 });
    const [px, py] = [layer.x * W, layer.y * H];
    const placed = (options, stretch) => {
      const { r, ctx, pictures } = recording();
      const head = beginLayer(ctx, layer, W, px, py);
      const made = rasterLayer(layer, W, { ...head, pictures, press: false, ...options });
      const from = r.log.length;
      const corner = finishLayer(ctx, made, layer, px, py, { stretch });
      const draw = r.log.slice(from).find(([on, method]) => on === "c0.ctx" && method === "drawImage");
      return { corner, at: draw.slice(3, 5), scale: r.log.slice(from).find(([, method]) => method === "scale") ?? null };
    };
    const cut = { x: 5, y: -3, width: 12, height: 9 };
    for (const stretch of [1, 2.5]) {
      const whole = placed({}, stretch);
      const piece = placed({ cut }, stretch);
      expect(piece.corner).toEqual(whole.corner);
      expect(piece.at).toEqual([whole.at[0] + cut.x, whole.at[1] + cut.y]);
      expect(piece.scale).toEqual(whole.scale);
    }
    // On a whole px of the target, unstretched.
    const { corner } = placed({ cut }, 1);
    expect(Number.isInteger(Math.round((px + corner.x) * 1e6) / 1e6)).toBe(true);
  });

  it("draws a picture of the whole under a cut where the cut is not, by an even-odd clip, as large as it is given", () => {
    const layer = text({ text: "Under" });
    const { r, ctx, pictures } = recording();
    const [px, py] = [layer.x * W, layer.y * H];
    const head = beginLayer(ctx, layer, W, px, py);
    const cut = { x: 10, y: 4, width: 30, height: 20 };
    const piece = rasterLayer(layer, W, { ...head, pictures, press: false, cut });
    const whole = rasterLayer(layer, W / 4, { ...beginLayer(ctx, layer, W / 4, px, py), pictures, press: false });
    const from = r.log.length;
    finishLayer(ctx, piece, layer, px, py, { stretch: 2, under: { raster: whole, stretch: 8 } });
    const calls = r.log.slice(from).filter(([on]) => on === "c0.ctx").map(([, method, ...args]) => [method, ...args]);
    const methods = calls.map(([method]) => method);
    expect(methods).toEqual(["globalAlpha", "scale", "save", "beginPath", "rect", "rect", "clip", "scale", "drawImage", "restore", "drawImage", "restore"]);
    // The cut's rect, where it is drawn after, is the hole.
    const hole = calls.filter(([method]) => method === "rect")[1].slice(1);
    const drawn = calls.filter(([method]) => method === "drawImage").at(-1).slice(2, 4);
    expect(hole).toEqual([...drawn, cut.width, cut.height]);
    expect(calls.find(([method]) => method === "clip")).toEqual(["clip", "evenodd"]);
    expect(calls.filter(([method]) => method === "scale")[1]).toEqual(["scale", 4, 4]);
    expect(calls.filter(([method]) => method === "drawImage")[0]).toEqual(["drawImage", r.nameOf(whole.picture), whole.at.x, whole.at.y]);
  });
});
