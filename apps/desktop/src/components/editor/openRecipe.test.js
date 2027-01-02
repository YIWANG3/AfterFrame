import { describe, expect, it } from "vitest";
import fixture from "../../../shared/fixtures/edit-document.json";
import { findNode } from "../../../shared/editDocument.mjs";
import { frameOf } from "./doc/frameCommands";
import { createRecipe, readRecipe } from "../../../shared/editRecipe.mjs";
import enEditor from "../../i18n/locales/en/editor.json";
import enInspector from "../../i18n/locales/en/inspector.json";
import zhEditor from "../../i18n/locales/zh-CN/editor.json";
import zhInspector from "../../i18n/locales/zh-CN/inspector.json";
import { OPENING_TOASTS, UNREAD, editedFromRow, openRecipe, overwriteReasonOf, savedOnOther, toastOf, withCameraMissing } from "./openRecipe";

// ── An answer of api.getEditRecipe's ─────────────────────────────────────────

const INK = { kind: "asset", sha1: "a".repeat(40), ext: "png" };
const FINGERPRINT = { size: 8123456, mtimeMs: 1766361600000, quick: "b".repeat(40) };
const FILE = { format: "jpeg", quality: 95, width: 3000, height: 4500, fingerprint: FINGERPRINT };
const SLICE = { index: 1, count: 3 };

// The example has a LUT, a text behind the subject, a sticker, and a frame.
function recipeOf({ slice = null, change = () => {} } = {}) {
  const doc = structuredClone(fixture.framed);
  doc.sources.s1.fingerprint = FINGERPRINT;
  findNode(doc, "k1").node.source = INK;
  change(doc);
  return createRecipe({ doc, file: { ...FILE, slice }, render: { route: "canvas", app: "0.5.32" } });
}

const OUTPUT = { path: "/Photos/IMG_42_edited.jpg", version: "v1", changed: false };
const SOURCE = { assetId: "a1", assetType: "image", path: "/Photos/IMG_42.JPG", state: "present", version: "v2", changed: false };
const gone = (state) => ({ ...SOURCE, state, version: null, changed: null });
const MADE = { ...SOURCE, assetId: "a7", path: "/Photos/IMG_42_repaint.png" };
const NOT_IN_LIBRARY = { ...gone("notInLibrary"), assetId: null, assetType: null };

// `made`: what became of the pictures made of the original, by their sources.
function answerOf({ recipe = recipeOf(), output = {}, source = {}, made = {}, ...more } = {}) {
  const { doc, readOnly } = readRecipe(recipe); // as the main process does, with no word of this build
  const original = source && { ...SOURCE, ...source };
  return {
    assetId: "out1", recipe, doc, readOnly,
    output: { ...OUTPUT, ...output }, source: original,
    sources: { s1: original ?? NOT_IN_LIBRARY, ...Object.fromEntries(Object.entries(made).map(([sid, of]) => [sid, { ...MADE, ...of }])) },
    missing: [], lut: { id: "k2383", name: "Kodak 2383", state: "same" }, ...more,
  };
}

const editor = (key, values) => ({ key: `overlay.${key}`, ...(values && { values }) });
const AS_FILE = { opens: "file", reason: null, via: null, says: [], inSplit: false, resetsCrop: false };
const AS_ORIGINAL = { ...AS_FILE, opens: "original" };
const EDITS = { word: null, via: null, primary: "original", canEditOriginal: true, relinks: null };
const IF_ASKED = { ...EDITS, primary: "file" };
const cannot = (word, more) => ({ ...EDITS, word, canEditOriginal: false, ...more });

// ── The rows of the plan's 5.2 ───────────────────────────────────────────────

