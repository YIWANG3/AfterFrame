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

// The page's faces as Chromium has them: in the order defined, how many, whether it has
// one; `walks` counts the walks of them.
function pageFaces(faces) {
  const fonts = {
    faces,
    walks: 0,
    get size() { return fonts.faces.length; },
    has: (one) => fonts.faces.includes(one),
    forEach: (fn) => {
      fonts.walks += 1;
      fonts.faces.forEach(fn);
    },
  };
  vi.stubGlobal("document", { fonts });
  return fonts;
}
// A sheet with faces changed, gone or added before another, as Chromium has it: every face
// of the page made anew, not loaded (a dev server's update of index.css).
const madeAnew = (faces) => faces.map((one) => ({ ...one, status: "unloaded" }));

// Texts asked of, while the page's faces load, come, go and are made anew, 3000 times over
// (a seeded draw): what fontLoaded said that the faces do not (`wrong`), and how many times
// it said so without walking them (`kept`).
function typing(seed) {
  // mulberry32: a whole number below n.
  const random = (n) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
  const pick = (list) => list[random(list.length)];
  const RANGES = [LATIN, LATIN_EXT, "U+20-7E, U+4E00-4E3F", "U+20-7E, U+4E40-4E7F", "U+20-7E, U+5E74", "U+0-10FFFF"];
  const FAMILIES = ["Outfit", "Noto Sans SC"];
  const made = (status = pick(["unloaded", "loaded"])) => face(pick(FAMILIES), pick([300, 400, 700, "100 900"]), status, {
    style: pick(["normal", "normal", "italic"]), unicodeRange: pick(RANGES),
  });
  const fonts = pageFaces(Array.from({ length: 12 }, () => made()));
  const TEXTS = ["Canon", "Łódź", "2024年", "一", "丁 AV", "相机", "", "Canon 2024年"];
  const NEXT = { unloaded: ["loading"], loading: ["loaded", "loaded", "error"] };
  const wrong = [];
  let kept = 0;
  const ask = (step, text, font) => {
    const walks = fonts.walks;
    const said = fontLoaded(text, font);
    if (said !== loadedIn(fonts.faces, text, font)) wrong.push(`step ${step}: "${text}" in ${JSON.stringify(font)}: ${said}`);
    if (fonts.walks === walks) kept += 1;
  };
  for (let step = 0; step < 3000; step += 1) {
    const what = random(100);
    if (what < 75) {
      const font = { weight: pick([400, 700]), italic: random(4) === 0, family: pick([...FAMILIES, "Helvetica"]) };
      const text = pick(TEXTS);
      ask(step, text, font);
      ask(step, text.slice(1), font);
    } else if (what < 92) {
      // A face loads, or fails to (none goes back to not loaded).
      const one = pick(fonts.faces);
      if (one && NEXT[one.status]) one.status = pick(NEXT[one.status]);
    } else if (what < 94) {
      // A sheet added after the others.
      fonts.faces = [...fonts.faces, made()];
    } else if (what < 95) {
      // A face taken away from script, or one added.
      const gone = pick(fonts.faces);
      if (random(2) && fonts.faces.length > 1) fonts.faces = fonts.faces.filter((one) => one !== gone);
      else fonts.faces = [...fonts.faces, made()];
    } else {
      // A sheet changed: as many faces as before (half the time), one more, or one fewer.
      const changed = madeAnew(fonts.faces);
      const change = random(4);
      if (change === 2) changed.push(made("unloaded"));
      if (change === 3 && changed.length > 1) changed.splice(random(changed.length), 1);
      fonts.faces = changed;
    }
  }
  return { wrong, kept };
}

