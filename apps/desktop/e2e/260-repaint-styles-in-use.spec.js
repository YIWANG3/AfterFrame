// My Styles in AI Repaint is one file, written whole. On Windows another program can have it
// locked; taken for "none saved yet", it was written over with the built-in styles as soon as
// the panel opened. Reading it is refused here on every system.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, pickTool } = require("./helpers/app");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "af-repaint-styles-"));
const photo = path.join(tmp, "harbour.jpg");
const MINE = [{ id: "style-1", name: "My film look", prompt: "like my film" }, { id: "style-2", name: "My ink look", prompt: "like my ink" }];
let ctx;

test.beforeAll(async () => {
  await sharp({ create: { width: 600, height: 400, channels: 3, background: { r: 40, g: 110, b: 170 } } }).jpeg().toFile(photo);
  ctx = await launchApp({ testName: "repaint-styles" });
  await ctx.window.evaluate((file) => window.mediaWorkspace.quickRegister(file, null), photo);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("styles that can't be read stay as they are, and one added later is added to them", async () => {
  const { app, window: w, userDataDir } = ctx;
  const file = path.join(userDataDir, "afterframe", "ai-styles.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(MINE)); // not as the app writes it: written again, other bytes
  const before = fs.readFileSync(file);

  await app.evaluate((_electron, locked) => {
    const files = process.getBuiltinModule("node:fs");
    const { readFileSync } = files;
    files.readFileSync = (from, ...rest) => {
      if (from === locked) throw Object.assign(new Error("EBUSY: resource busy or locked, open"), { code: "EBUSY" });
      return readFileSync(from, ...rest);
    };
    globalThis.unlockStyles = () => { files.readFileSync = readFileSync; };
  }, file);

  const panel = w.locator('[data-editor-panel="repaint"]');
  const dialog = w.locator('[data-layer="overlayTop"]').filter({ has: w.getByPlaceholder("Style name") });
  const notSaved = /change to your styles couldn’t be saved/;
  try {
    await openEditorOn(w, photo, "repaint");
    // The built-in ones are there to choose from.
    await expect(panel.getByText("Transparent Watercolor", { exact: true })).toBeVisible({ timeout: 15_000 });
    expect(fs.readFileSync(file).equals(before)).toBe(true);

    await panel.getByTitle("New style").click();
    await dialog.getByPlaceholder("Style name").fill("My night look");
    await dialog.getByPlaceholder("Prompt").fill("like my nights");
    await dialog.getByRole("button", { name: "Save style" }).click();
    await expect(dialog.getByRole("alert")).toHaveText(notSaved);
    await expect(dialog.getByPlaceholder("Style name")).toHaveValue("My night look");
    expect(fs.readFileSync(file).equals(before)).toBe(true);
  } finally {
    await app.evaluate(() => globalThis.unlockStyles());
  }

  await dialog.getByRole("button", { name: "Save style" }).click();
  await expect(dialog).toHaveCount(0);
  for (const { name } of MINE) await expect(panel.getByText(name, { exact: true })).toBeVisible();
  await expect(panel.getByText("My night look", { exact: true })).toBeVisible();
  await expect(panel.getByText("Transparent Watercolor", { exact: true })).toHaveCount(0);
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  expect(saved.slice(0, 2)).toEqual(MINE);
  expect(saved.slice(2)).toEqual([expect.objectContaining({ name: "My night look", prompt: "like my nights" })]);

  // And they are there when the panel is opened again.
  await panel.getByTestId("panel-done").click();
  await pickTool(w, "repaint");
  await expect(panel.getByText("My film look", { exact: true })).toBeVisible();
});
