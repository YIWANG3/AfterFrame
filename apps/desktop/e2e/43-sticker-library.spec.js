// The sticker LIBRARY end to end (coverage report B6). 04-sticker proves
// detection and that cutouts decode; nothing had ever saved one. This spec
// runs the whole loop: detect → outline + name → Save sticker (PNG, 512 px
// thumbnail and library.json under userData/stickers) → it is in the library under
// the cut-out and on the insert bar's Sticker page: star it, delete one, put one
// on the photo from either, as large as its file → the Stickers view lists it, its inspector toggles the star,
// and the context menu's Delete removes the files. Gated on macOS 14+
// (Vision's subject lifting) like 04.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, onMacOS14, insert, pickTool } = require("./helpers/app");

let ctx;
let dir;
const libraryDir = () => path.join(ctx.userDataDir, "stickers");
const manifest = () => {
  const file = path.join(libraryDir(), "library.json");
  if (!fs.existsSync(file)) return [];
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  return Array.isArray(data) ? data : data.stickers || data.items || [];
};
const state = () => ctx.window.evaluate(() => window.__afterframeTest.getState());
const panel = (key) => ctx.window.locator(`[data-editor-panel="${key}"]`);
const libraryItem = (name, page = "stickers") => panel(page).getByTestId("sticker-item").and(ctx.window.getByRole("button", { name, exact: true }));

test.beforeAll(async () => {
  // The extract-sticker tool itself comes from `npm run build:native`; a
  // missing build fails here rather than skipping.
  test.skip(!onMacOS14(), "sticker extraction needs macOS 14+");
  const sharp = require("sharp");
  // A folder of its own: what is registered lets the app read all of its folder.
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "af-sticker-lib-")));
  const subjectPath = path.join(dir, "subject.png");
  await sharp(Buffer.from(
    `<svg width="600" height="600"><rect width="600" height="600" fill="#f4f4f4"/><circle cx="300" cy="300" r="150" fill="#c0392b"/></svg>`,
  )).png().toFile(subjectPath);
  ctx = await launchApp({ testName: "sticker-library" });
  // In the catalog, so that the editor may show it: what it shows is what is
  // detected in.
  await ctx.window.evaluate((p) => window.mediaWorkspace.quickRegister(p, null), subjectPath);
  await openEditorOn(ctx.window, subjectPath, "cutout");
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

test("Save sticker writes the PNG, its thumbnail and the manifest; the library under the cut-out lists it, and the insert bar's Sticker", async () => {
  test.setTimeout(150_000);
  await ctx.window.getByRole("button", { name: /Detect subjects/i }).click();
  await expect(ctx.window.getByText(/Detected \(\d+\)/i)).toBeVisible({ timeout: 90_000 });
  const count = Number((await ctx.window.getByText(/Detected \(\d+\)/i).textContent()).match(/\((\d+)\)/)[1]);
  test.skip(count === 0, "VisionKit found no subject in the synthetic image");

  await expect(panel("cutout").getByText("0 stickers")).toBeVisible();

  // Outline width, none at first: the SliderRow's number field next to the range input
  // (Playwright cannot fill a range input directly).
  const outline = panel("cutout").locator('input[type="range"]').first().locator('xpath=following::input[@type="number"][1]');
  await expect(outline).toHaveValue("0");
  await outline.fill("12");
  await outline.press("Enter");
  await ctx.window.getByTitle("Pick custom color", { exact: true }).click();
  await expect(ctx.window.getByTestId("color-picker-popover")).toBeVisible();
  await expect(ctx.window.getByTestId("color-picker-opacity-slider")).toHaveCount(0); // the outline is opaque
  await ctx.window.keyboard.press("Escape");
  await expect(ctx.window.getByTestId("color-picker-popover")).toHaveCount(0);
  await ctx.window.getByPlaceholder("Sticker name").fill("Red disc");
  await ctx.window.getByRole("button", { name: "Save sticker", exact: true }).click();
  await expect(ctx.window.getByText("Sticker saved")).toBeVisible({ timeout: 30_000 });

  const [entry] = manifest();
  expect(entry).toMatchObject({ name: "Red disc", starred: false, outlineWidth: 12 });
  expect(fs.existsSync(path.join(libraryDir(), entry.filename))).toBe(true);
  expect(fs.existsSync(path.join(libraryDir(), entry.thumbFilename))).toBe(true);
  const sharp = require("sharp");
  const thumb = await sharp(path.join(libraryDir(), entry.thumbFilename)).metadata();
  expect(Math.max(thumb.width, thumb.height)).toBeLessThanOrEqual(512);
  expect(thumb.hasAlpha).toBe(true);

  await expect(panel("cutout").getByText("1 stickers")).toBeVisible();
  await expect(libraryItem("Red disc", "cutout")).toBeVisible();
  await insert(ctx.window, "sticker");
  await expect(panel("stickers").getByText("1 stickers")).toBeVisible();
  await expect(libraryItem("Red disc")).toBeVisible();
});

