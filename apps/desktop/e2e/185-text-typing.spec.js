// Typing into a text on the stage (docs/edit-document.md, R5: the layers on a canvas).
// What holds whichever draws the words while they are typed, the DOM (today) or the layer
// canvas's draft (R5's C5): what is typed is the edit box's own until it loses the focus,
// so ⌘Z there takes back the typing and no step of the edit, words typed and taken back
// make no step as it loses the focus, words typed make one, and Escape leaves the text as
// it was. From R5's C1, the save's drawing lays a line out as wide as the page does. R5's
// plan numbered this spec 181 (180 to 183 were taken on main since).

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const sharp = require("sharp");
const { launchApp, closeApp, closeEditor, openEditorOn, openTool, expectSoundDocument } = require("./helpers/app");
const { registerPhoto } = require("./helpers/slices");
const { previewRaw } = require("./helpers/parity");

sharp.cache(false);

let ctx;
let tmp;
let photo;
const backdoor = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => backdoor("getState");
const editBox = () => ctx.window.locator("[data-editor-layer-wrapper] [contenteditable]");
const note = (type, value) => {
  const description = typeof value === "string" ? value : JSON.stringify(value);
  test.info().annotations.push({ type, description });
  console.log(`[185] ${type}: ${description}`);
};
const round = (v, d = 3) => Math.round(v * 10 ** d) / 10 ** d;
const GREY = 90;

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-text-typing-"));
  ctx = await launchApp({ testName: "text-typing" });
  photo = path.join(tmp, "grey.png");
  await sharp({ create: { width: 1600, height: 1000, channels: 3, background: { r: GREY, g: GREY, b: GREY } } }).png().toFile(photo);
  await registerPhoto(ctx.window, photo);
});

