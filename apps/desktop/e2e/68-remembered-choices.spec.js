// Remembered choices (docs/settings-scope.md, src/utils/prefs.js): a panel
// opens on what it was last set to, after a restart too. The first run sets
// the text look, the collage canvas, the split ratio, the gallery's layout
// and a Settings tab; the second run, on the same userData, finds them.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, collectCoverage, openEditorOn, closeEditor: closeEditorOverlay, galleryCards, openTool, insertText } = require("./helpers/app");
const { ensureFixture } = require("./fixtures/make-fixture");

test.describe.configure({ mode: "serial" });

let ctx;
let fixturePath;
let firstByName;
const cards = () => galleryCards(ctx.window);
const editorState = () => ctx.window.evaluate(() => window.__afterframeTest.getState());
const splitAspect = async () => (await ctx.window.evaluate(() => window.__afterframeTest.getSplitState()))?.aspectKey;
const canvasSlider = (label) => ctx.window.getByText(label, { exact: true }).locator("xpath=../..").locator("input[type=range]");
const settingsTabs = () => ctx.window.getByRole("navigation", { name: "Settings" });

const openEditor = (key) => openEditorOn(ctx.window, fixturePath, key);

// Back to the gallery, whose layout controls the tests below use.
async function closeEditor() {
  await closeEditorOverlay(ctx.window);
  await expect(cards().first()).toBeVisible();
}

// Adds a text layer with the insert bar's Text and returns it as stored.
async function addTextWithButton() {
  const before = (await editorState()).leaves.length;
  await insertText(ctx.window);
  await expect.poll(async () => (await editorState()).leaves.length).toBe(before + 1);
  return (await editorState()).leaves.at(-1);
}

async function openCollage() {
  await cards().nth(0).click();
  await cards().nth(1).click({ modifiers: ["Shift"] });
  await cards().nth(0).click({ button: "right" });
  await ctx.window.getByText(/^Collage$/).click();
  await expect(ctx.window.getByTestId("collage-canvas")).toBeVisible({ timeout: 10_000 });
}

async function closeCollage() {
  await ctx.window.getByTitle("Close (Esc)", { exact: true }).click();
  await expect(ctx.window.getByTestId("collage-canvas")).toHaveCount(0);
}

// The toolbar hides its thumbnail slider and Layout menu when the gallery
// pane is narrow (index.css, container queries). CI's display is 1024 px
// wide, so the window opens at 1024 there: widen it before using them.
async function makeRoomForGalleryControls() {
  await ctx.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.setSize(1440, win.getSize()[1]);
  });
  await expect(ctx.window.getByLabel("Thumbnail size")).toBeVisible();
}

async function restart() {
  await collectCoverage(ctx.app); // the restart bypasses closeApp
  await ctx.app.close();
  Object.assign(ctx, await launchApp({ testName: "remembered-choices", reuseUserDataDir: ctx.userDataDir, keepCatalog: true }));
  await expect(cards().first()).toBeVisible({ timeout: 15_000 });
}

