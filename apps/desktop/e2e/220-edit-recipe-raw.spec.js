// A RAW is edited from a picture made of it, and that picture can change while the RAW is
// open: its HD preview could not be made and is made after all. The edit, its history and
// what it is of stay (review N27); the picture there was only decides how they are shown.
// With a LUT it is edited from another picture yet, the neutral render of the RAW, and an
// edit saved of that one is opened on that one again. Each system renders a RAW its own way:
// what was saved on the other one is not changed by being opened here.

const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, callToolOk, closeApp, closeEditor, dismissToasts, expectSoundDocument, importAndWait, openEditorOn, openTool, waitForEditor } = require("./helpers/app");
const { writeSyntheticDng } = require("./helpers/images");
const { sqlite } = require("./helpers/sqlite");
const { addSwapLut } = require("./helpers/swapLut");

const ENSURE = "workspace:ensure-hd-previews";
const EDIT_SOURCE = "workspace:raw-edit-source";
const [WIDTH, HEIGHT] = [2048, 1152];
const SENSOR = 1366; // the height of the RAW whose camera's JPEG is cut to 16:9
let ctx;

const call = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const rendered = async () => {
  await call("waitForRender");
  return call("getState");
};
const steps = ({ historyIndex, historyLength }) => [historyIndex, historyLength];
const texts = ({ leaves: layers }) => layers.map(({ text }) => text);
const picture = async () => (await call("getLutState")).sourcePath;
// The size the header gives, whole or of the square cut out of it: the picture's once it
// is decoded, of the RAW's own size with its HD preview.
const fullSize = () => ctx.window.getByText(new RegExp(`^· (${WIDTH}|${HEIGHT}) × ${HEIGHT}`));

// A photo as the library has it now, the RAW whose preview comes late by default.
async function rawRow(name = "late.dng") {
  const rows = await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 50 }));
  return rows.find((row) => path.basename(row.image_path) === name);
}

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "edit-recipe-raw", catalogFixture: "empty" });
  const dir = path.join(ctx.userDataDir, "photos");
  fs.mkdirSync(dir);
  // The camera's JPEG is of the RAW's full size: that is what it is edited from.
  for (const name of ["late.dng", "neutral.dng", "other.dng"]) {
    await writeSyntheticDng(path.join(dir, name), { width: WIDTH, height: HEIGHT, previewWidth: WIDTH, previewHeight: HEIGHT });
  }
  for (const name of ["wide.dng", "sizes.dng"]) {
    await writeSyntheticDng(path.join(dir, name), { width: WIDTH, height: SENSOR, previewWidth: WIDTH, previewHeight: HEIGHT });
  }
  expect((await importAndWait(ctx.mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
});
test.afterAll(() => closeApp(ctx?.app, ctx?.userDataDir));

test("the edit of a RAW stays when its HD preview comes late", async () => {
  test.setTimeout(120_000);
  const { app, window, userDataDir } = ctx;
  await app.evaluate(({ ipcMain }, channel) => {
    globalThis.ensureHd = ipcMain._invokeHandlers.get(channel);
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, () => ({ error: "not now" }));
  }, ENSURE);
  const before = await rawRow();
  expect(before.preview_hd_path).toBeNull();
  await openEditorOn(window, before);
  expect(await picture()).not.toMatch(/previews-hd/); // its thumbnail
  await expect(fullSize()).toHaveCount(0);

  await call("setAspect", "1:1");
  await expect.poll(async () => (await rendered()).photo.geometry.aspect).toBe("1:1");
  await call("addTextLayer", "kept");
  await expect.poll(async () => texts(await rendered())).toEqual(["kept"]);
  const edit = await rendered();
  expect(edit.historyIndex).toBeGreaterThanOrEqual(2);

  // Made after all, and the RAW shown again with the editor still on it, as an agent's
  // show_in_app does with the row there is by then.
  await app.evaluate(({ ipcMain }, channel) => {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, globalThis.ensureHd);
  }, ENSURE);
  await app.evaluate((_electron, file) => globalThis.ensureHd({}, [file]), before.image_path);
  const after = await rawRow();
  expect(after.preview_hd_path).toMatch(/previews-hd/);
  await call("openEditor", after);
  await expect.poll(picture, { timeout: 30_000 }).toMatch(/previews-hd/);
  await expect(fullSize()).toHaveCount(1, { timeout: 30_000 });
  await waitForEditor(window, { preview: true });

  const kept = await rendered();
  expect(steps(kept)).toEqual(steps(edit));
  expect(kept.photo.geometry.aspect).toBe("1:1");
  expect(texts(kept)).toEqual(["kept"]);
  expect(kept.photo.geometry.crop.w * WIDTH).toBeCloseTo(kept.photo.geometry.crop.h * HEIGHT, 0);
  expect(Object.values((await call("getDocument")).sources)).toMatchObject([
    { assetId: before.asset_id, path: before.image_path, s1Aspect: expect.closeTo(WIDTH / HEIGHT, 2) },
  ]);
  await expectSoundDocument(window);

  await call("undo");
  expect(texts(await rendered())).toEqual([]);
  await call("redo");
  expect(texts(await rendered())).toEqual(["kept"]);

  // Saved, it is that edit of the picture that came, at its size.
  const out = path.join(userDataDir, "late.jpg");
  await call("saveAs", out);
  await expect.poll(() => fs.existsSync(out), { timeout: 30_000 }).toBe(true);
  expect(await sharp(out).metadata()).toMatchObject({ width: HEIGHT, height: HEIGHT });
  await closeEditor(window);
});

