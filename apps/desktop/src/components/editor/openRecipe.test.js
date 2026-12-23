import { describe, expect, it } from "vitest";
import fixture from "../../../shared/fixtures/edit-document.json";
import { findNode } from "../../../shared/editDocument.mjs";
import { frameOf } from "./doc/frameCommands";
import { createRecipe, readRecipe } from "../../../shared/editRecipe.mjs";
import enEditor from "../../i18n/locales/en/editor.json";
import enInspector from "../../i18n/locales/en/inspector.json";
import zhEditor from "../../i18n/locales/zh-CN/editor.json";
import zhInspector from "../../i18n/locales/zh-CN/inspector.json";
import { OPENING_TOASTS, UNREAD, editedFromRow, isLacking, openRecipe, toastOf, withCameraMissing } from "./openRecipe";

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

function answerOf({ recipe = recipeOf(), output = {}, source = {}, ...more } = {}) {
  const { doc, readOnly } = readRecipe(recipe); // as the main process does, with no word of this build
  return {
    assetId: "out1", recipe, doc, readOnly,
    output: { ...OUTPUT, ...output }, source: source && { ...SOURCE, ...source },
    missing: [], lut: { id: "k2383", name: "Kodak 2383", state: "same" }, ...more,
  };
}

const editor = (key, values) => ({ key: `overlay.${key}`, ...(values && { values }) });
const AS_FILE = { opens: "file", reason: null, says: [], overwriteReason: null, inSplit: false, resetsCrop: false };
const AS_ORIGINAL = { ...AS_FILE, opens: "original" };
const EDITS = { word: null, primary: "original", canEditOriginal: true };
const cannot = (word, primary = "original") => ({ word, primary, canEditOriginal: false });

// ── The rows of the plan's 5.2 ───────────────────────────────────────────────

// Each with what it opens as by default, what where the original is asked for (the same where
// it is left out), and the Inspector's row.
const ROWS = {
  "all as it was": { answer: {}, opens: AS_ORIGINAL, row: EDITS },
  "the original is in another place, which the library knows": {
    answer: { source: { assetId: "a2", path: "/Volumes/Card/IMG_42.JPG" } }, opens: AS_ORIGINAL, row: EDITS,
  },
  "the original has other content": {
    answer: { source: { changed: true } }, size: { w: 4000, h: 6000 },
    opens: { ...AS_FILE, reason: "sourceChanged", says: [editor("openedFile.sourceChanged")] },
    asked: { ...AS_ORIGINAL, says: [editor("reedit.sourceChanged")], overwriteReason: "sourceChanged" },
    row: { word: "sourceChanged", primary: "file", canEditOriginal: true },
  },
  "and another shape, by more than 0.5%": {
    answer: { source: { changed: true } }, size: { w: 4000, h: 5000 },
    opens: { ...AS_FILE, reason: "sourceChanged", says: [editor("openedFile.sourceChanged")] },
    asked: { ...AS_ORIGINAL, says: [editor("reedit.sourceChanged"), editor("reedit.cropReset")], overwriteReason: "sourceChanged", resetsCrop: true },
    row: { word: "sourceChanged", primary: "file", canEditOriginal: true },
  },
  // Turned by its tag alone: another file, and on its side another shape as well.
  "only the original's orientation is another": {
    answer: { source: { changed: true } }, size: { w: 6000, h: 4000 },
    opens: { ...AS_FILE, reason: "sourceChanged", says: [editor("openedFile.sourceChanged")] },
    asked: { ...AS_ORIGINAL, says: [editor("reedit.sourceChanged"), editor("reedit.cropReset")], overwriteReason: "sourceChanged", resetsCrop: true },
    row: { word: "sourceChanged", primary: "file", canEditOriginal: true },
  },
  "the original is not on the disk": {
    answer: { source: gone("missing") },
    opens: { ...AS_FILE, reason: "missing", says: [editor("openedFile.missing")] }, row: cannot("missing", "relink"),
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
    asked: { ...AS_ORIGINAL, says: [editor("reedit.outputChanged")], overwriteReason: "outputChanged" },
    row: { word: "changed", primary: "file", canEditOriginal: true },
  },
  "a slice": {
    answer: { recipe: recipeOf({ slice: SLICE }) }, opens: { ...AS_ORIGINAL, overwriteReason: "slice", inSplit: true }, row: EDITS,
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
    opens: { ...AS_ORIGINAL, says: [editor("reedit.pictures", { count: 2 })], overwriteReason: "missing" }, row: EDITS,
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
    opens: { ...AS_FILE, opens: null, reason: "fileMissing" }, row: { word: null, primary: null, canEditOriginal: false },
  },
};

