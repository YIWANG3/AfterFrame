// The bundled text fonts (src/fonts.css) come in subsets: a latin file per
// weight and style, and for Plus Jakarta Sans upright a latin-ext file too.
// Every subset file also carries an `A` (U+0041) and no other printable
// ASCII. A face without a `unicode-range` claims every character, and the
// face declared last is tried first, so without the ranges every `A` was drawn
// from the latin-ext file and its neighbours from the latin file. Kerning only
// works inside one font file, so "AV", "AT", "VA" lost their kerning, on
// screen and in saved files. Each face now names its subset's range.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");

const TEXT_FAMILIES = ["Plus Jakarta Sans", "Inter", "Playfair Display", "Space Mono", "Caveat"];
// Monospaced: every glyph has the same advance, so there is no kerning to check.
const MONOSPACED = ["Space Mono"];
// FRAME_FONTS in src/components/editor/frameTemplates.js.
const FRAME_FAMILIES = ["Outfit", "Space Mono", "Playfair Display", "Caveat"];

let ctx;

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "font-kerning" });
  await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

// Every bundled weight and style, with the ranges of its faces, and "AV" set
// together and "A" and "V" set apart, in a canvas font string like the one
// drawTextLayer sets.
async function measureFaces(window) {
  return window.evaluate(async (families) => {
    const unquote = (s) => s.replace(/^["']|["']$/g, "");
    const keyOf = (f) => `${unquote(f.family)}|${f.weight}|${f.style}`;
    const faces = [...document.fonts].filter((f) => families.includes(unquote(f.family)));
    const c2d = document.createElement("canvas").getContext("2d");
    const out = [];
    for (const key of new Set(faces.map(keyOf))) {
      const [family, weight, style] = key.split("|");
      const font = `${style} ${weight} 200px "${family}", sans-serif`;
      await document.fonts.load(font, "AV");
      c2d.font = font;
      const w = (s) => c2d.measureText(s).width;
      out.push({
        family, weight, style, label: `${family} ${weight} ${style}`,
        ranges: faces.filter((f) => keyOf(f) === key).map((f) => f.unicodeRange),
        av: w("AV"), a: w("A"), v: w("V"),
      });
    }
    return out;
  }, TEXT_FAMILIES);
}

test("every bundled face names its subset's unicode-range", async () => {
  const faces = await measureFaces(ctx.window);
  expect(faces.map((f) => f.family)).toEqual(expect.arrayContaining(TEXT_FAMILIES));
  for (const face of faces) {
    for (const range of face.ranges) expect(range, face.label).not.toBe("U+0-10FFFF");
  }
});

test("AV is kerned: narrower than A and V set apart, in every bundled face", async () => {
  const faces = (await measureFaces(ctx.window)).filter((f) => !MONOSPACED.includes(f.family));
  expect(faces.filter((f) => f.family === "Plus Jakarta Sans" && f.style === "normal")).toHaveLength(7);
  for (const f of faces) {
    // At 200 px the pair kerns by 8 to 16 px; set from two files it kerned by 0.
    expect(f.av, `${f.label}: AV ${f.av} vs A + V ${f.a + f.v}`).toBeLessThan(f.a + f.v - 4);
  }
});

// The measurement this was found with: Plus Jakarta Sans 400 as the app has
// it, against a face made from its latin file alone. "AVATAR" was 752.2 px
// against 708.2 px.
test("Plus Jakarta Sans sets AVATAR exactly as its latin file alone does", async () => {
  const { app, alone } = await ctx.window.evaluate(async () => {
    const rules = [...document.styleSheets].flatMap((sheet) => {
      try { return [...sheet.cssRules].map((rule) => ({ rule, href: sheet.href })); } catch { return []; }
    });
    const latin = rules.find(({ rule }) => rule instanceof CSSFontFaceRule
      && /plus-jakarta-sans-latin-400-normal/.test(rule.style.getPropertyValue("src")));
    const url = /url\("?([^")]+)"?\)/.exec(latin.rule.style.getPropertyValue("src"))[1];
    const face = new FontFace("PJS latin alone", `url(${new URL(url, latin.href || location.href)})`);
    document.fonts.add(await face.load());
    await document.fonts.load('400 200px "Plus Jakarta Sans"', "AVATAR");
    const c2d = document.createElement("canvas").getContext("2d");
    const w = (font) => { c2d.font = font; return c2d.measureText("AVATAR").width; };
    return { app: w('400 200px "Plus Jakarta Sans", sans-serif'), alone: w('400 200px "PJS latin alone", sans-serif') };
  });
  expect(alone).toBeGreaterThan(600); // the reference face really loaded
  expect(app).toBeCloseTo(alone, 3);
});

// The page itself is set in the system font (index.css); Tailwind's font-sans
// starts with Plus Jakarta Sans, and the sidebar's target-folder key and the
// text tool's preset chips use it. A font-sans line in the page renders in
// that font, kerned the same as the canvas sets it.
test("DOM text in Tailwind's font-sans is Plus Jakarta Sans, as wide as the canvas sets it", async () => {
  const { dom, canvas } = await ctx.window.evaluate(async () => {
    const span = document.createElement("span");
    span.className = "font-sans";
    span.dataset.fontProbe = "";
    span.style.cssText = "position: fixed; left: 0; top: 0; font-size: 200px; font-weight: 400; white-space: pre;";
    span.textContent = "AVATAR";
    document.body.append(span);
    await document.fonts.load('400 200px "Plus Jakarta Sans"', "AVATAR");
    const c2d = document.createElement("canvas").getContext("2d");
    c2d.font = '400 200px "Plus Jakarta Sans", sans-serif';
    return { dom: span.getBoundingClientRect().width, canvas: c2d.measureText("AVATAR").width };
  });
  expect(Math.abs(dom - canvas)).toBeLessThan(1);

  const cdp = await ctx.window.context().newCDPSession(ctx.window);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send("DOM.getDocument");
  const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: "[data-font-probe]" });
  const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
  expect(fonts.map((f) => f.familyName)).toEqual(["Plus Jakarta Sans"]);
  await cdp.detach();
  await ctx.window.evaluate(() => document.querySelector("[data-font-probe]").remove());
});

test("the frame tool's fonts load the way ensureFrameFontsLoaded asks for them", async () => {
  const loaded = await ctx.window.evaluate(async (families) => {
    const out = {};
    for (const family of families) {
      const faces = await document.fonts.load(`400 16px "${family}"`);
      out[family] = { faces: faces.length, check: document.fonts.check(`400 16px "${family}"`) };
    }
    return out;
  }, FRAME_FAMILIES);
  for (const family of FRAME_FAMILIES) expect(loaded[family], family).toEqual({ faces: 1, check: true });
});