test("an edit saved of a RAW's neutral render is that picture again when it is opened", async () => {
  test.setTimeout(180_000);
  const { window, userDataDir } = ctx;
  const pack = path.join(userDataDir, "Raw pack");
  fs.mkdirSync(pack);
  // Red and blue change places.
  fs.writeFileSync(path.join(pack, "Swap.cube"), ["LUT_3D_SIZE 2", ...[0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((red) => `${b} ${g} ${red}`)))].join("\n"));
  await window.evaluate((folder) => window.mediaWorkspace.importLuts([folder]), pack);
  const graded = () => expect.poll(async () => (await call("getLutState")).gradedReady, { timeout: 30_000 }).toBe(true);
  const overwrite = window.locator("[data-layer='editor']").getByRole("button", { name: "Overwrite", exact: true });
  const saved = async (name) => {
    const file = path.join(userDataDir, "photos", name);
    await call("saveAs", file);
    await expect.poll(() => fs.existsSync(file), { timeout: 60_000 }).toBe(true);
    return fs.readFileSync(file);
  };

  const raw = await rawRow("neutral.dng");
  await openEditorOn(window, raw, "crop");
  await call("setAspect", "1:1");
  await openTool(window, "lut");
  await expect.poll(picture, { timeout: 60_000 }).toMatch(/raw-edit-cache/);
  await waitForEditor(window, { preview: true, previewTimeout: 60_000 });
  await call("refreshLuts");
  await window.locator("[data-lut-cell][data-lut-group-key*='|'][data-lut-name='Swap']").click();
  await graded();
  const first = await saved("neutral-post.jpg");
  await closeEditor(window);
  const answer = await window.evaluate((id) => window.mediaWorkspace.getEditRecipe(id), (await rawRow("neutral-post.jpg")).asset_id);
  expect(answer.doc.sources.s1).toMatchObject({ assetId: raw.asset_id, rendition: "raw-neutral" });

  // Without a look at the LUTs, which is what asks for that picture of any other RAW.
  expect(await call("openEditor", await rawRow("neutral-post.jpg"), {})).toEqual({ opened: true, editing: "original", reason: null, via: null });
  await waitForEditor(window, { preview: true, previewTimeout: 60_000 });
  expect(await picture()).toMatch(/raw-edit-cache/);
  expect(await rendered()).toMatchObject({ mode: "properties", page: null, panel: "photo" });
  await graded();
  expect((await saved("neutral-again.jpg")).equals(first)).toBe(true);
  await expect(overwrite).toBeDisabled();
  await closeEditor(window);
});

let swap = null; // the LUT's adjustments, once it is in the app
const photoIn = (doc) => doc.artboards[0].children.find(({ id }) => id === "photo");
const overwriteButton = () => ctx.window.locator("[data-layer='editor']").getByRole("button", { name: "Overwrite", exact: true });
const catalog = () => path.join(ctx.catalogDir, "catalog.sqlite3");
const ofRecipe = (id) => `WHERE relation_type = 'edit_source' AND parent_asset_id = '${id}'`;

