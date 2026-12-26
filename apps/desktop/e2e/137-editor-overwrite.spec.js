// The editor's two saves: Overwrite writes the edit back over the photo, Save
// As… to a new file. What an overwrite has to leave right: the same file and
// the same asset with its rating and tags, its previews and what the library
// shows of it new, and the editor going on from the photo as it was, so that a
// second overwrite is not the edit applied twice.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const {
  launchApp, closeApp, waitForMcp, callToolOk, importAndWait, waitForEditor, openEditorOn, closeEditor, showFacet, openTool, pickTool,
} = require("./helpers/app");
const { writeExif, readExif } = require("./helpers/images");

// libvips keeps the files it read open; Windows can't replace an open file.
sharp.cache(false);

const HEIC_FIXTURE = path.resolve(__dirname, "fixtures", "heic", "iphone-style.heic");
// Red and blue change places: not what a photo looks like by itself.
const CUBE = ["LUT_3D_SIZE 2", ...[0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((red) => `${b} ${g} ${red}`)))].join("\n");
const LONG_NAME = `${"a long name for a photo ".repeat(5)}.jpg`;
const [W, H] = [1200, 800];
// Four flat columns, left to right.
const COLUMNS = [10, 90, 170, 250];

test.describe.configure({ mode: "serial" });

let ctx, dir, photo, assetId, original;
const at = {}; // what the library showed of the photo before

const window = () => ctx.window;
const state = () => window().evaluate(() => window.__afterframeTest.getState());
const rows = () => window().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 500 }));
const row = async () => (await rows()).find((r) => r.asset_id === assetId);
const card = () => window().locator(`[data-gallery-item='true'][data-asset-id='${assetId}']`);
const overwriteButton = () => window().locator("[data-layer='editor']").getByRole("button", { name: "Overwrite", exact: true });
const saveAsButton = () => window().getByRole("button", { name: /^Save As…$/ });
const question = () => window().locator("[data-layer='confirm']");
const lightbox = () => window().locator("[data-layer='lightbox']");

// The greys of a picture, a tenth of the way down (clear of a text layer in
// the middle) at these fractions of its width.
async function greys(file, fractions) {
  const { data, info } = await sharp(fs.readFileSync(file)).greyscale().raw().toBuffer({ resolveWithObject: true });
  const line = Math.floor(info.height * 0.1) * info.width;
  return fractions.map((fx) => data[(line + Math.floor(info.width * fx)) * info.channels]);
}

// Which way round the picture is, by the whole photo's outer columns or the
// middle ones of the square cut out of it.
async function look(file) {
  const { width, height } = await sharp(fs.readFileSync(file)).metadata();
  const shape = width > height * 1.2 ? "whole" : "square";
  const [left, right] = await greys(file, shape === "whole" ? [0.125, 0.875] : [0.3, 0.7]);
  if (left + 60 < right) return `${shape}, as it was`;
  if (right + 60 < left) return `${shape}, mirrored`;
  return `${shape}, ${left} ${right}`;
}

// The copies the editor holds of photos it is overwriting.
function copies(folder = path.join(ctx.userDataDir, "edit-originals")) {
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder, { withFileTypes: true, recursive: true }).filter((entry) => entry.isFile()).map((entry) => entry.name);
}

// Saved, and nothing new to save.
const expectSaved = () => expect(overwriteButton()).toBeDisabled({ timeout: 30_000 });

async function pressEdit(id) {
  await callToolOk(ctx.mcpPort, "show_in_app", { asset_ids: [id] });
  const shown = window().locator(`[data-gallery-item='true'][data-asset-id='${id}']`);
  await expect(shown).toBeVisible({ timeout: 10_000 });
  await shown.click();
  await window().keyboard.press("e");
  await expect(saveAsButton()).toBeVisible({ timeout: 15_000 });
}

async function editInGrid(id) {
  await pressEdit(id);
  await waitForEditor(window(), { preview: true });
}

async function splitTool() {
  await openTool(window(), "split");
  await expect.poll(() => window().evaluate(() => !!window.__afterframeTest.getSplitState().rect), { timeout: 10_000 }).toBe(true);
}

