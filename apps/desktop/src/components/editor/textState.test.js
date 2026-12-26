import { describe, expect, it, vi } from "vitest";

import {
  applyTextCase, createDefaultLayer, createOverlayLayer, createStickerLayer, fontWeightOf, hasFill, newGroupId, newPictureId, newTextId, newWashId, PICTURE_LOOK,
  PRESETS, pickTextStyle, skipIdsOf, TEXT_LOOK, TEXT_STYLE_KEYS, toggledFill, toggledStroke, WASH_LOOK, withDrawnFill, withStoredFill,
} from "./textState";

// A preset put on, as the panel does.
const withPreset = (layer, { name, style }) => ({ ...layer, ...style, preset: name });

describe("a text layer's remembered style", () => {
  it("keeps the look and leaves out the content, position and depth", () => {
    const layer = withPreset(createDefaultLayer({ text: "Hello", x: 0.2, y: 0.8, rotation: 12, zPosition: 0.4 }), PRESETS[0]);
    const style = pickTextStyle(layer);
    expect(style.fontWeight).toBe(PRESETS[0].style.fontWeight);
    expect(style.textCase).toBe("upper");
    for (const key of ["id", "type", "text", "x", "y", "rotation", "zPosition", "preset"]) {
      expect(style).not.toHaveProperty(key);
    }
  });

  it("covers every style field a new layer has", () => {
    const fresh = createDefaultLayer();
    const style = pickTextStyle(fresh);
    for (const key of Object.keys(style)) expect(TEXT_STYLE_KEYS).toContain(key);
    // A new layer built from it looks like the one it came from.
    const copy = createDefaultLayer(style);
    for (const key of Object.keys(style)) expect(copy[key]).toEqual(fresh[key]);
  });

  it("drops values that could not have come from the editor", () => {
    expect(pickTextStyle({
      fontFamily: { evil: true },
      fontSize: -4,
      fillColor: "x".repeat(500),
      strokeWidth: Number.POSITIVE_INFINITY,
      italic: true,
    })).toEqual({ italic: true });
    expect(pickTextStyle(null)).toEqual({});
    expect(pickTextStyle("Inter")).toEqual({});
  });

  it("drops a colour the picker broke, and no family with the same letters", () => {
    expect(pickTextStyle({ fillColor: "#nannannan", strokeColor: "#NaNNaNNaN", bgColor: "#fafafa", fontFamily: "Nanum Gothic" }))
      .toEqual({ bgColor: "#fafafa", fontFamily: "Nanum Gothic" });
  });
});

describe("a text's fill", () => {
  const ghost = PRESETS.find(({ name }) => name === "Ghost");
  const red = createDefaultLayer({ fillColor: "#ff0000", fillOpacity: 40 });
  const toggled = (layer) => ({ ...layer, ...toggledFill(layer) });

  it("is on, but for one turned off and one of no colour", () => {
    expect([red, { ...red, fillEnabled: undefined }, { ...red, fillColor: "transparent", fillMode: "gradient" }].map(hasFill)).toEqual([true, true, true]);
    expect([{ ...red, fillEnabled: false }, { ...red, fillEnabled: false, fillMode: "gradient" }, { ...red, fillColor: "transparent" }].map(hasFill))
      .toEqual([false, false, false]);
  });

  it("is drawn clear where it is off, a gradient too, and as it is where it is on", () => {
    expect(withDrawnFill(red)).toBe(red);
    for (const fillMode of ["solid", "gradient"]) {
      expect(withDrawnFill({ ...red, fillMode, fillEnabled: false })).toMatchObject({ fillMode: "solid", fillColor: "transparent" });
    }
  });

  it("goes off and on again with what it had", () => {
    for (const layer of [red, { ...red, fillMode: "gradient" }]) {
      expect(toggled(layer)).toEqual({ ...layer, fillEnabled: false });
      expect(toggled(toggled(layer))).toEqual(layer);
    }
  });

  it("goes on white where it was the colour \"transparent\"", () => {
    const old = createDefaultLayer({ fillColor: "transparent", fillEnabled: undefined });
    expect(toggledFill(old)).toEqual({ fillEnabled: true, fillColor: "#ffffff" });
  });

  it("of a look stored before there was a switch is off where its colour was \"transparent\", and white; under a gradient it is on, and white once made solid", () => {
    expect(withStoredFill({ fillColor: "transparent", strokeEnabled: true })).toEqual({ fillEnabled: false, fillColor: "#ffffff", strokeEnabled: true });
    const gradient = withStoredFill({ fillMode: "gradient", fillColor: "transparent" });
    expect(gradient).toEqual({ fillMode: "gradient", fillColor: "#ffffff" });
    expect(hasFill({ ...gradient, fillMode: "solid" })).toBe(true);
    const look = { fillColor: "#ff0000", fillEnabled: false };
    expect(withStoredFill(look)).toBe(look);
  });

  it("is off in Ghost, and on in every other preset put on over it", () => {
    const hollow = withPreset(red, ghost);
    expect([hasFill(hollow), hollow.fillColor, hollow.strokeEnabled]).toEqual([false, "#ffffff", true]);
    for (const preset of PRESETS) {
      if (preset !== ghost) expect(hasFill(withPreset(hollow, preset)), preset.name).toBe(true);
    }
  });
});

