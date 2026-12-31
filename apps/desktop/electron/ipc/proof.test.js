const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { register, systemFolders } = require("./proof");

const ROW = { id: "a1", name: "Matte", source: "system", space: "RGB", path: "/profiles/matte.icc" };

function setup({ rows = [ROW], picked = { canceled: true, filePaths: [] }, table } = {}) {
  const handlers = new Map();
  const at = { rows, asked: [], imports: [], options: null };
  register({
    app: { getPath: () => "/user" },
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    platform: "darwin",
    folders: ["/profiles"],
    t: () => (key) => key,
    dialogs: { showOpenDialogFor: async (_event, options) => { at.options = options; return picked; } },
    commands: {
      proofProfiles: async (where) => { at.where = where; return at.rows; },
      proofImport: async (given) => { at.imports.push(given); return { id: "b2", name: "Fine Art" }; },
      proofTable: async (given) => {
        at.asked.push(given);
        return table ? table(given) : { size: 2, table: Buffer.from([1, 2, 3, 4]).toString("base64") };
      },
    },
  });
  at.call = (channel, ...args) => handlers.get(channel)({}, ...args);
  return at;
}

test("the page is told what the profiles are called, not where they are", async () => {
  const at = setup();
  assert.deepEqual(await at.call("app:proof-profiles"), [{ id: "a1", name: "Matte", source: "system", space: "RGB" }]);
  assert.deepEqual(at.where, { imported: path.join("/user", "afterframe", "proof-profiles"), folders: ["/profiles"] });
});

test("a remembered profile's table comes without the list having been asked for", async () => {
  const at = setup();
  const answer = await at.call("app:proof-table", { id: "a1", intent: "perceptual", paper: true });
  assert.deepEqual([...answer.table], [1, 2, 3, 4]);
  assert.deepEqual(at.asked, [{ id: "a1", path: "/profiles/matte.icc", intent: "perceptual", paper: true }]);
  // Anything else than the two is the default.
  await at.call("app:proof-table", { id: "a1", intent: "--help" });
  assert.deepEqual(at.asked[1], { id: "a1", path: "/profiles/matte.icc", intent: "relative", paper: false });
});

test("a profile that moved is found again, and one that went is missing", async () => {
  const at = setup({ table: ({ path: file }) => (file === "/new/matte.icc" ? { size: 2, table: "" } : { problem: "missing" }) });
  await at.call("app:proof-profiles");
  at.rows = [{ ...ROW, path: "/new/matte.icc" }];
  assert.equal((await at.call("app:proof-table", { id: "a1" })).size, 2);
  at.rows = [];
  assert.deepEqual(await setup({ rows: [] }).call("app:proof-table", { id: "a1" }), { problem: "missing" });
  assert.deepEqual(await at.call("app:proof-table", {}), { problem: "missing" });
});

test("importing asks for a file, and does nothing without one", async () => {
  const cancelled = setup();
  assert.equal(await cancelled.call("app:proof-import"), null);
  assert.deepEqual(cancelled.options.filters, [{ name: "ICC", extensions: ["icc", "icm"] }]);
  assert.deepEqual(cancelled.imports, []);
  const at = setup({ picked: { canceled: false, filePaths: ["/dl/Fine Art.icc"] } });
  assert.deepEqual(await at.call("app:proof-import"), { id: "b2", name: "Fine Art" });
  assert.deepEqual(at.imports, [{ source: "/dl/Fine Art.icc", imported: path.join("/user", "afterframe", "proof-profiles") }]);
});

test("where each system keeps its profiles", () => {
  assert.deepEqual(systemFolders({ platform: "darwin", env: {}, home: "/Users/me" }).length, 3);
  assert.deepEqual(systemFolders({ platform: "win32", env: { SystemRoot: "D:\\Win" } }), ["D:\\Win\\System32\\spool\\drivers\\color"]);
  assert.deepEqual(systemFolders({ platform: "linux", env: {} }), []);
  assert.deepEqual(systemFolders({ platform: "darwin", env: { AFTERFRAME_PROOF_FOLDERS: "" } }), []);
  assert.deepEqual(systemFolders({ platform: "darwin", env: { AFTERFRAME_PROOF_FOLDERS: ["/a", "/b"].join(path.delimiter) } }), ["/a", "/b"]);
});