test.afterAll(async () => {
  await closeApp(ctx?.app, ctx?.userDataDir);
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test.afterEach(async () => {
  if (await backdoor("getEditorOpen")) {
    await expectSoundDocument(ctx.window);
    await closeEditor(ctx.window);
  }
});

// The photo open in the text tool with one text on it, its words `words`, not selected:
// the edit's step count as it is then.
async function withText(words) {
  await openEditorOn(ctx.window, photo);
  await openTool(ctx.window, "text");
  await backdoor("setTestLayers", [{
    id: "words", type: "text", text: words, fontFamily: "Inter", fontSize: 120, fontWeight: 400, bold: false, italic: false,
    underline: false, strikethrough: false, tracking: 0, lineHeight: 1.2, textCase: "none", align: "center",
    fillMode: "solid", fillColor: "#ffffff", fillOpacity: 100, opacity: 100, rotation: 0, zPosition: 1, x: 0.5, y: 0.5,
    strokeEnabled: false, strokeColor: "#000000", strokeWidth: 0, bgMode: "none", shadow: false, glow: false,
  }]);
  await backdoor("selectLayers", []);
  await expect(ctx.window.locator('[data-editor-layer-wrapper="words"]')).toBeAttached();
  await backdoor("waitForRender");
  return steps();
}
const steps = async () => {
  const { historyIndex, historyLength } = await state();
  return { historyIndex, historyLength };
};
const wordsOf = async () => (await state()).layers.find(({ id }) => id === "words").text;

// Double-clicked to type into: its words are all selected (TextEditor), the caret then
// put after them.
async function startTyping() {
  await ctx.window.locator('[data-editor-layer-wrapper="words"] > div').first().dblclick();
  await expect(editBox()).toBeFocused();
  await ctx.window.keyboard.press("End");
}

test("1: ⌘Z while typing takes back the typing, not a step; taken back, losing the focus is no step, and typed, one", async () => {
  const before = await withText("Hello");
  await startTyping();
  await ctx.window.keyboard.type(" world");
  await expect(editBox()).toHaveText("Hello world");
  // Typed and not yet in the edit.
  expect(await wordsOf()).toBe("Hello");
  expect(await steps()).toEqual(before);

  await ctx.window.keyboard.press("ControlOrMeta+z");
  await expect(editBox()).toHaveText("Hello");
  await expect(editBox()).toBeFocused();
  expect(await wordsOf(), "the edit's words").toBe("Hello");
  expect(await steps(), "no step of the edit taken back").toEqual(before);

  // Done with the words as they were: no step.
  await ctx.window.keyboard.press("ControlOrMeta+Enter");
  await expect(editBox()).toHaveCount(0);
  await backdoor("waitForRender");
  expect(await wordsOf()).toBe("Hello");
  expect(await steps(), "losing the focus with the words as they were").toEqual(before);

  // Typed and done: one step, which ⌘Z takes back whole.
  await startTyping();
  await ctx.window.keyboard.type("!!");
  await ctx.window.keyboard.press("ControlOrMeta+Enter");
  await expect(editBox()).toHaveCount(0);
  await expect.poll(wordsOf).toBe("Hello!!");
  const typed = await steps();
  expect(typed.historyIndex, "one step").toBe(before.historyIndex + 1);
  await ctx.window.keyboard.press("ControlOrMeta+z");
  await expect.poll(wordsOf).toBe("Hello");
  expect((await steps()).historyIndex).toBe(before.historyIndex);
});

test("2: Escape while typing leaves the text as it was, and no step", async () => {
  const before = await withText("Keep me");
  const doc = await backdoor("getDocument");
  await startTyping();
  await ctx.window.keyboard.type(" not");
  await ctx.window.keyboard.press("Enter");
  await ctx.window.keyboard.type("this");
  await expect(editBox()).toContainText("not");
  await ctx.window.keyboard.press("Escape");
  await expect(editBox()).toHaveCount(0);
  await backdoor("waitForRender");
  expect(await wordsOf()).toBe("Keep me");
  expect(await steps()).toEqual(before);
  expect(await backdoor("getDocument"), "the document as it was").toEqual(doc);
  // The editor is still open, on the text tool.
  expect(await backdoor("getEditorOpen")).toBe(true);
  await expect(ctx.window.locator('[data-editor-layer-wrapper="words"]')).toContainText("Keep me");
});

// ── 3: the words as wide in the file's drawing as on the page ─────────────────

const text = (id, rest) => ({
  id, type: "text", text: "Words", fontFamily: "Inter", fontSize: 120, fontWeight: 400, bold: false, italic: false,
  underline: false, strikethrough: false, tracking: 0, lineHeight: 1.2, textCase: "none", align: "center",
  fillMode: "solid", fillColor: "#ffffff", fillOpacity: 100, opacity: 100, rotation: 0, zPosition: 1, x: 0.5, y: 0.5,
  strokeEnabled: false, strokeColor: "#000000", strokeWidth: 0, bgMode: "none", bgColor: "#ff00ff", bgOpacity: 100,
  bgPadTop: 0, bgPadRight: 0, bgPadBottom: 0, bgPadLeft: 0, bgRadius: 0, shadow: false, glow: false, ...rest,
});
async function putLayers(layers) {
  await backdoor("setTestLayers", layers);
  await backdoor("selectLayers", []);
  for (const { id } of layers) await expect(ctx.window.locator(`[data-editor-layer-wrapper="${id}"]`)).toBeAttached();
  await ctx.window.mouse.move(2, 2);
  await ctx.window.evaluate(() => document.fonts.ready.then(() => undefined));
  await backdoor("waitForRender");
}
const hitBox = (id) => ctx.window.locator(`[data-editor-layer-wrapper="${id}"] > div`).first().boundingBox();

// The width the save's drawing (DL) measures a line at is its solid background's (no pads):
// read off renderPreviewAt with the layers, to a hundredth of a px (each column's share of
// the background), in css px of the stage; the page's is the hit box's. The words are
// drawn clear (fillOpacity 0): Caveat's ink reaches past the line's advance (its last
// stroke, 184's SCRIPT_HANG), up to 4 file px of "The quick brown fox" at the row read,
// which is not the width the line is laid out at (R5's C1, c1-notes). Before C1 the drawing
// laid Playfair Display and Caveat out up to 2 % narrower or wider than the page (its
// textRendering "auto"; C0's W1); from C1 it is "geometricPrecision", as the page's.
// What is read is the width measured on the canvas the file is drawn on (the target's
// measureText). The glyphs are drawn on an offscreen, whose own textRendering this case
// does not see: drawLayers.test.js holds it (in force when each line is drawn there).
const WIDTHS = [
  ["Playfair Display", "Hamburgefonstiv"], ["Playfair Display", "The quick brown fox"],
  ["Caveat", "Hamburgefonstiv"], ["Caveat", "The quick brown fox"],
  ["Outfit", "Hamburgefonstiv"], ["Outfit", "Canon EOS R5 · 1/250 s"],
];

test("3: Playfair, Caveat and Outfit: the drawing's width of a line is the page's within 0.1 css px", async () => {
  await openEditorOn(ctx.window, photo);
  await openTool(ctx.window, "text");
  const problems = [];
  for (const [family, words] of WIDTHS) {
    await putLayers([text("w", { text: words, fontFamily: family, fillColor: "#ff00ff", fillOpacity: 0, bgMode: "solid" })]);
    const page = (await hitBox("w")).width;
    const scale = 1;
    const raw = await previewRaw(ctx.window, scale, { layers: true });
    const y = Math.round(raw.height / 2);
    let covered = 0;
    for (let x = 0; x < raw.width; x++) {
      const g = raw.data[(y * raw.width + x) * 4 + 1];
      covered += Math.max(0, Math.min(1, (GREY - g) / GREY));
    }
    const css = covered * ((await state()).outputContentRect.width / raw.width);
    note(`3 ${family} "${words}": the drawing's width, the page's (css px)`, { drawing: round(css), page: round(page), apart: round(css - page) });
    if (Math.abs(css - page) > 0.1) problems.push(`${family} "${words}": ${round(css - page)} css px`);
  }
  expect(problems).toEqual([]);
});
