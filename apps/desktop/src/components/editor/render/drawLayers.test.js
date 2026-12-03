import { afterEach, describe, expect, it, vi } from "vitest";
import { layerDrawer, loadLayerFonts } from "./drawLayers";
import { createDefaultLayer, createOverlayLayer } from "../textState";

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

// The sticker's layer is deleted while a save waits for the copy, or the fonts:
// with it the picture goes from the cache, and the save has that layer still.
describe("layerDrawer", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("draws the stickers there were when it was made", () => {
    const drawn = [];
    const context = () => new Proxy({}, {
      get: (target, key) => target[key] ?? ((...args) => { if (key === "drawImage") drawn.push(args[0]); }),
      set: (target, key, value) => { target[key] = value; return true; },
    });
    class Canvas {
      getContext() { return (this.context ??= context()); }
    }
    vi.stubGlobal("OffscreenCanvas", Canvas);
    vi.stubGlobal("document", { createElement: () => new Canvas() });
    const picture = { complete: true, naturalWidth: 10, naturalHeight: 10 };
    const cache = new Map([["data:recoloured", picture]]);
    const draw = layerDrawer(cache);
    cache.delete("data:recoloured");
    draw(context(), 100, 100, [{ id: "s", type: "sticker", stickerPath: "data:recoloured", x: 0.5, y: 0.5 }]);
    expect(drawn).toContain(picture);
  });
});
