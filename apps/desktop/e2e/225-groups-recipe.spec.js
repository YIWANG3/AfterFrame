// A recipe in the library is opened by every later version as the edit it was. The one in
// shared/fixtures/rc1-recipe.json was stored by the first build that stores any (main at
// 1f23f341, before a recipe had groups), its paths taken out; rc1-recipe.jpg is the file it
// saved then. Opened here and saved, it is that file again. Neither is made anew when this
// fails: they say what is in libraries already.

const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, openEditorOn, waitForEditor, closeEditor, callToolOk, importAndWait } = require("./helpers/app");
const { fileRaw, gridDiff, writeGradient } = require("./helpers/parity");
const { sqlite } = require("./helpers/sqlite");

const FIXTURES = path.join(__dirname, "../shared/fixtures");
const OF_RC1 = JSON.parse(fs.readFileSync(path.join(FIXTURES, "rc1-recipe.json"), "utf8"));

let ctx;
let dir;
const inDir = (name) => path.join(dir, name);
const call = (name, ...args) => ctx.window.evaluate(([n, a]) => window.__afterframeTest[n](...a), [name, args]);
const assetOf = (file) => ctx.window.evaluate((p) => window.mediaWorkspace.getAssetDetail(p).then((detail) => detail?.asset_id ?? null), file);
const catalog = (sql) => sqlite(path.join(ctx.catalogDir, "catalog.sqlite3"), sql);
const recipeOf = (id) => JSON.parse(catalog(`SELECT recipe_json FROM asset_links WHERE relation_type = 'edit_source' AND parent_asset_id = '${id}';`));

test.beforeAll(async () => {
  ctx = await launchApp({ testName: "groups-recipe", catalogFixture: "empty" });
  dir = path.join(fs.realpathSync.native(ctx.userDataDir), "photos");
  fs.mkdirSync(dir);
  // The photo that recipe is of, as it was made for it: its template says the camera's data.
  const gradient = path.join(ctx.userDataDir, "gradient.png");
  await writeGradient(gradient, { width: 1200, height: 800 });
  await sharp(gradient).withExif({
    IFD0: { Make: "Canon", Model: "Canon EOS R6m2" },
    IFD2: { LensModel: "RF50mm F1.8 STM", FNumber: "28/10", ExposureTime: "1/250", ISOSpeedRatings: "400", FocalLength: "50/1" },
  }).jpeg({ quality: 95 }).toFile(inDir("photo.jpg"));
  expect((await importAndWait(ctx.mcpPort, { image_dirs: [dir] })).status).toBe("succeeded");
});
test.afterAll(() => closeApp(ctx?.app, ctx?.userDataDir));

test("a recipe the first version that stores one left opens as that edit, and is saved as the file it was", async () => {
  test.setTimeout(120_000);
  // In the library as that version had it: in the place of another edit's of the photo, whose
  // file and photo it is of here.
  const { new_asset_id: id } = await callToolOk(ctx.mcpPort, "edit_asset", { asset_id: await assetOf(inDir("photo.jpg")), layers: [{ type: "text", text: "another", x: 0.5, y: 0.5 }] });
  const { doc: { sources }, file } = recipeOf(id);
  const stored = { ...OF_RC1.recipe, doc: { ...OF_RC1.recipe.doc, sources }, file };
  catalog(`UPDATE asset_links SET recipe_json = '${JSON.stringify(stored).replaceAll("'", "''")}' WHERE relation_type = 'edit_source' AND parent_asset_id = '${id}';`);
  for (const [name, bytes] of Object.entries(OF_RC1.pictures)) {
    const kept = path.join(ctx.catalogDir, "edit-assets", name.slice(0, 2), name);
    fs.mkdirSync(path.dirname(kept), { recursive: true });
    fs.writeFileSync(kept, Buffer.from(bytes, "base64"));
  }

  const rows = await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 100 }));
  expect(await call("openEditor", rows.find(({ asset_id: asset }) => asset === id), { from: "original" })).toEqual({ opened: true, editing: "original", reason: null });
  await waitForEditor(ctx.window, { preview: true });
  await call("saveAs", inDir("again.jpg"));
  await closeEditor(ctx.window);

  // The edit is stored as it was: not a field of it is another, but for the panels' ratio,
  // the last one picked where an edit has none.
  const again = recipeOf(await assetOf(inDir("again.jpg")));
  const editOf = ({ doc: { artboards: [board], ...doc } }) => ({ ...doc, sources: null, artboards: [{ ...board, slices: null }] });
  expect(editOf(again)).toEqual(editOf(OF_RC1.recipe));
  expect(again.assets).toEqual(OF_RC1.recipe.assets);
  const { width, height } = OF_RC1.recipe.file;
  expect(again.file).toMatchObject({ width, height });
  // And drawn as it was. On the Mac that file is of, it is the same bytes; drawn without its
  // GPU, a mean of 0.3 and a cell of 7. Its line of words 4 thousandths to the side is a cell
  // of 35, the picture turned 2 degrees more one of 15, the wash 5 % fainter a mean of 1.1.
  const [now, then] = await Promise.all([inDir("again.jpg"), path.join(FIXTURES, "rc1-recipe.jpg")].map((from) => fileRaw(from, width, height)));
  const apart = gridDiff(now, then);
  expect(apart.mean, JSON.stringify(apart)).toBeLessThan(0.7);
  expect(apart.max, JSON.stringify(apart)).toBeLessThan(12);
});
