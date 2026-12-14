// Typing into a text on the stage (docs/edit-document.md, R5: the layers on a canvas).
// What holds whichever draws the words while they are typed, the DOM (today) or the layer
// canvas's draft (R5's C5): what is typed is the edit box's own until it loses the focus,
// so ⌘Z there takes back the typing and no step of the edit, words typed and taken back
// make no step as it loses the focus, words typed make one, and Escape leaves the text as
// it was. R5's plan numbered this spec 181 (180 to 183 were taken on main since).

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const sharp = require("sharp");
const { launchApp, closeApp, closeEditor, openEditorOn, openTool, expectSoundDocument } = require("./helpers/app");
const { registerPhoto } = require("./helpers/slices");

sharp.cache(false);

let ctx;
let tmp;
let photo;
const backdoor = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const state = () => backdoor("getState");
const editBox = () => ctx.window.locator("[data-editor-layer-wrapper] [contenteditable]");

test.beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-text-typing-"));
  ctx = await launchApp({ testName: "text-typing" });
  photo = path.join(tmp, "grey.png");
  await sharp({ create: { width: 1600, height: 1000, channels: 3, background: { r: 90, g: 90, b: 90 } } }).png().toFile(photo);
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
