const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { register } = require("./assets");

test("a saved file is registered with what it is made of, and with its recipe, none, or nothing said of one", async () => {
  const handlers = new Map();
  const told = [];
  const allowed = [];
  register({
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn), on() {} },
    services: {}, commands: { quickRegister: async (options) => { told.push(options); return { asset_id: "a1" }; } },
    media: { addAllowedMediaDir: (dir) => allowed.push(dir) }, catalog: { state: () => ({ currentCatalogPath: "/one.afcatalog" }) }, getUserDataPath: () => "/data",
  });
  const call = (...args) => handlers.get("workspace:quick-register")({}, ...args);
  const file = path.join("/photos", "b.jpg");
  const recipe = { kind: "afterframe.edit-recipe" };
  assert.deepEqual(await call(file, "/photos/a.jpg", { editRecipe: recipe }), { asset_id: "a1" });
  await call(file, null, { collageSourceIds: ["x"], editRecipe: null });
  await call(file, "/photos/a.jpg");
  await call(file, null, null);
  assert.deepEqual(told, [
    { imagePath: file, originPath: "/photos/a.jpg", collageSourceIds: undefined, editRecipe: recipe },
    { imagePath: file, originPath: null, collageSourceIds: ["x"], editRecipe: null },
    { imagePath: file, originPath: "/photos/a.jpg", collageSourceIds: undefined, editRecipe: undefined },
    { imagePath: file, originPath: null, collageSourceIds: undefined, editRecipe: undefined },
  ]);
  assert.deepEqual(new Set(allowed), new Set([path.dirname(file)]));
  assert.equal(await call(null), null);
  // Of another library than the one that is open by now.
  assert.equal(await call(file, null, { catalogPath: "/two.afcatalog" }), null);
  assert.equal(told.length, 4);
  assert.deepEqual(await call(file, null, { catalogPath: "/one.afcatalog" }), { asset_id: "a1" });
  assert.deepEqual(told[4], { imagePath: file, originPath: null, collageSourceIds: undefined, editRecipe: undefined });
});

test("a file picked for a photo is linked in the library it was picked in, or not at all", async () => {
  const handlers = new Map();
  const linked = [];
  const library = { currentCatalogPath: "/one.afcatalog", catalogHasDb: () => true };
  let whilePicking = () => {};
  register({
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn), on() {} },
    services: {}, t: () => (key) => key, BrowserWindow: { getFocusedWindow: () => null },
    dialog: { showOpenDialog: async () => { whilePicking(); return { canceled: false, filePaths: ["/new/a.jpg"] }; } },
    commands: { relinkAsset: async (options) => { linked.push([library.currentCatalogPath, options]); return { status: "relinked", new_path: options.newPath }; } },
    media: { addAllowedMediaDir() {} }, catalog: { state: () => library }, getUserDataPath: () => "/data",
  });
  const relink = (options) => handlers.get("workspace:relink-asset")({}, options);

  assert.equal((await relink({ assetId: "a" })).status, "relinked");
  assert.deepEqual(linked.splice(0), [["/one.afcatalog", { assetId: "a", newPath: "/new/a.jpg", force: false }]]);

  whilePicking = () => { library.currentCatalogPath = "/two.afcatalog"; };
  assert.deepEqual(await relink({ assetId: "a" }), { status: "cancelled" });
  assert.deepEqual(linked, []);

  // No library open: nothing is asked, nothing linked.
  library.currentCatalogPath = null;
  whilePicking = () => assert.fail("asked for a file");
  assert.equal(await relink({ assetId: "a" }), null);
  assert.deepEqual(linked, []);
});
