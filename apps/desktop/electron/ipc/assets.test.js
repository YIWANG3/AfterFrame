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
    media: { addAllowedMediaDir: (dir) => allowed.push(dir) }, catalog: { state: () => ({}) }, getUserDataPath: () => "/data",
  });
  const call = (...args) => handlers.get("workspace:quick-register")({}, ...args);
  const file = path.join("/photos", "b.jpg");
  const recipe = { kind: "afterframe.edit-recipe" };
  assert.deepEqual(await call(file, "/photos/a.jpg", { editRecipe: recipe }), { asset_id: "a1" });
  await call(file, null, { collageSourceIds: ["x"], editRecipe: null });
  await call(file, "/photos/a.jpg");
  await call(file, null, null);
  await call(file, null, ["x", "y"]); // how the collage gives them
  assert.deepEqual(told, [
    { imagePath: file, originPath: "/photos/a.jpg", collageSourceIds: undefined, editRecipe: recipe },
    { imagePath: file, originPath: null, collageSourceIds: ["x"], editRecipe: null },
    { imagePath: file, originPath: "/photos/a.jpg", collageSourceIds: undefined, editRecipe: undefined },
    { imagePath: file, originPath: null, collageSourceIds: undefined, editRecipe: undefined },
    { imagePath: file, originPath: null, collageSourceIds: ["x", "y"], editRecipe: undefined },
  ]);
  assert.deepEqual(new Set(allowed), new Set([path.dirname(file)]));
  assert.equal(await call(null), null);
});
