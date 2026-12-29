import { afterEach, describe, expect, it, vi } from "vitest";
import { STICKER_KEY, TEXT_KEY, createLayerCompositor } from "./layerCompositor";
import { drawLayersOnCanvas } from "./drawLayers";
import { layerBox, lineBaselines, measureText, pictureBox, rasterLayer, setTextHead, shadowsOf, textFont } from "./layerRaster";
import { pressedBox } from "./layerShadows";
import { buildDepthOcclusion } from "./depthProjection";
import { createTestHooks } from "../../../testing/createTestHooks";
import { drawnShape, drawnText, drawnWash } from "./testing/drawn";
import { recorder } from "./testing/recordingContext";

// What a test counts of a compositor.
const countsOf = () => createTestHooks().layerCounts();

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// A target of 1920 × 1080: a layer's sizes are its own.
const W = 1920;
const H = 1080;
const text = (fields) => drawnText({ id: "t", text: "Hello", fontFamily: "Inter", fontSize: 64, x: 0.4, y: 0.55, ...fields });
const sticker = (fields) => ({ id: "s", type: "image", src: "/s.png", x: 0.6, y: 0.4, scale: 0.3, rotation: 0, opacity: 100, ...fields });
const glow = { glow: true, glowColor: "#ffd76a", glowOpacity: 80, glowBlur: 12, glowIntensity: 2 };
const shadow = { shadow: true, shadowColor: "#000000", shadowOpacity: 60, shadowX: 6, shadowY: 8, shadowBlur: 10 };
const node = (layer) => ({ id: layer.id, layer });

// A recorder with the document stubbed, a target of W × H, the stickers' pictures, and a
// compositor of `options` (every face loaded, a clock that does not move).
function setup(options = {}) {
  const r = recorder();
  vi.stubGlobal("document", r.document);
  const target = document.createElement("canvas");
  target.width = W;
  target.height = H;
  const pictures = new Map([["/s.png", r.picture("sticker", 64, 48)], ["/t.png", r.picture("other", 32, 32)]]);
  const comp = createLayerCompositor({ pictures, isLoaded: () => true, now: () => 0, counts: countsOf(), ...options });
  return { r, ctx: target.getContext("2d"), pictures, comp, view: { width: W, height: H } };
}
// The log from `from` on, as plain data.
const since = (r, from) => JSON.parse(JSON.stringify(r.log.slice(from)));
// What a log drew anywhere but on the target (c0) and the gradients made on it.
function elsewhere(log) {
  const made = new Set(log.filter(([on, method]) => on === "c0.ctx" && method === "createLinearGradient").map(([, , id]) => id));
  return log.filter(([on]) => on !== "c0.ctx" && !made.has(on));
}
// The calls on the target, a canvas or gradient named as any.
function onTarget(log) {
  const made = new Set(log.filter(([on, method]) => on === "c0.ctx" && method === "createLinearGradient").map(([, , id]) => id));
  return log.filter(([on]) => on === "c0.ctx" || made.has(on))
    .map((entry) => entry.map((v) => (typeof v !== "string" ? v : /^c\d+$/.test(v) ? "a canvas" : /^g\d+$/.test(v) ? "a gradient" : v)));
}
// A canvas let go of (releaseCanvasImage: 0 × 0).
const released = (log, name) => log.some(([on, side, v]) => on === name && side === "width" && v === 0);
// The canvases drawn on the target, in order.
const drawnOnTarget = (log) => log.filter(([on, method]) => on === "c0.ctx" && method === "drawImage").map(([, , name]) => name);
// The size a canvas was made at (its last width and height of a size).
const sizeOf = (log, name) => ["width", "height"].map((side) => log.filter(([on, s, v]) => on === name && s === side && v > 0).at(-1)?.[2]);
// Where each node a log draws on the target (in order) puts its picture's corner, in the
// target's px: a node placed there, by its place and how much larger it is drawn (its
// calls from save to restore); one behind the subject, by its occluded canvas's place and
// its picture's on that canvas (that canvas's calls in `all`, up to its restore). Of
// pictures drawn at their corner (no shadows).
function landings(log, all = log) {
  const corner = (calls) => {
    const at = calls.find(([, method]) => method === "translate");
    const k = calls.find(([, method]) => method === "scale")?.[2] ?? 1;
    const draw = calls.find(([, method]) => method === "drawImage");
    return [at[2] + k * draw[3], at[3] + k * draw[4]];
  };
  const out = [];
  let open = null;
  for (const entry of log) {
    const [on, method] = entry;
    if (on !== "c0.ctx") continue;
    if (open) {
      if (method === "restore") {
        out.push(corner(open));
        open = null;
      } else {
        open.push(entry);
      }
    } else if (method === "save") {
      open = [];
    } else if (method === "drawImage") {
      const [, , canvas, x, y] = entry;
      const own = all.filter(([at]) => at === `${canvas}.ctx`);
      const [cx, cy] = corner(own.slice(0, own.findIndex(([, m]) => m === "restore")));
      out.push([x + cx, y + cy]);
    }
  }
  return out;
}

// Where the words of each node a log draws on the target are put there, in the target's px:
// its picture's corner (landings') and each fillText on that picture's canvas, [words, x, y].
// Of pictures drawn at their corner (no shadows).
function wordsOnTarget(log) {
  const corners = landings(log);
  return drawnOnTarget(log).map((name, i) => log.filter(([on, method]) => on === `${name}.ctx` && method === "fillText")
    .map(([, , words, x, y]) => [words, corners[i][0] + x, corners[i][1] + y]));
}
// A depth for recorder `r` (4 × 4) over the target, as the stage's (4.5).
function depthOf(r) {
  const canvas = r.document.createElement("canvas");
  canvas.width = 4;
  canvas.height = 4;
  return { field: { canvas, fw: 4, fh: 4 }, matrix: [W / 4, 0, 0, 0, H / 4, 0, 0, 0, 1], placement: [1, 0, -1, 0, 1, -1, 0, 0, 1], feather: 0.1, clip: null };
}