// The RAW `name` with the LUT on, on its neutral render, cropped, and saved beside it.
async function savedOnRender(name, crop) {
  const { window, userDataDir } = ctx;
  swap ??= await addSwapLut(window, userDataDir);
  await openEditorOn(window, await rawRow(name), "lut");
  await expect.poll(picture, { timeout: 60_000 }).toMatch(/raw-edit-cache/);
  await waitForEditor(window, { preview: true, previewTimeout: 60_000 });
  const doc = await call("getDocument");
  Object.assign(photoIn(doc), { adjustments: swap, geometry: { ...photoIn(doc).geometry, aspect: "free", crop } });
  await call("loadDocument", doc);
  await expect.poll(async () => (await call("getLutState")).gradedReady, { timeout: 30_000 }).toBe(true);
  const output = `${path.parse(name).name}-post.png`;
  const file = path.join(userDataDir, "photos", output);
  await call("saveAs", file);
  await expect.poll(async () => (await rawRow(output))?.asset_id ?? null, { timeout: 60_000 }).toBeTruthy();
  await closeEditor(window);
  return { file, row: await rawRow(output) };
}

// While `run` runs, the neutral render of a RAW is what `made` makes of the app's own answer
// ({ path, … }; null: it can't be made).
async function withRender(made, run) {
  const { app } = ctx;
  await app.evaluate(({ ipcMain }, channel) => {
    globalThis.editSource = ipcMain._invokeHandlers.get(channel);
  }, EDIT_SOURCE);
  await app.evaluate(({ ipcMain }, [channel, answer]) => {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, (event, options) => (options.neutral ? answer : globalThis.editSource(event, options)));
  }, [EDIT_SOURCE, made]);
  try {
    await run();
  } finally {
    await app.evaluate(({ ipcMain }, channel) => {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, globalThis.editSource);
    }, EDIT_SOURCE);
  }
}

// The edit that is open, changed and written over its file, and closed.
// `look()`: what there is to see once it is, while it is still open.
async function changeAndOverwrite(text, look = async () => {}) {
  const { window } = ctx;
  await call("addTextLayer", text);
  await expect(overwriteButton()).toBeEnabled({ timeout: 30_000 });
  await dismissToasts(window);
  await overwriteButton().click();
  await window.locator("[data-layer='confirm']").getByRole("button", { name: "Overwrite" }).click();
  await expect(window.getByTestId("toast-card").filter({ hasText: /^Saved/ })).toHaveCount(1, { timeout: 30_000 });
  await look();
  await closeEditor(window);
  await dismissToasts(window);
}

// Crop's Reset goes to all of the picture there is, not of one the edit was saved on.
async function expectResetToAll() {
  const { window } = ctx;
  await openTool(window, "crop");
  await window.getByRole("button", { name: "Reset", exact: true }).click();
  await expect.poll(async () => (await rendered()).photo.geometry.crop).toEqual({ cx: 0.5, cy: 0.5, w: 1, h: 1 });
}

async function openSaved(row) {
  const { window } = ctx;
  await dismissToasts(window);
  expect(await call("openEditor", row, {})).toMatchObject({ opened: true, editing: "original" });
  await waitForEditor(window, { preview: true, previewTimeout: 60_000 });
}