describe("a text's stroke turned on", () => {
  it("can be seen: 2 px where it had none, else what it had", () => {
    expect(toggledStroke(createDefaultLayer())).toEqual({ strokeEnabled: true, strokeWidth: 2 });
    expect(toggledStroke({ strokeEnabled: false, strokeWidth: 7 })).toEqual({ strokeEnabled: true });
    expect(toggledStroke({ strokeEnabled: true, strokeWidth: 7 })).toEqual({ strokeEnabled: false });
  });
});

describe("an overlay layer", () => {
  // Whose it is, the photo's or the frame's, is where its node is in the document.
  it("has only its own fields, and nothing of whose it is", () => {
    const scrim = { edge: "top", from: "rgba(0,0,0,0)", to: "rgba(0,0,0,0.45)", height: 0.3 };
    const layer = createOverlayLayer({ ...scrim, sourceLabel: "Overlay", fromPreset: true, presetId: "overlay-top", presetKey: "scrim" });
    expect(layer).toMatchObject({ type: "overlay", edge: "top", coverage: 0.3 });
    expect(layer).toEqual({ ...createOverlayLayer({ ...scrim, sourceLabel: "Overlay" }), id: layer.id });
    const own = createOverlayLayer({ sourceLabel: "Overlay", x: 0.5, tokenSource: {} });
    for (const key of ["fromPreset", "presetId", "presetKey", "x", "tokenSource"]) {
      expect(layer).not.toHaveProperty(key);
      expect(own).not.toHaveProperty(key);
    }
  });
});

describe("the look of a new one", () => {
  // One table for each kind, for the layers and the document's nodes.
  it("is the layers' too: what a node says of a text, a picture and a wash that was not touched", () => {
    expect(createDefaultLayer()).toMatchObject(TEXT_LOOK);
    expect(createStickerLayer({})).toMatchObject(PICTURE_LOOK);
    expect(createOverlayLayer()).toMatchObject(WASH_LOOK);
    expect(TEXT_LOOK).toMatchObject({ fontFamily: "Plus Jakarta Sans", fontSize: 120, fillColor: "#ffffff", fillEnabled: true, strokeEnabled: false, rotation: 0, preset: null });
    expect(PICTURE_LOOK).toMatchObject({ scale: 0.4, rotation: 0, opacity: 100, shadow: false, outlineWidth: 0, glow: false });
    expect(WASH_LOOK).toEqual({ mode: "gradient", color: "#000000", opacity: expect.any(Number), gradient: expect.any(Object), edge: "bottom", coverage: expect.any(Number) });
  });

  it("is nothing a new one could change for the next", () => {
    for (const look of [TEXT_LOOK, PICTURE_LOOK, WASH_LOOK]) expect(Object.isFrozen(look)).toBe(true);
  });
});

