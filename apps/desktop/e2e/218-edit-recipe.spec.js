// A file the editor or an agent saves has its recipe in the library: the document it was
// made of, for it to be edited again from its original. Here what the app leaves in the
// catalog and in edit-assets by each way of saving, and what is said where it leaves none.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, waitForEditor, closeEditor, dismissToasts, callToolOk, importAndWait } = require("./helpers/app");
const { sqlite } = require("./helpers/sqlite");
const { fingerprintOf } = require("../electron/editRecipes");

const [WIDTH, HEIGHT] = [1200, 800];
const CUT = { crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } };
let ctx;
let dir;

const call = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const assetOf = (file) => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((detail) => detail?.asset_id ?? null), file);
const inDir = (name) => path.join(dir, name);

// The photo and the recipe an output has in the catalog, null for one with none.
async function rowOf(file) {
  const id = await assetOf(file);
  expect(id, `${file} is in the library`).toBeTruthy();
  const row = sqlite(path.join(ctx.catalogDir, "catalog.sqlite3"),
    `SELECT child_asset_id, recipe_json FROM asset_links WHERE relation_type = 'edit_source' AND parent_asset_id = '${id}';`, { separator: "\t" });
  const at = row.indexOf("\t");
  return at < 0 ? null : { id, source: row.slice(0, at), recipe: JSON.parse(row.slice(at + 1)) };
}

// What of every recipe holds: it is of the photo as it is on the disk and of the file as it
// was written, its pictures are in the library under their hashes, and it can be opened.
async function expectSound(row, file, photo) {
  const { recipe } = row;
  const { width, height } = await sharp(file).metadata();
  expect(recipe.file).toMatchObject({ width, height, fingerprint: await fingerprintOf(file) });
  const photoId = await assetOf(photo);
  expect(row.source).toBe(photoId);
  expect(recipe.doc.sources.s1).toMatchObject({ assetId: photoId, rendition: "original", orientation: 1, fingerprint: await fingerprintOf(photo) });
  for (const name of recipe.assets) {
    const bytes = fs.readFileSync(path.join(ctx.catalogDir, "edit-assets", name.slice(0, 2), name));
    expect(crypto.createHash("sha1").update(bytes).digest("hex")).toBe(path.parse(name).name);
  }
  expect(JSON.stringify(recipe)).not.toContain("data:");
  const read = await ctx.window.evaluate((id) => window.mediaWorkspace.getEditRecipe(id), row.id);
  expect(read).toMatchObject({ readOnly: null });
}

// The open edit saved as `name` beside the photo: the toast that says so.
async function saveAs(name) {
  await dismissToasts(ctx.window);
  await ctx.app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, inDir(name));
  await ctx.window.getByRole("button", { name: /^Save As…$/ }).click();
  const toast = ctx.window.getByTestId("toast-card").filter({ hasText: /^Saved/ });
  await expect(toast).toHaveCount(1, { timeout: 30_000 });
  return toast;
}

