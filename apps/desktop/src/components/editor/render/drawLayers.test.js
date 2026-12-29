import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drawLayersOnCanvas, layerDrawer, lineBaselines, loadLayerFonts, missingFonts, TEXT_RENDERING } from "./drawLayers";
import { loadSystemFontFamilies } from "../fontFamilies";
import { EditedPicture, editedSrc, gradePicturesWith } from "./editedPicture";
import { drawnText, drawnWash } from "./testing/drawn";
import { recorder } from "./testing/recordingContext";

// document.fonts stand-in: records each load(font, text) and answers with `answer`.
function stubFonts(answer = () => Promise.resolve([])) {
  const calls = [];
  vi.stubGlobal("document", {
    fonts: {
      load: (font, text) => {
        calls.push([font, text]);
        return answer(font, text);
      },
    },
  });
  return calls;
}

describe("loadLayerFonts", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("loads each text layer's face for the characters it draws", async () => {
    const calls = stubFonts();
    await loadLayerFonts([
      drawnText({ text: "AfterFrame" }),
      drawnText({ text: "night", fontFamily: "Playfair Display", italic: true, fontWeight: 600, textCase: "upper" }),
      drawnText({ text: "" }),
    ]);
    expect(calls).toEqual([
      ['normal 400 16px "Plus Jakarta Sans", sans-serif', "AfterFrame"],
      ['italic 600 16px "Playfair Display", sans-serif', "NIGHT"],
      ['normal 400 16px "Plus Jakarta Sans", sans-serif', " "],
    ]);
  });

  it("leaves out overlays and stickers", async () => {
    const calls = stubFonts();
    await loadLayerFonts([
      drawnWash({}),
      { id: "s", type: "image", src: "/a.png", x: 0.5, y: 0.5 },
    ]);
    expect(calls).toEqual([]);
  });

  it("settles when a face fails to load or the font can't be parsed", async () => {
    stubFonts((font) => {
      if (font.includes("Broken")) throw new SyntaxError("bad font");
      return Promise.reject(new Error("network"));
    });
    await expect(loadLayerFonts([
      drawnText({ text: "a", fontFamily: "Gone" }),
      drawnText({ text: "b", fontFamily: "Broken" }),
    ])).resolves.toBeUndefined();
  });

  it("gives up on a load that never ends", async () => {
    vi.useFakeTimers();
    stubFonts(() => new Promise(() => {}));
    let done = false;
    const wait = loadLayerFonts([drawnText({ text: "a" })], { timeoutMs: 3000 }).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(2999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await wait;
    expect(done).toBe(true);
  });

  it("does nothing without a document", async () => {
    await expect(loadLayerFonts([drawnText({ text: "a" })])).resolves.toBeUndefined();
  });
});