// Opens the edit of `row` (savedOnRender's), saying `words`, and closes it with nothing done to
// it: it was not Edited, there was nothing to overwrite its file with and nothing was asked, and
// the file and what is stored of it are as they were. `look()`: what else there is to see of it.
async function expectUntouched({ file, row }, words, look = async () => {}) {
  const { window } = ctx;
  const held = () => [fs.readFileSync(file).toString("base64"), fs.statSync(file).mtimeMs, sqlite(catalog(), `SELECT recipe_json FROM asset_links ${ofRecipe(row.asset_id)};`)];
  const before = held();
  expect(before[2]).toContain("raw-neutral");
  await dismissToasts(window);
  expect(await call("openEditor", row, {})).toEqual({ opened: true, editing: "original", reason: null, via: null });
  await waitForEditor(window, { preview: true, previewTimeout: 60_000 });
  await expect(window.getByTestId("toast-card").filter({ hasText: words })).toBeVisible();
  expect(steps(await rendered())).toEqual([0, 1]);
  await expect(window.locator(".editor-header-title")).not.toContainText("Edited");
  await look();
  await expect(overwriteButton()).toBeDisabled();
  // What the file holds is known once an edit can be written over it: the one as it opened can't.
  await call("addTextLayer", "mine");
  await expect(overwriteButton()).toBeEnabled({ timeout: 30_000 });
  await expect(window.locator(".editor-header-title")).toContainText("Edited");
  await call("undo");
  await expect(overwriteButton()).toBeDisabled();
  await expect(window.locator(".editor-header-title")).not.toContainText("Edited");
  await expectSoundDocument(window);
  await window.getByTitle("Close editor (Esc)").click();
  await expect(window.locator("[data-layer='editor']")).toHaveCount(0);
  await expect(window.locator("[data-layer='confirm']")).toHaveCount(0);
  expect(held()).toEqual(before);
}

test("an edit saved on the other system is on the render there is here, says so, and is no change until something is done", async () => {
  test.setTimeout(180_000);
  const { window } = ctx;
  const isWindows = process.platform === "win32";
  const saved = await savedOnRender("other.dng", { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 });
  const rendererOf = async () => (await window.evaluate((id) => window.mediaWorkspace.getEditRecipe(id), saved.row.asset_id)).doc.sources.s1.renderer;
  expect(await rendererOf()).toBe(isWindows ? "libraw" : "image-io");
  // As one from there has it. A Mac said nothing of it while it was the only one with such edits.
  sqlite(catalog(), `UPDATE asset_links SET recipe_json = ${isWindows ? "json_remove(recipe_json, '$.doc.sources.s1.renderer')" : "json_set(recipe_json, '$.doc.sources.s1.renderer', 'libraw')"} ${ofRecipe(saved.row.asset_id)};`);
  const there = isWindows ? "on a Mac" : "on Windows";

  await expectUntouched(saved, `This edit was saved ${there}.`, async () => {
    expect(await picture()).toMatch(/raw-edit-cache/);
    await openTool(window, "lut");
    await expect(window.getByTestId("lut-base")).toHaveAttribute("data-base", isWindows ? "libraw" : "apple");
    await expect(window.getByTestId("lut-saved-on")).toHaveText(`Saved ${there}: it can look brighter or darker here.`);
  });

  // Changed and written over the file, it is this system's.
  await openSaved(saved.row);
  const before = fs.readFileSync(saved.file);
  await openTool(window, "lut");
  await expect(window.getByTestId("lut-saved-on")).toBeVisible();
  await changeAndOverwrite("mine", async () => {
    await openTool(window, "lut"); // the words that were put on took its place
    await expect(window.getByTestId("lut-base")).toBeVisible();
    await expect(window.getByTestId("lut-saved-on")).toHaveCount(0);
  });
  expect(fs.readFileSync(saved.file).equals(before)).toBe(false);
  expect(await rendererOf()).toBe(isWindows ? "libraw" : "image-io");
  await openSaved(await rawRow("other-post.png"));
  await openTool(window, "lut");
  await expect(window.getByTestId("lut-base")).toBeVisible();
  await expect(window.getByTestId("lut-saved-on")).toHaveCount(0);
  await expect(window.getByTestId("toast-card").filter({ hasText: "This edit was saved" })).toHaveCount(0);
  await closeEditor(window);
});