// Do the panels, put side by side, get brighter to the right, as the photo does?
async function expectAsItWas(panels) {
  const [[left], [right]] = await Promise.all([panels[0], panels.at(-1)].map((panel, i) => greys(panel.path, [i ? 0.9 : 0.1])));
  expect(left + 60).toBeLessThan(right);
}

async function dismissToasts() {
  const toasts = window().getByTestId("toast-card");
  for (let n = await toasts.count(); n > 0; n = await toasts.count()) {
    await toasts.first().getByRole("button", { name: "Dismiss" }).click({ timeout: 2_000 }).catch(() => {});
  }
}

async function step(name) {
  await window().evaluate((n) => window.__afterframeTest[n](), name);
  await window().evaluate(() => window.__afterframeTest.waitForRender());
}

// The system's save panel, answered in the main process (63-save-dialog): a
// cancel, and what it was asked.
async function cancelSavePanel() {
  await ctx.app.evaluate(({ dialog }) => {
    globalThis.__savePanelCalls = [];
    dialog.showSaveDialog = async (...args) => {
      const options = args.find((arg) => arg && typeof arg === "object" && "filters" in arg) || args.at(-1);
      globalThis.__savePanelCalls.push(options.defaultPath);
      return { canceled: true, filePath: "" };
    };
  });
}
const panelAsked = () => ctx.app.evaluate(() => globalThis.__savePanelCalls);