describe("what a file that was saved with its recipe opens as", () => {
  for (const [name, { answer, capabilities, size, opens, asked = opens, row }] of Object.entries(ROWS)) {
    it(name, () => {
      const read = answerOf(answer);
      expect(openRecipe(read, { capabilities, size })).toEqual(opens);
      expect(openRecipe(read, { capabilities, size, from: "original" })).toEqual(asked);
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
    expect(opened).toMatchObject({ overwriteReason: "slice", inSplit: true, resetsCrop: true });
    // The missing pictures last: they are all the user can put right.
    expect(openRecipe({ ...answer, recipe: recipeOf() }, { from: "original" }).overwriteReason).toBe("sourceChanged");
    expect(openRecipe({ ...answer, recipe: recipeOf(), source: SOURCE }, { from: "original" }).overwriteReason).toBe("outputChanged");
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
    expect(openRecipe(missing)).toMatchObject({ overwriteReason: "missing", says: [editor("reedit.pictures", { count: 1 })] });
    expect(withCameraMissing(answer, (id) => id === "another-camera")).toBe(answer);
    const without = answerOf();
    expect(withCameraMissing(without, () => false)).toBe(without);
    // Nothing can be read of a recipe of a newer version, nor is it asked.
    const newer = { ...answer, doc: null, readOnly: { reason: "newer-recipe" } };
    expect(withCameraMissing(newer, () => false)).toBe(newer);
  });

  it("is so for as long as it is in the document", () => {
    const { doc } = answerOf();
    expect(isLacking(doc, [])).toBe(false);
    expect(isLacking(doc, [INK_GONE])).toBe(true);
    const deleted = structuredClone(doc);
    const { parent, node } = findNode(deleted, "k1");
    parent.children = parent.children.filter((child) => child !== node);
    expect(isLacking(deleted, [INK_GONE])).toBe(false);
    const camera = answerOf(withCamera("another-camera"));
    const [gone] = withCameraMissing(camera, () => false).missing;
    expect(isLacking(camera.doc, [gone])).toBe(true);
    expect(isLacking(doc, [gone])).toBe(false);
  });
});

describe("the words", () => {
  const at = (strings, key) => key.split(".").reduce((of, name) => of?.[name], strings);
  const has = (strings, key) => typeof (at(strings, key) ?? at(strings, `${key}_other`)) === "string";

  it("are there in both languages for all that is said", () => {
    const keys = new Set(["overlay.reedit.depth", "overlay.reedit.fonts"]);
    const words = new Set();
    for (const { answer, capabilities, size } of Object.values(ROWS)) {
      const read = answerOf(answer);
      for (const from of [undefined, "original"]) {
        const { says, overwriteReason } = openRecipe(read, { capabilities, size, from });
        for (const { key } of says) keys.add(key);
        if (overwriteReason) keys.add(`overlay.overwriteRefused.${overwriteReason}`);
      }
      const { word } = editedFromRow(read, { capabilities });
      if (word) words.add(`editedFrom.${word}`);
    }
    for (const strings of [enEditor, zhEditor]) expect([...keys].filter((key) => !has(strings, key))).toEqual([]);
    for (const strings of [enInspector, zhInspector]) expect([...words].filter((key) => !has(strings, key))).toEqual([]);
    expect(words.size).toBe(6);
  });
});