// Each with what it opens as by default, what where the original is asked for (the same where
// it is left out), why it can't be overwritten then, and the Inspector's row.
const ROWS = {
  "all as it was": { answer: {}, opens: AS_ORIGINAL, row: EDITS },
  "the original is in another place, which the library knows": {
    answer: { source: { assetId: "a2", path: "/Volumes/Card/IMG_42.JPG" } }, opens: AS_ORIGINAL, row: EDITS,
  },
  "the original has other content": {
    answer: { source: { changed: true } }, size: { w: 4000, h: 6000 },
    opens: { ...AS_FILE, reason: "sourceChanged", says: [editor("openedFile.sourceChanged")] },
    asked: { ...AS_ORIGINAL, says: [editor("reedit.sourceChanged")] }, refused: "sourceChanged",
    row: { ...IF_ASKED, word: "sourceChanged" },
  },
  "and another shape, by more than 0.5%": {
    answer: { source: { changed: true } }, size: { w: 4000, h: 5000 },
    opens: { ...AS_FILE, reason: "sourceChanged", says: [editor("openedFile.sourceChanged")] },
    asked: { ...AS_ORIGINAL, says: [editor("reedit.sourceChanged"), editor("reedit.cropReset")], resetsCrop: true }, refused: "sourceChanged",
    row: { ...IF_ASKED, word: "sourceChanged" },
  },
  // Turned by its tag alone: another file, and on its side another shape as well.
  "only the original's orientation is another": {
    answer: { source: { changed: true } }, size: { w: 6000, h: 4000 },
    opens: { ...AS_FILE, reason: "sourceChanged", says: [editor("openedFile.sourceChanged")] },
    asked: { ...AS_ORIGINAL, says: [editor("reedit.sourceChanged"), editor("reedit.cropReset")], resetsCrop: true }, refused: "sourceChanged",
    row: { ...IF_ASKED, word: "sourceChanged" },
  },
  "the original is not on the disk": {
    answer: { source: gone("missing") },
    opens: { ...AS_FILE, reason: "missing", says: [editor("openedFile.missing")] }, row: cannot("missing", { primary: "relink", relinks: "a1" }),
  },
  "the original's drive is not connected": {
    answer: { source: gone("offline") },
    opens: { ...AS_FILE, reason: "offline", says: [editor("openedFile.offline")] }, row: cannot("offline"),
  },
  "or does not answer": {
    answer: { source: gone("unknown") },
    opens: { ...AS_FILE, reason: "offline", says: [editor("openedFile.offline")] }, row: cannot("offline"),
  },
  "the original was removed from the library": {
    answer: { source: null },
    opens: { ...AS_FILE, reason: "notInLibrary", says: [editor("openedFile.notInLibrary")] }, row: cannot("notInLibrary"),
  },
  "the file was changed later": {
    answer: { output: { changed: true } },
    opens: { ...AS_FILE, reason: "outputChanged" }, // a photo like any other
    asked: { ...AS_ORIGINAL, says: [editor("reedit.outputChanged")] }, refused: "outputChanged",
    row: { ...IF_ASKED, word: "changed" },
  },
  "a slice": {
    answer: { recipe: recipeOf({ slice: SLICE }) }, opens: { ...AS_ORIGINAL, inSplit: true }, refused: "slice", row: EDITS,
  },
  "a newer version saved it": {
    answer: { recipe: { ...recipeOf(), v: 2 } },
    opens: { ...AS_FILE, reason: "newer", says: [editor("openedFile.newer")] }, row: cannot("unreadable"),
  },
  "this computer lacks what it uses": {
    answer: {}, capabilities: { lut: false },
    opens: { ...AS_FILE, reason: "unsupported", says: [editor("openedFile.unsupported")] }, row: cannot("unreadable"),
  },
  "it cannot be read": {
    answer: { recipe: null, readOnly: { reason: "unreadable", at: "kind", code: "bad-value" } },
    opens: { ...AS_FILE, reason: "unreadable", says: [editor("openedFile.unreadable")] }, row: cannot("unreadable"),
  },
  "pictures are missing": {
    answer: { missing: [{ ref: INK, at: "a" }, { ref: INK, at: "b" }] },
    opens: { ...AS_ORIGINAL, says: [editor("reedit.pictures", { count: 2 })] }, refused: "missing", row: EDITS,
  },
  // What keeps its saves back is in the document, until it is taken off there.
  "the LUT is missing": {
    answer: { lut: { id: "k2383", name: "Kodak 2383", state: "missing" } },
    opens: { ...AS_ORIGINAL, says: [editor("reedit.lutMissing")] }, row: EDITS,
  },
  "the LUT's file was replaced": {
    answer: { lut: { id: "k2383", name: "Kodak 2383", state: "changed" } },
    opens: { ...AS_ORIGINAL, says: [editor("reedit.lutChanged")] }, row: EDITS,
  },
  // Nothing here knows these three: the editor says them once it is open (openRecipe.js).
  "the depth it was drawn with can't be worked out": {
    answer: { recipe: { ...recipeOf(), render: { route: "canvas", app: "0.5.32", maskKeys: { s1: { renditionKey: "r", modelKey: "m" } } } } },
    opens: AS_ORIGINAL, row: EDITS,
  },
  "the camera of its frame is none of this build's": {
    answer: { recipe: recipeOf({ change: (doc) => { findNode(doc, "frame").node.params = { mockup: { id: "camera-of-later" } }; } }) },
    opens: AS_ORIGINAL, row: EDITS,
  },
  "a font is missing": {
    answer: { recipe: recipeOf({ change: (doc) => { findNode(doc, "t1").node.fontFamily = "Not Here"; } }) }, opens: AS_ORIGINAL, row: EDITS,
  },
  "the file itself is not there": {
    answer: { output: { version: null, changed: true } },
    opens: { ...AS_FILE, opens: null, reason: "fileMissing" }, row: { ...EDITS, primary: null, canEditOriginal: false },
  },
};