async function openPhoto(name) {
  const rows = await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 50 }));
  await openEditorOn(ctx.window, rows.find(({ image_path: file }) => path.basename(file) === name));
  await waitForEditor(ctx.window);
}

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "edit-recipe", catalogFixture: "empty" });
  dir = path.join(ctx.userDataDir, "photos");
  fs.mkdirSync(dir);
  for (const [name, background] of [["harbour.jpg", "#286eaa"], ["removed.jpg", "#aa6e28"]]) {
    await sharp({ create: { width: WIDTH, height: HEIGHT, channels: 3, background } }).jpeg().toFile(inDir(name));
  }
  expect((await importAndWait(ctx.mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
  // Beside the photos, and no photo of the library.
  await sharp({ create: { width: 64, height: 48, channels: 4, background: "#ffcc00" } }).png().toFile(inDir("star.png"));
});
test.afterAll(() => closeApp(ctx?.app, ctx?.userDataDir));

test("what the editor saves has its recipe: drawn, cut from the file, and each slice its own", async () => {
  test.setTimeout(120_000);
  const photo = inDir("harbour.jpg");
  await openPhoto("harbour.jpg");
  await call("loadRecipe", { geometry: CUT, layers: [{ type: "text", text: "kept", x: 0.5, y: 0.5 }, { type: "sticker", path: inDir("star.png"), x: 0.2, y: 0.2, scale: 0.1 }] });
  await expect(await saveAs("drawn.jpg")).toContainText("drawn.jpg");
  const drawn = await rowOf(inDir("drawn.jpg"));
  await expectSound(drawn, inDir("drawn.jpg"), photo);
  expect(drawn.recipe.render).toMatchObject({ route: "canvas", app: require("../package.json").version });
  expect(drawn.recipe.provenance).toMatchObject({ via: "editor" });
  const [{ children }] = drawn.recipe.doc.artboards[0].children;
  expect(children.map(({ type, text }) => [type, text])).toEqual([["text", "kept"], ["image", undefined]]);
  const star = crypto.createHash("sha1").update(fs.readFileSync(inDir("star.png"))).digest("hex");
  expect(drawn.recipe.assets).toEqual([`${star}.png`]);

  await call("loadRecipe", { geometry: CUT });
  await saveAs("cut.jpg");
  const cut = await rowOf(inDir("cut.jpg"));
  await expectSound(cut, inDir("cut.jpg"), photo);
  expect(cut.recipe.render.route).toBe("sharp");
  expect(cut.recipe.file).toMatchObject({ width: WIDTH / 2, height: HEIGHT / 2, slice: null });

  const panels = await call("exportSplit", dir, false);
  expect(panels.length).toBeGreaterThan(1);
  for (const { path: file, index } of panels) {
    const row = await rowOf(file);
    await expectSound(row, file, photo);
    expect(row.recipe.file.slice).toEqual({ index, count: panels.length });
  }
  await closeEditor(ctx.window);
});

test("what an agent saves has its recipe, from every tool that makes a version of a photo", async () => {
  test.setTimeout(120_000);
  const photo = inDir("harbour.jpg");
  const id = await assetOf(photo);
  const tool = (name, args) => callToolOk(ctx.mcpPort, name, args);
  const { results: [cut] } = await tool("crop_assets", { asset_ids: [id], ratio: "1:1" });
  const { results: [framed] } = await tool("apply_frame", { asset_ids: [id], template: "bar-id" });
  const edited = await tool("edit_asset", { asset_id: id, layers: [{ type: "text", text: "agent" }] });
  const texted = await tool("add_text", { asset_id: id, text: "agent" });
  for (const [made, via] of [[cut, "crop"], [framed, "agent"], [edited, "agent"], [texted, "agent"]]) {
    expect(made.error).toBeUndefined();
    expect(made.recipe_error).toBeUndefined();
    const row = await rowOf(made.path);
    await expectSound(row, made.path, photo);
    expect(row.recipe.provenance.via).toBe(via);
  }
});

test("a photo that has left the library is saved without one, and the app says so", async () => {
  await openPhoto("removed.jpg");
  await call("loadRecipe", { geometry: CUT });
  const toast = await saveAs("of-removed.jpg");
  await expect(toast).toContainText("of-removed.jpg");
  expect(await rowOf(inDir("of-removed.jpg"))).not.toBeNull();
  await callToolOk(ctx.mcpPort, "delete_assets", { asset_ids: [await assetOf(inDir("removed.jpg"))] });
  // Over the first: the recipe that was of that one goes with it.
  await call("loadRecipe", { geometry: { quarter_turns: 1 } });
  await expect(await saveAs("of-removed.jpg")).toContainText("it can’t be edited from the original later.");
  expect(await rowOf(inDir("of-removed.jpg"))).toBeNull();
});
