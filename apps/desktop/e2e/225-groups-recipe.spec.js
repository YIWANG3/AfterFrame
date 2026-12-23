// Groups in the recipe an agent gives and gets back: stored, changed, drawn and refused.
//
// And a recipe from before there were any, opened as the edit it was: the one in
// shared/fixtures/rc1-recipe.json was stored by the first build that stores any (main at
// 1f23f341, before a recipe had groups), its paths taken out; rc1-recipe.jpg is the file it
// saved then. Opened here and saved, it is that file again. Neither is made anew when this
// fails: they say what is in libraries already.

const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, waitForEditor, closeEditor, mcpCall, callToolOk, importAndWait } = require("./helpers/app");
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

const tool = (name, args) => callToolOk(ctx.mcpPort, name, args);
const rowOf = async (id) => (await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 100 }))).find(({ asset_id: asset }) => asset === id);
const inGroup = (children, patch) => ({ id: "title", type: "group", kind: "group", name: "Title", children, ...patch });
// The mean difference of two files, of 255.
async function apart(one, other) {
  const { width, height } = await sharp(one).metadata();
  return gridDiff(await fileRaw(one, width, height), await fileRaw(other, width, height)).mean;
}

test("a group an agent makes is stored, read back and changed as a layer is, and drawn as the editor draws it", async () => {
  test.setTimeout(120_000);
  const photo = await assetOf(inDir("photo.jpg"));
  // One over the other: at half of its own each, the one under is seen through the other.
  const words = (text) => ({ type: "text", text, x: 0.5, y: 0.5, size: 0.2, color: "#ffffff", bold: true });
  const loose = await tool("edit_asset", { asset_id: photo, layers: [words("HARBOUR"), { ...words("PIER"), color: "#202020" }] });
  const draw = async (from, change) => {
    const { recipe, read_only: readOnly } = await tool("get_edit_recipe", { asset_id: from.new_asset_id });
    expect(readOnly).toBe(null);
    change(recipe.doc.artboards[0].children[0]);
    const made = await tool("edit_asset", { asset_id: from.new_asset_id, recipe });
    expect(made).toMatchObject({ rebased: true, original_asset_id: photo });
    expect(made.recipe_error).toBeUndefined();
    return made;
  };
  const grouped = await draw(loose, (on) => { on.children = [inGroup(on.children)]; });
  expect(await apart(grouped.path, loose.path)).toBeLessThan(0.05);
  const half = await draw(grouped, (on) => {
    expect(on.children).toEqual([expect.objectContaining({ id: "title", type: "group", name: "Title", opacity: 100, children: [expect.objectContaining({ text: "HARBOUR" }), expect.objectContaining({ text: "PIER" })] })]);
    on.children[0].opacity = 50;
  });
  const each = await draw(grouped, (on) => { for (const layer of on.children[0].children) layer.opacity = 50; });
  expect(await apart(half.path, each.path)).toBeGreaterThan(0.5);

  expect(await call("openEditor", await rowOf(grouped.new_asset_id), { from: "original" })).toEqual({ opened: true, editing: "original", reason: null });
  await waitForEditor(ctx.window, { preview: true });
  const doc = await call("getDocument");
  doc.artboards[0].children[0].children[0].opacity = 50;
  await call("loadDocument", doc);
  await call("saveAs", inDir("half.jpg"));
  await closeEditor(ctx.window);
  expect(await apart(half.path, inDir("half.jpg"))).toBeLessThan(0.05);
});

test("a frame, a wash and a group that cuts off are refused in a group, with where that is, and nothing is written", async () => {
  test.setTimeout(60_000);
  const { results: [framed] } = await tool("apply_frame", { asset_ids: [await assetOf(inDir("photo.jpg"))], template: "bar-id" });
  const { recipe } = await tool("get_edit_recipe", { asset_id: framed.new_asset_id });
  const derived = path.dirname(framed.path);
  const before = fs.readdirSync(derived).sort();
  const refusal = async (change) => {
    const bad = structuredClone(recipe);
    change(bad.doc.artboards[0].children);
    const { isError, content: [{ text }] } = await mcpCall(ctx.mcpPort, "tools/call", { name: "edit_asset", arguments: { asset_id: framed.new_asset_id, recipe: bad } });
    expect(isError, text).toBe(true);
    return text;
  };
  const wash = { id: "wash", type: "shape", shape: "wash", mode: "solid", color: "#000000" };
  const place = { h: { edge: "left", d: 0 }, v: { edge: "top", d: 0 }, of: "parent" };
  const at = "recipe.doc.artboards[0].children";
  const why = "never in a group (layer)";
  const frame = await refusal((over) => { over[1] = inGroup([over[1]]); });
  expect(frame).toContain(`${at}[1].children[0]: `);
  expect(frame).toContain(why);
  expect(await refusal((over) => { over.push(inGroup([wash])); })).toContain(`${at}[2].children[0]: `);
  expect(await refusal((over) => { over[0].children.push(inGroup([wash])); })).toContain(`${at}[0].children[0].children[0]: `);
  const text = { id: "words", type: "text", text: "cut", place };
  expect(await refusal((over) => { over.push(inGroup([text], { kind: "clip", width: 0.2, height: 0.2, place })); })).toContain(`${at}[2]: `);
  expect(await refusal((over) => { over.push(inGroup([])); })).toContain(`${at}[2].children: a group has a layer in it`);
  // Nor one taken onto the photo from beside it, with the place it had there.
  expect(await refusal((over) => { over[0].children.push(inGroup([{ ...text, anchor: { u: 0.5, v: 0.5 } }])); })).toContain(`${at}[0].children[0].children[0].place: `);
  expect(fs.readdirSync(derived).sort()).toEqual(before);
});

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