describe("what a file that was saved with its recipe opens as", () => {
  for (const [name, { answer, capabilities, size, opens, asked = opens, refused = null, row }] of Object.entries(ROWS)) {
    it(name, () => {
      const read = answerOf(answer);
      expect(openRecipe(read, { capabilities, size })).toEqual(opens);
      expect(openRecipe(read, { capabilities, size, from: "original" })).toEqual(asked);
      if (asked.opens === "original") expect(overwriteReasonOf(read, read.doc)).toBe(refused);
      // Asked for by name the file is a photo like any other, and why it was is no news.
      expect(openRecipe(read, { capabilities, size, from: "file" })).toEqual(opens.opens ? AS_FILE : opens);
      expect(editedFromRow(read, { capabilities })).toEqual(row);
    });
  }

  it("is as any photo without a recipe, which has no row", () => {
    expect(openRecipe(null)).toEqual(AS_FILE);
    expect(openRecipe(null, { from: "original" })).toEqual(AS_FILE);
    expect(editedFromRow(null)).toBe(null);
  });

  it("is as one that can't be read where no answer came", () => {
    expect(openRecipe(UNREAD, { from: "original" })).toEqual(ROWS["it cannot be read"].opens);
    expect(editedFromRow(UNREAD)).toEqual(ROWS["it cannot be read"].row);
  });

  it("needs the depth where a text is behind the subject", () => {
    expect(openRecipe(answerOf(), { capabilities: { depth: false } }).reason).toBe("unsupported");
    expect(openRecipe(answerOf(), { capabilities: { people: false } }).reason).toBe(null);
  });
});

describe("where more than one thing is so", () => {
  it("what is wrong with the original is the reason, before the file's own", () => {
    for (const [source, reason, primary] of [[{ changed: true }, "sourceChanged", "file"], [gone("missing"), "missing", "relink"], [null, "notInLibrary", "original"]]) {
      const answer = answerOf({ source, output: { changed: true } });
      expect(openRecipe(answer).reason).toBe(reason);
      expect(editedFromRow(answer)).toMatchObject({ word: reason, primary });
    }
  });

  it("all of it is said of the original, in one order", () => {
    const answer = answerOf({
      recipe: recipeOf({ slice: SLICE }), source: { changed: true }, output: { changed: true },
      missing: [{ ref: INK, at: "a" }], lut: { id: "k2383", name: "Kodak 2383", state: "missing" },
    });
    const opened = openRecipe(answer, { from: "original", size: { w: 1, h: 1 } });
    expect(opened.says.map(({ key }) => key.replace("overlay.reedit.", ""))).toEqual(["sourceChanged", "cropReset", "outputChanged", "pictures", "lutMissing"]);
    expect(opened).toMatchObject({ inSplit: true, resetsCrop: true });
    // The missing pictures last: they are all the user can put right.
    expect(overwriteReasonOf(answer, answer.doc)).toBe("slice");
    const whole = { ...answer, recipe: recipeOf() };
    expect(overwriteReasonOf(whole, answer.doc)).toBe("sourceChanged");
    expect(overwriteReasonOf({ ...whole, sources: { s1: SOURCE } }, answer.doc)).toBe("outputChanged");
  });

  it("the crop goes only with an original that has changed, once its size is known", () => {
    const other = { w: 3, h: 1 };
    expect(openRecipe(answerOf(), { size: other }).resetsCrop).toBe(false); // a RAW's other rendition
    const changed = answerOf({ source: { changed: true } });
    expect(openRecipe(changed, { from: "original" }).resetsCrop).toBe(false);
    expect(openRecipe(changed, { from: "original", size: other }).resetsCrop).toBe(true);
    for (const [h, resets] of [[6029, false], [6032, true]]) {
      expect(openRecipe(changed, { from: "original", size: { w: 4000, h } }).resetsCrop, String(h)).toBe(resets);
    }
  });
});