test.beforeAll(async () => {
  test.setTimeout(120_000);
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-overwrite-")));
  photo = path.join(dir, "columns.jpg");
  const pixels = Buffer.alloc(W * H);
  for (let i = 0; i < pixels.length; i += 1) pixels[i] = COLUMNS[Math.floor((i % W) / (W / 4))];
  await sharp(pixels, { raw: { width: W, height: H, channels: 1 } }).jpeg({ quality: 95 }).toFile(photo);
  await sharp(pixels, { raw: { width: W, height: H, channels: 1 } }).jpeg().toFile(path.join(dir, LONG_NAME));
  fs.copyFileSync(HEIC_FIXTURE, path.join(dir, "IMG_4021.HEIC"));
  original = fs.readFileSync(photo);

  // The lightbox's <img>, which is what can show a picture Chromium kept from
  // before; the GPU path decodes the file again every time.
  ctx = await launchApp({ testName: "overwrite", lightboxGpu: false });
  await waitForMcp(ctx.mcpPort);
  expect((await importAndWait(ctx.mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
  assetId = (await rows()).find((r) => r.stem === "columns").asset_id;
  await callToolOk(ctx.mcpPort, "update_assets", { asset_ids: [assetId], rating: 4, add_tags: ["harbour"] });
  await callToolOk(ctx.mcpPort, "show_in_app", { asset_ids: [assetId] });
  await expect(card()).toBeVisible({ timeout: 10_000 });
  at.preview = (await row()).preview_path;
  at.count = (await rows()).length;
  at.files = fs.readdirSync(dir).sort();
  at.cardSrc = await card().locator("img").first().getAttribute("src");
  // Shown, so that Chromium has the photo's old picture to give again.
  await card().dblclick();
  const detail = window().locator("[data-lightbox-layer='detail']");
  await expect(detail).toHaveCSS("visibility", "visible", { timeout: 15_000 });
  at.lightboxSrc = await detail.getAttribute("src");
  await window().keyboard.press("Escape");
  await expect(window().locator("[data-lightbox-viewport='true']")).toHaveCount(0);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

test("with nothing edited there is nothing to overwrite", async () => {
  await editInGrid(assetId);
  await expect(overwriteButton()).toBeDisabled();
  await expect(saveAsButton()).toBeEnabled();
  // A question coming up after all would be over the button pressed next.
  await window().keyboard.press("ControlOrMeta+s");
  await window().getByRole("button", { name: /Flip H/i }).click();
  await expect.poll(async () => (await state()).photo.geometry.orient.flop).toBe(true);
  await expect(question()).toHaveCount(0);
  await expect(overwriteButton()).toBeEnabled();
  expect(fs.readFileSync(photo).equals(original)).toBe(true);
});

test("it asks first, and Cancel leaves the file as it was", async () => {
  await window().keyboard.press("ControlOrMeta+s");
  await expect(question()).toContainText("Overwrite columns.jpg?");
  // Neither key answers it, and neither reaches the editor behind it.
  await window().keyboard.press("Enter");
  await window().keyboard.press("ControlOrMeta+s");
  await expect(question()).toHaveCount(1);
  await window().keyboard.press("Escape");
  await expect(question()).toHaveCount(0);
  expect((await state()).photo.geometry.orient.flop).toBe(true); // the editor is still there, with the edit

  await overwriteButton().click();
  await question().getByRole("button", { name: "Cancel" }).click();
  await expect(question()).toHaveCount(0);
  await expect(overwriteButton()).toBeEnabled();
  expect(fs.readFileSync(photo).equals(original)).toBe(true);
  expect(copies()).toEqual([]);
});

test("Overwrite writes the edit into the same file, and it stays the same photo", async () => {
  test.setTimeout(90_000);
  await window().evaluate(() => window.__afterframeTest.setAspect("1:1"));
  await expect.poll(async () => (await state()).photo.geometry.aspect).toBe("1:1");
  await window().evaluate(() => window.__afterframeTest.waitForRender());
  await overwriteButton().click();
  await question().getByRole("button", { name: "Overwrite" }).click();
  await expectSaved();

  expect(await look(photo)).toBe("square, mirrored");
  const meta = await sharp(fs.readFileSync(photo)).metadata();
  expect(meta.format).toBe("jpeg");
  expect(Math.abs(meta.width - H)).toBeLessThanOrEqual(1);
  expect(fs.readdirSync(dir).sort()).toEqual(at.files); // no copy beside it, no leftover
  expect(copies()).toEqual(["columns.jpg"]);

  const now = await row();
  expect((await rows()).length).toBe(at.count);
  expect(now).toMatchObject({ image_path: photo, app_rating: 4 });
  expect(now.tags).toContain("harbour");
  expect(now.image_metadata).toMatchObject({ width: meta.width, height: meta.height, file_size: fs.statSync(photo).size });
  expect(await look(now.preview_path)).toBe("square, mirrored");
});

test("the editor goes on: layers, undo, and another overwrite that does not ask", async () => {
  test.setTimeout(150_000);
  expect(await state()).toMatchObject({ photo: { geometry: { orient: { flop: true }, aspect: "1:1" } } });
  // Nothing new: the key neither asks nor writes.
  const written = fs.statSync(photo).mtimeMs;
  await window().keyboard.press("ControlOrMeta+s");
  await openTool(window(), "inspect");
  await window().evaluate(() => window.__afterframeTest.addTextLayer("AB"));
  await window().evaluate(() => window.__afterframeTest.waitForRender());
  await expect(overwriteButton()).toBeEnabled();
  expect(fs.statSync(photo).mtimeMs).toBe(written);

  // The canvas pipeline this time. Mirrored twice would be as it was.
  await window().keyboard.press("ControlOrMeta+s");
  await expectSaved();
  expect(await look(photo)).toBe("square, mirrored");
  const withText = await sharp(fs.readFileSync(photo)).raw().toBuffer();

  // The photo as it was is not in the file any more, and still in the editor.
  await step("undo");
  await step("undo");
  await step("undo");
  expect(await state()).toMatchObject({ photo: { geometry: { orient: { flop: false }, aspect: "free" } }, leaves: [] });
  await overwriteButton().click();
  await expectSaved();
  expect(await look(photo)).toBe("whole, as it was");
  expect(fs.readFileSync(photo).equals(original)).toBe(true); // the file itself, not one more encoding of it

  await step("redo");
  await step("redo");
  await step("redo");
  expect((await state()).leaves.map((layer) => layer.text)).toEqual(["AB"]);
  await overwriteButton().click();
  await expectSaved();
  expect(await look(photo)).toBe("square, mirrored");
  // The same edit of the same photo: the same picture, the text in it.
  const again = await sharp(fs.readFileSync(photo)).raw().toBuffer();
  expect(again.length).toBe(withText.length);
  expect(again.reduce((worst, value, i) => Math.max(worst, Math.abs(value - withText[i])), 0)).toBeLessThanOrEqual(8);
  expect((await rows()).length).toBe(at.count);
  expect(copies()).toEqual(["columns.jpg"]);
});

test("closed, it leaves no copy, and the library shows the photo as it is now", async () => {
  await closeEditor(window());
  await expect.poll(() => copies(), { timeout: 10_000 }).toEqual([]);

  await expect.poll(() => card().locator("img").first().getAttribute("src"), { timeout: 10_000 }).not.toBe(at.cardSrc);
  await expect.poll(() => card().locator("img").first().evaluate((img) => img.complete && img.naturalWidth > 0 && Math.abs(img.naturalWidth - img.naturalHeight) <= 2), { timeout: 10_000 }).toBe(true);
  expect((await row()).preview_path).toBe(at.preview); // the same file, with a new picture in it
  await dismissToasts();
  await card().dblclick();
  const detail = window().locator("[data-lightbox-layer='detail']");
  await expect(detail).toHaveCSS("visibility", "visible", { timeout: 15_000 });
  expect(await detail.getAttribute("src")).not.toBe(at.lightboxSrc);
  await expect.poll(() => detail.evaluate((img) => Math.abs(img.naturalWidth - img.naturalHeight) <= 2)).toBe(true);
  await window().keyboard.press("Escape");
  await expect(window().locator("[data-lightbox-viewport='true']")).toHaveCount(0);
});

test("opened again it starts from the file, and asks again", async () => {
  await editInGrid(assetId);
  expect(await state()).toMatchObject({ photo: { geometry: { orient: { flop: false } } }, leaves: [] });
  await expect(overwriteButton()).toBeDisabled();
  // Through the canvas, which draws the picture the editor has: not one
  // Chromium remembers from before.
  await openTool(window(), "inspect");
  await window().evaluate(() => window.__afterframeTest.addTextLayer("CD"));
  await window().evaluate(() => window.__afterframeTest.waitForRender());
  await overwriteButton().click();
  await question().getByRole("button", { name: "Overwrite" }).click();
  await expectSaved();
  expect(await look(photo)).toBe("square, mirrored");
  await closeEditor(window());
  await expect.poll(() => copies(), { timeout: 10_000 }).toEqual([]);
});

test("what is saved next to an overwrite is of the photo as it was, too", async () => {
  test.setTimeout(90_000);
  const out = path.join(dir, "..", `${path.basename(dir)}-out`);
  fs.mkdirSync(out);
  try {
    await editInGrid(assetId);
    await window().getByRole("button", { name: /Flip H/i }).click();
    await expect.poll(async () => (await state()).photo.geometry.orient.flop).toBe(true);
    await overwriteButton().click();
    await question().getByRole("button", { name: "Overwrite" }).click();
    await expectSaved();
    expect(await look(photo)).toBe("square, as it was");

    // Read from the file instead, they would be mirrored a second time.
    const copy = path.join(out, "copy.jpg");
    await window().evaluate((file) => window.__afterframeTest.saveAs(file), copy);
    expect(await look(copy)).toBe("square, as it was");
    await splitTool();
    const panels = await window().evaluate((folder) => window.__afterframeTest.exportSplit(folder, false), out);
    await expectAsItWas(panels);
    await dismissToasts();

    // Mirrored back: a frame alone is an edit, and without it there is none.
    await openTool(window(), "artboard");
    await expect(overwriteButton()).toBeDisabled();
    await expect(async () => {
      await window().evaluate(() => window.__afterframeTest.applyFramePreset("bar-id"));
      await expect(overwriteButton()).toBeEnabled({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    await window().evaluate(() => window.__afterframeTest.clearFramePreset());
    await expect(overwriteButton()).toBeDisabled();

    // An export begun is done, the editor closed or not, and then the copy goes.
    await splitTool();
    const late = path.join(out, "late");
    fs.mkdirSync(late);
    const lastPanels = await window().evaluate((folder) => {
      const exporting = window.__afterframeTest.exportSplit(folder, false);
      window.__afterframeTest.closeEditor();
      return exporting;
    }, late);
    expect(lastPanels.map((panel) => path.basename(panel.path))).toEqual(panels.map((panel) => path.basename(panel.path)));
    await expectAsItWas(lastPanels);
    await expect(saveAsButton()).toHaveCount(0);
    await dismissToasts();
    await expect.poll(() => copies(), { timeout: 10_000 }).toEqual([]);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test("a LUT is an edit, and so is another strength of it", async () => {
  test.skip(process.platform !== "darwin", "LUTs are macOS-only for now");
  test.setTimeout(90_000);
  const pack = path.join(ctx.userDataDir, "Overwrite Pack");
  fs.mkdirSync(pack);
  fs.writeFileSync(path.join(pack, "Swap RB.cube"), CUBE);
  const { imported } = await window().evaluate((folder) => window.mediaWorkspace.importLuts([folder]), pack);
  expect(imported).toHaveLength(1);
  await editInGrid(assetId);
  await pickTool(window(), "lut");
  await window().evaluate(() => window.__afterframeTest.refreshLuts());
  const graded = () => expect.poll(() => window().evaluate(() => window.__afterframeTest.getLutState().gradedReady), { timeout: 15_000 }).toBe(true);
  const cell = window().locator("[data-lut-cell][data-lut-group-key*='|'][data-lut-name='Swap RB']");
  await expect(cell).toHaveCount(1, { timeout: 10_000 });
  await cell.click();
  await graded();
  await window().getByTestId("lut-strength").fill("100");
  await expect(overwriteButton()).toBeEnabled();
  await overwriteButton().click();
  await question().getByRole("button", { name: "Overwrite" }).click();
  await expectSaved();
  await window().getByTestId("lut-strength").fill("50");
  await graded();
  await expect(overwriteButton()).toBeEnabled();
  await window().getByTestId("lut-strength").fill("100");
  await expect(overwriteButton()).toBeDisabled();
  await closeEditor(window());
});

test("a photo that an overwrite takes out of the filter is edited on", async () => {
  test.setTimeout(120_000);
  const file = path.join(dir, LONG_NAME);
  const before = fs.readFileSync(file);
  const id = (await rows()).find((r) => r.image_path === file).asset_id;
  const shown = window().locator(`[data-gallery-item='true'][data-asset-id='${id}']`);
  await showFacet(window(), "orientation");
  const landscape = window().locator("[data-facet-orientation='true'] [data-orientation-option='landscape']");
  await landscape.click();
  await expect(card()).toHaveCount(0); // square by now
  await dismissToasts();
  await expect(shown).toBeVisible();
  await shown.dblclick();
  await expect(lightbox()).toHaveCount(1);
  await window().keyboard.press("e");
  await expect(saveAsButton()).toBeVisible({ timeout: 15_000 });
  await waitForEditor(window(), { preview: true });
  await window().getByRole("button", { name: "90° R" }).click();
  await expect.poll(async () => (await state()).photo.geometry.orient.q).toBe(1);
  await overwriteButton().click();
  await question().getByRole("button", { name: "Overwrite" }).click();
  await expectSaved();
  const turned = await sharp(fs.readFileSync(file)).metadata();
  expect([turned.width, turned.height]).toEqual([H, W]);

  // The library has refreshed, without the photo; the editor has it still. The
  // lightbox would have another one, and the details are the new file's.
  await expect(shown).toHaveCount(0, { timeout: 15_000 });
  await expect(saveAsButton()).toBeVisible();
  expect((await state()).photo.geometry.orient.q).toBe(1);
  await expect(lightbox()).toHaveCount(0);
  const details = window().locator("[data-inspector-variant='panel']");
  await expect(details.getByTestId("inspector-asset-title")).toHaveText(LONG_NAME);
  await expect(details).toContainText(`${H} × ${W}`);
  await step("undo");
  await overwriteButton().click();
  await expectSaved();
  expect(fs.readFileSync(file).equals(before)).toBe(true);
  await expect(shown).toHaveCount(1, { timeout: 15_000 });
  await closeEditor(window());
  await landscape.click();
  await expect(card()).toBeVisible();
});

test("a photo another program wrote meanwhile is not overwritten, and the editor says so", async () => {
  await dismissToasts();
  await editInGrid(assetId);
  await window().getByRole("button", { name: /Flip H/i }).click();
  await expect.poll(async () => (await state()).photo.geometry.orient.flop).toBe(true);
  const theirs = await sharp(original).resize(300, 200).jpeg().toBuffer();
  fs.writeFileSync(photo, theirs);
  await overwriteButton().click();
  await question().getByRole("button", { name: "Overwrite" }).click();
  await expect(window().getByTestId("toast-card").filter({ hasText: "The photo has changed since it was opened here" })).toBeVisible({ timeout: 15_000 });
  expect(fs.readFileSync(photo).equals(theirs)).toBe(true);
  expect(copies()).toEqual([]);
  await expect(overwriteButton()).toBeEnabled();
  // Saved as a copy, it is what is on screen, not cut out of their picture.
  const kept = path.join(ctx.userDataDir, "kept.jpg");
  await window().evaluate((file) => window.__afterframeTest.saveAs(file), kept);
  expect(await look(kept)).toBe("square, mirrored");
  await dismissToasts();
  await closeEditor(window());

  // Opened again, it is the photo to edit.
  await editInGrid(assetId);
  await window().getByRole("button", { name: /Flip H/i }).click();
  await expect.poll(async () => (await state()).photo.geometry.orient.flop).toBe(true);
  await overwriteButton().click();
  await question().getByRole("button", { name: "Overwrite" }).click();
  await expectSaved();
  const meta = await sharp(fs.readFileSync(photo)).metadata();
  expect([meta.width, meta.height]).toEqual([300, 200]);
  expect(await look(photo)).toBe("whole, mirrored");
  await closeEditor(window());
});

test("Save As… and its key open the save panel", async () => {
  await cancelSavePanel();
  const before = fs.readFileSync(photo);
  const proposed = path.join(dir, "columns_edited.jpg");
  // Not before there is a picture to save: the editor decodes it first.
  await window().evaluate(() => {
    const { decode } = HTMLImageElement.prototype;
    const held = new Promise((resolve) => { window.__showPictures = resolve; });
    HTMLImageElement.prototype.decode = async function late() {
      await held;
      return decode.call(this);
    };
    void held.then(() => { HTMLImageElement.prototype.decode = decode; });
  });
  try {
    await pressEdit(assetId);
    await expect(saveAsButton()).toBeDisabled();
    await window().keyboard.press("ControlOrMeta+Shift+s");
  } finally {
    await window().evaluate(() => window.__showPictures());
  }
  await waitForEditor(window(), { preview: true });
  expect(await panelAsked()).toEqual([]);

  await window().keyboard.press("ControlOrMeta+Shift+s");
  await expect.poll(panelAsked).toEqual([proposed]);
  // A press that comes before the first panel's answer is in does nothing.
  await expect(async () => {
    await saveAsButton().click();
    expect((await panelAsked()).length).toBeGreaterThan(1);
  }).toPass({ timeout: 10_000 });
  expect(new Set(await panelAsked())).toEqual(new Set([proposed]));
  expect(fs.readFileSync(photo).equals(before)).toBe(true);
  expect(fs.readdirSync(dir).sort()).toEqual(at.files);
  await closeEditor(window());
});

test("a HEIC can't be overwritten: the Save key opens the save panel", async () => {
  await cancelSavePanel();
  const heic = path.join(dir, "IMG_4021.HEIC");
  const before = fs.readFileSync(heic);
  await editInGrid((await rows()).find((r) => r.stem === "IMG_4021").asset_id);
  await dismissToasts();
  await window().getByRole("button", { name: /Flip H/i }).click();
  await expect.poll(async () => (await state()).photo.geometry.orient.flop).toBe(true);
  await expect(overwriteButton()).toBeDisabled();
  await expect(overwriteButton()).toHaveAttribute("title", "Only JPEG, PNG and WebP files can be overwritten");
  await window().keyboard.press("ControlOrMeta+s");
  await expect.poll(panelAsked).toEqual([path.join(dir, "IMG_4021_edited.jpg")]);
  await expect(question()).toHaveCount(0);
  expect(fs.readFileSync(heic).equals(before)).toBe(true);
  await closeEditor(window());
});

test("a repaint after an overwrite, and the compare with it, are of the photo as it was", async () => {
  test.setTimeout(120_000);
  // Copies what it is sent (80-repaint-reference).
  await window().evaluate(async () => {
    await window.mediaWorkspace.updateAiPreferences({ kind: "add", provider: { id: "p_mock", type: "mock", name: "Mock (local)" } });
    await window.mediaWorkspace.setAiProviderToken("p_mock", "mock-token");
  });
  await editInGrid(assetId);
  expect(await look(photo)).toBe("whole, mirrored");
  await window().getByRole("button", { name: /Flip H/i }).click();
  await expect.poll(async () => (await state()).photo.geometry.orient.flop).toBe(true);
  await overwriteButton().click();
  await question().getByRole("button", { name: "Overwrite" }).click();
  await expectSaved();
  expect(await look(photo)).toBe("whole, as it was");
  await dismissToasts();

  await openTool(window(), "repaint");
  await window().getByPlaceholder("Enter a one-time prompt...").fill("make it dusk");
  await window().getByRole("button", { name: "Generate", exact: true }).click();
  const repaint = () => window().evaluate(() => window.mediaWorkspace.getAiRepaintStatus());
  await expect.poll(async () => (await repaint())?.status, { timeout: 30_000 }).toBe("succeeded");
  const made = fs.readdirSync(dir).filter((name) => name.startsWith("columns_ai-repaint_"));
  expect(made).toHaveLength(1); // next to the photo, not next to the copy
  expect(await look(path.join(dir, made[0]))).toBe("whole, mirrored");

  await window().getByTitle("Compare side-by-side").first().click();
  const shown = window().getByTestId("compare-image").first();
  await expect.poll(() => shown.evaluate((img) => img.complete && img.naturalWidth > 0), { timeout: 10_000 }).toBe(true);
  expect(await shown.getAttribute("src")).toContain("edit-originals");
  await window().getByTestId("compare-close").click();
  await closeEditor(window());
});

test("in a narrow window a long name makes room for the buttons", async () => {
  const size = await ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize());
  const minimum = await ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getMinimumSize());
  await openEditorOn(window(), (await rows()).find((r) => r.image_path === path.join(dir, LONG_NAME)));
  try {
    await ctx.app.evaluate(({ BrowserWindow }, height) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setMinimumSize(800, 480);
      win.setSize(900, height);
    }, size[1]);
    await expect.poll(() => window().evaluate(() => window.innerWidth)).toBeLessThanOrEqual(900);
    const title = await window().locator(".editor-header-title").boundingBox();
    const actions = await window().locator(".editor-header-actions").boundingBox();
    const header = await window().locator("[data-layer='editor'] > .h-11").boundingBox();
    expect(header.height).toBe(44);
    expect(title.x + title.width).toBeLessThanOrEqual(actions.x);
    expect(actions.x + actions.width).toBeLessThanOrEqual(header.x + header.width);
    if (process.platform === "darwin") expect(title.x).toBeGreaterThanOrEqual(87.5);
    // And the buttons are not squeezed.
    const [save, overwrite] = [await saveAsButton().boundingBox(), await overwriteButton().boundingBox()];
    expect(save.x + save.width).toBeLessThanOrEqual(overwrite.x);
    expect(Math.max(save.height, overwrite.height)).toBeLessThanOrEqual(28);
  } finally {
    await ctx.app.evaluate(({ BrowserWindow }, was) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setMinimumSize(...was.minimum);
      win.setSize(...was.size);
    }, { size, minimum });
  }
});

// The author's name in a frame is the profile's: another name there is something new to
// overwrite with, as another camera logo is (140-frame-relayout), and what the next
// overwrite writes.
test("a frame with the author's name, the name changed in the profile, is something new to overwrite with", async () => {
  test.setTimeout(120_000);
  await closeEditor(window());
  await dismissToasts();
  const file = path.join(dir, "signed.jpg");
  await sharp({ create: { width: W, height: H, channels: 3, background: { r: 120, g: 120, b: 120 } } }).jpeg({ quality: 95 }).toFile(file);
  await window().evaluate((p) => window.mediaWorkspace.quickRegister(p, null), file);
  let detail;
  await expect.poll(async () => {
    detail = await window().evaluate((p) => window.mediaWorkspace.getAssetDetail(p), file);
    return !!detail?.asset_id;
  }, { timeout: 20_000 }).toBe(true);

  const setAuthor = (author) => window().evaluate((name) => window.mediaWorkspace.saveWatermarkProfile({ author: name }), author);
  // The name as the frame has it, where it is drawn: { text, box } in fractions of the artboard.
  const signature = async () => {
    await window().evaluate(() => window.__afterframeTest.waitForRender());
    const s = await state();
    const own = s.artboardLayers.find(({ kind }) => kind === "own");
    return own ? { text: s.leaves.find((l) => l.id === own.id)?.text, box: own.box } : null;
  };
  // How much of `box` is another shade in one picture than in the other.
  const changedIn = async (a, b, box) => {
    const [pa, pb] = await Promise.all([a, b].map((data) => sharp(data).greyscale().raw().toBuffer({ resolveWithObject: true })));
    expect([pb.info.width, pb.info.height]).toEqual([pa.info.width, pa.info.height]);
    const { width, height } = pa.info;
    const [x0, x1] = [box.x, box.x + box.w].map((f) => Math.round(f * width));
    const [y0, y1] = [box.y, box.y + box.h].map((f) => Math.round(f * height));
    let changed = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (Math.abs(pa.data[y * width + x] - pb.data[y * width + x]) > 60) changed++;
    return changed / ((x1 - x0) * (y1 - y0));
  };

  await setAuthor("Ada Lovelace");
  try {
    await openEditorOn(window(), detail, "artboard");
    await window().evaluate(() => window.__afterframeTest.applyFramePreset("bar-id"));
    await window().locator('[data-token="author"]').click();
    await expect.poll(async () => (await signature())?.text).toBe("Ada Lovelace");
    await overwriteButton().click();
    await question().getByRole("button", { name: "Overwrite" }).click();
    await expectSaved();
    const first = fs.readFileSync(file);
    await dismissToasts();

    // The profile is read again as Properties is come back to from Crop.
    await setAuthor("Grace Hopper");
    await pickTool(window(), "crop");
    await pickTool(window(), "artboard");
    await expect.poll(async () => (await signature())?.text).toBe("Grace Hopper");
    await expect(overwriteButton()).toBeEnabled();
    const { box } = await signature();
    await overwriteButton().click();
    await expectSaved();
    expect(await changedIn(first, fs.readFileSync(file), box)).toBeGreaterThan(0.01);
    await dismissToasts();
    await closeEditor(window());
  } finally {
    await setAuthor("");
  }
});

// Nothing else has what is overwritten: a text on the photo must not cost it who took it.
test("overwritten with a text on it, the photo keeps its author, copyright and the rest of its EXIF", async () => {
  const file = path.join(dir, "authored.jpg");
  await sharp({ create: { width: W, height: H, channels: 3, background: { r: 120, g: 120, b: 120 } } }).jpeg({ quality: 95 }).toFile(file);
  const exif = {
    "IFD0:Make": "Canon", "IFD0:Model": "Canon EOS R6m2", "IFD0:Artist": "林晓", "IFD0:Copyright": "© 2026 林晓",
    "ExifIFD:SerialNumber": "SN0123", "ExifIFD:SubSecTimeOriginal": 45, "ExifIFD:OffsetTimeOriginal": "-05:00",
  };
  writeExif(file, exif);
  expect(readExif(file)).toMatchObject(exif);
  const before = fs.readFileSync(file);
  await window().evaluate((p) => window.mediaWorkspace.quickRegister(p, null), file);
  await openEditorOn(window(), file, "inspect");
  await window().evaluate(() => window.__afterframeTest.addTextLayer("AB"));
  await window().evaluate(() => window.__afterframeTest.waitForRender());
  await overwriteButton().click();
  await question().getByRole("button", { name: "Overwrite" }).click();
  await expectSaved();
  expect(fs.readFileSync(file).equals(before)).toBe(false);
  expect(readExif(file)).toMatchObject({ ...exif, "IFD0:Orientation": 1, "ExifIFD:ExifImageWidth": W, "ExifIFD:ExifImageHeight": H });
  await dismissToasts();
  await closeEditor(window());
});