// R5's C4b (audit R5D-15): one rule for the weight a text is drawn in.
describe("a new layer's id", () => {
  it("is one for each, whatever it is of, and none that a document that was opened has", () => {
    const n = Number(newTextId().replace("text-", ""));
    expect([newPictureId(), newWashId(), newGroupId(), newTextId()]).toEqual([`sticker-${n + 1}`, `overlay-${n + 2}`, `group-${n + 3}`, `text-${n + 4}`]);
    skipIdsOf({ artboards: [{ children: [{ id: `sticker-${n + 9}` }] }] });
    expect([newTextId(), createDefaultLayer().id, newPictureId()]).toEqual([`text-${n + 10}`, `text-${n + 11}`, `sticker-${n + 12}`]);
  });

  it("is none that a document that was opened has, wherever it has it", () => {
    const n = Number(createDefaultLayer().id.replace("text-", ""));
    const photo = { id: "photo", children: [{ id: `text-${n + 1}` }, { id: "legacy-900" }, { id: `my-text-${n + 90}` }] };
    // More digits than a number has: an agent's.
    const doc = { artboards: [{ children: [photo, { id: `sticker-${n + 5}` }, { id: "overlay-99999999999999999999" }] }] };
    skipIdsOf(doc);
    expect([createDefaultLayer(), createStickerLayer({}), createOverlayLayer()].map(({ id }) => id)).toEqual([`text-${n + 6}`, `sticker-${n + 7}`, `overlay-${n + 8}`]);
    skipIdsOf(doc);
    expect(createDefaultLayer().id).toBe(`text-${n + 9}`);
  });

  it("is none that a group has, or what is in one, and a new group's none of a layer's", () => {
    const n = Number(newGroupId().replace("group-", ""));
    const photo = { id: "photo", type: "image", children: [{ id: `group-${n + 3}`, type: "group", children: [{ id: `text-${n + 7}`, type: "text" }] }] };
    skipIdsOf({ artboards: [{ children: [photo] }] });
    expect([newGroupId(), createDefaultLayer().id]).toEqual([`group-${n + 8}`, `text-${n + 9}`]);
    skipIdsOf({ artboards: [{ children: [photo, { id: `group-${n + 20}`, type: "group", children: [] }] }] });
    expect(newGroupId()).toBe(`group-${n + 21}`);
  });
});

describe("fontWeightOf", () => {
  it("is the text's own weight, or bold's 700 and else 400 where it says none", () => {
    expect([{ fontWeight: 300, bold: true }, { bold: true }, { bold: false }, {}].map(fontWeightOf)).toEqual([300, 700, 400, 400]);
  });
});