describe("an edit that was saved on a RAW's render for a LUT", () => {
  const neutral = recipeOf({ change: (doc) => { doc.sources.s1.rendition = "raw-neutral"; } });
  const openOn = (rendition, answer = { recipe: neutral }) => openRecipe(answerOf(answer), { from: "original", size: { w: 16, h: 9 }, rendition });

  it("says where there is only another picture of the RAW, and keeps the crop", () => {
    expect(openOn("raw-hd")).toEqual({ ...AS_ORIGINAL, says: [editor("reedit.rawRender")] });
    // The same file by either word.
    for (const rendition of ["raw-neutral", "raw-render"]) expect(openOn(rendition)).toEqual(AS_ORIGINAL);
    // Before that is known, and for an edit that was on another picture to begin with.
    expect(openOn(null)).toEqual(AS_ORIGINAL);
    expect(openOn("raw-hd", {})).toEqual(AS_ORIGINAL);
  });
  // [what its source has, what there is of the RAW here, this computer's platform], the system
  // that is named.
  it.each([
    [{}, "libraw", "win32", "mac"], // from before there were any on Windows
    [{ renderer: "image-io" }, "libraw", "win32", "mac"],
    [{ renderer: "libraw" }, "apple", "darwin", "windows"],
    [{ renderer: "libraw" }, "libraw", "win32", null],
    [{ renderer: "image-io" }, "apple", "darwin", null],
    [{}, "apple", "darwin", null],
    // A RAW Apple can't read, edited on LibRaw's render on a Mac.
    [{}, "libraw", "darwin", null],
    [{ renderer: "libraw" }, "libraw", "darwin", null],
    // Not that render, or not yet: that is another matter.
    [{}, "embedded", "win32", null],
    [{}, "rendering", "win32", null],
    [{}, null, "win32", null],
    [{ rendition: "raw-hd" }, "libraw", "win32", null],
  ])("of %j, on %s on %s: saved on %s", (source, base, platform, system) => {
    expect(savedOnOther({ rendition: "raw-neutral", ...source }, base, platform)).toBe(system);
  });

  it("says which system it was saved on, where that is the other one, and keeps the crop", () => {
    const opened = openRecipe(answerOf({ recipe: neutral }), { from: "original", size: { w: 16, h: 9 }, rendition: "raw-neutral", savedOn: "mac" });
    expect(opened).toEqual({ ...AS_ORIGINAL, says: [editor("reedit.savedOn", { context: "mac" })] });
  });

  it("has all of it said in the words of the editor", () => {
    for (const { overlay: { reedit } } of [enEditor, zhEditor]) {
      expect(reedit.rawRender).toMatch(/RAW.*JPEG/);
      expect(reedit.savedOn_mac).toMatch(/Mac.*RAW/);
      expect(reedit.savedOn_windows).toMatch(/Windows.*RAW/);
    }
  });
});

// ── A picture made of the original ───────────────────────────────────────────

// The example on a repaint of its photo (s3), or on the edit flattened before that (s2).
function madeUse(inUse) {
  return (doc) => {
    const { node } = findNode(doc, "photo");
    doc.sources.s2 = { ...doc.sources.s1, assetId: "a6", path: "/Photos/IMG_42_edited 1.jpg", s1Aspect: 0.75 };
    doc.sources.s3 = { ...doc.sources.s1, assetId: "a7", path: "/Photos/IMG_42_repaint.png", s1Aspect: 0.8 };
    node.sourceVersions = [["s2", "flatten"], ["s3", "repaint"]].map(([sid, via]) => ({ source: { kind: "source", sid }, via, at: "2026-12-23T00:00:00.000Z", job: null }));
    node.source = { kind: "source", sid: inUse };
  };
}
const onMade = (inUse, answer) => answerOf({ recipe: recipeOf({ change: madeUse(inUse) }), made: { s2: {}, s3: {} }, ...answer });