describe("layerCompositor", () => {
  const LAYERS = [
    text({ id: "a", text: "Two\nlines", align: "left", strokeEnabled: true, strokeWidth: 3, underline: true }),
    text({ id: "b", align: "right", fillMode: "gradient", bgMode: "solid", bgColor: "#102030", ...glow, ...shadow }),
    text({ id: "c", rotation: 30, opacity: 60, bgMode: "gradient", bgGradFrom: "#000000", bgGradTo: "#ffffff", ...shadow }),
    sticker({ id: "d", outlineWidth: 12, rotation: -20, opacity: 70, ...glow }),
    { ...drawnWash({ id: "e" }), rotation: 12, rect: { x: 0.1, y: 0.2, width: 0.5, height: 0.4 } },
    sticker({ id: "f" }),
  ];

  it("places on the target what the file draws there, call for call, and draws a text's glyphs on its own canvases only (丙8)", () => {
    const file = setup();
    const start = file.r.log.length;
    drawLayersOnCanvas(file.ctx, W, H, LAYERS, file.pictures);
    const { r, ctx, comp, view } = setup();
    const from = r.log.length;
    const first = comp.compose(ctx, LAYERS.map(node), view);
    expect(first).toEqual({ draws: 6, rasters: 5, settled: true });
    const log = since(r, from);
    expect(onTarget(log)).toEqual(onTarget(since(file.r, start)));
    expect(log.filter(([on, method]) => on === "c0.ctx" && (method === "fillText" || method === "strokeText"))).toEqual([]);
    expect(log.some(([on, method]) => on !== "c0.ctx" && method === "fillText")).toBe(true);
  });

  it("draws them again from what it kept: on the target alone, moved, turned and faded too", () => {
    const { r, ctx, comp, view } = setup();
    comp.compose(ctx, LAYERS.map(node), view);
    let from = r.log.length;
    expect(comp.compose(ctx, LAYERS.map(node), view)).toEqual({ draws: 12, rasters: 5, settled: true });
    expect(elsewhere(since(r, from))).toEqual([]);
    const moved = LAYERS.map((layer) => node({ ...layer, x: 0.3, y: 0.62, rotation: 45, opacity: 25, bgMode: "solid", z: 0.4 }));
    from = r.log.length;
    expect(comp.compose(ctx, moved, view).rasters).toBe(5);
    expect(elsewhere(since(r, from))).toEqual([]);
  });

  describe("keys (4.2)", () => {
    // A value other than the one there.
    const other = (v) => (typeof v === "boolean" ? !v : typeof v === "number" ? v + 1 : v == null ? 2 : `${v}x`);

    it("makes a text again for each field of its content, and for no other", () => {
      const base = text({ strokeEnabled: true, strokeWidth: 2, strokeMode: "gradient", fillMode: "gradient", ...glow, ...shadow });
      for (const field of TEXT_KEY.filter((f) => f !== "type")) {
        const { ctx, comp, view } = setup();
        comp.compose(ctx, [node(base)], view);
        expect(comp.compose(ctx, [node({ ...base, [field]: other(base[field]) })], view).rasters, field).toBe(2);
      }
      for (const field of ["x", "y", "rotation", "opacity", "bgMode", "bgColor", "bgOpacity", "bgPadTop", "bgRadius", "z", "id", "preset"]) {
        const { ctx, comp, view } = setup();
        comp.compose(ctx, [node(base)], view);
        expect(comp.compose(ctx, [node({ ...base, [field]: other(base[field]) })], view).rasters, field).toBe(1);
      }
    });

    it("makes a sticker again for each field of its content, and for no other", () => {
      const base = sticker({ outlineWidth: 4, outlineColor: "#ff0000", outlineOpacity: 80, ...glow, ...shadow });
      for (const field of STICKER_KEY.filter((f) => f !== "type")) {
        const { ctx, comp, view } = setup();
        comp.compose(ctx, [node(base)], view);
        const changed = field === "src" ? "/t.png" : other(base[field]);
        expect(comp.compose(ctx, [node({ ...base, [field]: changed })], view).rasters, field).toBe(2);
      }
      for (const field of ["x", "y", "rotation", "opacity", "z", "id"]) {
        const { ctx, comp, view } = setup();
        comp.compose(ctx, [node(base)], view);
        expect(comp.compose(ctx, [node({ ...base, [field]: other(base[field]) })], view).rasters, field).toBe(1);
      }
    });

    it("has every field a picture is made from: rasterLayer, and what it is given, read no other", () => {
      const reads = new Set();
      const watched = (layer) => new Proxy(layer, { get: (on, key) => { reads.add(key); return on[key]; } });
      const { ctx, pictures } = setup();
      const texts = [
        text({ strokeEnabled: true, strokeWidth: 2, strokeMode: "gradient", fillMode: "gradient", underline: true, strikethrough: true, ...glow, ...shadow }),
        text({ text: "a\nb", align: "left", textCase: "upper", strokeEnabled: true, strokeWidth: 2, ...shadow }),
        text({ align: "right", italic: true, fontWeight: undefined, bold: true, tracking: 0.1 }),
      ];
      for (const layer of texts) {
        const seen = watched(layer);
        const { fontSize, font, letterSpacing } = textFont(seen, W);
        const measured = measureText(ctx, seen, fontSize);
        rasterLayer(seen, W, { font, letterSpacing, measured, attrs: {} });
      }
      expect([...reads].filter((key) => !TEXT_KEY.includes(key))).toEqual([]);
      reads.clear();
      for (const layer of [sticker({ outlineWidth: 4, ...glow, ...shadow }), sticker({})]) {
        rasterLayer(watched(layer), W, { attrs: {}, pictures });
      }
      expect([...reads].filter((key) => !STICKER_KEY.includes(key))).toEqual([]);
    });

    it("has no id: two nodes of the same content share one picture", () => {
      const { ctx, comp, view } = setup();
      const nodes = [node(text({ id: "one" })), node(text({ id: "two", x: 0.7, rotation: 10 }))];
      expect(comp.compose(ctx, nodes, view)).toEqual({ draws: 2, rasters: 1, settled: true });
    });

    // A layer put on the photo or taken off it by the menu, which looks as it did.
    it("has a size to a billionth: one that ends in another digit is the picture there is", () => {
      for (const [layer, field] of [[text({ ...glow, strokeEnabled: true, strokeWidth: 2.1 }), "fontSize"], [text({ strokeEnabled: true, strokeWidth: 2.1 }), "strokeWidth"], [sticker(glow), "scale"]]) {
        const { ctx, comp, view } = setup();
        comp.compose(ctx, [node(layer)], view);
        const again = layer[field] * (1 + 4e-16);
        expect(again).not.toBe(layer[field]);
        expect(comp.compose(ctx, [node({ ...layer, [field]: again })], view).rasters, field).toBe(1);
        expect(comp.compose(ctx, [node({ ...layer, [field]: layer[field] * 1.0001 })], view).rasters, field).toBe(2);
      }
    });

    it("has the density, to 1/64 px", () => {
      const { ctx, comp } = setup();
      const nodes = [node(text())];
      comp.compose(ctx, nodes, { width: W, height: H });
      expect(comp.compose(ctx, nodes, { width: W + 0.004, height: H }).rasters).toBe(1);
      expect(comp.compose(ctx, nodes, { width: W + 1, height: H }).rasters).toBe(2);
    });

    it("draws a picture of the density it is drawn at, to that 1/64 px, as its own: as the file draws it there, on a whole px", () => {
      // A target width with a part of a px, and two near it: a float's last bit, and less
      // than 1/128 px.
      const base = 1920.3;
      for (const width of [base + 1e-9, base + 0.004]) {
        const { r, ctx, comp } = setup();
        const nodes = [node(text())];
        comp.compose(ctx, nodes, { width: base, height: H });
        const from = r.log.length;
        expect(comp.compose(ctx, nodes, { width, height: H })).toEqual({ draws: 2, rasters: 1, settled: true });
        expect(comp.stats().nodes[0].stale, `${width}`).toBe(false);
        const drawn = since(r, from);
        const file = setup();
        const start = file.r.log.length;
        drawLayersOnCanvas(file.ctx, width, H, nodes.map(({ layer }) => layer), file.pictures);
        expect(onTarget(drawn), `${width}`).toEqual(onTarget(since(file.r, start)));
        expect(drawn.some(([on, method]) => on === "c0.ctx" && method === "scale"), `${width}`).toBe(false);
        // The glyphs' corner on a whole px of the target.
        const [x, y] = landings(drawn)[0];
        expect([x, y].map((v) => Math.abs(v - Math.round(v)) < 1e-6), `${width}: ${x}, ${y}`).toEqual([true, true]);
      }
    });

    it("makes again at fontsLoaded only what was made before its face had loaded, drawn from until then", () => {
      let late = false, step = 0, t = 0;
      const { ctx, comp, view } = setup({ isLoaded: (_text, { family }) => family !== "Late" || late, now: () => (t += step) });
      const nodes = [node(text({ id: "inter", y: 0.2 })), node(text({ id: "late", fontFamily: "Late", x: 0.5, y: 0.5 })),
        node(text({ id: "later", fontFamily: "Late", text: "World", y: 0.85 }))];
      expect(comp.compose(ctx, nodes, view).rasters).toBe(3);
      expect(comp.stats().provisional).toBe(2);
      late = true;
      comp.fontsLoaded();
      // Time for one: the other drawn from the picture it had.
      step = 10;
      expect(comp.compose(ctx, nodes, view)).toEqual({ draws: 6, rasters: 4, settled: false });
      expect(comp.stats().nodes.map(({ id, drawn, stale }) => [id, drawn, stale])).toEqual([["inter", true, false], ["late", true, false], ["later", true, true]]);
      step = 0;
      expect(comp.compose(ctx, nodes, view)).toEqual({ draws: 9, rasters: 5, settled: true });
      // None kept made in the face that stood in for it.
      expect(comp.stats().provisional).toBe(0);
      // Nothing made before its face had: none made again (a font menu's previews loading).
      comp.fontsLoaded();
      expect(comp.compose(ctx, nodes, view).rasters).toBe(5);
    });

    it("does not make again at fontsLoaded what was made before its face had loaded while the face still has not", () => {
      let late = false;
      const { ctx, comp, view } = setup({ isLoaded: (_text, { family }) => family !== "Late" || late });
      const nodes = [node(text({ fontFamily: "Late" }))];
      comp.compose(ctx, nodes, view);
      // Other faces load (a font menu's previews): not this one.
      for (let i = 0; i < 3; i++) {
        comp.fontsLoaded();
        expect(comp.compose(ctx, nodes, view).rasters).toBe(1);
      }
      late = true;
      comp.fontsLoaded();
      expect(comp.compose(ctx, nodes, view).rasters).toBe(2);
    });

    it("makes a sticker again when its picture comes (its generation), and no other", () => {
      const { ctx, comp, view } = setup();
      const nodes = [node(sticker({ id: "s" })), node(sticker({ id: "t", src: "/t.png" }))];
      expect(comp.compose(ctx, nodes, view).rasters).toBe(2);
      comp.pictureLoaded("/s.png");
      expect(comp.compose(ctx, nodes, view).rasters).toBe(3);
      expect(comp.compose(ctx, nodes, view).rasters).toBe(3);
    });

    it("culls a node by its background as it has it now, not as it was when its picture was made", () => {
      // The area seen is the left half; the words just right of it, a background padded to
      // the left reaching into it.
      const view = { width: W, height: H, area: { x: 0, y: 0, width: W / 2, height: H } };
      const words = (fields) => text({ text: "Hi", x: 0.53, y: 0.5, ...fields });
      const padded = { bgMode: "solid", bgColor: "#ff0000", bgPadLeft: 300 };
      const drawn = (comp) => comp.stats().nodes.map(({ id, drawn: d }) => [id, d]);
      const { ctx, comp } = setup();
      comp.compose(ctx, [node(words({}))], view);
      expect(drawn(comp)).toEqual([["t", false]]);
      // The same picture (the background is not in its key), and drawn: its background is seen.
      expect(comp.compose(ctx, [node(words(padded))], view).rasters).toBe(1);
      expect(drawn(comp)).toEqual([["t", true]]);
      comp.compose(ctx, [node(words({}))], view);
      expect(drawn(comp)).toEqual([["t", false]]);
      // Two nodes of the one picture, each by its own background, again and again.
      const two = [node(words({ id: "plain", y: 0.2 })), node(words({ id: "bg", ...padded }))];
      for (let i = 0; i < 2; i++) {
        comp.compose(ctx, two, view);
        expect(drawn(comp)).toEqual([["plain", false], ["bg", true]]);
      }
    });

    it("does not draw a sticker whose picture has not come, and says it waits for it", () => {
      const { ctx, comp, pictures, view } = setup();
      pictures.set("/later.png", { complete: false, naturalWidth: 0 });
      const got = comp.compose(ctx, [node(sticker({ src: "/later.png" }))], view);
      expect(got).toEqual({ draws: 0, rasters: 0, settled: false });
      expect(comp.stats().waiting).toEqual(["/later.png"]);
    });

    it("draws a picture whose LUT is on its way with what there is of it, says it waits for it, and makes it again once it has come", () => {
      const { r, ctx, comp, pictures, view } = setup();
      const src = "edited:its look\n/s.png";
      const picture = { complete: true, naturalWidth: 64, naturalHeight: 48, isPending: true, draw: vi.fn() };
      pictures.set(src, picture);
      const nodes = [node(sticker({ src }))];
      const from = r.log.length;
      expect(comp.compose(ctx, nodes, view)).toMatchObject({ draws: 1, rasters: 1 });
      expect(drawnOnTarget(since(r, from))).toHaveLength(1);
      expect(comp.stats().waiting).toEqual([src]);
      picture.isPending = false;
      comp.pictureLoaded(src);
      expect(comp.compose(ctx, nodes, view)).toMatchObject({ rasters: 2, settled: true });
      expect([comp.stats().waiting, picture.draw.mock.calls.length]).toEqual([[], 2]);
    });
  });

  describe("memory (4.2)", () => {
    it("lets go of what was used least lately when what it keeps is past maxBytes", () => {
      const { r, ctx, view } = setup();
      const words = (id, y) => text({ id, text: id, y });
      // Each of the three pictures the same size: two fit.
      const probe = setup();
      probe.comp.compose(probe.ctx, [node(words("aa", 0.2))], probe.view);
      const each = probe.comp.stats().bytes;
      vi.stubGlobal("document", r.document);
      const comp = createLayerCompositor({ isLoaded: () => true, now: () => 0, counts: countsOf(), maxBytes: 2 * each });
      comp.compose(ctx, [node(words("aa", 0.2))], view);
      comp.compose(ctx, [node(words("bb", 0.4))], view);
      comp.compose(ctx, [node(words("aa", 0.2))], view);
      const from = r.log.length;
      comp.compose(ctx, [node(words("cc", 0.6))], view);
      expect(comp.stats().bytes).toBe(2 * each);
      // "bb" was used least lately: let go of; "aa" is still kept.
      expect(since(r, from).filter(([, side, v]) => side === "width" && v === 0)).toHaveLength(1);
      expect(comp.compose(ctx, [node(words("aa", 0.2))], view).rasters).toBe(3);
      expect(comp.compose(ctx, [node(words("bb", 0.4))], view).rasters).toBe(4);
    });

    it("lets go of every canvas it drew from when it lets go: a picture, the shadows pressed under it, both", () => {
      const { r, ctx, comp, view } = setup({ maxSide: Infinity, maxPixels: Infinity, maxBytes: Infinity });
      const nodes = [node(text({ id: "plain" })), node(text({ id: "glowing", text: "Glow", y: 0.2, ...glow })),
        node(text({ id: "huge", text: "x".repeat(30), fontSize: 1000, ...glow })), node(sticker({ ...shadow }))];
      const from = r.log.length;
      comp.compose(ctx, nodes, view);
      const used = drawnOnTarget(since(r, from)).filter((name) => /^c\d+$/.test(name));
      // The plain one's picture; the glowing one's shadows; the huge one's both (made smaller).
      expect(used).toHaveLength(5);
      comp.dispose();
      const log = since(r, from);
      expect(used.filter((name) => !released(log, name))).toEqual([]);
      expect(comp.stats().bytes).toBe(0);
    });

    it("lets go of the canvas a sticker's outline was drawn on as soon as its picture is made: only what it draws from is kept", () => {
      const { r, ctx, comp, view } = setup({ maxSide: Infinity, maxPixels: Infinity, maxBytes: Infinity });
      const from = r.log.length;
      comp.compose(ctx, [node(sticker({ outlineWidth: 12 }))], view);
      const log = since(r, from);
      const made = [...new Set(log.filter(([on, side, v]) => /^c\d+$/.test(on) && on !== "c0" && side === "width" && v > 0).map(([on]) => on))];
      // The picture and the outline's canvas, as large.
      expect(made).toHaveLength(2);
      expect(made.filter((name) => !released(log, name))).toEqual(drawnOnTarget(log));
    });

    it("writes no sticker's path into its keys: a handwriting's is a data: URL of megabytes", () => {
      const { r, ctx, pictures, view } = setup();
      const path = `data:image/png;base64,${"A".repeat(200_000)}`;
      pictures.set(path, r.picture("handwriting", 64, 48));
      const comp = createLayerCompositor({ pictures, isLoaded: () => true, now: () => 0, counts: countsOf() });
      const field = r.document.createElement("canvas");
      field.width = 4;
      field.height = 4;
      const depth = { field: { canvas: field, fw: 4, fh: 4 }, matrix: [W / 4, 0, 0, 0, H / 4, 0, 0, 0, 1], placement: [1, 0, -1, 0, 1, -1, 0, 0, 1], feather: 0.1, clip: null };
      const nodes = [node(sticker({ src: path, outlineWidth: 8 })), node(sticker({ id: "behind", src: path, x: 0.3, z: 0.5 }))];
      const stringify = vi.spyOn(JSON, "stringify");
      try {
        comp.compose(ctx, nodes, view);
        comp.compose(ctx, nodes.map(({ layer }) => node({ ...layer, x: layer.x + 0.01 })), { ...view, depth, hold: true });
        expect(stringify.mock.results.length).toBeGreaterThan(0);
        expect(stringify.mock.results.filter(({ value }) => typeof value === "string" && value.length > 10_000)).toEqual([]);
      } finally {
        stringify.mockRestore();
      }
      // Another path, another picture; the same, the same one.
      const other = `data:image/png;base64,${"B".repeat(200_000)}`;
      pictures.set(other, r.picture("other handwriting", 64, 48));
      const { rasters } = comp.stats();
      comp.compose(ctx, [node(sticker({ src: other, outlineWidth: 8 }))], view);
      comp.compose(ctx, [node(sticker({ src: path, outlineWidth: 8 }))], view);
      expect(comp.stats().rasters).toBe(rasters + 1);
    });

    // #625's review: the compositor lives as long as the page (EditorOverlay's), and a
    // handwriting's path is a data: URL of its PNG (57 KB to 1.5 MB), a new one at each
    // recolour (each step of a colour picker's drag).
    it("holds no handwriting's path once released, nor more while open than the pictures have: ten recolours, twice, and a load done after", () => {
      vi.useFakeTimers();
      const { r, ctx, view } = setup();
      const pictures = new Map();
      const comp = createLayerCompositor({ pictures, isLoaded: () => true, now: () => 0, counts: countsOf(), pieces: true });
      const megabyte = "A".repeat(1_000_000);
      const held = [];
      for (let round = 0; round < 2; round++) {
        let before = null;
        for (let i = 0; i < 10; i++) {
          const path = `data:image/png;base64,${round}-${i}-${megabyte}`;
          const nodes = [node(sticker({ src: path }))];
          // Its picture not come yet (an <img> of a data: URL is complete a task later):
          // waited for; then come (PlanCanvas: loadStickers, pictureLoaded), and drawn.
          expect(comp.compose(ctx, nodes, view).settled).toBe(false);
          expect(comp.stats().waiting).toEqual([path]);
          pictures.set(path, r.picture(`${round}-${i}`, 64, 48));
          comp.pictureLoaded(path);
          const { rasters } = comp.stats();
          expect(comp.compose(ctx, nodes, view).settled).toBe(true);
          // Made of its own picture, not drawn from another's.
          expect(comp.stats().rasters).toBe(rasters + 1);
          expect(comp.stats().paths).toBeLessThanOrEqual(pictures.size);
          // useStickerImageCache lets go of the one before: no layer has it.
          if (before) pictures.delete(before);
          before = path;
        }
        // Every layer taken off, and the editor closed (EditorOverlay: release()).
        comp.compose(ctx, [], view);
        pictures.delete(before);
        comp.release();
        vi.runAllTimers();
        held.push(comp.stats().paths);
      }
      // A load done after the editor closed (PlanCanvas's `done`).
      comp.pictureLoaded(`data:image/png;base64,late-${megabyte}`);
      held.push(comp.stats().paths);
      expect(held).toEqual([0, 0, 0]);
    });

    it("lets go of every path once released: one numbered, one of a generation, one waited for", () => {
      vi.useFakeTimers();
      const { r, ctx, view } = setup();
      const [drawn, waited] = ["data:image/png;base64,drawn", "data:image/png;base64,waited"];
      const pictures = new Map([[drawn, r.picture("drawn", 64, 48)], [waited, { complete: false, naturalWidth: 0 }]]);
      const comp = createLayerCompositor({ pictures, isLoaded: () => true, now: () => 0, counts: countsOf() });
      comp.compose(ctx, [node(sticker({ src: drawn }))], view);
      // Its picture come again (an undo to it): made again, of the next generation.
      comp.pictureLoaded(drawn);
      const nodes = [node(sticker({ src: drawn })), node(sticker({ id: "w", src: waited, x: 0.2 }))];
      expect(comp.compose(ctx, nodes, view).rasters).toBe(2);
      expect(comp.stats()).toMatchObject({ waiting: [waited], paths: 2 });
      comp.release();
      vi.runAllTimers();
      expect(comp.stats()).toMatchObject({ waiting: [], paths: 0 });
    });

    it("never gives a path the number of one let go of: a handwriting new beside another is drawn from its own picture", () => {
      const { r, ctx, view } = setup();
      const pictures = new Map([["data:a", r.picture("a", 64, 48)], ["data:b", r.picture("b", 64, 48)]]);
      const comp = createLayerCompositor({ pictures, isLoaded: () => true, now: () => 0, counts: countsOf() });
      const two = (p, q) => [node(sticker({ id: "p", src: p })), node(sticker({ id: "q", src: q, x: 0.2 }))];
      expect(comp.compose(ctx, two("data:a", "data:b"), view).rasters).toBe(2);
      // "a" recoloured to "c": the pictures let go of "a" (its number with it, at compose)
      // and keep "b", whose picture made is kept; "c" of the same fields as "b".
      pictures.delete("data:a");
      pictures.set("data:c", r.picture("c", 64, 48));
      const from = r.log.length;
      expect(comp.compose(ctx, two("data:c", "data:b"), view).rasters).toBe(3);
      const made = since(r, from).filter(([, method, source]) => method === "drawImage" && /^[abc]$/.test(source));
      expect(made.map(([, , source]) => source)).toEqual(["c"]);
      expect(comp.stats().paths).toBe(2);
    });

    it("lets go of a handwriting's generation with its number while open: drawn, its load done after, then no layer's", () => {
      const { r, ctx, view } = setup();
      const path = "data:image/png;base64,recoloured";
      const pictures = new Map([[path, r.picture("recoloured", 64, 48)]]);
      const comp = createLayerCompositor({ pictures, isLoaded: () => true, now: () => 0, counts: countsOf() });
      const nodes = [node(sticker({ src: path }))];
      // Drawn (numbered) once its <img> is complete, before its decode is done; then done
      // (PlanCanvas: loadStickers, pictureLoaded): made again, of its next generation.
      expect(comp.compose(ctx, nodes, view).rasters).toBe(1);
      comp.pictureLoaded(path);
      expect(comp.compose(ctx, nodes, view).rasters).toBe(2);
      expect(comp.stats().paths).toBe(1);
      // Recoloured: no layer has it, and the pictures let go of it (useStickerImageCache).
      pictures.delete(path);
      comp.compose(ctx, [], view);
      expect(comp.stats().paths).toBe(0);
    });

    it("lets go of a picture made before its face had loaded once the one made after is drawn, its bytes counted till then", () => {
      let late = false;
      const { r, ctx, comp, view } = setup({ isLoaded: (_text, { family }) => family !== "Late" || late });
      const nodes = [node(text({ fontFamily: "Late" }))];
      let from = r.log.length;
      comp.compose(ctx, nodes, view);
      const [before] = drawnOnTarget(since(r, from));
      const bytes = comp.stats().bytes;
      late = true;
      comp.fontsLoaded();
      expect(comp.stats().bytes).toBe(bytes);
      from = r.log.length;
      expect(comp.compose(ctx, nodes, view).rasters).toBe(2);
      const log = since(r, from);
      expect(drawnOnTarget(log)).not.toContain(before);
      expect(released(log, before)).toBe(true);
      expect(comp.stats().bytes).toBe(bytes);
    });

    it("keeps what it draws even when that is past maxBytes at half the density: nothing drawn let go of, nothing made again", () => {
      const { r, ctx, comp, view } = setup({ maxBytes: 1 });
      const nodes = [node(text({ id: "a", text: "a" })), node(text({ id: "b", text: "b", y: 0.2 }))];
      const from = r.log.length;
      expect(comp.compose(ctx, nodes, view)).toEqual({ draws: 2, rasters: 2, settled: true });
      expect(comp.stats().overBudget).toBe(true);
      const log = since(r, from);
      expect(drawnOnTarget(log).filter((name) => released(log, name))).toEqual([]);
      expect(comp.compose(ctx, nodes, view)).toEqual({ draws: 4, rasters: 2, settled: true });
    });

    it("draws a stretched text's background as the file draws it at that width, not at the width its picture was made at", () => {
      const { r, ctx, comp } = setup({ budgetMs: 0 });
      const boxed = text({ id: "boxed", text: "boxed", x: 0.1, y: 0.1, bgMode: "solid", bgColor: "#102030", bgRadius: 0 });
      const nodes = [node(text({ id: "a", text: "a", x: 0.5, y: 0.5 })), node(boxed)];
      comp.compose(ctx, nodes, { width: W, height: H });
      comp.compose(ctx, nodes, { width: W, height: H });
      const from = r.log.length;
      comp.compose(ctx, nodes, { width: 2 * W, height: 2 * H });
      expect(comp.stats().nodes.map(({ id, stale }) => [id, stale])).toEqual([["a", false], ["boxed", true]]);
      const rects = (log) => onTarget(log).filter(([, method]) => method === "rect" || method === "roundRect");
      const drawn = rects(since(r, from));
      const file = setup();
      const start = file.r.log.length;
      drawLayersOnCanvas(file.ctx, 2 * W, 2 * H, [boxed], file.pictures);
      expect(drawn).toEqual(rects(since(file.r, start)));
      expect(drawn).toHaveLength(1);
    });

    it("makes those seen furthest from the middle at half the density when what is seen is past maxBytes", () => {
      const probe = setup();
      probe.comp.compose(probe.ctx, [node(text({ id: "x" }))], probe.view);
      const each = probe.comp.stats().bytes;
      // Three that need 3 × each: the furthest at half the density needs a quarter.
      const { r, ctx, comp, view } = setup({ maxBytes: 2.5 * each });
      const nodes = [node(text({ id: "far", x: 0.1, y: 0.1 })), node(text({ id: "middle", x: 0.5, y: 0.5, text: "Hellp" })),
        node(text({ id: "near", x: 0.55, y: 0.6, text: "Hellq" }))];
      const from = r.log.length;
      expect(comp.compose(ctx, nodes, view)).toEqual({ draws: 3, rasters: 3, settled: true });
      const { overBudget, nodes: drawn } = comp.stats();
      expect(overBudget).toBe(true);
      expect(Object.fromEntries(drawn.map(({ id, density }) => [id, density]))).toEqual({ far: W / 2, middle: W, near: W });
      // The one at half the density drawn twice as large.
      expect(since(r, from).filter(([on, method]) => on === "c0.ctx" && method === "scale")).toEqual([["c0.ctx", "scale", 2, 2]]);
    });

    it("keeps as much more past 16 MP of what is on ctx as it is larger: three halved on 16 MP are not on 24 (R5's C6d)", () => {
      const probe = setup();
      probe.comp.compose(probe.ctx, [node(text({ id: "x" }))], probe.view);
      const each = probe.comp.stats().bytes;
      const nodes = [node(text({ id: "far", x: 0.1, y: 0.1 })), node(text({ id: "middle", x: 0.5, y: 0.5, text: "Hellp" })),
        node(text({ id: "near", x: 0.55, y: 0.6, text: "Hellq" }))];
      // What is on ctx `px` large, of the target's shape, about its middle: all three seen.
      const densities = (px) => {
        const { ctx, comp, view } = setup({ maxBytes: 2.5 * each });
        const k = Math.sqrt(px / (W * H));
        const area = { x: (W - k * W) / 2, y: (H - k * H) / 2, width: k * W, height: k * H };
        comp.compose(ctx, nodes, { ...view, area });
        const { overBudget, nodes: drawn } = comp.stats();
        return { overBudget, ...Object.fromEntries(drawn.map(({ id, density }) => [id, density])) };
      };
      // 3 × each against 2.5 × each: the furthest halved, as at the fit; on 24 MP 3.75 × each.
      expect(densities(16e6)).toEqual({ overBudget: true, far: W / 2, middle: W, near: W });
      expect(densities(24e6)).toEqual({ overBudget: false, far: W, middle: W, near: W });
    });

    it("makes a picture past the cap at the density it fits at, drawn stretched, and is settled", () => {
      const { r, ctx, comp, view } = setup({ maxSide: 1000 });
      const from = r.log.length;
      expect(comp.compose(ctx, [node(text({ text: "x".repeat(40), fontSize: 200 }))], view)).toEqual({ draws: 1, rasters: 1, settled: true });
      const [{ density }] = comp.stats().nodes;
      expect(density).toBeLessThan(W / 4);
      const scaled = since(r, from).filter(([on, method]) => on === "c0.ctx" && method === "scale");
      expect(scaled).toHaveLength(1);
      expect(scaled[0][2]).toBeCloseTo(W / density, 9);
      expect(comp.compose(ctx, [node(text({ text: "x".repeat(40), fontSize: 200 }))], view).rasters).toBe(1);
    });

    it("keeps only what placing draws from: the picture; with shadows, them; made smaller, both", () => {
      const kept = (layer) => {
        const { r, ctx, comp, view } = setup({ maxSide: Infinity, maxPixels: Infinity, maxBytes: Infinity });
        const from = r.log.length;
        comp.compose(ctx, [node(layer)], view);
        const log = since(r, from);
        // The canvases made of a size (not the one it measures on), less those let go of.
        const made = new Set(log.filter(([on, side, v]) => /^c\d+$/.test(on) && side === "width" && v > 0).map(([on]) => on));
        return [...made].filter((name) => !released(log, name)).length;
      };
      expect(kept(text())).toBe(1);
      expect(kept(text({ ...glow }))).toBe(1);
      expect(kept(text({ text: "x".repeat(30), fontSize: 1000, ...glow }))).toBe(2);
      expect(kept(sticker({ scale: 7, ...glow }))).toBe(2);
    });

    it("lets go of everything in the next task, unless it composes before then (StrictMode)", () => {
      vi.useFakeTimers();
      const { r, ctx, comp, view } = setup();
      const nodes = [node(text())];
      comp.compose(ctx, nodes, view);
      comp.release();
      expect(comp.compose(ctx, nodes, view).rasters).toBe(1);
      vi.runAllTimers();
      expect(comp.stats().bytes).toBeGreaterThan(0);
      comp.release();
      const from = r.log.length;
      vi.runAllTimers();
      expect(comp.stats().bytes).toBe(0);
      expect(since(r, from).filter(([, side, v]) => side === "width" && v === 0).length).toBeGreaterThan(0);
      expect(comp.compose(ctx, nodes, view).rasters).toBe(2);
    });
  });

  describe("drafts (4.3)", () => {
    it("draws a draft in a text's place; Esc, clearDraft, draws the document's again", () => {
      const { r, ctx, comp, view } = setup();
      const nodes = [node(text({ text: "Hello" }))];
      comp.compose(ctx, nodes, view);
      comp.setDraft("t", "Hello typed");
      let from = r.log.length;
      expect(comp.compose(ctx, nodes, view).rasters).toBe(2);
      expect(since(r, from).some(([, method, words]) => method === "fillText" && words === "Hello typed")).toBe(true);
      expect(comp.stats().drafts).toEqual({ t: "Hello typed" });
      comp.clearDraft("t");
      from = r.log.length;
      expect(comp.compose(ctx, nodes, view).rasters).toBe(2);
      expect(elsewhere(since(r, from))).toEqual([]);
      expect(comp.stats().drafts).toEqual({});
    });

    // R5's C7f: the text typed in taken out (an agent's) and put back as it was: the editor it
    // was typed in went with it, and one put up again holds the document's words.
    it("lets a draft go once a compose has no node of its text: put back as it was, drawn as before it was typed in, none made", () => {
      const { r, ctx, comp, view } = setup();
      const nodes = [node(text({ id: "t", text: "Hello" })), node(text({ id: "u", text: "Other", y: 0.2 }))];
      const typedIn = { ...view, editing: "t" };
      let from = r.log.length;
      comp.compose(ctx, nodes, typedIn);
      const before = onTarget(since(r, from));
      comp.setDraft("t", "HelloXYZ");
      comp.setDraft("u", "Other typed");
      comp.compose(ctx, nodes, typedIn);
      // Taken out: its draft with it; another's kept.
      expect(comp.compose(ctx, [nodes[1]], typedIn).rasters).toBe(4);
      expect(comp.stats().drafts).toEqual({ u: "Other typed" });
      comp.clearDraft("u");
      from = r.log.length;
      expect(comp.compose(ctx, nodes, typedIn).rasters).toBe(4);
      expect(onTarget(since(r, from))).toEqual(before);
      expect(comp.stats().drafts).toEqual({});
    });

    it("lets a draft go when the document has its text (blur): drawn from the same picture, none made", () => {
      const { ctx, comp, view } = setup();
      comp.compose(ctx, [node(text({ text: "Hello" }))], view);
      comp.setDraft("t", "Hello there");
      comp.compose(ctx, [node(text({ text: "Hello" }))], view);
      expect(comp.compose(ctx, [node(text({ text: "Hello there" }))], view)).toEqual({ draws: 3, rasters: 2, settled: true });
      expect(comp.stats().drafts).toEqual({});
    });

    // A key's picture is made in the compose after it (C5): whatever the budget, before any
    // other picture waiting to be made.
    it("makes a draft first, and whatever the budget", () => {
      let t = 0;
      // Each reading of the clock 10 ms on: past the budget after the first picture made.
      const { r, ctx, comp, view } = setup({ budgetMs: 6, now: () => (t += 10) });
      // The two typed in furthest from the middle, made last otherwise.
      const nodes = [["a", 0.5], ["b", 0.6], ["c", 0.1], ["d", 0.9]].map(([id, y]) => node(text({ id, text: id, x: 0.5, y })));
      comp.setDraft("c", "typed c");
      comp.setDraft("d", "typed d");
      const from = r.log.length;
      comp.compose(ctx, nodes, view);
      const typed = since(r, from).filter(([, method, words]) => method === "fillText" && /^typed/.test(words)).map(([, , words]) => words);
      expect(typed).toEqual(["typed c", "typed d"]);
      expect(comp.stats().nodes.filter(({ drawn }) => drawn).map(({ id }) => id)).toEqual(["c", "d"]);
    });

    it("draws a draft moved across by as much as it is given (where the layout will put it), else where its text is", () => {
      const { ctx, comp, view } = setup();
      for (const dx of [0.125, -0.25]) {
        comp.setDraft("t", "Hello there, typed", { dx });
        comp.compose(ctx, [node(text({ text: "Hello", x: 0.5 }))], view);
        expect(comp.stats().nodes[0].at[0]).toBeCloseTo((0.5 + dx) * W, 9);
      }
      comp.setDraft("t", "Hello there, typed");
      comp.compose(ctx, [node(text({ text: "Hello", x: 0.5 }))], view);
      expect(comp.stats().nodes[0].at[0]).toBeCloseTo(0.5 * W, 9);
    });

    it("lets go of the picture of a draft another has taken the place of, and of none drawn from", () => {
      const nodes = [node(text({ id: "t", text: "Hello" })), node(text({ id: "u", text: "Hello t", y: 0.2 }))];
      const typedIn = (keys) => {
        const { ctx, comp, view } = setup();
        comp.compose(ctx, nodes, view);
        for (const typed of keys) {
          comp.setDraft("t", typed);
          comp.compose(ctx, nodes, view);
        }
        return { ctx, comp, view };
      };
      // What is kept a key at a time: the document's, u's (which "Hello t" was the same
      // picture as: kept) and the last draft's, as with that draft alone.
      const { ctx, comp, view } = typedIn(["Hello t", "Hello ty", "Hello typ", "Hello type"]);
      expect(comp.stats().bytes).toBe(typedIn(["Hello type"]).comp.stats().bytes);
      // The document caught up with: drawn from the last draft's picture, none made.
      const caught = [node(text({ id: "t", text: "Hello type" })), nodes[1]];
      // (Made so far: the two, and three of the four drafts: "Hello t" was u's.)
      expect(comp.compose(ctx, caught, view).rasters).toBe(5);
    });
  });

  // R5's C5c (editedLook.js): the text typed in drawn without its shadow, glow and stroke.
  describe("the text typed in (view.editing)", () => {
    const stroke = { strokeEnabled: true, strokeWidth: 6, strokeColor: "#ff00ff" };
    const full = (fields) => text({ ...shadow, ...glow, ...stroke, ...fields });
    const plain = (fields) => full({ shadow: false, glow: false, strokeEnabled: false, ...fields });
    // A shadow or a glow pressed, a stroke drawn: none in a log of plain pictures.
    const effects = (log) => log.filter(([, method]) => method === "shadowColor" || method === "shadowBlur" || method === "strokeText");

    it("draws it as a text with none of them is drawn, call for call (no shadows pressed, no stroke's room about it); the others as they are", () => {
      const nodes = [node(full({ id: "t" })), node(full({ id: "u", y: 0.2 }))];
      const typed = setup();
      const from = typed.r.log.length;
      expect(typed.comp.compose(typed.ctx, nodes, { ...typed.view, editing: "t" }).rasters).toBe(2);
      const without = setup();
      const start = without.r.log.length;
      expect(without.comp.compose(without.ctx, [node(plain({ id: "t" })), nodes[1]], without.view).rasters).toBe(2);
      // Every canvas made and every call, on the target and off it.
      expect(since(typed.r, from)).toEqual(since(without.r, start));
      // u's shadows and stroke are there (t's are not: the log is that of t without them).
      expect(effects(since(typed.r, from)).length).toBeGreaterThan(0);
    });

    it("draws its picture of before again once it is no longer typed in with its words as they were: none made, nothing drawn but on the target", () => {
      const { r, ctx, comp, view } = setup();
      const nodes = [node(full({ id: "t" }))];
      let from = r.log.length;
      expect(comp.compose(ctx, nodes, view).rasters).toBe(1);
      const before = onTarget(since(r, from));
      expect(comp.compose(ctx, nodes, { ...view, editing: "t" }).rasters).toBe(2);
      from = r.log.length;
      expect(comp.compose(ctx, nodes, { ...view, editing: null })).toEqual({ draws: 3, rasters: 2, settled: true });
      expect(elsewhere(since(r, from))).toEqual([]);
      expect(onTarget(since(r, from))).toEqual(before);
      expect(comp.stats().rasters).toBe(2);
    });

    it("draws its draft in that look too; once the document has the words and it is no longer typed in, with them", () => {
      const { r, ctx, comp, view } = setup();
      comp.compose(ctx, [node(full({ id: "t", text: "Hello" }))], view);
      comp.setDraft("t", "Hello typed");
      let from = r.log.length;
      expect(comp.compose(ctx, [node(full({ id: "t", text: "Hello" }))], { ...view, editing: "t" }).rasters).toBe(2);
      const typed = since(r, from);
      expect(typed.some(([, method, words]) => method === "fillText" && words === "Hello typed")).toBe(true);
      expect(effects(typed)).toEqual([]);
      // Done: the document has the words, the text no longer typed in: made with its effects.
      from = r.log.length;
      expect(comp.compose(ctx, [node(full({ id: "t", text: "Hello typed" }))], view).rasters).toBe(3);
      const done = since(r, from);
      expect(effects(done).some(([, method, words]) => method === "strokeText" && words === "Hello typed")).toBe(true);
      expect(effects(done).some(([, method]) => method === "shadowBlur")).toBe(true);
      expect(comp.stats().drafts).toEqual({});
    });

    it("makes it in that look while all is held (a zoom), not stretched from its picture with effects; held in that look after", () => {
      const { r, ctx, comp, view } = setup();
      const nodes = [node(full({ id: "t" }))];
      comp.compose(ctx, nodes, view);
      let from = r.log.length;
      expect(comp.compose(ctx, nodes, { ...view, hold: true, editing: "t" }).rasters).toBe(2);
      const made = since(r, from);
      expect(effects(made)).toEqual([]);
      // Its look's picture drawn stretched as the zoom goes on: none made.
      from = r.log.length;
      expect(comp.compose(ctx, nodes, { width: W * 1.25, height: H * 1.25, hold: true, editing: "t" }).rasters).toBe(2);
      expect(drawnOnTarget(since(r, from))).toEqual(drawnOnTarget(made));
      expect(comp.stats().nodes[0]).toMatchObject({ density: W, stale: true });
    });

    // Where its editor is put (PlanCanvas's placeTyped, by stats' box) and where its words are
    // drawn, the stroke's room about them gone: where they are with it. The stroke widens its
    // picture by whole px each way (layerRaster's textGeometry), so the part of a px an unturned
    // text is put on a whole px by is the same. At 1e-9 px.
    it("puts its block and its words where they are with its stroke and its shadows, in each alignment: its editor stays where it was", () => {
      const at9 = (v) => (Array.isArray(v) ? v.map(at9) : typeof v === "number" ? Math.round(v * 1e9) / 1e9 : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, at9(x)])) : v);
      const composed = (layer, editing) => {
        const { r, ctx, comp } = setup();
        const from = r.log.length;
        comp.compose(ctx, [node(layer)], { width: W, height: H, x: 10.3, y: 4.6, editing });
        return { box: at9(comp.stats().nodes[0].box), log: since(r, from) };
      };
      for (const align of ["left", "center", "right"]) {
        for (const strokeWidth of [3, 7.3]) {
          const what = `${align}, a stroke ${strokeWidth} wide`;
          const fields = { id: "t", text: "Two\nlines", align, strokeWidth, x: 0.40013, y: 0.5507 };
          const typed = composed(full(fields), "t");
          expect(effects(typed.log), what).toEqual([]);
          // Its block where it is with all three (its shadows pressed under it).
          expect(typed.box, what).toEqual(composed(full(fields), null).box);
          // Its words where they are with its stroke (a picture drawn at its corner, as the plain one).
          const stroked = composed(full({ ...fields, shadow: false, glow: false }), null);
          expect(effects(stroked.log).length, what).toBeGreaterThan(0);
          expect(stroked.box, what).toEqual(typed.box);
          const words = at9(wordsOnTarget(typed.log));
          expect(words.flat().map(([line]) => line), what).toEqual(["Two", "lines"]);
          expect(words, what).toEqual(at9(wordsOnTarget(stroked.log)));
        }
      }
    });

    // Behind the subject (4.5): its occluded canvas is made of the picture in that look, and of
    // the one with effects again once it is not typed in (that picture kept, the canvas built
    // again each way).
    it("draws it behind the subject in that look; with them again once it is not, from its picture kept", () => {
      const { r, ctx, comp } = setup();
      const view = { width: W, height: H, depth: depthOf(r) };
      const nodes = [node(full({ id: "t", z: 0.5 }))];
      let from = r.log.length;
      comp.compose(ctx, nodes, view);
      const before = onTarget(since(r, from));
      expect(effects(since(r, from)).length).toBeGreaterThan(0);
      expect(comp.stats()).toMatchObject({ rasters: 1, occlusionBuilds: 1 });
      from = r.log.length;
      comp.compose(ctx, nodes, { ...view, editing: "t" });
      expect(comp.stats().nodes[0].occluded).toBe(true);
      expect(effects(since(r, from))).toEqual([]);
      expect(comp.stats()).toMatchObject({ rasters: 2, occlusionBuilds: 2 });
      from = r.log.length;
      comp.compose(ctx, nodes, view);
      expect(comp.stats()).toMatchObject({ rasters: 2, occlusionBuilds: 3 });
      expect(comp.stats().nodes[0].occluded).toBe(true);
      expect(onTarget(since(r, from))).toEqual(before);
    });

    it("draws a sticker named as typed in as it is: it has no such look", () => {
      const { r, ctx, comp, view } = setup();
      const nodes = [node(sticker({ id: "s", ...glow, ...shadow }))];
      let from = r.log.length;
      comp.compose(ctx, nodes, view);
      const own = since(r, from);
      const other = setup();
      from = other.r.log.length;
      other.comp.compose(other.ctx, nodes, { ...other.view, editing: "s" });
      expect(since(other.r, from)).toEqual(own);
    });
  });

  describe("the queue (4.2)", () => {
    it("makes pictures as long as the budget lasts, those seen first, and draws one never made not at all", () => {
      let t = 0;
      const { ctx, comp, view } = setup({ budgetMs: 6, now: () => (t += 5) });
      const unseen = (id, x) => node(text({ id, text: id, x }));
      const nodes = [unseen("left", -0.05), unseen("right", 1.06), node(text({ id: "a", text: "a" })),
        node(text({ id: "b", text: "b", y: 0.2 })), node(text({ id: "c", text: "c", y: 0.8 }))];
      expect(comp.compose(ctx, nodes, view)).toEqual({ draws: 2, rasters: 2, settled: false });
      expect(comp.stats().nodes.filter(({ drawn }) => drawn).map(({ id }) => id)).toEqual(["a", "b"]);
      expect(comp.compose(ctx, nodes, view)).toEqual({ draws: 5, rasters: 4, settled: true });
      // Near the area seen and not in it: made when there is time, not drawn.
      expect(comp.compose(ctx, nodes, view)).toEqual({ draws: 8, rasters: 5, settled: true });
      expect(comp.stats().nodes.filter(({ drawn }) => drawn).map(({ id }) => id)).toEqual(["a", "b", "c"]);
    });

    it("draws what is not made at this density yet from the picture it had, stretched", () => {
      const { r, ctx, comp } = setup({ budgetMs: 0 });
      const nodes = [node(text({ id: "a", text: "a" })), node(text({ id: "b", text: "b", y: 0.2 }))];
      comp.compose(ctx, nodes, { width: W, height: H });
      comp.compose(ctx, nodes, { width: W, height: H });
      const from = r.log.length;
      // a, then b, made one a compose.
      expect(comp.compose(ctx, nodes, { width: 2 * W, height: 2 * H })).toEqual({ draws: 5, rasters: 3, settled: false });
      expect(since(r, from).filter(([on, method]) => on === "c0.ctx" && method === "scale")).toEqual([["c0.ctx", "scale", 2, 2]]);
      expect(comp.stats().nodes.map(({ id, stale, density }) => [id, stale, density])).toEqual([["a", false, 2 * W], ["b", true, W]]);
    });

    it("makes nothing near the area seen that it has no room for with what is seen: a drag of what is seen makes nothing, and it has nothing left to make", () => {
      const probe = setup();
      probe.comp.compose(probe.ctx, [node(text({ id: "x" }))], probe.view);
      const each = probe.comp.stats().bytes;
      // The left half seen; "near" past its edge, within NEAR px, "nearer" nearer still.
      const area = { x: 0, y: 0, width: W / 2, height: H };
      const at = (x) => [node(text({ id: "seen", x })), node(text({ id: "nearer", text: "Hellp", x: 0.58 })), node(text({ id: "near", text: "Hellq", x: 0.62 }))];
      for (const [room, made] of [[1.5, 1], [2.5, 2]]) {
        const { ctx, comp } = setup({ maxBytes: room * each, budgetMs: 0 });
        const view = { width: W, height: H, area };
        for (let i = 0; i < 4; i++) comp.compose(ctx, at(0.2), view);
        expect(comp.stats().rasters, `room for ${room}`).toBe(made);
        expect(comp.stats().queued).toBe(0);
        expect(comp.stats().bytes).toBeLessThanOrEqual(room * each);
        // Dragged: nothing made, nothing let go of and made again.
        for (const x of [0.21, 0.22, 0.23, 0.24, 0.25]) comp.compose(ctx, at(x), view);
        expect(comp.stats().rasters, `room for ${room}, dragged`).toBe(made);
        expect(comp.stats().nodes.map(({ id, drawn }) => [id, drawn])).toEqual([["seen", true], ["nearer", false], ["near", false]]);
      }
    });

    it("says how many it has yet to make, and none once it has", () => {
      let t = 0;
      const { ctx, comp, view } = setup({ budgetMs: 6, now: () => (t += 5) });
      const nodes = ["a", "b", "c"].map((id, i) => node(text({ id, text: id, y: 0.2 + 0.3 * i })));
      comp.compose(ctx, nodes, view);
      expect(comp.stats().queued).toBe(1);
      comp.compose(ctx, nodes, view);
      expect(comp.stats().queued).toBe(0);
    });

    it("does not draw a node outside the area seen", () => {
      const { ctx, comp } = setup();
      const nodes = [node(text({ id: "a", text: "a", x: 0.1 })), node(text({ id: "b", text: "b", x: 0.9 }))];
      comp.compose(ctx, nodes, { width: W, height: H, area: { x: 0, y: 0, width: W / 2, height: H } });
      expect(comp.stats().nodes.map(({ id, drawn }) => [id, drawn])).toEqual([["a", true], ["b", false]]);
    });
  });


  describe("held (the stage's: R5's C4)", () => {
    it("makes nothing held that it has a picture of from before, drawn from that stretched; made once it is not held", () => {
      const { r, ctx, comp } = setup();
      const nodes = [node(text({ id: "a", text: "a" })), node(sticker({ id: "s", outlineWidth: 16 }))];
      comp.compose(ctx, nodes, { width: W, height: H });
      const from = r.log.length;
      expect(comp.compose(ctx, nodes, { width: 1.5 * W, height: 1.5 * H, hold: true })).toEqual({ draws: 4, rasters: 2, settled: false });
      expect(since(r, from).filter(([on, method]) => on === "c0.ctx" && method === "scale")).toEqual([["c0.ctx", "scale", 1.5, 1.5], ["c0.ctx", "scale", 1.5, 1.5]]);
      expect(comp.stats().nodes.map(({ id, stale, density }) => [id, stale, density])).toEqual([["a", true, W], ["s", true, W]]);
      expect(comp.stats().queued).toBe(0);
      expect(comp.compose(ctx, nodes, { width: 1.5 * W, height: 1.5 * H })).toEqual({ draws: 6, rasters: 4, settled: true });
    });

    it("holds one only for its size or the density: one whose words, colours or the like changed as well is made (a style pasted, a preset)", () => {
      const { ctx, comp, view } = setup();
      comp.compose(ctx, [node(text({ id: "t", fontSize: 60 })), node(sticker({ id: "s", outlineWidth: 16, scale: 0.2 }))], view);
      const hold = new Set(["t", "s"]);
      expect(comp.compose(ctx, [node(text({ id: "t", fontSize: 90 })), node(sticker({ id: "s", outlineWidth: 16, scale: 0.3 }))], { ...view, hold }).rasters).toBe(2);
      expect(comp.stats().nodes.map(({ stale }) => stale)).toEqual([true, true]);
      expect(comp.compose(ctx, [node(text({ id: "t", fontSize: 100, text: "Goodbye", fillColor: "#ff0000" })),
        node(sticker({ id: "s", outlineWidth: 16, outlineColor: "#ff0000", scale: 0.35 }))], { ...view, hold }).rasters).toBe(4);
      expect(comp.stats().nodes.map(({ stale }) => stale)).toEqual([false, false]);
      // A zoom (hold: true) the same.
      expect(comp.compose(ctx, [node(text({ id: "t", fontSize: 100, text: "Goodbye", fillColor: "#ff0000" })),
        node(sticker({ id: "s", outlineWidth: 16, outlineColor: "#ff0000", scale: 0.35 }))], { width: 1.5 * W, height: 1.5 * H, hold: true }).rasters).toBe(4);
      expect(comp.compose(ctx, [node(text({ id: "t", fontSize: 100, text: "Hello again", fillColor: "#ff0000" })),
        node(sticker({ id: "s", outlineWidth: 16, outlineColor: "#ff0000", scale: 0.35 }))], { width: 1.6 * W, height: 1.6 * H, hold: true }).rasters).toBe(5);
    });

    it("holds one scaled with its stroke, shadows and glow, and not one scaled with but some of them", () => {
      const { ctx, comp, view } = setup();
      const words = (k, more) => text({
        id: "t", fontSize: 60 * k, strokeEnabled: true, strokeWidth: 3 * k, shadow: true, shadowX: 2 * k, shadowY: 4 * k, shadowBlur: 7 * k, glow: true, glowBlur: 11 * k, ...more,
      });
      const picture = (k, more) => sticker({ id: "s", outlineWidth: 16, scale: 0.2 * k, shadow: true, shadowX: 0, shadowY: 5 * k, shadowBlur: 9 * k, glowBlur: 24 * k, ...more });
      const at = (k, more) => [node(words(k, more)), node(picture(k, more))];
      comp.compose(ctx, at(1), view);
      const hold = new Set(["t", "s"]);
      for (const k of [1.1, 1.37, 0.73]) expect(comp.compose(ctx, at(k), { ...view, hold }).rasters).toBe(2);
      expect(comp.stats().nodes.map(({ stale }) => stale)).toEqual([true, true]);
      expect(comp.compose(ctx, at(0.73, { shadowBlur: 9 }), { ...view, hold }).rasters).toBe(4);
      expect(comp.compose(ctx, at(1.5, { shadowBlur: (9 * 1.5) / 0.73, shadowColor: "#ff0000" }), { ...view, hold }).rasters).toBe(6);
    });

    it("makes one held that it never drew: there is nothing to stretch", () => {
      const { ctx, comp, view } = setup();
      expect(comp.compose(ctx, [node(text())], { ...view, hold: true })).toEqual({ draws: 1, rasters: 1, settled: true });
      expect(comp.compose(ctx, [node(text()), node(sticker())], { ...view, hold: new Set(["s"]) })).toEqual({ draws: 3, rasters: 2, settled: true });
    });

    it("draws a sticker resized while held from its picture of before, as large as it is now; made once it is not (乙6)", () => {
      const { r, ctx, comp, view } = setup();
      const at = (scale) => [node(sticker({ id: "s", outlineWidth: 16, scale })), node(text({ id: "t", text: "t", fontSize: 60 }))];
      comp.compose(ctx, at(0.2), view);
      const hold = new Set(["s"]);
      let from = r.log.length;
      // The text resized is made at once; the sticker held, drawn 1.5 times as large.
      expect(comp.compose(ctx, [node(sticker({ id: "s", outlineWidth: 16, scale: 0.3 })), node(text({ id: "t", text: "t", fontSize: 90 }))], { ...view, hold }))
        .toEqual({ draws: 4, rasters: 3, settled: false });
      const scaled = since(r, from).filter(([on, method]) => on === "c0.ctx" && method === "scale");
      expect(scaled).toHaveLength(1);
      expect(scaled[0][2]).toBeCloseTo(1.5, 9);
      const { box } = comp.stats().nodes[0];
      expect(box.width).toBeCloseTo(0.3 * W, 6);
      // The picture's shape (64 × 48), about its place.
      expect(box.height).toBeCloseTo(0.3 * W * 0.75, 6);
      expect(box.x + box.width / 2).toBeCloseTo(0.6 * W, 6);
      expect(box.y + box.height / 2).toBeCloseTo(0.4 * H, 6);
      for (const scale of [0.35, 0.4]) comp.compose(ctx, [node(sticker({ id: "s", outlineWidth: 16, scale })), node(text({ id: "t", text: "t", fontSize: 90 }))], { ...view, hold });
      expect(comp.stats().rasters).toBe(3);
      from = r.log.length;
      expect(comp.compose(ctx, [node(sticker({ id: "s", outlineWidth: 16, scale: 0.4 })), node(text({ id: "t", text: "t", fontSize: 90 }))], view).rasters).toBe(4);
      expect(since(r, from).some(([on, method]) => on === "c0.ctx" && method === "scale")).toBe(false);
    });

  });

  describe("where each node's block is (stats' box)", () => {
    it("is a text's lines where its picture went: on the whole px an unturned text is put on, the lines' size", () => {
      const fromCorner = [];
      for (const x of [0.4003, 0.4006]) {
        const { r, ctx, comp } = setup();
        const layer = text({ x, y: 0.551, text: "Two\nlines" });
        const from = r.log.length;
        comp.compose(ctx, [node(layer)], { width: W, height: H, x: 10.3, y: 4.6 });
        const [cx, cy] = landings(since(r, from))[0];
        const { box } = comp.stats().nodes[0];
        // The recorder's text: 0.55 em a character, the lines 1.2 em apart.
        expect(box.width).toBeCloseTo(5 * 64 * 0.55, 6);
        expect(box.height).toBeCloseTo(2 * 64 * 1.2, 6);
        expect(Math.abs(box.x + box.width / 2 - (10.3 + x * W))).toBeLessThanOrEqual(0.5);
        expect(Math.abs(box.y + box.height / 2 - (4.6 + 0.551 * H))).toBeLessThanOrEqual(0.5);
        fromCorner.push([box.x - cx, box.y - cy]);
      }
      // As far from the picture's corner as the lines are on it, at both places: moved with it.
      expect(fromCorner[0][0]).toBeCloseTo(fromCorner[1][0], 9);
      expect(fromCorner[0][1]).toBeCloseTo(fromCorner[1][1], 9);
    });

    it("is a wash's cover, and a turned text's lines not turned, about its place", () => {
      const { ctx, comp, view } = setup();
      const wash = { ...drawnWash({ id: "w" }), edge: "bottom", coverage: 0.25, rect: { x: 0.1, y: 0.2, width: 0.5, height: 0.4 } };
      comp.compose(ctx, [node(wash), node(text({ id: "t", rotation: 30 }))], view);
      const [w, t] = comp.stats().nodes;
      expect(w.box.x).toBeCloseTo(0.1 * W, 6);
      expect(w.box.width).toBeCloseTo(0.5 * W, 6);
      expect(w.box.y).toBeCloseTo(0.2 * H + 0.4 * H * 0.75, 6);
      expect(w.box.height).toBeCloseTo(0.4 * H * 0.25, 6);
      expect(t.box.x + t.box.width / 2).toBeCloseTo(0.4 * W, 6);
      expect(t.box.y + t.box.height / 2).toBeCloseTo(0.55 * H, 6);
      expect(t.box.width).toBeCloseTo(5 * 64 * 0.55, 6);
    });
  });

  describe("behind the subject (4.5)", () => {
    it("keeps what it made near the area seen while what is seen and what it hides are past maxBytes with it: not made again each compose", () => {
      const probe = setup();
      probe.comp.compose(probe.ctx, [node(text({ id: "x" }))], probe.view);
      const each = probe.comp.stats().bytes;
      const { r, ctx, comp } = setup({ maxBytes: 2.2 * each });
      const view = { width: W, height: H, area: { x: 0, y: 0, width: W / 2, height: H }, depth: depthOf(r) };
      const nodes = [node(text({ id: "seen", x: 0.2, z: 0.5 })), node(text({ id: "near", text: "Hellq", x: 0.62 }))];
      for (let i = 0; i < 3; i++) comp.compose(ctx, nodes, view);
      expect(comp.stats().nodes.map(({ id, drawn, occluded }) => [id, drawn, occluded])).toEqual([["seen", true, true], ["near", false, false]]);
      // Its picture, the one near and what is behind: past 2.2 of them.
      expect(comp.stats().bytes).toBeGreaterThan(2.2 * each);
      expect(comp.stats().rasters).toBe(2);
    });

    it("takes away what hides it on a canvas the node's size, kept: a pan draws it again, another node's drag does not touch it", () => {
      const { r, ctx, comp } = setup();
      const depth = depthOf(r);
      const behind = text({ id: "behind", z: 0.5 });
      const front = text({ id: "front", text: "front", y: 0.2 });
      const nodes = [node(behind), node(front)];
      const view = { width: W, height: H, depth };
      let from = r.log.length;
      comp.compose(ctx, nodes, view);
      expect(comp.stats().occlusionBuilds).toBe(1);
      const log = since(r, from);
      // Not a canvas the target's size: the node's.
      const made = log.filter(([on, side]) => /^c\d+$/.test(on) && side === "width").map(([, , v]) => v);
      expect(made).not.toContain(W);
      expect(log.filter(([on, method]) => on === "c0.ctx" && method === "drawImage")).toHaveLength(2);
      // Panned by whole px, panning by a part of one, and the other node dragged: built again
      // never.
      comp.compose(ctx, nodes, { ...view, x: 40, y: -12 });
      comp.compose(ctx, nodes, { ...view, x: 40.4, y: -12, panning: true });
      expect(comp.stats().settled).toBe(false);
      comp.compose(ctx, [node(behind), node({ ...front, x: 0.8 })], view);
      expect(comp.stats().occlusionBuilds).toBe(1);
      expect(comp.stats().settled).toBe(true);
      // Itself moved, or the depth's place: built again.
      comp.compose(ctx, [node({ ...behind, x: 0.45 }), node(front)], view);
      expect(comp.stats().occlusionBuilds).toBe(2);
      const cropped = { ...view, depth: { ...depth, matrix: [W / 5, 0, 0, 0, H / 5, 0, 0, 0, 1] } };
      comp.compose(ctx, [node({ ...behind, x: 0.45 }), node(front)], cropped);
      expect(comp.stats().occlusionBuilds).toBe(3);
      from = r.log.length;
      comp.compose(ctx, [node({ ...behind, x: 0.45 }), node(front)], cropped);
      expect(elsewhere(since(r, from))).toEqual([]);
      expect(comp.stats().occlusionBuilds).toBe(3);
      // A pan by a part of a px over (R5's C4b): built again where the target is now, once.
      comp.compose(ctx, [node({ ...behind, x: 0.45 }), node(front)], { ...cropped, x: 0.4 });
      comp.compose(ctx, [node({ ...behind, x: 0.45 }), node(front)], { ...cropped, x: 0.4 });
      expect(comp.stats().occlusionBuilds).toBe(4);
    });

    // R5's C4b (audit R5H-5): the test api's getLayerMask is drawn of this.
    it("says what hid a node behind the subject where it was drawn: the occlusion it used, its matrix and clip on the target, wherever that is", () => {
      const { r, ctx, comp } = setup();
      const depth = { ...depthOf(r), clip: { x: 10, y: 20, width: 300, height: 200 } };
      const nodes = [node(text({ id: "behind", z: 0.5 })), node(text({ id: "front", y: 0.2 }))];
      comp.compose(ctx, nodes, { width: W, height: H, x: 100.25, y: 10, depth });
      const hid = comp.occlusionOf("behind");
      expect(hid).toEqual({ occlusion: buildDepthOcclusion(depth.field, 0.5, 0.1), placement: depth.placement, matrix: depth.matrix, clip: depth.clip, width: W, height: H });
      expect(comp.occlusionOf("front")).toBe(null);
      comp.compose(ctx, nodes, { width: W, height: H, x: 140.25, y: -5, depth });
      expect(comp.occlusionOf("behind")).toEqual(hid);
      comp.dispose();
      expect(comp.occlusionOf("behind")).toBe(null);
    });

    // R5's C4b: 141 drags a text behind the subject wholly past the artboard's bottom, where
    // none of it is drawn; what hides it there is still the depth on the target.
    it("says what hid a node behind the subject none of which fell on the target, and nothing once it is in front", () => {
      const { r, ctx, comp } = setup();
      const depth = depthOf(r);
      const past = text({ id: "past", z: 0.5, y: 1.4 });
      comp.compose(ctx, [node(past)], { width: W, height: H, depth });
      expect(comp.stats().nodes).toEqual([expect.objectContaining({ id: "past", occluded: true, drawn: false })]);
      expect(comp.stats().occlusionBuilds).toBe(0);
      expect(comp.occlusionOf("past")).toEqual({ occlusion: buildDepthOcclusion(depth.field, 0.5, depth.feather ?? 0), placement: depth.placement, matrix: depth.matrix, clip: depth.clip ?? null, width: W, height: H });
      comp.compose(ctx, [node({ ...past, z: 1 })], { width: W, height: H, depth });
      expect(comp.occlusionOf("past")).toBe(null);
    });

    // The owner's 甲2 (R5's C4b): a part dragged off the artboard is seen on the stage; one
    // behind the subject too, past the target, where nothing hides it.
    it("draws a node behind the subject past the target where ctx has room: partly past, and wholly", () => {
      const { r, ctx, comp } = setup();
      const depth = depthOf(r);
      const area = { x: -W / 2, y: 0, width: 2 * W, height: H };
      for (const [x, partly] of [[1, true], [1.2, false]]) {
        const from = r.log.length;
        comp.compose(ctx, [node(text({ id: "behind", x, z: 0.5 }))], { width: W, height: H, area, depth });
        expect(comp.stats().nodes).toEqual([expect.objectContaining({ id: "behind", occluded: true, drawn: true })]);
        const log = since(r, from);
        const [, , canvas, cx] = log.find(([on, method]) => on === "c0.ctx" && method === "drawImage");
        const [width] = sizeOf(log, canvas);
        expect(cx + width, `x ${x}: past the target's right`).toBeGreaterThan(W + 20);
        if (partly) expect(cx, `x ${x}: and on it`).toBeLessThan(W - 20);
        else expect(cx, `x ${x}: wholly past it`).toBeGreaterThan(W);
      }
      expect(comp.stats().occlusionBuilds).toBe(2);
    });

    it("cuts a node behind the subject too large to make whole to what is on ctx, and makes it again where the target has moved", () => {
      const { r, ctx, comp } = setup({ maxSide: 100 });
      const depth = depthOf(r);
      const area = { x: 0, y: 0, width: W, height: H };
      const nodes = [node(text({ id: "behind", x: 1, fontSize: 96, z: 0.5 }))];
      const drawn = (view) => {
        const from = r.log.length;
        comp.compose(ctx, nodes, { width: W, height: H, area, depth, ...view });
        const log = since(r, from);
        const at = log.find(([on, method]) => on === "c0.ctx" && method === "drawImage");
        return at && [at[3], at[3] + sizeOf(r.log, at[2])[0]];
      };
      const [left, right] = drawn({});
      // Its box past maxSide, about the target's right edge: cut there, at what is on ctx.
      expect(right - left, "past maxSide").toBeGreaterThan(100);
      expect(right, "cut at the edge of what is on ctx").toBe(W);
      expect(comp.stats().occlusionBuilds).toBe(1);
      // Moved by whole px: made again, cut where ctx is now; not moved, kept.
      drawn({ x: -40 });
      expect(comp.stats().occlusionBuilds).toBe(2);
      drawn({ x: -40 });
      expect(comp.stats().occlusionBuilds).toBe(2);
      // Panning: drawn from the one it had, not settled; made again once over.
      drawn({ x: -80, panning: true });
      expect(comp.stats().occlusionBuilds).toBe(2);
      expect(comp.stats().settled).toBe(false);
      drawn({ x: -80 });
      expect(comp.stats().occlusionBuilds).toBe(3);
    });

    it("cuts a node behind the subject too large to make whole to what is on ctx and NEAR px about it: a pan within that draws it again", () => {
      const { r, ctx, comp } = setup();
      const depth = depthOf(r);
      const area = { x: 0, y: 0, width: W, height: H };
      const nodes = [node(text({ id: "behind", text: "MMMMMMMMMM", fontSize: 900, x: 0.5, z: 0.5 }))];
      const drawn = (view) => {
        const from = r.log.length;
        comp.compose(ctx, nodes, { width: W, height: H, area, depth, ...view });
        const at = since(r, from).find(([on, method]) => on === "c0.ctx" && method === "drawImage");
        return at && [at[3], at[3] + sizeOf(r.log, at[2])[0]];
      };
      const [left, right] = drawn({});
      // Wider than maxSide whole (4096): cut 256 px past each side of what is on ctx.
      expect([left, right]).toEqual([-256, W + 256]);
      drawn({ x: 200 });
      drawn({ x: -200, y: 30 });
      expect(comp.stats().occlusionBuilds).toBe(1);
      drawn({ x: 300 });
      expect(comp.stats().occlusionBuilds).toBe(2);
    });

    it("takes away on a node's canvas what the target would: the depth's matrix moved to the canvas's corner, a whole px", () => {
      const { r, ctx, comp } = setup();
      const depth = depthOf(r);
      const from = r.log.length;
      comp.compose(ctx, [node(text({ id: "behind", z: 0.5 }))], { width: W, height: H, depth });
      const log = since(r, from);
      const at = log.find(([on, method]) => on === "c0.ctx" && method === "drawImage");
      const [x0, y0] = at.slice(3);
      // The occlusion drawn through the matrix moved to the canvas's corner.
      const set = log.filter(([, method]) => method === "setTransform").at(-1);
      expect(set.slice(2)).toEqual([W / 4, 0, 0, H / 4, -W / 4 - x0, -H / 4 - y0]);
      expect(Number.isInteger(x0) && Number.isInteger(y0)).toBe(true);
    });

    // Where a node's glyphs land on the target, the target at a place with a part of a px:
    // behind the subject (on its canvas, through the depth) or not.
    function landsAt(layer, view, comp) {
      const r = comp.recorder;
      vi.stubGlobal("document", r.document);
      const from = r.log.length;
      // One depth field for a compositor: another is another depth (its occluded pictures made again).
      r.depth ??= depthOf(r);
      comp.compose(r.ctx, [node(layer)], { width: W, height: H, ...view, depth: r.depth });
      return landings(since(r, from), since(r, 0))[0];
    }
    const withRecorder = (options) => {
      const { r, ctx, comp } = setup(options);
      return Object.assign(comp, { recorder: Object.assign(r, { ctx }) });
    };

    it("puts a node behind the subject's glyphs where the target's would be: the same whole px", () => {
      const at = { x: 100.3, y: 10.6 };
      for (const layer of [text({ x: 0.4003, y: 0.551 }), text({ x: 0.71, y: 0.27, align: "left", text: "Two\nlines" })]) {
        const behind = landsAt({ ...layer, z: 0.5 }, at, withRecorder());
        const front = landsAt(layer, at, withRecorder());
        expect(behind[0]).toBeCloseTo(front[0], 6);
        expect(behind[1]).toBeCloseTo(front[1], 6);
        expect(Math.abs(front[0] - Math.round(front[0]))).toBeLessThan(1e-6);
      }
    });

    it("does not make a node behind the subject again while a pan goes on: moved to a whole px, its glyphs within 1 px of a picture made there", () => {
      const layer = text({ x: 0.4003, y: 0.55, z: 0.5 });
      const kept = withRecorder();
      let most = 0;
      for (const x of [100, 100.3, 100.6, 101.4, 99.8]) {
        const [kx, ky] = landsAt(layer, { x, y: 10, panning: true }, kept);
        const [fx, fy] = landsAt(layer, { x, y: 10 }, withRecorder());
        most = Math.max(most, Math.abs(kx - fx), Math.abs(ky - fy));
        expect(Math.abs(kx - Math.round(kx))).toBeLessThan(1e-6);
      }
      expect(kept.stats().occlusionBuilds).toBe(1);
      expect(most).toBeLessThanOrEqual(1);
      // 100.6 is one where it is 1 (the place it was made at, 100, rounded the other way).
      expect(most).toBe(1);
    });

    // R5's C4b (audit R5H-18): without a frame the target's corner has a part of a px, and a
    // pan by the wheel moves it by one.
    it("makes a node behind the subject again once a pan by a part of a px is over: its glyphs where a picture made there puts them", () => {
      const layer = text({ x: 0.4003, y: 0.55, z: 0.5 });
      const kept = withRecorder();
      const xs = [100, 100.3, 101.3, 100.6, 101.4, 99.8];
      for (const x of xs) {
        const [kx, ky] = landsAt(layer, { x, y: 10 }, kept);
        const [fx, fy] = landsAt(layer, { x, y: 10 }, withRecorder());
        expect([kx, ky], `at ${x}`).toEqual([fx, fy]);
      }
      // Once for each other part of a px; 101.3 is 100.3's, moved by a whole px.
      expect(kept.stats().occlusionBuilds).toBe(5);
    });

    it("says where a node behind the subject's block is after a pan of whole px: moved as far, not made again", () => {
      const { r, ctx, comp } = setup();
      const depth = depthOf(r);
      const nodes = [node(text({ id: "behind", z: 0.5 }))];
      comp.compose(ctx, nodes, { width: W, height: H, x: 100, y: 10, depth });
      const before = comp.stats().nodes[0].box;
      comp.compose(ctx, nodes, { width: W, height: H, x: 140, y: -5, depth });
      const after = comp.stats().nodes[0].box;
      expect(comp.stats().occlusionBuilds).toBe(1);
      expect([after.x - before.x, after.y - before.y, after.width, after.height]).toEqual([40, -15, before.width, before.height]);
    });

    it("says about what place each node was put (at), in front and behind the subject", () => {
      const { r, ctx, comp, view } = setup();
      const nodes = [node(text({ id: "a", x: 0.25, y: 0.75 })), node(text({ id: "b", text: "b", x: 0.5, y: 0.5, z: 0.5 }))];
      comp.compose(ctx, nodes, { ...view, x: 3, y: 4, depth: depthOf(r) });
      const [a, b] = comp.stats().nodes;
      expect(a.at).toEqual([3 + 0.25 * W, 4 + 0.75 * H]);
      expect(b.occluded).toBe(true);
      expect(b.at).toEqual([3 + 0.5 * W, 4 + 0.5 * H]);
    });

    it("draws a node behind the subject not made at this density yet from the picture it had, stretched, where the target's would be", () => {
      const depthAt = (r, w, h) => ({ ...depthOf(r), matrix: [w / 4, 0, 0, 0, h / 4, 0, 0, 0, 1] });
      const back = text({ id: "back", text: "Back", x: 0.25, y: 0.25 });
      const front = text({ id: "front", text: "Front", x: 0.5, y: 0.5 });
      const lands = (behind) => {
        const { r, ctx, comp } = setup({ budgetMs: 0 });
        const nodes = [node(behind ? { ...back, z: 0.5 } : back), node(front)];
        comp.compose(ctx, nodes, { width: W, height: H, depth: depthAt(r, W, H) });
        comp.compose(ctx, nodes, { width: W, height: H, depth: depthAt(r, W, H) });
        const from = r.log.length;
        comp.compose(ctx, nodes, { width: 2 * W, height: 2 * H, depth: depthAt(r, 2 * W, 2 * H) });
        const log = since(r, from);
        return { r, log, at: landings(log, since(r, 0))[0], stats: comp.stats() };
      };
      const behind = lands(true);
      const before = lands(false);
      expect(behind.stats.nodes[0]).toEqual({ id: "back", drawn: true, occluded: true, density: W, stale: true, box: expect.any(Object), at: expect.any(Array) });
      // Its block where the target's is: drawn twice as large about its place.
      for (const side of ["x", "y", "width", "height"]) expect(behind.stats.nodes[0].box[side]).toBeCloseTo(before.stats.nodes[0].box[side], 6);
      // Made once at W (the first compose made the front one only), once stretched at 2W.
      expect(behind.stats.occlusionBuilds).toBe(2);
      expect(behind.at[0]).toBeCloseTo(before.at[0], 6);
      expect(behind.at[1]).toBeCloseTo(before.at[1], 6);
      // Its canvas holds all of the picture drawn twice as large.
      const [canvas] = drawnOnTarget(behind.log);
      const all = since(behind.r, 0);
      const picture = all.find(([on, method]) => on === `${canvas}.ctx` && method === "drawImage")[2];
      const [pw, ph] = sizeOf(all, picture);
      const [cw, ch] = sizeOf(all, canvas);
      expect(cw).toBeGreaterThanOrEqual(2 * pw);
      expect(ch).toBeGreaterThanOrEqual(2 * ph);
    });

    it("draws a node behind the subject on a canvas that holds its background as it has it now", () => {
      const padded = { bgMode: "solid", bgColor: "#ff0000", bgPadLeft: 300, bgPadRight: 300 };
      const behind = (fields) => text({ id: "b", text: "Behind", x: 0.5, y: 0.5, z: 0.5, ...fields });
      const canvasOf = (comp, r, layer) => {
        vi.stubGlobal("document", r.document);
        const from = r.log.length;
        r.depth ??= depthOf(r);
        comp.compose(r.ctx, [node(layer)], { width: W, height: H, depth: r.depth });
        return sizeOf(since(r, 0), drawnOnTarget(since(r, from)).at(-1));
      };
      const fresh = withRecorder();
      const wanted = canvasOf(fresh, fresh.recorder, behind(padded));
      const kept = withRecorder();
      const bare = canvasOf(kept, kept.recorder, behind({}));
      expect(bare[0]).toBeLessThan(wanted[0]);
      expect(canvasOf(kept, kept.recorder, behind(padded))).toEqual(wanted);
      expect(kept.stats().rasters).toBe(1);
    });

    it("keeps one occluded picture of a node behind the subject dragged: those before it let go of", () => {
      const { r, ctx, comp } = setup();
      const depth = depthOf(r);
      const from = r.log.length;
      const used = [];
      for (const x of [0.3, 0.32, 0.35, 0.4]) {
        const at = r.log.length;
        comp.compose(ctx, [node(text({ id: "behind", x, z: 0.5 }))], { width: W, height: H, depth });
        used.push(drawnOnTarget(since(r, at))[0]);
      }
      expect(comp.stats().occlusionBuilds).toBe(4);
      const log = since(r, from);
      expect(used.map((name) => released(log, name))).toEqual([true, true, true, false]);
    });
  });
});