// And one can come to a computer that can't make the render at all: LibRaw, which is what there
// is on Windows, doesn't read every RAW.
test("an edit saved of a RAW's neutral render is on the camera's JPEG where that can't be made, over the same of the picture, and says so", async () => {
  test.setTimeout(180_000);
  const { window, mcpPort } = ctx;
  const crop = { cx: 0.45, cy: 0.4, w: 0.3, h: 0.3 };
  const edit = await savedOnRender("wide.dng", crop);
  const { file, row: saved } = edit;
  const size = { width: Math.round(crop.w * WIDTH), height: Math.round(crop.h * SENSOR) };
  const sizeOf = async (at) => {
    const { width, height } = await sharp(at).metadata();
    return { width, height };
  };
  expect(await sizeOf(file)).toEqual(size);

  // An agent draws it again on that render, LUT and all.
  const { recipe } = await window.evaluate((id) => window.mediaWorkspace.getEditRecipe(id), saved.asset_id);
  expect(Object.values(recipe.doc.sources)).toMatchObject([{ rendition: "raw-neutral", s1Aspect: expect.closeTo(WIDTH / SENSOR, 2) }]);
  const drawn = await callToolOk(mcpPort, "edit_asset", { asset_id: saved.asset_id, recipe });
  expect(drawn).toMatchObject(size);
  const [again, before] = await Promise.all([drawn.path, file].map((at) => sharp(at).stats()));
  expect(again.channels.map(({ mean }) => Math.round(mean))).toEqual(before.channels.map(({ mean }) => Math.round(mean)));

  await withRender(null, async () => {
    await expectUntouched(edit, "This RAW can’t be rendered here", async () => {
      expect(await picture()).toMatch(/previews-hd/);
      const { photo: { geometry } } = await rendered();
      const taller = SENSOR / HEIGHT; // as wide, with more above and below
      expect(geometry.crop).toEqual({ cx: expect.closeTo(0.45, 3), cy: expect.closeTo(0.5 - 0.1 * taller, 3), w: expect.closeTo(0.3, 3), h: expect.closeTo(0.3 * taller, 3) });
      expect(photoIn(await call("getDocument")).adjustments[0].lut.name).toBe("Swap");
    });
    await openSaved(saved);
    await expectResetToAll();
    await closeEditor(window);
  });
});

// The same RAW is rendered at another size there: here all of the sensor, there with the cut the
// camera was set to.
test("an edit saved by turns on two systems whose renders are of different sizes stays on the same of the picture", async () => {
  test.setTimeout(240_000);
  const { window, userDataDir } = ctx;
  const crop = { cx: 0.45, cy: 0.4, w: 0.3, h: 0.3 };
  const near = (box) => Object.fromEntries(Object.entries(box).map(([key, value]) => [key, expect.closeTo(value, 3)]));
  const { row } = await savedOnRender("sizes.dng", crop);
  const source = async () => (await window.evaluate((id) => window.mediaWorkspace.getEditRecipe(id), row.asset_id)).recipe.doc.sources.s1;
  const cache = path.join(userDataDir, "raw-edit-cache");
  const newest = fs.readdirSync(cache).filter((name) => name.endsWith(".jpg")).map((name) => path.join(cache, name)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
  expect(await sharp(newest).metadata()).toMatchObject({ width: WIDTH, height: SENSOR });
  const there = { path: path.join(cache, "there.jpg"), full: true, renderer: process.platform === "win32" ? "libraw" : "image-io" };
  await sharp(newest).extract({ left: 0, top: (SENSOR - HEIGHT) / 2, width: WIDTH, height: HEIGHT }).keepIccProfile().toFile(there.path);

  const taller = SENSOR / HEIGHT;
  const cropThere = near({ cx: 0.45, cy: 0.5 - 0.1 * taller, w: 0.3, h: 0.3 * taller });
  const open = async () => {
    await openSaved(await rawRow("sizes-post.png"));
    return (await rendered()).photo.geometry.crop;
  };
  for (const turn of [1, 2]) {
    await withRender(there, async () => {
      expect(await open()).toEqual(cropThere);
      expect(await picture()).toMatch(/there\.jpg$/);
      await changeAndOverwrite(`there ${turn}`);
    });
    expect((await source()).s1Aspect).toBeCloseTo(WIDTH / HEIGHT, 3);
    expect(await open()).toEqual(near(crop));
    expect(await picture()).not.toMatch(/there\.jpg$/);
    await changeAndOverwrite(`here ${turn}`);
    expect((await source()).s1Aspect).toBeCloseTo(WIDTH / SENSOR, 3);
  }
  await withRender(there, async () => {
    expect(await open()).toEqual(cropThere);
    await expectResetToAll();
    await closeEditor(window);
  });
  expect(await open()).toEqual(near(crop));
  await expectResetToAll();
  await closeEditor(window);
});