describe("an edit that is on a picture made of the original", () => {
  it("opens whatever became of the original, as long as the library has it, and of the others", () => {
    for (const answer of [
      {}, { source: { changed: true } }, { source: gone("missing") }, { source: gone("offline") },
      { made: { s2: gone("missing"), s3: {} } }, { made: { s2: NOT_IN_LIBRARY, s3: {} } }, { made: { s2: { changed: true }, s3: {} } },
    ]) {
      const read = onMade("s3", answer);
      expect(openRecipe(read, { size: { w: 1, h: 9 } })).toEqual(AS_ORIGINAL);
      expect(editedFromRow(read)).toEqual(EDITS);
      expect(overwriteReasonOf(read, read.doc)).toBe(null);
    }
    const read = onMade("s3", { source: null });
    expect(openRecipe(read)).toEqual({ ...AS_FILE, reason: "notInLibrary", says: [editor("openedFile.notInLibrary")] });
    expect(editedFromRow(read)).toEqual(cannot("notInLibrary"));
  });

  for (const [sid, via, assetId] of [["s2", "flatten", "a6"], ["s3", "repaint", "a7"]]) {
    const others = { s2: {}, s3: {} };
    const says = (key) => editor(key, { context: via });

    it(`opens as the file where the ${via} can't be had, says which it is, and relinks that one`, () => {
      const states = {
        missing: [gone("missing"), { primary: "relink", relinks: assetId }], offline: [gone("offline")], notInLibrary: [NOT_IN_LIBRARY],
      };
      for (const [reason, [state, row]] of Object.entries(states)) {
        const read = onMade(sid, { made: { ...others, [sid]: { ...state, ...(state.assetId && { assetId }) } } });
        for (const from of [undefined, "original"]) {
          expect(openRecipe(read, { from })).toEqual({ ...AS_FILE, reason, via, says: [says(`openedFile.${reason}`)] });
        }
        expect(editedFromRow(read)).toEqual({ ...cannot(reason, row), via });
      }
    });

    it(`goes by the ${via} for what has changed, and for the shape its crop is of`, () => {
      const read = onMade(sid, { made: { ...others, [sid]: { changed: true } } });
      expect(openRecipe(read)).toEqual({ ...AS_FILE, reason: "sourceChanged", via, says: [says("openedFile.sourceChanged")] });
      expect(editedFromRow(read)).toEqual({ ...IF_ASKED, word: "sourceChanged", via });
      const own = read.recipe.doc.sources[sid].s1Aspect;
      expect(openRecipe(read, { from: "original", size: { w: own * 1000, h: 1000 } })).toEqual({ ...AS_ORIGINAL, says: [says("reedit.sourceChanged")] });
      // As the original is, which is no matter here.
      expect(openRecipe(read, { from: "original", size: { w: 4000, h: 6000 } })).toEqual({
        ...AS_ORIGINAL, says: [says("reedit.sourceChanged"), says("reedit.cropReset")], resetsCrop: true,
      });
    });
  }

  it("is written over by what the document is on by then", () => {
    const read = onMade("s3", { made: { s2: {}, s3: { changed: true } } });
    const on = (sid) => {
      const doc = structuredClone(read.doc);
      findNode(doc, "photo").node.source = { kind: "source", sid };
      return overwriteReasonOf(read, doc);
    };
    // The last is one made since it was opened, which the answer knows nothing of.
    expect(["s3", "s2", "s1", "s4"].map(on)).toEqual(["sourceChanged", null, null, null]);
  });
});