// R5's C6: with `pieces`, a node past its cap is a piece of the view at the target's density
// over its stand-in, not the whole at the density it fits at, stretched.
describe("past the cap, a piece of the view (R5's C6)", () => {
  // Three lines 2000 px tall at W: 5500 × 7200 px, past maxSide (4096) and maxPixels (16 MP).
  const big = (fields) => text({ id: "big", text: "Hello\nHello\nHello", fontSize: 2000, x: 0.5, y: 0.5, ...fields });
  const AREA = { x: 100, y: 50, width: 1200, height: 700 };
  const at = (layer, view) => [view.x + layer.x * view.width, view.y + layer.y * view.height];
  const viewOf = (over = {}) => ({ width: W, height: H, x: 0, y: 0, area: AREA, now: 0, ...over });
  // A node's glyph canvas (G) and reach (E) at `Wd`, about its place, as the compositor has them.
  function boxesOf(layer, Wd = W) {
    const c = document.createElement("canvas").getContext("2d");
    const { fontSize } = setTextHead(c, layer, Wd);
    const measured = measureText(c, layer, fontSize);
    return { G: pictureBox(layer, Wd, { measured }), E: layerBox(layer, Wd, { measured }), measured };
  }
  // The need: `area` and `m` about it in G's whole px from its corner, a px more each way,
  // within E (an unturned node drawn one to one).
  function needOf(layer, view, area, m) {
    const { G, E } = boxesOf(layer);
    const [ax, ay] = at(layer, view);
    const x0 = Math.max(Math.floor(area.x - m - ax - G.at.x) - 1, Math.floor(E.x - G.at.x));
    const y0 = Math.max(Math.floor(area.y - m - ay - G.at.y) - 1, Math.floor(E.y - G.at.y));
    const x1 = Math.min(Math.ceil(area.x + area.width + m - ax - G.at.x) + 1, Math.ceil(E.x + E.width - G.at.x));
    const y1 = Math.min(Math.ceil(area.y + area.height + m - ay - G.at.y) + 1, Math.ceil(E.y + E.height - G.at.y));
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  }
  // The pieces a log made: canvases whose first call is a translate (rasterLayer's cut), by
  // name, with the rect of G they hold.
  function piecesIn(log) {
    const out = new Map();
    for (const [on, method, x, y] of log) {
      const name = on.replace(/\.ctx$/, "");
      if (!on.endsWith(".ctx") || out.has(name) || name === "c0") continue;
      const first = log.find(([o, m]) => o === on && m !== "getContext");
      if (first[1] === "translate" && method === "translate") {
        const [width, height] = sizeOf(log, name);
        out.set(name, { x: -x, y: -y, width, height });
      }
    }
    return out;
  }
  const compose = (s, nodes, view) => s.comp.compose(s.ctx, nodes, view);

  it("with pieces off, a node past its cap is the whole at the density it fits at (as before)", () => {
    const s = setup();
    compose(s, [node(big())], viewOf());
    const [record] = s.comp.stats().nodes;
    expect(record.density).toBeLessThan(W);
    expect(record).not.toHaveProperty("cut");
    expect(s.comp.stats()).not.toHaveProperty("pieces");
  });

  it("draws a node past its cap as a piece: what is on ctx and 256 px about it, whole px of its glyph canvas at W, within its reach", () => {
    const s = setup({ pieces: true });
    const layer = big();
    const from = s.r.log.length;
    expect(compose(s, [node(layer)], viewOf())).toEqual({ draws: 1, rasters: 2, settled: true });
    const log = since(s.r, from);
    const made = piecesIn(log);
    expect([...made.values()]).toEqual([needOf(layer, viewOf(), AREA, 256)]);
    // Drawn on the target one to one, at the whole px the whole would be on, and the cut.
    const [name] = made.keys();
    expect(drawnOnTarget(log)).toEqual([name]);
    const draw = log.find(([on, method]) => on === "c0.ctx" && method === "drawImage");
    const { G } = boxesOf(layer);
    const [ax, ay] = at(layer, viewOf());
    expect(draw.slice(3)).toEqual([Math.round(ax + G.at.x) - ax + made.get(name).x, Math.round(ay + G.at.y) - ay + made.get(name).y]);
    expect(log.some(([on, method]) => on === "c0.ctx" && method === "scale")).toBe(false);
    expect(s.comp.stats()).toMatchObject({ pieces: 1, standIns: 1, margin: 256, stillIn: 0, pieceRasters: 1, standInRasters: 1, rasters: 2, settled: true });
    expect(s.comp.stats().nodes[0]).toMatchObject({ drawn: true, cut: true, covered: true, standIn: "made", fits: false, density: W, stale: false });
  });

  it("puts a glow past the glyph canvas in the piece; draws a node whose only part on ctx is its glow; one whose only part is its background, that alone", () => {
    const s = setup({ pieces: true });
    const lit = big({ ...glow, glowBlur: 60 });
    const { G, E } = boxesOf(lit);
    const [ax, ay] = at(lit, viewOf());
    // Left of the glyph canvas, in the glow's reach only.
    const glowOnly = { x: ax + E.x + 5, y: ay - 100, width: G.at.x - E.x - 20, height: 200 };
    compose(s, [node(lit)], viewOf({ area: glowOnly }));
    expect(s.comp.stats().nodes[0]).toMatchObject({ drawn: true, cut: true, covered: true });
    expect(s.comp.stats().pieceRasters).toBe(1);
    // A background past the glyph canvas (its padding), no glow: what is on ctx meets the
    // background alone.
    const s2 = setup({ pieces: true });
    const boxed = big({ bgMode: "solid", bgColor: "#102030", bgPadding: 400 });
    const b = boxesOf(boxed);
    const [bx, by] = at(boxed, viewOf());
    const bgOnly = { x: bx + b.G.at.x - 150, y: by - 100, width: 100, height: 200 };
    const from = s2.r.log.length;
    compose(s2, [node(boxed)], viewOf({ area: bgOnly }));
    const log = since(s2.r, from);
    expect(s2.comp.stats().nodes[0]).toMatchObject({ drawn: true, cut: false, covered: true });
    expect(s2.comp.stats().pieceRasters).toBe(0);
    expect(log.some(([on, method]) => on === "c0.ctx" && /^(fill|fillRect|roundRect)$/.test(method))).toBe(true);
    expect(drawnOnTarget(log)).toEqual([]);
  });

  it("lowers the margin 256 → 128 → 64 → 0 to keep a piece within maxPixels; past that, makes it at the density it fits at, drawn stretched", () => {
    setup();
    const layer = big({ text: "Hello\nHello\nHello\nHello" });
    const { G } = boxesOf(layer);
    const [ax, ay] = at(layer, viewOf());
    const about = (width, height) => ({ x: ax - width / 2, y: ay - height / 2, width, height });
    const margins = [];
    for (const [w, h, m] of [[3400, 3400, 256], [3600, 3600, 128], [3800, 3800, 64], [3950, 3950, 0]]) {
      const s = setup({ pieces: true });
      compose(s, [node(layer)], viewOf({ area: about(w, h) }));
      margins.push(s.comp.stats().margin);
      const [piece] = piecesIn(s.r.log).values();
      expect(piece, `${w}`).toEqual(needOf(layer, viewOf(), about(w, h), m));
      expect(piece.width * piece.height).toBeLessThanOrEqual(16e6);
    }
    expect(margins).toEqual([256, 128, 64, 0]);
    // Past 16 MP at 0: at the density whose need fits, drawn stretched by W / it.
    const s = setup({ pieces: true });
    const from = s.r.log.length;
    compose(s, [node(layer)], viewOf({ area: about(4500, 4500) }));
    const [record] = s.comp.stats().nodes;
    const need = needOf(layer, viewOf(), about(4500, 4500), 0);
    // The density its need at W fits at, to 1/64 px, or a little less (its need there a px
    // more each way, past 16 MP by that).
    const d = record.density;
    const first = Math.floor(W * Math.sqrt(16e6 / (need.width * need.height)) * 64) / 64;
    expect(d).toBeLessThanOrEqual(first);
    expect(d).toBeGreaterThan(first * 0.999);
    expect(record).toMatchObject({ cut: true, covered: true });
    const scaled = since(s.r, from).filter(([on, method]) => on === "c0.ctx" && method === "scale");
    expect(scaled).toHaveLength(1);
    expect(scaled[0][2]).toBeCloseTo(W / d, 9);
    const [piece] = piecesIn(s.r.log).values();
    expect(piece.width * piece.height).toBeLessThanOrEqual(16e6);
    expect(s.comp.stats().settled).toBe(true);
    expect(G.width).toBeGreaterThan(0);
  });

  it("cuts a turned node to the box round what is on ctx in its own px", () => {
    const s = setup({ pieces: true });
    const layer = big({ rotation: 30 });
    compose(s, [node(layer)], viewOf());
    const [piece] = piecesIn(s.r.log).values();
    const { G } = boxesOf(layer);
    const [ax, ay] = at(layer, viewOf());
    const th = (30 * Math.PI) / 180;
    const m = 256;
    const corners = [[AREA.x - m, AREA.y - m], [AREA.x + AREA.width + m, AREA.y - m], [AREA.x + AREA.width + m, AREA.y + AREA.height + m], [AREA.x - m, AREA.y + AREA.height + m]]
      .map(([x, y]) => [(x - ax) * Math.cos(th) + (y - ay) * Math.sin(th) - G.at.x, -(x - ax) * Math.sin(th) + (y - ay) * Math.cos(th) - G.at.y]);
    for (const [x, y] of corners) {
      expect(x).toBeGreaterThanOrEqual(piece.x);
      expect(y).toBeGreaterThanOrEqual(piece.y);
      expect(x).toBeLessThanOrEqual(piece.x + piece.width);
      expect(y).toBeLessThanOrEqual(piece.y + piece.height);
    }
    // The box round them, a px more each way, no more.
    const xs = corners.map(([x]) => x), ys = corners.map(([, y]) => y);
    expect(piece.x).toBe(Math.floor(Math.min(...xs)) - 1);
    expect(piece.y + piece.height).toBe(Math.ceil(Math.max(...ys)) + 1);
  });

  it("pans: within the margin the same piece; past it the last piece with the stand-in under it where it is not, a piece made once still", () => {
    const s = setup({ pieces: true });
    const nodes = [node(big())];
    compose(s, nodes, viewOf());
    // Within: nothing made, covered.
    let from = s.r.log.length;
    compose(s, nodes, viewOf({ x: -200, now: 16 }));
    expect(elsewhere(since(s.r, from))).toEqual([]);
    expect(s.comp.stats()).toMatchObject({ pieceRasters: 1, settled: true, stillIn: 0 });
    // Past it: the piece of before, the stand-in under it by an even-odd clip, none made.
    from = s.r.log.length;
    compose(s, nodes, viewOf({ x: -700, now: 32 }));
    let log = since(s.r, from);
    expect(s.comp.stats()).toMatchObject({ pieceRasters: 1, standInRasters: 1, settled: false, stillIn: 150 });
    expect(s.comp.stats().nodes[0]).toMatchObject({ cut: true, covered: false, standIn: "drawn", stale: true });
    // Its density the lower of the two drawn: the stand-in's.
    expect(s.comp.stats().nodes[0].density).toBeLessThan(W / 2);
    expect(log.filter(([on, method]) => on === "c0.ctx" && method === "clip")).toEqual([["c0.ctx", "clip", "evenodd"]]);
    expect(drawnOnTarget(log)).toHaveLength(2);
    // Still moving: none made; still 100 ms: none; 150: one.
    compose(s, nodes, viewOf({ x: -720, now: 48 }));
    expect(s.comp.stats()).toMatchObject({ pieceRasters: 1, stillIn: 150 });
    compose(s, nodes, viewOf({ x: -720, now: 148 }));
    expect(s.comp.stats()).toMatchObject({ pieceRasters: 1, stillIn: 50, settled: false });
    from = s.r.log.length;
    compose(s, nodes, viewOf({ x: -720, now: 198 }));
    log = since(s.r, from);
    expect(s.comp.stats()).toMatchObject({ pieceRasters: 2, standInRasters: 1, stillIn: 0, settled: true });
    expect(s.comp.stats().nodes[0]).toMatchObject({ covered: true, standIn: "made" });
    expect(drawnOnTarget(log)).toHaveLength(1);
    expect(s.comp.stats().pieces).toBe(1);
  });

  it("a node first seen while the target moves is drawn from its stand-in, its piece made once still; a zoom's new density at once", () => {
    const s = setup({ pieces: true });
    const nodes = [node(big({ x: 3 }))];
    compose(s, nodes, viewOf());
    expect(s.comp.stats().nodes[0]).toMatchObject({ drawn: false });
    // Moving: the target comes to it.
    compose(s, nodes, viewOf({ x: -3000, now: 16 }));
    compose(s, nodes, viewOf({ x: -4500, now: 32 }));
    expect(s.comp.stats().nodes[0]).toMatchObject({ drawn: true, cut: false, standIn: "drawn" });
    expect(s.comp.stats()).toMatchObject({ pieceRasters: 0, standInRasters: 1, settled: false });
    compose(s, nodes, viewOf({ x: -4500, now: 182 }));
    expect(s.comp.stats()).toMatchObject({ pieceRasters: 1, settled: true });
    // A zoom (the target wider, about the same place): a piece at once at the new density.
    compose(s, nodes, viewOf({ x: -4500 * 1.1, width: W * 1.1, now: 190 }));
    expect(s.comp.stats()).toMatchObject({ pieceRasters: 2, standInRasters: 1, stillIn: 0, settled: true });
    expect(s.comp.stats().nodes[0].density).toBe(W * 1.1);
  });

  it("makes a stand-in once per content, before the first piece, kept over zooms; never lets one go while its node is seen", () => {
    const s = setup({ pieces: true });
    const nodes = [node(big()), node(big({ id: "twin", x: 0.52 }))];
    compose(s, nodes, viewOf());
    expect(s.comp.stats()).toMatchObject({ standIns: 1, standInRasters: 1, pieceRasters: 2 });
    // Its canvas made before the first piece's.
    const order = s.r.log.filter(([on, side, v]) => /^c\d+$/.test(on) && side === "width" && v > 0).map(([on]) => on);
    const [first] = piecesIn(s.r.log).keys();
    expect(order.indexOf(first)).toBeGreaterThan(1);
    for (const width of [W * 1.2, W * 1.5]) compose(s, nodes, viewOf({ width }));
    expect(s.comp.stats().standInRasters).toBe(1);
    // No room at all (past its cap at half the density too): the stand-in of a node seen
    // stays, made once.
    const tight = setup({ pieces: true, maxBytes: 1 });
    compose(tight, [node(big({ fontSize: 4000 }))], viewOf());
    compose(tight, [node(big({ fontSize: 4000 }))], viewOf({ now: 20, x: -900 }));
    compose(tight, [node(big({ fontSize: 4000 }))], viewOf({ now: 200, x: -900 }));
    expect(tight.comp.stats()).toMatchObject({ standIns: 1, standInRasters: 1, overBudget: true, settled: true });
    expect(tight.comp.stats().nodes[0].density).toBe(W / 2);
  });

  it("a draft past its cap: its piece made whatever the budget, no stand-in; settled without one; once the document has its text, not settled till its stand-in is made", () => {
    let clock = 0;
    const s = setup({ pieces: true, budgetMs: 1, now: () => (clock += 5) });
    const nodes = [node(big({ id: "other", x: 0.3 })), node(big())];
    compose(s, nodes, viewOf());
    const before = s.comp.stats();
    s.comp.setDraft("big", "Typed\nHello\nHello");
    compose(s, nodes, viewOf({ now: 16 }));
    expect(s.comp.stats().pieceRasters).toBe(before.pieceRasters + 1);
    expect(s.comp.stats().standInRasters).toBe(before.standInRasters);
    expect(s.comp.stats().nodes[1]).toMatchObject({ cut: true, covered: true });
    expect(s.comp.stats().settled).toBe(true);
    // The document has the text typed (a blur): the draft let go of, its piece kept, its
    // stand-in wanted now. Another node as near the middle made first and the budget gone:
    // not settled till the stand-in is made, at the next compose.
    const typed = [node(big({ id: "third", text: "Hellq\nHello\nHello" })), nodes[0], node(big({ text: "Typed\nHello\nHello" }))];
    compose(s, typed, viewOf({ now: 32 }));
    expect(s.comp.stats().nodes[2]).toMatchObject({ cut: true, covered: true, standIn: null });
    expect(s.comp.stats()).toMatchObject({ settled: false, pieceRasters: before.pieceRasters + 2, standInRasters: before.standInRasters + 1 });
    compose(s, typed, viewOf({ now: 48 }));
    expect(s.comp.stats().nodes[2]).toMatchObject({ cut: true, covered: true, standIn: "made" });
    expect(s.comp.stats()).toMatchObject({ settled: true, pieceRasters: before.pieceRasters + 2, standInRasters: before.standInRasters + 2 });
  });

  it("draws the stand-in's glow and shadow under a piece's glyphs, as large as W / its density, moved down by the first baseline's difference; the piece once, at the layer's opacity", () => {
    const s = setup({ pieces: true });
    // Its shadow 60 px soft: past 2 px at the stand-in's density (about a fifth of W).
    // 2001 px: its baselines at W not on whole px, so the stand-in's (to scale) are off them.
    const layer = big({ ...glow, ...shadow, fontSize: 2001, shadowBlur: 60, glowBlur: 40, opacity: 70 });
    const from = s.r.log.length;
    compose(s, [node(layer)], viewOf());
    const log = since(s.r, from);
    const [[name, need]] = piecesIn(log);
    const calls = log.filter(([on]) => on === `${name}.ctx`);
    const at = calls.findIndex(([, method, v]) => method === "globalCompositeOperation" && v === "destination-over");
    expect(at).toBeGreaterThan(0);
    const under = calls.slice(at).find(([, method]) => method === "drawImage");
    const effects = under[2];
    expect(calls.slice(0, at).filter(([, method]) => method === "setTransform")).toEqual([[`${name}.ctx`, "setTransform", 1, 0, 0, 1, 0, 0]]);
    // Its density: the stand-in's, under STAND_IN_PIXELS / 2 a canvas.
    const [ew, eh] = sizeOf(log, effects);
    expect(ew * eh).toBeLessThanOrEqual(2e6);
    const { G } = boxesOf(layer);
    const d = s.comp.stats().nodes[0].density;
    expect(d).toBe(W);
    const ds = (under[5] / ew) ** -1 * W;
    const f = W / ds;
    expect(under[6]).toBeCloseTo(eh * f, 6);
    // Placed by node px: across exact, down by δ.
    const sb = boxesOf(layer, ds);
    const exact = pictureBox(layer, ds, { measured: sb.measured, layout: "exact" });
    const pad = (sb.E.x - sb.G.at.x) * -1;
    expect(under[3]).toBeCloseTo((exact.at.x - pad) * f - G.at.x - need.x, 6);
    const delta = G.baseline - exact.baseline * f;
    expect(Math.abs(delta)).toBeGreaterThan(0);
    expect(under[4]).toBeCloseTo((exact.at.y - pad) * f - G.at.y - need.y + delta, 6);
    // On the target: the layer's opacity, the piece drawn once.
    const target = log.filter(([on, method]) => on === "c0.ctx" && (method === "drawImage" || method === "globalAlpha"));
    expect(target).toEqual([["c0.ctx", "globalAlpha", 0.7], ["c0.ctx", "drawImage", name, expect.any(Number), expect.any(Number)]]);
  });

  it("draws a sticker past its cap as a piece: its picture and outline moved by the cut, on a canvas the need's size", () => {
    const s = setup({ pieces: true });
    const layer = sticker({ scale: 3, x: 0.5, y: 0.5, outlineWidth: 6 });
    const from = s.r.log.length;
    compose(s, [node(layer)], viewOf());
    const log = since(s.r, from);
    expect(s.comp.stats().nodes[0]).toMatchObject({ cut: true, covered: true, density: W });
    const [piece] = drawnOnTarget(log);
    const [w, h] = sizeOf(log, piece);
    expect(w * h).toBeLessThanOrEqual((AREA.width + 2 * 256 + 2) * (AREA.height + 2 * 256 + 2));
    // The sticker drawn on it at its rim less the cut: left of and above its corner.
    const drawn = log.find(([on, method, src]) => on === `${piece}.ctx` && method === "drawImage" && src === "sticker");
    expect(drawn[3]).toBeLessThan(0);
    expect(drawn[4]).toBeLessThan(0);
    expect(log.some(([on, method]) => on === `${piece}.ctx` && ["translate", "scale", "setTransform"].includes(method))).toBe(false);
  });

  // Path 2: a glow or shadow too sharp at the stand-in's density (blurOf under 2 px there).
  const riso = { shadow: true, shadowX: 5, shadowY: 5, shadowBlur: 0, shadowColor: "#e03616", shadowOpacity: 90 };
  // The piece and the glyphs pressed for it (both rasterLayer's cuts), and the draw of their
  // glow and shadows under the piece's glyphs.
  function pressedFor(log) {
    const [[piece, need], [pressed, reach]] = [...piecesIn(log)];
    const calls = log.filter(([on]) => on === `${piece}.ctx`);
    const at = calls.findIndex(([, method, v]) => method === "globalCompositeOperation" && v === "destination-over");
    const under = calls.slice(at).find(([, method]) => method === "drawImage");
    return { piece, need, pressed, reach, under };
  }

  it("presses a hard shadow for its piece: the glyphs of its need and the whole's pad about it at W, their shadow alone drawn one to one under the piece's glyphs", () => {
    const s = setup({ pieces: true });
    const layer = big(riso);
    const from = s.r.log.length;
    compose(s, [node(layer)], viewOf());
    const log = since(s.r, from);
    expect(s.comp.stats().nodes[0]).toMatchObject({ drawn: true, cut: true, covered: true, fits: false, standIn: "made", density: W });
    expect(s.comp.stats()).toMatchObject({ pieceRasters: 1, standInRasters: 1, settled: true });
    const { G } = boxesOf(layer);
    const { pad } = pressedBox(G.width, G.height, shadowsOf(layer, W));
    const { need, reach, under } = pressedFor(log);
    expect(need).toEqual(needOf(layer, viewOf(), AREA, 256));
    expect(reach).toEqual({ x: Math.floor(need.x - pad), y: Math.floor(need.y - pad), width: Math.ceil(need.x + need.width + pad) - Math.floor(need.x - pad), height: Math.ceil(need.y + need.height + pad) - Math.floor(need.y - pad) });
    // One to one, at the pressed glyphs' corner less the pad, in the piece's px.
    const [ew, eh] = sizeOf(log, under[2]);
    expect(under.slice(3)).toEqual([reach.x - pad - need.x, reach.y - pad - need.y, ew, eh]);
    // Its glyphs, pressed, let go of.
    expect(released(log, under[2])).toBe(true);
  });

  it("presses a glow beside a hard shadow, its need and pad past maxPixels, at the density they fit at: laid out to scale, drawn as large as W / it, moved down by the first baseline's difference", () => {
    const s = setup({ pieces: true, maxPixels: 2.5e6 });
    const layer = big({ ...riso, glow: true, glowColor: "#ffffff", glowOpacity: 80, glowBlur: 30, glowIntensity: 2, fontSize: 2001 });
    const from = s.r.log.length;
    compose(s, [node(layer)], viewOf());
    const log = since(s.r, from);
    expect(s.comp.stats().nodes[0]).toMatchObject({ cut: true, covered: true, density: W });
    const { G } = boxesOf(layer);
    const { pad } = pressedBox(G.width, G.height, shadowsOf(layer, W));
    const { need, under } = pressedFor(log);
    const ws = Math.floor(W * Math.sqrt(2.5e6 / ((need.width + 2 * pad) * (need.height + 2 * pad))) * 64) / 64;
    expect(ws).toBeLessThan(W);
    const f = W / ws;
    const [ew, eh] = sizeOf(log, under[2]);
    expect(under[5]).toBeCloseTo(ew * f, 6);
    expect(under[6]).toBeCloseTo(eh * f, 6);
    // Down by δ: W's first baseline less the one laid out to scale at ws, as large as W.
    const c = document.createElement("canvas").getContext("2d");
    const exact = pictureBox(layer, ws, { measured: measureText(c, layer, setTextHead(c, layer, ws).fontSize), layout: "exact" });
    const delta = G.baseline - exact.baseline * f;
    expect(Math.abs(delta)).toBeGreaterThan(0);
    const { pad: padS } = pressedBox(exact.width, exact.height, shadowsOf(layer, ws));
    const cutY = Math.max(0, Math.floor((G.at.y + need.y - pad) / f - exact.at.y));
    expect(under[4]).toBeCloseTo((exact.at.y + cutY - padS) * f - G.at.y - need.y + delta, 6);
  });

  it("over budget: the seen nodes furthest from the middle at half the density, settled, nothing made after, no stand-in of a seen node let go of", () => {
    const probe = setup({ pieces: true });
    compose(probe, [node(big({ fontSize: 4000 }))], viewOf({ area: { x: 0, y: 0, width: W, height: H } }));
    const each = probe.comp.stats().bytes;
    const s = setup({ pieces: true, maxBytes: 2.5 * each });
    const area = { x: 0, y: 0, width: W, height: H };
    // Past the cap at half the density too.
    const nodes = [node(big({ id: "near", x: 0.5, fontSize: 4000 })), node(big({ id: "mid", x: 0.55, fontSize: 4000, text: "Hellp\nHello\nHello" })),
      node(big({ id: "far", x: 0.9, fontSize: 4000, text: "Hellq\nHello\nHello" }))];
    let composes = 0;
    do {
      compose(s, nodes, viewOf({ area, now: composes * 16 }));
      composes += 1;
    } while (!s.comp.stats().settled && composes < 6);
    expect(s.comp.stats()).toMatchObject({ settled: true, overBudget: true, standIns: 3 });
    expect(composes).toBeLessThanOrEqual(2);
    // All three meet the middle (each fills the view): halved in their order until they fit.
    const densities = s.comp.stats().nodes.map(({ density }) => density);
    expect(densities.filter((d) => d === W / 2).length).toBeGreaterThanOrEqual(1);
    expect(densities.every((d) => d === W || d === W / 2)).toBe(true);
    expect(densities).toContain(W);
    const { rasters } = s.comp.stats();
    for (let i = 0; i < 3; i++) compose(s, nodes, viewOf({ area, now: 200 + i * 16 }));
    expect(s.comp.stats()).toMatchObject({ rasters, standIns: 3, settled: true });
  });

  describe("behind the subject", () => {
    it("is cut to what is on ctx and its piece's margin; a pan within it builds none; past it, none while it moves and one once its piece is made", () => {
      const s = setup({ pieces: true });
      const depth = depthOf(s.r);
      const nodes = [node(big({ z: 0.5 }))];
      const view = (over) => viewOf({ depth, ...over });
      let from = s.r.log.length;
      compose(s, nodes, view());
      const log = since(s.r, from);
      expect(s.comp.stats()).toMatchObject({ occlusionBuilds: 1, settled: true });
      // Within the piece: its canvas no larger than what is on ctx and the margin.
      const drawn = log.find(([on, method]) => on === "c0.ctx" && method === "drawImage");
      const [w, h] = sizeOf(log, drawn[2]);
      expect(w).toBeLessThanOrEqual(AREA.width + 2 * 256 + 2);
      expect(h).toBeLessThanOrEqual(AREA.height + 2 * 256 + 2);
      // In a frame (no `panning`): within the margin, none.
      compose(s, nodes, view({ x: -200, now: 16 }));
      expect(s.comp.stats()).toMatchObject({ occlusionBuilds: 1, pieceRasters: 1 });
      // Past it: none while it moves, drawn moved, not settled.
      compose(s, nodes, view({ x: -700, now: 32 }));
      compose(s, nodes, view({ x: -760, now: 48 }));
      expect(s.comp.stats()).toMatchObject({ occlusionBuilds: 1, pieceRasters: 1, settled: false });
      expect(s.comp.stats().nodes[0]).toMatchObject({ drawn: true, occluded: true });
      // Still: the piece, and one build of it, of the piece alone (no stand-in drawn into it).
      from = s.r.log.length;
      compose(s, nodes, view({ x: -760, now: 200 }));
      expect(s.comp.stats()).toMatchObject({ occlusionBuilds: 2, pieceRasters: 2, settled: true });
      const built = since(s.r, from);
      expect(built.some(([, method, v]) => method === "clip" && v === "evenodd")).toBe(false);
      from = s.r.log.length;
      compose(s, nodes, view({ x: -760, now: 216 }));
      expect(elsewhere(since(s.r, from))).toEqual([]);
    });

    it("first seen while moving: built from the stand-in (said in its key), then once from the piece", () => {
      const s = setup({ pieces: true });
      const depth = depthOf(s.r);
      const nodes = [node(big({ x: 3, z: 0.5 }))];
      compose(s, nodes, viewOf({ depth }));
      compose(s, nodes, viewOf({ depth, x: -3000, now: 16 }));
      compose(s, nodes, viewOf({ depth, x: -4500, now: 32 }));
      expect(s.comp.stats()).toMatchObject({ occlusionBuilds: 1, pieceRasters: 0 });
      expect(s.comp.stats().nodes[0]).toMatchObject({ drawn: true, standIn: "drawn", cut: false });
      expect(s.comp.stats().nodes[0].density).toBeLessThan(W / 2);
      compose(s, nodes, viewOf({ depth, x: -4500, now: 48 }));
      expect(s.comp.stats().occlusionBuilds).toBe(1);
      compose(s, nodes, viewOf({ depth, x: -4500, now: 200 }));
      expect(s.comp.stats()).toMatchObject({ occlusionBuilds: 2, pieceRasters: 1, settled: true });
      expect(s.comp.stats().nodes[0]).toMatchObject({ cut: true, standIn: "made" });
    });
  });

  it("is settled only with every seen node past its cap covered at its density with its stand-in, none waiting to be still", () => {
    let clock = 0;
    const s = setup({ pieces: true, budgetMs: 1, now: () => (clock += 5) });
    const nodes = [node(big({ id: "one", x: 0.45 })), node(big({ id: "two", x: 0.55, text: "Hellp\nHello\nHello" }))];
    compose(s, nodes, viewOf());
    // The budget made one; the other is drawn from its stand-in, made at once.
    expect(s.comp.stats()).toMatchObject({ settled: false, pieceRasters: 1, standInRasters: 2 });
    expect(s.comp.stats().nodes.map(({ standIn }) => standIn)).toEqual(["made", "drawn"]);
    compose(s, nodes, viewOf({ now: 16 }));
    expect(s.comp.stats()).toMatchObject({ settled: true, pieceRasters: 2 });
  });

  it("over budget: a node past its cap whose whole would fit at half the density stays a piece there (the plan's 2.9), and what is seen fits", () => {
    const area = { x: 0, y: 0, width: W, height: H };
    const probe = setup({ pieces: true });
    compose(probe, [node(big())], viewOf({ area }));
    const each = probe.comp.stats().bytes;
    // Its whole at W / 2 within the caps (2750 × 3600 px), and more than its piece and stand-in.
    const { E } = boxesOf(big(), W / 2);
    expect(Math.max(E.width, E.height)).toBeLessThanOrEqual(4096);
    expect(E.width * E.height).toBeLessThanOrEqual(16e6);
    expect(E.width * E.height * 4).toBeGreaterThan(each);
    const maxBytes = 2.5 * each;
    const s = setup({ pieces: true, maxBytes });
    const nodes = [node(big({ id: "near" })), node(big({ id: "mid", x: 0.55, text: "Hellp\nHello\nHello" })),
      node(big({ id: "far", x: 0.9, text: "Hellq\nHello\nHello" }))];
    let composes = 0;
    do {
      compose(s, nodes, viewOf({ area, now: composes * 16 }));
      composes += 1;
    } while (!s.comp.stats().settled && composes < 6);
    expect(s.comp.stats()).toMatchObject({ settled: true, overBudget: true, standIns: 3 });
    const records = s.comp.stats().nodes;
    expect(records.map(({ cut }) => cut)).toEqual([true, true, true]);
    expect(records.filter(({ density }) => density === W / 2).length).toBeGreaterThanOrEqual(1);
    expect(records.every(({ density }) => density === W || density === W / 2)).toBe(true);
    expect(s.comp.stats().bytes).toBeLessThanOrEqual(maxBytes);
  });

  it("pans a node whose need is past maxPixels: a density that goes with the part of a px the target is at makes none while it moves; one once still", () => {
    const layer = big({ text: "Hello\nHello\nHello\nHello" });
    const [ax, ay] = at(layer, viewOf());
    const area = { x: ax - 2250, y: ay - 2250, width: 4500, height: 4500 };
    const densityAt = (x) => {
      const p = setup({ pieces: true });
      compose(p, [node(layer)], viewOf({ area, x }));
      return p.comp.stats().nodes[0].density;
    };
    const d0 = densityAt(0);
    expect(d0).toBeLessThan(W);
    const dx = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9].find((x) => densityAt(x) !== d0);
    expect(dx).toBeDefined();
    const s = setup({ pieces: true });
    const nodes = [node(layer)];
    compose(s, nodes, viewOf({ area }));
    expect(s.comp.stats()).toMatchObject({ pieceRasters: 1, settled: true });
    compose(s, nodes, viewOf({ area, x: dx, now: 16 }));
    expect(s.comp.stats()).toMatchObject({ pieceRasters: 1, settled: false, stillIn: 150 });
    expect(s.comp.stats().nodes[0]).toMatchObject({ drawn: true, cut: true, covered: false });
    compose(s, nodes, viewOf({ area, x: dx, now: 166 }));
    expect(s.comp.stats()).toMatchObject({ pieceRasters: 2, settled: true });
    expect(s.comp.stats().nodes[0].density).not.toBe(d0);
  });

  it("held (view.hold): no piece made at a new key or a moved need while it has a piece or a stand-in to draw; one at once where it has neither", () => {
    const nodes = [node(big())];
    const s = setup({ pieces: true });
    compose(s, nodes, viewOf({ hold: true }));
    expect(s.comp.stats()).toMatchObject({ pieceRasters: 1, standInRasters: 1, settled: true });
    // A zoom, held: drawn from the piece of before, none made; not held, at once.
    compose(s, nodes, viewOf({ width: W * 1.2, now: 16, hold: true }));
    expect(s.comp.stats()).toMatchObject({ pieceRasters: 1, settled: false });
    expect(s.comp.stats().nodes[0]).toMatchObject({ drawn: true, cut: true, covered: false });
    compose(s, nodes, viewOf({ width: W * 1.2, now: 32, hold: new Set(["other"]) }));
    expect(s.comp.stats()).toMatchObject({ pieceRasters: 2, settled: true });
    // Its need moved past the margin and still since, held by its id: none; not held, one.
    compose(s, nodes, viewOf({ width: W * 1.2, x: -900, now: 48 }));
    compose(s, nodes, viewOf({ width: W * 1.2, x: -900, now: 400, hold: new Set(["big"]) }));
    expect(s.comp.stats()).toMatchObject({ pieceRasters: 2, settled: false });
    compose(s, nodes, viewOf({ width: W * 1.2, x: -900, now: 416 }));
    expect(s.comp.stats()).toMatchObject({ pieceRasters: 3, settled: true });
  });

  it("lays its stand-in out to scale: its baselines a line's height apart exactly, as the page's are not", () => {
    const s = setup({ pieces: true });
    // 2001 px: its lines' height at the stand-in's density not a whole px.
    const layer = big({ x: 3, fontSize: 2001 });
    const nodes = [node(layer)];
    compose(s, nodes, viewOf());
    compose(s, nodes, viewOf({ x: -3000, now: 16 }));
    const from = s.r.log.length;
    compose(s, nodes, viewOf({ x: -4500, now: 32 }));
    expect(s.comp.stats().nodes[0]).toMatchObject({ drawn: true, cut: false, standIn: "drawn" });
    const log = since(s.r, from);
    const [, , name] = log.find(([on, method]) => on === "c0.ctx" && method === "drawImage");
    const made = s.r.log.filter(([on, method]) => on === `${name}.ctx` && method === "fillText").map(([, , , , y]) => y);
    expect(made).toHaveLength(3);
    const ds = s.comp.stats().nodes[0].density;
    const c = document.createElement("canvas").getContext("2d");
    const { fontSize } = setTextHead(c, layer, ds);
    const measured = measureText(c, layer, fontSize);
    const exact = lineBaselines(3, measured.lineH, measured.ascent, measured.descent, { exact: true });
    for (let i = 1; i < 3; i++) expect(made[i] - made[0]).toBeCloseTo(exact[i] - exact[0], 9);
    // The page's (on whole px) are not: its first two half a px further apart.
    expect(Math.abs((measured.baselines[1] - measured.baselines[0]) - (exact[1] - exact[0]))).toBeGreaterThan(0.25);
  });

  it("draws a text's stand-in, alone and under a piece, moved down by its first baseline's difference from the glyphs' at the piece's density; its box where it was", () => {
    const s = setup({ pieces: true });
    // 2001 px: its baselines at W not on whole px, so the stand-in's (to scale) are off them.
    const layer = big({ x: 3, fontSize: 2001 });
    const nodes = [node(layer)];
    compose(s, nodes, viewOf());
    compose(s, nodes, viewOf({ x: -3000, now: 16 }));
    let from = s.r.log.length;
    compose(s, nodes, viewOf({ x: -4500, now: 32 }));
    let log = since(s.r, from);
    const [record] = s.comp.stats().nodes;
    expect(record).toMatchObject({ drawn: true, cut: false, standIn: "drawn" });
    const ds = record.density;
    const f = W / ds;
    const { G, measured } = boxesOf(layer);
    const sb = boxesOf(layer, ds);
    const exact = pictureBox(layer, ds, { measured: sb.measured, layout: "exact" });
    const dy = (G.baseline - exact.baseline * f) / f;
    expect(Math.abs(dy)).toBeGreaterThan(0.01);
    const alone = log.find(([on, method]) => on === "c0.ctx" && method === "drawImage");
    expect(alone[3]).toBeCloseTo(exact.at.x, 9);
    expect(alone[4]).toBeCloseTo(exact.at.y + dy, 9);
    // Its box: the block's, about the node's place, at W's scale.
    const [ax, ay] = at(layer, viewOf({ x: -4500 }));
    expect(record.box.x).toBeCloseTo(ax - measured.tw / 2, 6);
    expect(record.box.y).toBeCloseTo(ay - measured.th / 2, 6);
    // Its piece made once still; past its margin, under the piece where the piece is not.
    compose(s, nodes, viewOf({ x: -4500, now: 200 }));
    from = s.r.log.length;
    compose(s, nodes, viewOf({ x: -5200, now: 216 }));
    log = since(s.r, from);
    expect(s.comp.stats().nodes[0]).toMatchObject({ cut: true, covered: false, standIn: "drawn" });
    const under = log.find(([on, method]) => on === "c0.ctx" && method === "drawImage");
    expect(under[4]).toBeCloseTo(exact.at.y + dy, 9);
  });

  describe("its face (R5's C6 review)", () => {
    // A context whose measureText reads the face standing in for the node's own while
    // `late.on`: 3 % wider, its ascent 5 % less and descent 10 % more.
    function lateContext(ctx, late) {
      return new Proxy(ctx, {
        get(target, key) {
          if (key !== "measureText" || !late.on) return target[key];
          return (words) => {
            const m = target.measureText(words);
            return { width: m.width * 1.03, fontBoundingBoxAscent: m.fontBoundingBoxAscent * 0.95, fontBoundingBoxDescent: m.fontBoundingBoxDescent * 1.1 };
          };
        },
      });
    }
    // setup's, every canvas's context lateContext's, its face loaded once `late.on` is not.
    function lateSetup(late, options = {}) {
      const s = setup({ isLoaded: () => !late.on, ...options });
      const { createElement } = s.r.document;
      vi.stubGlobal("document", {
        createElement(tag) {
          const canvas = createElement(tag);
          const { getContext } = canvas;
          const contexts = new Map();
          canvas.getContext = (...args) => {
            const ctx = getContext(...args);
            if (!contexts.has(ctx)) contexts.set(ctx, lateContext(ctx, late));
            return contexts.get(ctx);
          };
          return canvas;
        },
      });
      return { ...s, ctx: lateContext(s.ctx, late) };
    }
    // What a log drew of a node's piece: the rect of its glyph canvas it holds, its words on
    // it, and where it went on the target.
    function pieceDrawn(log) {
      const [[name, need]] = piecesIn(log);
      return {
        need,
        words: log.filter(([on, method]) => on === `${name}.ctx` && method === "fillText").map(([, , ...args]) => args),
        drawn: log.filter(([on, method, source]) => on === "c0.ctx" && method === "drawImage" && source === name).map(([, , , ...args]) => args),
      };
    }

    it("measured in the face standing in: measured again at fontsLoaded once its own has loaded, its piece made again at once, as where its face had loaded from the start", () => {
      const layer = big();
      const late = { on: true };
      const s = lateSetup(late, { pieces: true });
      compose(s, [node(layer)], viewOf());
      expect(s.comp.stats()).toMatchObject({ pieceRasters: 1, standInRasters: 1, provisional: 2 });
      late.on = false;
      s.comp.fontsLoaded();
      const from = s.r.log.length;
      compose(s, [node(layer)], viewOf({ now: 16 }));
      // At once, though its need moved with its glyph canvas: it is measured again.
      expect(s.comp.stats()).toMatchObject({ pieceRasters: 2, standInRasters: 2, provisional: 0, settled: true });
      const got = pieceDrawn(since(s.r, from));
      const fresh = setup({ pieces: true });
      const at0 = fresh.r.log.length;
      compose(fresh, [node(layer)], viewOf());
      expect(got).toEqual(pieceDrawn(since(fresh.r, at0)));
    });

    it("a piece made after its face has loaded from what was measured before (fontsLoaded not yet heard) is made again at fontsLoaded", () => {
      const layer = big();
      const nodes = [node(layer)];
      const late = { on: true };
      const s = lateSetup(late, { pieces: true });
      compose(s, nodes, viewOf());
      // Panned past its margin: none made while it moves.
      compose(s, nodes, viewOf({ x: -700, now: 16 }));
      expect(s.comp.stats().pieceRasters).toBe(1);
      // Its face loads; still, a piece from what was measured before, made again at fontsLoaded.
      late.on = false;
      compose(s, nodes, viewOf({ x: -700, now: 200 }));
      expect(s.comp.stats()).toMatchObject({ pieceRasters: 2, provisional: 2 });
      s.comp.fontsLoaded();
      const from = s.r.log.length;
      compose(s, nodes, viewOf({ x: -700, now: 216 }));
      expect(s.comp.stats()).toMatchObject({ pieceRasters: 3, provisional: 0, settled: true });
      const got = pieceDrawn(since(s.r, from));
      const fresh = setup({ pieces: true });
      const at0 = fresh.r.log.length;
      compose(fresh, nodes, viewOf({ x: -700 }));
      expect(got).toEqual(pieceDrawn(since(fresh.r, at0)));
    });
  });
});