describe("what the page's font check found loaded, kept", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("answers as the faces do, whatever loads, comes, goes or is made anew", () => {
    for (const seed of [7, 11]) {
      const { wrong } = typing(seed);
      expect(wrong.slice(0, 3), `seed ${seed}: ${wrong.length} wrong`).toEqual([]);
    }
  });

  it("lets go of what it found when a face comes or goes", () => {
    // A face defined after the one found loaded, with the same letters: they are drawn in it.
    let fonts = pageFaces([face("Outfit", 400, "loaded", { unicodeRange: LATIN })]);
    expect(fontLoaded("Canon", OUTFIT)).toBe(true);
    fonts.faces = [...fonts.faces, face("Outfit", 400, "unloaded", { unicodeRange: LATIN })];
    expect(fontLoaded("Canon", OUTFIT)).toBe(false);
    // The face they were found in taken away: they are drawn in the one defined before it.
    fonts = pageFaces([face("Outfit", 400, "unloaded", { unicodeRange: LATIN }), face("Outfit", 400, "loaded", { unicodeRange: LATIN })]);
    expect(fontLoaded("Canon", OUTFIT)).toBe(true);
    fonts.faces = fonts.faces.slice(0, 1);
    expect(fontLoaded("Canon", OUTFIT)).toBe(false);
    // A weight that comes: 500 is drawn in it, no longer in 400.
    fonts = pageFaces([face("Outfit", 400, "loaded"), face("Outfit", 700, "loaded")]);
    expect(fontLoaded("Canon", { ...OUTFIT, weight: 500 })).toBe(true);
    fonts.faces = [...fonts.faces, face("Outfit", 500, "unloaded")];
    expect(fontLoaded("Canon", { ...OUTFIT, weight: 500 })).toBe(false);
  });

  it("lets go of what it found when a sheet of faces changes, as many faces as before", () => {
    const fonts = pageFaces([face("Outfit", 400, "loaded"), face("Inter", 400, "loaded")]);
    const helvetica = { weight: 400, family: "Helvetica" };
    expect(fontLoaded("Canon", OUTFIT)).toBe(true);
    expect(fontLoaded("Canon", helvetica)).toBe(true);
    fonts.faces = madeAnew(fonts.faces);
    expect(fontLoaded("Canon", OUTFIT)).toBe(false);
    expect(fontLoaded("Canon", helvetica)).toBe(true);
    // A sheet that took Inter's face away and gave the computer's font one of the page's.
    fonts.faces = madeAnew([fonts.faces[0], face("Helvetica", 400, "unloaded")]);
    expect(fontLoaded("Canon", helvetica)).toBe(false);
  });

  it("never keeps what has not loaded", () => {
    const fonts = pageFaces([
      face("Caveat", 400, "loaded", { unicodeRange: LATIN }),
      face("Caveat", 400, "unloaded", { unicodeRange: LATIN_EXT }),
      face("Inter", 400, "loading"),
    ]);
    const caveat = { weight: 400, family: "Caveat" };
    expect(fontLoaded("Łódź", caveat)).toBe(false);
    expect(fontLoaded("Canon", caveat)).toBe(true);
    expect(fontLoaded("Łódź", caveat)).toBe(false);
    fonts.faces[1].status = "loaded";
    expect(fontLoaded("Łódź", caveat)).toBe(true);
    const inter = { weight: 400, family: "Inter" };
    expect(fontLoaded("Canon", inter)).toBe(false);
    fonts.faces[2].status = "error";
    expect(fontLoaded("Canon", inter)).toBe(false);
  });

  it("walks the faces again only for letters it has not found loaded", () => {
    const fonts = pageFaces([face("Outfit", 400, "loaded"), face("Outfit", 700, "unloaded")]);
    expect(fontLoaded("Canon", OUTFIT)).toBe(true);
    expect(fontLoaded("Canon", OUTFIT)).toBe(true);
    expect(fontLoaded("non", OUTFIT)).toBe(true);
    expect(fonts.walks).toBe(1);
    expect(fontLoaded("Canon EOS", OUTFIT)).toBe(true);
    // What a walk finds is added to what was kept, not put in its place: a text of other
    // letters, then one of the first letters again, walks only for the other letters (C7f's
    // verify: kept letters replaced by the last text's passed every other test).
    expect(fontLoaded("R5 II", OUTFIT)).toBe(true);
    expect(fontLoaded("Canon", OUTFIT)).toBe(true);
    expect(fonts.walks).toBe(3);
    expect(fontLoaded("Canon", { ...OUTFIT, weight: 700 })).toBe(false);
    expect(fontLoaded("Canon", { ...OUTFIT, weight: 700 })).toBe(false);
    expect(fonts.walks).toBe(5);
    // Of the texts typing() asks of, many are answered without a walk.
    expect(typing(7).kept).toBeGreaterThan(500);
    // A set that cannot say how many faces it has is walked each time.
    const faces = [face("Outfit", 400, "loaded")];
    let walks = 0;
    vi.stubGlobal("document", { fonts: { forEach: (fn) => { walks += 1; faces.forEach(fn); } } });
    expect([fontLoaded("Canon", OUTFIT), fontLoaded("Canon", OUTFIT), walks]).toEqual([true, true, 2]);
  });
});
