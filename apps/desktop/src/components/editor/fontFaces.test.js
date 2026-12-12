// Whether the font a text is measured in has loaded: the page's faces, as the browser
// picks one, and not document.fonts.check().

import { afterEach, describe, expect, it, vi } from "vitest";
import { fontLoaded, loadedIn } from "./fontFaces";

const LATIN = "U+0-FF, U+131, U+152-153";
const LATIN_EXT = "U+100-2BA, U+2BD-2C5, U+1E00-1EFF";
const face = (family, weight, status, { style = "normal", unicodeRange = "U+0-10FFFF" } = {}) => ({ family, weight: String(weight), style, unicodeRange, status });
const OUTFIT = { weight: 400, italic: false, family: "Outfit" };

describe("whether the font of a text has loaded", () => {
  it("is its own weight's face's, whichever others have loaded or not", () => {
    const faces = [face("Outfit", 300, "unloaded"), face("Outfit", 400, "loaded"), face("Outfit", 700, "loading")];
    expect(loadedIn(faces, "Canon", OUTFIT)).toBe(true);
    expect(loadedIn(faces, "Canon", { ...OUTFIT, weight: 700 })).toBe(false);
    expect(loadedIn(faces, "Canon", { ...OUTFIT, weight: 300 })).toBe(false);
    expect(loadedIn([face("Outfit", 400, "loading")], "Canon", OUTFIT)).toBe(false);
    expect(loadedIn([face("Outfit", 400, "error")], "Canon", OUTFIT)).toBe(false);
  });

  it("is of the face of the weight the browser draws one it has none of in", () => {
    // Space Mono has 400 and 700: 500 is drawn in 400, 600 in 700, 300 in 400.
    const mono = (s400, s700) => [face("Space Mono", 400, s400), face("Space Mono", 700, s700)];
    const at = (weight, faces) => loadedIn(faces, "f/2.8", { weight, italic: false, family: "Space Mono" });
    expect([at(500, mono("loaded", "unloaded")), at(500, mono("unloaded", "loaded"))]).toEqual([true, false]);
    expect([at(600, mono("unloaded", "loaded")), at(600, mono("loaded", "unloaded"))]).toEqual([true, false]);
    expect([at(300, mono("loaded", "unloaded")), at(300, mono("unloaded", "loaded"))]).toEqual([true, false]);
    // 450: up to 500 first, then lighter.
    const three = [face("Inter", 300, "loaded"), face("Inter", 500, "unloaded"), face("Inter", 700, "loaded")];
    expect(loadedIn(three, "Canon", { weight: 450, family: "Inter" })).toBe(false);
    expect(loadedIn(three, "Canon", { weight: 650, family: "Inter" })).toBe(true);
    // A variable font's range.
    expect(loadedIn([face("Outfit", "100 900", "loaded")], "Canon", { ...OUTFIT, weight: 350 })).toBe(true);
  });

  it("is of the italic faces for italic text, and of the upright where there are none", () => {
    const faces = [face("Inter", 400, "loaded"), face("Inter", 400, "unloaded", { style: "italic" })];
    expect(loadedIn(faces, "Canon", { weight: 400, italic: true, family: "Inter" })).toBe(false);
    expect(loadedIn(faces, "Canon", { weight: 400, italic: false, family: "Inter" })).toBe(true);
    expect(loadedIn([face("Outfit", 400, "loaded")], "Canon", { ...OUTFIT, italic: true })).toBe(true);
  });

  it("is of the faces whose letters the text has", () => {
    const faces = [face("Caveat", 400, "loaded", { unicodeRange: LATIN }), face("Caveat", 400, "unloaded", { unicodeRange: LATIN_EXT })];
    const caveat = { weight: 400, family: "Caveat" };
    expect(loadedIn(faces, "Canon", caveat)).toBe(true);
    expect(loadedIn(faces, "Łódź", caveat)).toBe(false);
    // Letters none of its faces has are drawn in the computer's fonts.
    expect(loadedIn(faces, "相机", caveat)).toBe(true);
    expect(loadedIn([face("Mono", 400, "unloaded", { unicodeRange: "U+4??" })], "Ж", { weight: 400, family: "Mono" })).toBe(false);
  });

  it("is of the last face defined that has a letter, where two of one weight have it", () => {
    // As Google's Noto Sans SC slices: each has the ASCII letters, and the browser loads
    // only the last one defined for them.
    const slices = (first, last) => [
      face("Noto Sans SC", 400, first, { unicodeRange: "U+20-7E, U+4E00-4E80" }),
      face("Noto Sans SC", 400, last, { unicodeRange: "U+20-7E, U+5E74" }),
    ];
    const sc = { weight: 400, family: "Noto Sans SC" };
    expect(loadedIn(slices("unloaded", "loaded"), "2024年", sc)).toBe(true);
    expect(loadedIn(slices("loaded", "unloaded"), "2024年", sc)).toBe(false);
    // A letter only the first has is drawn in it.
    expect(loadedIn(slices("unloaded", "loaded"), "2024 一", sc)).toBe(false);
  });

  it("is of the weight a text has as CSS names it", () => {
    const faces = (s400, s700) => [face("Outfit", 400, s400), face("Outfit", 700, s700)];
    expect(loadedIn(faces("loaded", "unloaded"), "Canon", { ...OUTFIT, weight: "bold" })).toBe(false);
    expect(loadedIn(faces("unloaded", "loaded"), "Canon", { ...OUTFIT, weight: "bold" })).toBe(true);
    expect(loadedIn(faces("loaded", "unloaded"), "Canon", { ...OUTFIT, weight: "normal" })).toBe(true);
    expect(loadedIn(faces("loaded", "unloaded"), "Canon", { ...OUTFIT, weight: "700" })).toBe(false);
  });

  it("reads each face's unicode-range once, however many letters and texts", () => {
    // 101 slices of one weight, as Noto Sans SC has: the text's letters are in one.
    let reads = 0;
    const slices = Array.from({ length: 101 }, (_, i) => {
      const from = 0x4e00 + i * 64;
      const range = `U+20-7E, U+${from.toString(16)}-${(from + 63).toString(16)}`;
      const one = face("Noto Sans SC", 400, i === 7 ? "loaded" : "unloaded");
      Object.defineProperty(one, "unicodeRange", { get: () => { reads += 1; return range; } });
      return one;
    });
    const text = String.fromCodePoint(...Array.from({ length: 40 }, (_, i) => 0x4e00 + 7 * 64 + i));
    const sc = { weight: 400, family: "Noto Sans SC" };
    expect(loadedIn(slices, text, sc)).toBe(true);
    expect(loadedIn(slices, `${text}!`, sc)).toBe(false);
    expect(reads).toBeLessThanOrEqual(slices.length);
  });

  it("reads no unicode-range of the faces of another family or weight", () => {
    // Google's Noto Sans SC: 101 slices of each of 4 weights, not yet loaded.
    let reads = 0;
    const noto = [300, 400, 500, 700].flatMap((weight) => Array.from({ length: 101 }, (_, i) => {
      const from = 0x4e00 + i * 64;
      const range = `U+20-7E, U+${from.toString(16)}-${(from + 63).toString(16)}`;
      const one = face("Noto Sans SC", weight, "unloaded");
      Object.defineProperty(one, "unicodeRange", { get: () => { reads += 1; return range; } });
      return one;
    }));
    const faces = [...noto, face("Outfit", 400, "loaded")];
    expect(loadedIn(faces, "Canon EOS R5", OUTFIT)).toBe(true);
    expect(reads).toBe(0);
    expect(loadedIn(faces, String.fromCodePoint(0x4e00 + 7 * 64), { weight: 400, family: "Noto Sans SC" })).toBe(false);
    expect(reads).toBeLessThanOrEqual(101);
  });

  it("is so for a font the page has no face of, however its name is written", () => {
    expect(loadedIn([face("Outfit", 400, "unloaded")], "Canon", { weight: 400, family: "Helvetica" })).toBe(true);
    expect(loadedIn([face('"Space Mono"', 400, "unloaded")], "Canon", { weight: 400, family: "space mono" })).toBe(false);
  });
});

describe("whether the page's font of a text has loaded", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is of the faces the page has, not what check() says", () => {
    const faces = [face("Outfit", 400, "unloaded")];
    // A font of the same name installed on the computer: check() says yes.
    vi.stubGlobal("document", { fonts: { forEach: (f) => faces.forEach(f), check: () => true } });
    expect(fontLoaded("Canon", OUTFIT)).toBe(false);
    faces[0].status = "loaded";
    expect(fontLoaded("Canon", OUTFIT)).toBe(true);
  });

  it("is no where the page cannot tell", () => {
    expect(fontLoaded("Canon", OUTFIT)).toBe(false);
    vi.stubGlobal("document", { fonts: {} });
    expect(fontLoaded("Canon", OUTFIT)).toBe(false);
  });
});