describe("a shape", () => {
  const SHAPES = [
    drawnShape({ id: "a", shape: "star", rotation: 30, x: 0.2 }),
    drawnShape({ id: "b", shape: "ellipse", strokeEnabled: true, opacity: 40, x: 0.4 }),
    drawnShape({ id: "c", shape: "rect", cornerRadius: 40, ...shadow, x: 0.6 }),
    drawnShape({ id: "d", shape: "arrow", x: 0.8 }),
  ];
  const shapesOf = (log) => log.map((entry) => entry.map((v) => (typeof v === "string" ? v.replace(/^c\d+/, "c") : v)));

  it("is drawn as the file draws it, call for call, each time, and nothing of it is kept", () => {
    const file = setup();
    const start = file.r.log.length;
    drawLayersOnCanvas(file.ctx, W, H, SHAPES, file.pictures);
    const { r, ctx, comp, view } = setup();
    for (let i = 0; i < 2; i++) {
      const from = r.log.length;
      expect(comp.compose(ctx, SHAPES.map(node), view)).toMatchObject({ rasters: 0, settled: true });
      expect(shapesOf(since(r, from))).toEqual(shapesOf(since(file.r, start)));
    }
    expect(comp.stats().bytes).toBe(0);
    expect(comp.stats().nodes.map(({ id, drawn }) => [id, drawn])).toEqual(["a", "b", "c", "d"].map((id) => [id, true]));
  });

  it("is not drawn where none of it is in sight", () => {
    const { ctx, comp, view } = setup();
    comp.compose(ctx, SHAPES.map(node), { ...view, area: { x: 0, y: 0, width: W * 0.28, height: H } });
    expect(comp.stats().nodes.filter(({ drawn }) => drawn).map(({ id }) => id)).toEqual(["a"]);
  });

  it("behind the subject, has what is seen of it kept until it, or the depth, is another", () => {
    const { r, ctx, comp } = setup();
    const depth = depthOf(r);
    const behind = drawnShape({ id: "behind", z: 0.5 });
    const compose = (layer, more) => comp.compose(ctx, [node(layer)], { width: W, height: H, depth, ...more });
    compose(behind);
    compose(behind);
    expect(comp.stats()).toMatchObject({ rasters: 0, occlusionBuilds: 1 });
    expect(comp.stats().nodes[0]).toMatchObject({ occluded: true, drawn: true });
    // As wide as it is now, which no picture of it is kept by.
    compose({ ...behind, width: 500 });
    expect(comp.stats().occlusionBuilds).toBe(2);
    compose({ ...behind, width: 500, sides: 5 }, { depth: { ...depth, feather: 0.3 } });
    expect(comp.stats().occlusionBuilds).toBe(3);
  });
});