test("a sticker's star and delete are under it, seen without the pointer over it: the star toggles the manifest flag, the delete asks first", async () => {
  await panel("stickers").getByTestId("sticker-star").click();
  await expect.poll(() => manifest()[0]?.starred).toBe(true);
  await expect(panel("stickers").getByTitle("Unstar", { exact: true })).toBeVisible();

  // Another one, to delete. The page lists what there is as it opens.
  const sharp = require("sharp");
  const square = await sharp({ create: { width: 64, height: 64, channels: 4, background: "#2040c0" } }).png().toBuffer();
  const { id, path: file } = await ctx.window.evaluate((bytes) => window.mediaWorkspace.stickerSave({ bytes: new Uint8Array(bytes), name: "Blue square" }), [...square]);
  await insert(ctx.window, "sticker"); // closes it
  await expect(panel("stickers")).toHaveCount(0);
  await insert(ctx.window, "sticker");
  await expect(libraryItem("Blue square")).toBeVisible();
  const deleteBlue = panel("stickers").getByTitle("Blue square", { exact: true }).getByTestId("sticker-delete");
  const dialog = ctx.window.locator('[data-layer="confirm"]').filter({ hasText: "Delete this sticker?" });
  await deleteBlue.click();
  await expect(dialog).toContainText("Blue square");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(manifest().map((s) => s.id)).toContain(id);
  await deleteBlue.click();
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(libraryItem("Blue square")).toHaveCount(0);
  await expect.poll(() => manifest().map((s) => s.name)).toEqual(["Red disc"]);
  expect(fs.existsSync(file)).toBe(false);
});

test("a click on one of the library's puts that one on the photo, selected, with its panel in place of the page; so it does under the cut-out", async () => {
  const search = panel("stickers").getByPlaceholder("Search stickers…");
  await search.fill("blue");
  await expect(panel("stickers").getByTestId("sticker-item")).toHaveCount(0);
  await search.fill("red");
  await libraryItem("Red disc").click();
  await expect.poll(async () => (await state()).leaves.length).toBe(1);
  const { leaves: [layer], attachedLayers, selectedIds, panel: shown } = await state();
  expect(layer.type).toBe("image");
  expect(layer.picture).toBe("path");
  expect(layer.natural.w).toBeGreaterThan(0);
  expect(attachedLayers).toEqual([layer.id]);
  expect(selectedIds).toEqual([layer.id]);
  expect(shown).toBe("layer");
  await expect(panel("stickers")).toHaveCount(0);

  await pickTool(ctx.window, "cutout");
  await libraryItem("Red disc", "cutout").click();
  await expect.poll(async () => (await state()).leaves.map(({ natural }) => natural)).toEqual([layer.natural, layer.natural]);
  expect(await state()).toMatchObject({ page: null, panel: "layer" });
  await ctx.window.evaluate(() => window.__afterframeTest.undo());
  await expect.poll(async () => (await state()).leaves.map(({ id }) => id)).toEqual([layer.id]);
});

// A layer of it is drawn at the size of the file, outline and all: the entry says that
// one, and not the cut-out's before its outline was baked in (F19).
test("the entry, and the layer placed of it, are as large as the file", async () => {
  const [entry] = manifest();
  const file = await require("sharp")(path.join(libraryDir(), entry.filename)).metadata();
  expect([entry.width, entry.height]).toEqual([file.width, file.height]);
  // The outline of 12 is in the file: 12 and 4 px of room on each side of the cut-out.
  expect(file.width).toBeGreaterThan(32);
  const [layer] = (await state()).leaves;
  expect([layer.natural.w, layer.natural.h]).toEqual([file.width, file.height]);
});

test("the Stickers view lists it, its inspector toggles the star, and Delete removes the files", async () => {
  const [entry] = manifest();
  await ctx.window.evaluate(() => window.__afterframeTest.closeEditor?.());
  await ctx.window.getByRole("navigation").getByRole("button", { name: "Stickers" }).click();
  const card = ctx.window.locator(`[data-sticker-card="${entry.id}"]`);
  await expect(card).toBeVisible({ timeout: 10_000 });
  await card.click();
  await expect(ctx.window.getByRole("heading", { name: "Red disc" })).toBeVisible();
  await ctx.window.getByTitle("Unstar", { exact: true }).click();
  await expect.poll(() => manifest()[0]?.starred).toBe(false);
  await expect(ctx.window.getByTitle("Star", { exact: true })).toBeVisible();

  // A real right-click. This used to be a dispatched MouseEvent because the
  // real one never showed the menu: the opening contextmenu event reached
  // the menu's own outside-click listener while still bubbling and closed it
  // 0.2 ms after it mounted (a user-visible bug; the menu ignores the
  // opening event now).
  await card.click({ button: "right" });
  await ctx.window.getByText("Delete sticker", { exact: true }).click();
  // The app's own dialog, by the sticker's name; Escape is a no.
  const question = ctx.window.locator("[data-layer='confirm']");
  await expect(question).toContainText("Delete this sticker?");
  await expect(question).toContainText("Red disc");
  await ctx.window.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  expect(manifest()).toHaveLength(1);
  await expect(card).toBeVisible();
  await card.click({ button: "right" });
  await ctx.window.getByText("Delete sticker", { exact: true }).click();
  await question.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(card).toHaveCount(0, { timeout: 10_000 });
  await expect.poll(() => manifest().length).toBe(0);
  expect(fs.existsSync(path.join(libraryDir(), entry.filename))).toBe(false);
  await expect(ctx.window.getByText("No stickers yet")).toBeVisible();
});