describe("layerDrawer", () => {
  let drawn;
  beforeEach(() => {
    drawn = [];
    class Canvas {
      getContext() { return (this.context ??= context()); }
    }
    vi.stubGlobal("OffscreenCanvas", Canvas);
    vi.stubGlobal("document", { createElement: () => new Canvas() });
  });
  afterEach(() => vi.unstubAllGlobals());

  const context = () => new Proxy({}, {
    get: (target, key) => target[key] ?? ((...args) => { if (key === "drawImage") drawn.push(args[0]); }),
    set: (target, key, value) => { target[key] = value; return true; },
  });
  const LAYERS = [{ id: "s", type: "image", src: "data:recoloured", x: 0.5, y: 0.5 }];

  // The sticker's layer is deleted while a save waits for the copy, or the fonts:
  // with it the picture goes from the cache, and the save has that layer still.
  it("draws the stickers there were when it was made", async () => {
    const picture = { complete: true, naturalWidth: 10, naturalHeight: 10 };
    const cache = new Map([["data:recoloured", picture]]);
    const { loadLayerPictures, drawLayersToCtx } = layerDrawer(cache);
    cache.delete("data:recoloured");
    await loadLayerPictures(LAYERS);
    drawLayersToCtx(context(), 100, 100, LAYERS);
    expect(drawn).toContain(picture);
  });

  // It was added in the tick the save was asked for in: the cache has it, if at
  // all, only once the layers are rendered.
  it("loads one there was none of, for itself", async () => {
    const pictures = [];
    vi.stubGlobal("Image", class {
      complete = false;
      naturalWidth = 0;
      constructor() { pictures.push(this); }
      async decode() { Object.assign(this, { complete: true, naturalWidth: 10, naturalHeight: 10 }); }
    });
    const cache = new Map();
    const { loadLayerPictures, drawLayersToCtx } = layerDrawer(cache);
    await loadLayerPictures(LAYERS);
    drawLayersToCtx(context(), 100, 100, LAYERS);
    expect(pictures).toHaveLength(1);
    expect(drawn).toContain(pictures[0]);
    expect(cache.size).toBe(0);
  });

  // Split's is made once, before there is any.
  it("takes one that came to the cache since, and does not load it again", async () => {
    vi.stubGlobal("Image", class { constructor() { throw new Error("loaded again"); } });
    const cache = new Map();
    const { loadLayerPictures, drawLayersToCtx } = layerDrawer(cache);
    const picture = { complete: true, naturalWidth: 10, naturalHeight: 10 };
    cache.set("data:recoloured", picture);
    await loadLayerPictures(LAYERS);
    cache.delete("data:recoloured");
    drawLayersToCtx(context(), 100, 100, LAYERS);
    expect(drawn).toContain(picture);
  });

  // One picture put there four times, a LUT for each: more than are kept of a picture. The last of
  // them comes to the cache since, and another picture never does.
  describe("of a picture that is graded", () => {
    const BASE = "/stickers/large.png";
    const looks = ["a", "b", "c", "d"].map((id) => ({ geometry: null, lut: { id, strength: 1 }, radius: 0 }));
    const srcs = [...looks.map((look) => editedSrc(BASE, look)), editedSrc("/stickers/other.png", { ...looks[0], lut: { id: "e", strength: 1 } })];
    const layers = srcs.map((src, i) => ({ ...LAYERS[0], id: src, src, x: i / 4 }));
    const all = ["a", "b", "c", "d", "e"];
    let gradings;
    let cache;
    beforeEach(() => {
      gradings = [];
      class Large { complete = true; naturalWidth = 6000; naturalHeight = 3000; }
      vi.stubGlobal("Image", Large);
      const picture = new Large();
      cache = new Map(looks.map((look, i) => [srcs[i], new EditedPicture(picture, look, async () => true)]));
      gradePicturesWith(async (copy, id, { full }) => {
        if (id === "gone") throw new Error("no such file");
        gradings.push([id, full]);
        copy.of = id;
        return {};
      });
    });
    afterEach(() => gradePicturesWith(null));
    const drawnOf = (drawer) => {
      drawn = [];
      drawer.drawLayersToCtx(context(), 100, 100, layers);
      return drawn.map(({ of }) => of).filter(Boolean);
    };

    it("draws each by its own LUT, on all of its pixels, and the stage's have none of that", async () => {
      const last = cache.get(srcs[3]);
      cache.delete(srcs[3]);
      const drawer = layerDrawer(cache);
      cache.set(srcs[3], last);
      await drawer.loadLayerPictures(layers);
      expect(gradings).toEqual(all.map((id) => [id, true]));
      expect(drawnOf(drawer)).toEqual(all);
      // What is made of them for a file goes with it: past the last three there is none.
      expect(srcs.slice(0, 4).map((src) => cache.get(src).isPending)).toEqual([true, false, false, false]);
      for (const id of ["x", "y", "z"]) await new EditedPicture(last.picture, { ...looks[0], lut: { id, strength: 1 } }, async () => true).ready();
      expect(last.isPending).toBe(true);
    });

    it("has them made for another drawing by itself, whatever there is of this one's", async () => {
      const drawer = layerDrawer(cache);
      await drawer.loadLayerPictures(layers);
      const other = drawer.another();
      expect(() => drawnOf(other)).toThrow("not been applied");
      await other.loadLayerPictures(layers);
      expect(drawnOf(other)).toEqual(all);
    });

    it("is not drawn at all where one can't be applied", async () => {
      const gone = { ...layers[0], src: editedSrc(BASE, { ...looks[0], lut: { id: "gone", strength: 1 } }) };
      await expect(layerDrawer(cache).loadLayerPictures([...layers, gone])).rejects.toThrow("no such file");
    });
  });
});