// The string the canvas draws is the one the editor shows with CSS's text-transform (R5's
// C5, its probe T1): each line here is what Electron 43's `capitalize`, `uppercase` and
// `lowercase` made of the string (innerText of a span with it, document lang "en"), a word
// or a letter of each (the single letters from its scan of the BMP, T1b). Where
// words split is the engine's ICU's: "a.b" is two words to Chromium's (CSS's and its
// Intl.Segmenter's alike, "A.B") and one to Node's, and "😀ok" one to Chromium's and two to
// Node's: no such string is here (185's 8th case has them, in the app).
describe("applyTextCase", () => {
  it("puts in title case the first letter of each word as CSS's capitalize splits them", () => {
    for (const [given, css] of [
      ["hello world", "Hello World"], ["well-known co-op", "Well-Known Co-Op"], ["(hello) [world]", "(Hello) [World]"],
      ["c,d", "C,D"], ["e-mail #tag @user", "E-Mail #Tag @User"], ["x_y foo/bar", "X_y Foo/Bar"],
      ["\"quoted\" ¿qué? ¡sí!", "\"Quoted\" ¿Qué? ¡Sí!"], ["don't o'neil", "Don't O'neil"], ["123abc 4you", "123abc 4you"],
      ["hello\nworld", "Hello\nWorld"], ["hello\u00a0world", "Hello\u00a0World"], ["日本語 text", "日本語 Text"], ["MIXED Case", "MIXED Case"],
      ["Canon EOS R5 · 1/250 s", "Canon EOS R5 · 1/250 S"], ["iPhone mcDonald", "IPhone McDonald"], ["1st 2nd", "1st 2nd"],
      ["élan über", "Élan Über"], ["αβγ ΆΈ", "Αβγ ΆΈ"], ["ΟΔΟΣ οδος", "ΟΔΟΣ Οδος"], ["İstanbul", "İstanbul"], ["𝒶bc", "𝒶bc"],
    ]) expect(applyTextCase(given, "title"), given).toBe(css);
  });

  it("in title case, not upper: a digraph's title form, Georgian as it is, a Greek iota below as one beside", () => {
    expect(applyTextCase("ǆemal ǅ Ǆ", "title")).toBe("ǅemal ǅ ǅ");
    expect(applyTextCase("აბ", "title")).toBe("აბ");
    expect(applyTextCase("ᾳ ᾀ ᾷ", "title")).toBe("ᾼ ᾈ ᾷ");
  });

  it("leaves a first letter whose upper case is two letters as it is in title case (ß, ﬁ, ŉ)", () => {
    expect(applyTextCase("ßa ﬁsh ŉ ǰa ﬃ", "title")).toBe("ßa ﬁsh ŉ ǰa ﬃ");
  });

  it("is toUpperCase and toLowerCase in upper and lower case, and the text as it is otherwise", () => {
    expect(applyTextCase("straße ﬁsh", "upper")).toBe("STRASSE FISH");
    expect(applyTextCase("ΟΔΟΣ İstanbul", "lower")).toBe("ΟΔΟΣ İstanbul".toLowerCase());
    expect(applyTextCase("Keep me", "none")).toBe("Keep me");
    expect(applyTextCase(undefined, "title")).toBe("");
  });
});

describe("measureTextWidthDOM", () => {
  // A page of one <body>, as the DOM has it: an element's textContent takes its children out
  // of the page and puts a new text node in.
  function fakePage() {
    const removed = [];
    const textNode = (data) => ({ nodeType: 3, data });
    const element = () => {
      const el = {
        nodeType: 1, childNodes: [], style: {}, attributes: {},
        setAttribute(name, value) { el.attributes[name] = value; },
        appendChild(child) { el.childNodes.push(child); return child; },
        get textContent() { return el.childNodes.map((child) => child.data).join(""); },
        set textContent(value) { removed.push(...el.childNodes); el.childNodes = value ? [textNode(value)] : []; },
        // Half the font's size a letter.
        getBoundingClientRect: () => ({ width: (el.textContent.length * Number(/(\d+)px/.exec(el.style.font)[1])) / 2 }),
      };
      return el;
    };
    const body = element();
    return { removed, body, document: { body, createElement: element, createTextNode: textNode } };
  }

  // The browser ends the typing its ⌘Z takes back whole when a node is taken out of the
  // page, and the words are measured while a text is typed in (e2e 185's 13).
  it("puts the words in its one text node: no node is taken out of the page", async () => {
    const page = fakePage();
    vi.stubGlobal("document", page.document);
    vi.resetModules();
    try {
      const { measureTextWidthDOM } = await import("./textState");
      expect(measureTextWidthDOM("Hello", { fontPx: 10 })).toBe(25);
      expect(measureTextWidthDOM("Hello w", { fontPx: 10 })).toBe(35);
      expect(measureTextWidthDOM("", { fontPx: 10 })).toBe(5);
      expect(page.body.childNodes).toHaveLength(1);
      const [measurer] = page.body.childNodes;
      expect(measurer.attributes["aria-hidden"]).toBe("true");
      expect(measurer.childNodes).toEqual([{ nodeType: 3, data: " " }]);
      expect(page.removed).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });
});