describe("what is said of an opening", () => {
  const say = (key, values) => (values ? `${key} ${values.count}` : key);

  it("is one toast, the first of it its title, and none where nothing is", () => {
    expect(toastOf([], say)).toBe(null);
    expect(toastOf([editor("reedit.lutMissing")], say)).toEqual({ key: OPENING_TOASTS.says, title: "overlay.reedit.lutMissing", ttl: 20_000 });
    expect(toastOf([editor("reedit.sourceChanged"), editor("reedit.cropReset"), editor("reedit.pictures", { count: 2 })], say))
      .toEqual({
        key: OPENING_TOASTS.says, title: "overlay.reedit.sourceChanged", message: "overlay.reedit.cropReset overlay.reedit.pictures 2", ttl: 20_000,
      });
  });
});

describe("what is missing of an edit", () => {
  const INK_GONE = { ref: INK, at: "ink.png" };
  const withCamera = (id) => ({ recipe: recipeOf({ change: (doc) => { frameOf(doc).params = { ...frameOf(doc).params, mockup: { id } }; } }) });

  it("is the frame's camera too, where this build has none by its name", () => {
    const answer = answerOf(withCamera("another-camera"));
    const missing = withCameraMissing(answer, () => false);
    expect(missing).toEqual({ ...answer, missing: [{ ref: { kind: "camera", key: "another-camera" }, at: null }] });
    expect(openRecipe(missing).says).toEqual([editor("reedit.pictures", { count: 1 })]);
    expect(overwriteReasonOf(missing, missing.doc)).toBe("missing");
    expect(withCameraMissing(answer, (id) => id === "another-camera")).toBe(answer);
    const without = answerOf();
    expect(withCameraMissing(without, () => false)).toBe(without);
    // Nothing can be read of a recipe of a newer version, nor is it asked.
    const newer = { ...answer, doc: null, readOnly: { reason: "newer-recipe" } };
    expect(withCameraMissing(newer, () => false)).toBe(newer);
  });

  it("is so for as long as it is in the document", () => {
    const { doc } = answerOf();
    // Overwrite is kept back by it for as long.
    const keptBack = (now, missing) => overwriteReasonOf(answerOf({ missing }), now);
    expect(keptBack(doc, [])).toBe(null);
    expect(keptBack(doc, [INK_GONE])).toBe("missing");
    const deleted = structuredClone(doc);
    const { parent, node } = findNode(deleted, "k1");
    parent.children = parent.children.filter((child) => child !== node);
    expect(keptBack(deleted, [INK_GONE])).toBe(null);
    const camera = answerOf(withCamera("another-camera"));
    const [gone] = withCameraMissing(camera, () => false).missing;
    expect(keptBack(camera.doc, [gone])).toBe("missing");
    expect(keptBack(doc, [gone])).toBe(null);
  });
});

describe("the words", () => {
  const at = (strings, key) => key.split(".").reduce((of, name) => of?.[name], strings);
  const has = (strings, key) => typeof (at(strings, key) ?? at(strings, `${key}_other`)) === "string";

  it("are there in both languages for all that is said", () => {
    const keys = new Set(["overlay.reedit.depth", "overlay.reedit.fonts"]);
    const words = new Set();
    const add = (read, options) => {
      for (const from of [undefined, "original"]) {
        const { opens, says } = openRecipe(read, { ...options, from });
        // Each picture made of the original is named in a string of its own.
        for (const { key, values } of says) keys.add(values?.context ? `${key}_${values.context}` : key);
        const refused = opens === "original" && overwriteReasonOf(read, read.doc);
        if (refused) keys.add(`overlay.overwriteRefused.${refused}`);
      }
      const { word, via } = editedFromRow(read, options);
      if (word) words.add(`editedFrom.${word}${via ? `_${via}` : ""}`);
    };
    for (const { answer, ...options } of Object.values(ROWS)) add(answerOf(answer), options);
    for (const state of [gone("missing"), gone("offline"), NOT_IN_LIBRARY, { changed: true }]) {
      for (const sid of ["s2", "s3"]) add(onMade(sid, { made: { s2: {}, s3: {}, [sid]: state } }), { size: { w: 9, h: 1 } });
    }
    for (const strings of [enEditor, zhEditor]) expect([...keys].filter((key) => !has(strings, key))).toEqual([]);
    for (const strings of [enInspector, zhInspector]) expect([...words].filter((key) => !has(strings, key))).toEqual([]);
    expect(words.size).toBe(6 + 8);
  });
});