describe("what is drawn without", () => {
  afterEach(() => vi.unstubAllGlobals());

  const text = (fontFamily, id = fontFamily) => ({ ...drawnText({ text: "a", fontFamily }), id });
  const sticker = (id, src) => ({ id, type: "image", src, x: 0.5, y: 0.5, scale: 0.1 });

  it("names each sticker whose picture is not there once, however often it is drawn", () => {
    const r = recorder();
    vi.stubGlobal("document", r.document);
    const unreadable = { complete: true, naturalWidth: 0 };
    const drawer = layerDrawer(new Map([["/cat.png", r.picture("cat", 300, 100)], ["/broken.png", unreadable], ["/late.png", { complete: false, naturalWidth: 0 }]]));
    expect(drawer.missing()).toEqual({ stickers: [] });
    const layers = [sticker("cat", "/cat.png"), sticker("broken", "/broken.png"), sticker("late", "/late.png"), sticker("gone", "/gone.png"), text("Inter")];
    const ctx = document.createElement("canvas").getContext("2d");
    for (let strip = 0; strip < 2; strip += 1) drawer.drawLayersToCtx(ctx, 400, 200, layers);
    expect(drawer.missing()).toEqual({ stickers: ["broken", "late", "gone"] });
    expect(r.log.filter(([, method, name]) => method === "drawImage" && name === "cat")).toHaveLength(2);
  });

  it("names each font that is neither the app's, the page's nor the computer's", async () => {
    const r = recorder();
    vi.stubGlobal("document", { ...r.document, fonts: [{ family: '"Outfit"' }] });
    const layers = [text("Inter"), text("Outfit"), text("Avenir"), text("Futura"), text("Futura", "again"), { ...sticker("s", "/s.png"), fontFamily: "Zapfino" }];
    // Before the computer's fonts were listed nobody knows.
    expect(missingFonts(layers)).toEqual([]);
    vi.stubGlobal("window", { queryLocalFonts: async () => [{ family: "Avenir" }] });
    await loadSystemFontFamilies();
    expect(missingFonts(layers)).toEqual(["Futura"]);
    const drawer = layerDrawer(new Map());
    drawer.drawLayersToCtx(document.createElement("canvas").getContext("2d"), 400, 200, layers);
    expect(drawer.missing()).toEqual({ stickers: ["s"] });
  });
});

describe("a wash", () => {
  afterEach(() => vi.unstubAllGlobals());

  const drawn = (layer) => {
    const r = recorder();
    vi.stubGlobal("document", r.document);
    const canvas = document.createElement("canvas");
    drawLayersOnCanvas(canvas.getContext("2d"), 400, 200, [{ ...layer, rect: { x: 0.25, y: 0.1, width: 0.5, height: 0.6 } }], new Map());
    return r.log.filter(([on]) => on === "c0.ctx");
  };

  it("is turned about its box's centre by its rotation", () => {
    const wash = drawnWash({ mode: "solid", color: "#003300", opacity: 40 });
    const flat = drawn(wash);
    const turned = drawn({ ...wash, rotation: 30 });
    // The box is 200 × 120 at (100, 20): its centre is (200, 80).
    expect(turned.slice(0, 4)).toEqual([["c0.ctx", "save"], ["c0.ctx", "translate", 200, 80], ["c0.ctx", "rotate", Math.PI / 6], ["c0.ctx", "translate", -200, -80]]);
    expect(turned.slice(4, -1)).toEqual(flat);
    expect(turned.at(-1)).toEqual(["c0.ctx", "restore"]);
    expect(flat.some(([, method]) => method === "fillRect")).toBe(true);
    expect(flat.some(([, method]) => method === "rotate")).toBe(false);
  });
});