test.beforeAll(async () => {
  fixturePath = await ensureFixture();
  ctx = await launchApp({ testName: "remembered-choices" });
  await expect(cards().first()).toBeVisible({ timeout: 15_000 });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

test("the next text starts with the look of the last one styled", async () => {
  await openEditor("none");
  const first = await addTextWithButton();
  expect(first.fontFamily).toBe("Plus Jakarta Sans");
  expect(first.shadow).toBe(false);

  // A preset on the selected text, then another font: both are the look.
  await ctx.window.locator('[data-text-preset="Noir"]').click();
  await ctx.window.getByTestId("font-select").click();
  const search = ctx.window.getByPlaceholder("Search fonts…");
  await search.fill("Space Mono");
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect.poll(async () => (await editorState()).leaves.find((l) => l.id === first.id).fontFamily).toBe("Space Mono");

  const second = await addTextWithButton();
  expect(second.text).toBe("Text");
  expect(second.fontFamily).toBe("Space Mono");
  expect(second.italic).toBe(true);
  expect(second.shadow).toBe(true);
  expect(second.fillColor).toBe("#efe8da");
  expect(second.fontSize).toBeCloseTo(130, 0);
  // Its position is a new layer's, not the styled one's.
  expect(second.anchor).toEqual({ u: 0.5, v: 0.5 });
  await closeEditor();
});

// The panel shows a text's sizes against what the crop leaves of the photo, so
// an undo past a crop shows other numbers for the same look. That is not a look
// to remember: 260 would be, after the redo, on the next whole photo.
test("an undo and a redo past a crop leave the remembered look as it was", async () => {
  await openEditor("none");
  const text = await addTextWithButton();
  expect(text.fontSize).toBeCloseTo(130, 0);
  const size = ctx.window.locator('[data-editor-section="Font"] input[type="number"]').first();
  const shownSize = async () => Number(await size.inputValue());
  await expect.poll(shownSize).toBeCloseTo(130, 0);

  // The box stays centred, its right edge where the pointer is: the left half.
  await openTool(ctx.window, "crop");
  const box = await ctx.window.locator("[data-editor-viewport='true']").boundingBox();
  const { cropRectRendered: full } = await editorState();
  const y = box.y + full.y + full.height / 2;
  await ctx.window.mouse.move(box.x + full.x + full.width - 12, y);
  await ctx.window.mouse.down();
  await ctx.window.mouse.move(box.x + full.x + full.width * 0.75, y, { steps: 12 });
  await ctx.window.mouse.up();
  await expect.poll(async () => Math.abs((await editorState()).cropRectRendered.width / full.width - 0.5)).toBeLessThan(0.02);

  // Done: the text still selected, its panel there.
  await ctx.window.getByTestId("crop-done").click();
  await expect.poll(async () => (await editorState()).panel).toBe("layer");
  expect((await editorState()).selectedIds).toEqual([text.id]);
  await expect.poll(async () => Math.round((await shownSize()) / 10)).toBe(26);
  await ctx.window.keyboard.press("ControlOrMeta+z");
  await expect.poll(shownSize).toBeCloseTo(130, 0);
  await ctx.window.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(async () => Math.round((await shownSize()) / 10)).toBe(26);
  expect((await editorState()).leaves).toHaveLength(1);
  expect((await editorState()).leaves[0].fontSize).toBe(text.fontSize);
  await closeEditor();

  await openEditor("none");
  const next = await addTextWithButton();
  expect(next.fontSize).toBeCloseTo(130, 0);
  expect(next.fontFamily).toBe("Space Mono");
  await closeEditor();
});

test("the collage keeps its canvas and export width", async () => {
  await openCollage();
  await ctx.window.getByRole("button", { name: "3:4", exact: true }).click();
  await canvasSlider("Gap").fill("24");
  await ctx.window.getByTitle("#1e3a2f", { exact: true }).click();
  await ctx.window.getByRole("button", { name: "2048px", exact: true }).click();
  await expect(ctx.window.getByTestId("collage-canvas-reset")).toBeVisible();
  await closeCollage();
});

test("the split keeps its panel ratio, the gallery its layout, Settings its tab", async () => {
  await openEditor("split");
  await expect.poll(splitAspect).toBe("3:4");
  const square = ctx.window.locator("[data-editor-panel='split'] [data-aspect='1:1']");
  await square.click();
  await expect.poll(splitAspect).toBe("1:1");
  await expect(square).toHaveAttribute("aria-pressed", "true");
  await closeEditor();

  await makeRoomForGalleryControls();
  await ctx.window.getByTitle("Layout", { exact: true }).click();
  await ctx.window.getByRole("button", { name: "Waterfall", exact: true }).click();
  await ctx.window.getByLabel("Thumbnail size").fill("240");
  const firstByImport = await cards().first().getAttribute("data-image-path");
  await ctx.window.getByRole("button", { name: "Imported ↓", exact: true }).click();
  await ctx.window.getByRole("button", { name: "Name A-Z", exact: true }).click();
  await expect(ctx.window.getByRole("button", { name: "Name A-Z", exact: true })).toBeVisible();
  await expect.poll(() => cards().first().getAttribute("data-image-path")).not.toBe(firstByImport);
  firstByName = await cards().first().getAttribute("data-image-path");

  await ctx.window.keyboard.press("ControlOrMeta+,");
  await settingsTabs().getByRole("button", { name: "About" }).click();
  await expect(ctx.window.getByText(/local-first photo workspace/i)).toBeVisible();
  await ctx.window.keyboard.press("Escape");
  await expect(settingsTabs()).toHaveCount(0);
});

test("after a restart, everything comes back", async () => {
  await restart();
  await makeRoomForGalleryControls();

  await expect(ctx.window.getByLabel("Thumbnail size")).toHaveValue("240");
  await expect(ctx.window.getByRole("button", { name: "Name A-Z", exact: true })).toBeVisible();
  await expect(cards().first()).toHaveAttribute("data-image-path", firstByName);
  await ctx.window.getByTitle("Layout", { exact: true }).click();
  await expect(ctx.window.getByRole("button", { name: "Waterfall", exact: true })).toHaveClass(/text-text/);
  await ctx.window.keyboard.press("Escape");

  await ctx.window.keyboard.press("ControlOrMeta+,");
  await expect(ctx.window.getByText(/local-first photo workspace/i)).toBeVisible();
  await ctx.window.keyboard.press("Escape");
  await expect(settingsTabs()).toHaveCount(0);

  await openEditor("none");
  const text = await addTextWithButton();
  expect(text.fontFamily).toBe("Space Mono");
  expect(text.italic).toBe(true);
  expect(text.fillColor).toBe("#efe8da");
  await openTool(ctx.window, "split");
  await expect.poll(splitAspect).toBe("1:1");
  await closeEditor();

  await openCollage();
  await expect(canvasSlider("Gap")).toHaveValue("24");
  await expect(ctx.window.getByRole("button", { name: "2048px", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(ctx.window.getByRole("button", { name: "3:4", exact: true })).toHaveAttribute("aria-pressed", "true");
  // "Defaults" puts the canvas back and is gone until something changes.
  await ctx.window.getByTestId("collage-canvas-reset").click();
  await expect(canvasSlider("Gap")).toHaveValue("0");
  await expect(ctx.window.getByRole("button", { name: "1:1", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(ctx.window.getByTestId("collage-canvas-reset")).toHaveCount(0);
  // The export width is not part of the canvas.
  await expect(ctx.window.getByRole("button", { name: "2048px", exact: true })).toHaveAttribute("aria-pressed", "true");
  await closeCollage();
});
