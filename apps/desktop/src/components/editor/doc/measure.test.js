import { describe, expect, it, vi } from "vitest";
import { nodeSize } from "./boxes";
import { createMeasure } from "./measure";
import { measure as fake } from "./testing/todaysFrame";

const FONT = { fontPx: 40, weight: 400, italic: false, family: "Outfit", tracking: 0 };

function measured(options) {
  const dom = vi.fn(fake);
  return { dom, ...createMeasure(dom, options) };
}

describe("the width of a text", () => {
  it("is the DOM's, at any size", () => {
    const { measure } = measured();
    for (const fontPx of [0, 0.5, 13, 40, 200, 1920]) {
      for (const tracking of [0, 0.12, undefined]) {
        expect(measure("Canon EOS R5", { ...FONT, fontPx, tracking })).toBeCloseTo(fake("Canon EOS R5", { fontPx, tracking }), 9);
      }
    }
  });

  it("is asked of the DOM once, whatever sizes it is wanted at", () => {
    const { dom, measure } = measured();
    for (let fontPx = 10; fontPx < 60; fontPx += 1) measure("Canon EOS R5", { ...FONT, fontPx });
    expect(dom).toHaveBeenCalledTimes(1);
    expect(dom).toHaveBeenCalledWith("Canon EOS R5", { ...FONT, fontPx: expect.any(Number) });
  });

  it("is another's for other words, and for each thing of the font", () => {
    const { dom, measure } = measured();
    const others = [["Leica", {}], ["", {}], ["Canon", { weight: 700 }], ["Canon", { italic: true }], ["Canon", { family: "Inter" }], ["Canon", { tracking: 0.1 }]];
    measure("Canon", FONT);
    for (const [text, font] of others) measure(text, { ...FONT, ...font });
    expect(dom).toHaveBeenCalledTimes(1 + others.length);
    for (const [text, font] of others) {
      measure(text, { ...FONT, ...font });
      expect(dom).toHaveBeenCalledWith(text, { ...FONT, ...font, fontPx: expect.any(Number) });
    }
    expect(dom).toHaveBeenCalledTimes(1 + others.length);
    // What is left out is what it is by default.
    measure("Canon", { fontPx: 3, weight: 400, family: "Outfit" });
    expect(dom).toHaveBeenCalledTimes(1 + others.length);
  });

  it("is of the words as they are typed, whatever case they are drawn in", () => {
    const { dom, measure } = measured();
    const text = { type: "text", text: "Canon", fontSize: 40, fontFamily: "Outfit", fontWeight: 400 };
    const { w } = nodeSize(text, { measure });
    expect(nodeSize({ ...text, textCase: "upper" }, { measure }).w).toBe(w);
    expect(dom.mock.calls.map(([words]) => words)).toEqual(["Canon"]);
  });

  it("is asked again when a font has loaded, and who lays out is told", () => {
    const fonts = new EventTarget();
    const widths = [100, 200];
    const dom = vi.fn(() => widths[0]);
    const seen = [];
    const { measure, close } = createMeasure(dom, { fonts, onFonts: () => seen.push(measure("Canon", FONT)) });
    expect([measure("Canon", FONT), measure("Canon", FONT)]).toEqual([20, 20]);
    expect(dom).toHaveBeenCalledTimes(1);
    widths.shift();
    expect(measure("Canon", FONT)).toBe(20);
    fonts.dispatchEvent(new Event("loadingdone"));
    expect(seen).toEqual([40]); // by then what was known is forgotten
    expect(measure("Canon", FONT)).toBe(40);
    expect(dom).toHaveBeenCalledTimes(2);
    close();
    fonts.dispatchEvent(new Event("loadingdone"));
    expect(measure("Canon", FONT)).toBe(40);
    expect([dom.mock.calls.length, seen.length]).toEqual([2, 1]);
  });

  // document.fonts.load() is done before the FontFaceSet says anything, and that waits for
  // every font that is loading.
  it("is asked again once whoever waits for a font says it has loaded", () => {
    let width = 100;
    const dom = vi.fn(() => width);
    const onFonts = vi.fn();
    const { measure, forget } = createMeasure(dom, { fonts: new EventTarget(), onFonts });
    expect(measure("Canon", FONT)).toBe(20);
    width = 200;
    forget();
    expect(onFonts).toHaveBeenCalledTimes(1);
    expect(measure("Canon", FONT)).toBe(40);
  });

  // Fonts load while the editor is open that no text is in (the Frame tool's previews load
  // every frame font). A width measured in its own font is what it will be.
  it("is kept when fonts load where it was measured in its own font, and asked again where it was not", () => {
    const there = new Set(["Outfit 400"]);
    const isLoaded = vi.fn((text, { family, weight }) => there.has(`${family} ${weight}`));
    const onFonts = vi.fn();
    const { dom, measure, forget } = measured({ isLoaded, onFonts });
    const BOLD = { ...FONT, weight: 700 };
    measure("Canon", FONT);
    measure("Canon", BOLD); // in another font until Outfit 700 has come
    expect(isLoaded).toHaveBeenCalledWith("Canon", { weight: 700, italic: false, family: "Outfit", tracking: 0 });
    there.add("Outfit 700");
    forget();
    measure("Canon", FONT);
    measure("Canon", BOLD);
    expect(dom.mock.calls.map(([, font]) => font.weight)).toEqual([400, 700, 700]);
    // Both in their own font now: another font that loads asks for neither, and who lays
    // out is told all the same.
    forget();
    expect(measure("Canon", FONT)).toBeCloseTo(fake("Canon", FONT), 9);
    expect(measure("Canon", BOLD)).toBeCloseTo(fake("Canon", BOLD), 9);
    expect(dom).toHaveBeenCalledTimes(3);
    expect(onFonts).toHaveBeenCalledTimes(2);
  });

  it("is asked again when fonts load where whether its font had loaded is not known", () => {
    const { dom, measure, forget } = measured({ isLoaded: () => { throw new Error("no fonts here"); } });
    measure("Canon", FONT);
    forget();
    measure("Canon", FONT);
    expect(dom).toHaveBeenCalledTimes(2);
  });

  it("is kept of so many texts, and right of any", () => {
    const { dom, measure } = measured();
    const texts = Array.from({ length: 3000 }, (_, i) => `line ${i}`);
    for (const text of texts) measure(text, FONT);
    expect(dom).toHaveBeenCalledTimes(3000);
    for (const text of texts.slice(-500)) expect(measure(text, FONT)).toBeCloseTo(fake(text, FONT), 9);
    expect(dom).toHaveBeenCalledTimes(3000);
    measure(texts[0], FONT); // one of the first is asked again
    expect(dom).toHaveBeenCalledTimes(3001);
  });
});
