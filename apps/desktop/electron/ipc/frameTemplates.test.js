// The list of the user's templates is read, changed and written whole.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { register } = require("./frameTemplates");

test("the list is the last that was asked for; one that can't be read is an error, not an empty list to be saved over it", async (t) => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-templates-"));
  t.after(() => fs.rmSync(userData, { recursive: true, force: true }));
  const handlers = {};
  register({ app: { getPath: () => userData }, ipcMain: { handle: (name, run) => { handlers[name] = run; } }, readAppSettings: () => ({}) });
  const list = async () => (await handlers["app:frame-templates"]()).map(({ id }) => id);

  assert.deepEqual(await list(), [], "none yet");
  await handlers["app:save-frame-templates"](null, [{ id: "user:a", name: "A", kind: "layers", layers: [] }]);
  assert.deepEqual(await list(), ["user:a"]);

  // One that is being written is there already.
  const saving = handlers["app:save-frame-templates"](null, ["user:b", "user:a"].map((id) => ({ id, name: id, kind: "layers", layers: [] })));
  assert.deepEqual(await list(), ["user:b", "user:a"]);
  await saving;
  assert.deepEqual(await list(), ["user:b", "user:a"]);

  const { readFileSync } = fs;
  t.mock.method(fs, "readFileSync", (file, ...rest) => {
    if (path.basename(String(file)) === "frame-templates.json") throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
    return readFileSync(file, ...rest);
  });
  await assert.rejects(list(), { code: "EBUSY" });
});
