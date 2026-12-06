import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drawLayersOnCanvas, layerDrawer, loadLayerFonts } from "./drawLayers";
import { createDefaultLayer, createOverlayLayer } from "../textState";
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
      createDefaultLayer({ text: "AfterFrame" }),
      createDefaultLayer({ text: "night", fontFamily: "Playfair Display", italic: true, fontWeight: 600, textCase: "upper" }),
      createDefaultLayer({ text: "" }),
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
      createOverlayLayer({}),
      { id: "s", type: "sticker", stickerPath: "/a.png", x: 0.5, y: 0.5 },
    ]);
    expect(calls).toEqual([]);
  });

  it("settles when a face fails to load or the font can't be parsed", async () => {
    stubFonts((font) => {
      if (font.includes("Broken")) throw new SyntaxError("bad font");
      return Promise.reject(new Error("network"));
    });
    await expect(loadLayerFonts([
      createDefaultLayer({ text: "a", fontFamily: "Gone" }),
      createDefaultLayer({ text: "b", fontFamily: "Broken" }),
    ])).resolves.toBeUndefined();
  });

  it("gives up on a load that never ends", async () => {
    vi.useFakeTimers();
    stubFonts(() => new Promise(() => {}));
    let done = false;
    const wait = loadLayerFonts([createDefaultLayer({ text: "a" })], { timeoutMs: 3000 }).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(2999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await wait;
    expect(done).toBe(true);
  });

  it("does nothing without a document", async () => {
    await expect(loadLayerFonts([createDefaultLayer({ text: "a" })])).resolves.toBeUndefined();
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
  const LAYERS = [{ id: "s", type: "sticker", stickerPath: "data:recoloured", x: 0.5, y: 0.5 }];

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
});

describe("a wash", () => {
  afterEach(() => vi.unstubAllGlobals());

  const drawn = (layer) => {
    const r = recorder();
    vi.stubGlobal("document", r.document);
    const canvas = document.createElement("canvas");
    drawLayersOnCanvas(canvas.getContext("2d"), 400, 200, [{ ...layer, overlayRect: { x: 0.25, y: 0.1, width: 0.5, height: 0.6 } }], new Map());
    return r.log.filter(([on]) => on === "c0.ctx");
  };

  it("is turned about its box's centre by its rotation", () => {
    const wash = createOverlayLayer({ mode: "solid", color: "#003300", opacity: 40 });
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
