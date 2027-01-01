// A RAW is edited from a picture made of it, and that picture can change while the RAW is
// open: its HD preview could not be made and is made after all. The edit, its history and
// what it is of stay (review N27); the picture there was only decides how they are shown.
// With a LUT it is edited from another picture yet, the neutral render of the RAW, and an
// edit saved of that one is opened on that one again.

const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, closeEditor, expectSoundDocument, importAndWait, lacks, openEditorOn, openTool, waitForEditor } = require("./helpers/app");
const { writeSyntheticDng } = require("./helpers/images");

const ENSURE = "workspace:ensure-hd-previews";
const [WIDTH, HEIGHT] = [2048, 1152];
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
  for (const name of ["late.dng", "neutral.dng"]) {
    await writeSyntheticDng(path.join(dir, name), { width: WIDTH, height: HEIGHT, previewWidth: WIDTH, previewHeight: HEIGHT });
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
  test.skip(lacks("lutRaw"), "a RAW takes no LUT here, which is what its neutral render is for");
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