// A text as the file has it (R5's C1): its block where the page's is, its lines laid out by
// the page's baselines, drawn as the page draws (甲1 = B). Read off the recording canvas,
// whose characters are 0.55 em wide and whose font's box is 0.92 em up and 0.24 down.
describe("a text", () => {
  afterEach(() => vi.unstubAllGlobals());

  // A 1920 px wide target (the layers' own scale, 1), the text at (x, y) of it.
  const drawn = (more, { x = 0.3141, y = 0.2718 } = {}) => {
    const r = recorder();
    vi.stubGlobal("document", r.document);
    const canvas = document.createElement("canvas");
    const layer = drawnText({ text: "Two lines\nand more", fontSize: 90, x, y, ...more });
    drawLayersOnCanvas(canvas.getContext("2d"), 1920, 1080, [layer], new Map());
    return { log: r.log, at: { x: x * 1920, y: y * 1080 }, layer };
  };
  const on = (log, ctx, method) => log.filter(([c, m]) => c === ctx && m === method);
  const set = (log, ctx, key) => on(log, ctx, key).at(-1)?.[2];
  // Where the offscreen (c1) goes on the target (c0): the layer's place, and the offscreen's
  // corner from it.
  const placed = (log) => {
    const [, , px, py] = on(log, "c0.ctx", "translate")[0];
    const [, , source, x, y] = on(log, "c0.ctx", "drawImage")[0];
    expect(source).toBe("c1");
    return { px, py, x: px + x, y: py + y };
  };
  const EM = 90;
  const widths = ["Two lines", "and more"].map((line) => line.length * EM * 0.55);
  const tw = Math.max(...widths);

  for (const [align, from] of [["left", 0], ["center", 0.5], ["right", 1]]) {
    it(`puts its block's middle on its place, aligned ${align}`, () => {
      const { log, at } = drawn({ align });
      const { x } = placed(log);
      const pens = on(log, "c1.ctx", "fillText").map(([, , , penX]) => penX);
      expect(new Set(pens).size).toBe(1);
      expect(set(log, "c1.ctx", "textAlign")).toBe(align);
      // The pen is the block's left edge, its middle or its right edge.
      const left = x + pens[0] - from * tw;
      expect(Math.abs(left + tw / 2 - at.x)).toBeLessThanOrEqual(0.5);
    });

    it(`centres a gradient on the block, aligned ${align}`, () => {
      const gradient = { fillMode: "gradient", gradientAngle: 90, strokeEnabled: true, strokeWidth: 3, strokeMode: "gradient", strokeGradAngle: 0 };
      const { log } = drawn({ align, ...gradient });
      const pen = on(log, "c1.ctx", "fillText")[0][3];
      const middle = pen + (0.5 - from) * tw;
      const top = on(log, "c1.ctx", "fillText")[0][4] - lineBaselines(2, 1.2 * EM, 0.92 * EM, 0.24 * EM)[0];
      const gradients = on(log, "c1.ctx", "createLinearGradient");
      expect(gradients).toHaveLength(2);
      for (const [, , , x0, y0, x1, y1] of gradients) {
        expect((x0 + x1) / 2).toBeCloseTo(middle, 9);
        expect((y0 + y1) / 2).toBeCloseTo(top + 1.2 * EM, 9);
      }
    });
  }

  it("draws as the page does, on its alphabetic baselines: the font's box in the middle of each line's, on whole pixels", () => {
    const { log } = drawn({ lineHeight: 1.37 });
    for (const ctx of ["c0.ctx", "c1.ctx"]) {
      expect(set(log, ctx, "textRendering")).toBe(TEXT_RENDERING);
      expect(set(log, ctx, "textBaseline")).toBe("alphabetic");
    }
    // In force on the offscreen when each line is drawn there: it is what draws the glyphs.
    const drawing = log.flatMap(([c, m], i) => (c === "c1.ctx" && (m === "fillText" || m === "strokeText") ? [i] : []));
    expect(drawing).toHaveLength(2);
    for (const at of drawing) expect(set(log.slice(0, at), "c1.ctx", "textRendering")).toBe(TEXT_RENDERING);
    const ys = on(log, "c1.ctx", "fillText").map(([, , , , y]) => y);
    const L = 1.37 * EM;
    const half = Math.floor((L - (0.92 + 0.24) * EM) / 2);
    const top = ys[0] - Math.round(half + 0.92 * EM);
    expect(Number.isInteger(top)).toBe(true);
    expect(ys).toEqual([0, 1].map((k) => top + Math.round(k * L + half + 0.92 * EM)));
    expect(lineBaselines(2, L, 0.92 * EM, 0.24 * EM)).toEqual(ys.map((y) => y - top));
  });

  it("is placed on a whole pixel of the target unless it is turned", () => {
    const flat = placed(drawn({}).log);
    expect(Number.isInteger(flat.x) && Number.isInteger(flat.y)).toBe(true);
    // The block's top, where the offscreen's lines start from, is the rounded one.
    const { log, at } = drawn({});
    const ys = on(log, "c1.ctx", "fillText").map(([, , , , y]) => y);
    const top = placed(log).y + ys[0] - lineBaselines(2, 1.2 * EM, 0.92 * EM, 0.24 * EM)[0];
    expect(top).toBe(Math.round(at.y - 1.2 * EM));
    const turned = drawn({ rotation: 30 });
    const [, , , tx, ty] = on(turned.log, "c0.ctx", "drawImage")[0];
    const pen = on(turned.log, "c1.ctx", "fillText")[0][3];
    expect(tx).toBeCloseTo(-pen, 9);
    expect(ty).toBeCloseTo(-1.2 * EM - (on(turned.log, "c1.ctx", "fillText")[0][4] - lineBaselines(2, 1.2 * EM, 0.92 * EM, 0.24 * EM)[0]), 9);
  });

  // "Tie", centred: a picture 157 px wide (148.5 and 4 each side, rounded up), its corner
  // half a px off a place on a whole pixel. 357, and the last bit short of it, are the same
  // place: the save before put a text on one and the document's on the other.
  it("puts a picture on a half pixel on the same whole pixel, whatever the last bits of its place", () => {
    const corners = [0.1859375, 0.18593749999999998].map((x) => {
      const { log } = drawn({ text: "Tie" }, { x });
      expect(on(log, "c1", "width")[0][2]).toBe(157);
      return placed(log);
    });
    expect(corners.map(({ px }) => px)).toEqual([357, 356.99999999999994]);
    expect(Number.isInteger(corners[0].x)).toBe(true);
    expect(Math.abs(corners[1].x - corners[0].x)).toBeLessThan(1e-9);
  });

  // A browser without the font's box (Firefox before 116): an em's, not lines at NaN.
  it("draws its lines where the browser gives no font's box", () => {
    const r = recorder();
    vi.stubGlobal("document", r.document);
    const target = document.createElement("canvas").getContext("2d");
    const bare = new Proxy(target, {
      get: (ctx, key) => (key === "measureText" ? (text) => ({ width: ctx.measureText(text).width }) : ctx[key]),
    });
    drawLayersOnCanvas(bare, 1920, 1080, [drawnText({ text: "Two lines\nand more", fontSize: 90, x: 0.3141, y: 0.2718 })], new Map());
    const ys = on(r.log, "c1.ctx", "fillText").map(([, , , , y]) => y);
    expect(ys).toHaveLength(2);
    expect(ys[1] - ys[0]).toBe(lineBaselines(2, 1.2 * EM, 0.8 * EM, 0.2 * EM)[1] - lineBaselines(2, 1.2 * EM, 0.8 * EM, 0.2 * EM)[0]);
    expect(on(r.log, "c1", "height")[0][2]).toBeGreaterThan(2 * 1.2 * EM);
    expect(on(r.log, "c0.ctx", "drawImage")[0].slice(3).every(Number.isFinite)).toBe(true);
  });

  it("has room for the font's box above and below a line height under it", () => {
    const { log } = drawn({ lineHeight: 0.8, strokeEnabled: true, strokeWidth: 2 });
    const ys = on(log, "c1.ctx", "fillText").map(([, , , , y]) => y);
    const height = on(log, "c1", "height")[0][2];
    expect(ys[0] - 0.92 * EM).toBeGreaterThanOrEqual(4 + 4);
    expect(height - (ys[1] + 0.24 * EM)).toBeGreaterThanOrEqual(4 + 4);
  });

  it("underlines and strikes each line from its baseline", () => {
    const { log } = drawn({ underline: true, strikethrough: true, align: "left" });
    const ys = on(log, "c1.ctx", "fillText").map(([, , , , y]) => y);
    const rules = on(log, "c1.ctx", "fillRect").map(([, , x, y, w, h]) => ({ x, y, w, h }));
    const thick = Math.max(2, EM * 0.04);
    const pen = on(log, "c1.ctx", "fillText")[0][3];
    expect(rules).toEqual(ys.flatMap((y, i) => [
      { x: pen, y: y + Math.max(2, EM * 0.06), w: widths[i], h: thick },
      { x: pen, y: y - EM * 0.3 - thick / 2, w: widths[i], h: thick },
    ]));
  });

  it("draws them in the stroke's colour under hollow letters, in the fill's under any other", () => {
    const paints = (fields) => {
      const { log } = drawn({ underline: true, strikethrough: true, strokeColor: "#ff0000", ...fields });
      return log.flatMap(([who, key], i) => (who === "c1.ctx" && key === "fillRect"
        ? [log.slice(0, i).findLast(([on, set]) => on === "c1.ctx" && set === "fillStyle")[2]] : []));
    };
    const each = (paint) => Array(4).fill(paint); // two lines, two rules each
    const stroke = { strokeEnabled: true, strokeWidth: 2 };
    expect(paints({ ...stroke, fillEnabled: false })).toEqual(each("#ff0000"));
    expect(paints({ ...stroke, fillOpacity: 0 })).toEqual(each("#ff0000"));
    expect(paints({ ...stroke, fillColor: "#0000ff" })).toEqual(each("rgba(0,0,255,1)"));
    expect(paints({ fillEnabled: false }), "no stroke, nothing drawn").toEqual(each("rgba(0,0,0,0)"));
  });
});
