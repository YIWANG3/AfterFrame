const test = require("node:test");
const assert = require("node:assert/strict");

const { register } = require("./browse");

function setup(isTakingIn) {
  const handlers = new Map();
  const refreshed = [];
  register({
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    commands: {
      refreshAssets: async (paths) => {
        refreshed.push(paths);
        return { requested: paths.length, refreshed: paths.length, deferred: 0, failed: 0 };
      },
    },
    catalog: { state: () => ({ currentCatalogPath: "/lib.afcatalog", catalogHasDb: () => true }) },
    heldOriginals: { isTakingIn },
  });
  return { refreshed, refresh: (paths) => handlers.get("workspace:refresh-assets")({}, paths) };
}

test("refresh-assets leaves a photo that is being overwritten to that overwrite, for later", async () => {
  const { refreshed, refresh } = setup((file) => file === "/edited.jpg");
  assert.deepEqual(await refresh(["/a.jpg", "/edited.jpg"]), { requested: 2, refreshed: 1, deferred: 1, failed: 0 });
  assert.deepEqual(await refresh(["/edited.jpg"]), { requested: 1, refreshed: 0, deferred: 1, failed: 0 });
  assert.deepEqual(await refresh(["/a.jpg", "/a.jpg"]), { requested: 1, refreshed: 1, deferred: 0, failed: 0 });
  assert.deepEqual(refreshed, [["/a.jpg"], ["/a.jpg"]]);
});

test("ensure-previews makes nothing while an import is queued or runs, and answers with its job", async () => {
  const handlers = new Map();
  const passes = [];
  let latestImport = { job_id: "job_import_1", status: "queued" };
  register({
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    commands: {
      latestJob: async (jobType) => (jobType === "import" ? latestImport : null),
      ensurePreviews: async (paths) => {
        passes.push(paths);
        return { generated: paths.length, skipped: 0, failed: 0, deferred: 0 };
      },
    },
    catalog: { state: () => ({ currentCatalogPath: "/lib.afcatalog", catalogHasDb: () => true }) },
  });
  const ensure = (paths) => handlers.get("workspace:ensure-previews")({}, paths);
  const none = { generated: 0, skipped: 0, failed: 0, deferred: 0 };
  assert.deepEqual(await ensure(["/a.tif", "/b.tif"]), { ...none, importing: "job_import_1" });
  latestImport = { ...latestImport, status: "running" };
  assert.deepEqual(await ensure(["/a.tif"]), { ...none, importing: "job_import_1" });
  assert.deepEqual(passes, []);
  // Over, however it ended: the thumbnails it didn't make are made.
  for (const status of ["succeeded", "cancelled", "failed"]) {
    latestImport = { ...latestImport, status };
    assert.deepEqual(await ensure(["/a.tif"]), { ...none, generated: 1 });
  }
  latestImport = null;
  assert.deepEqual(await ensure(["/b.tif"]), { ...none, generated: 1 });
  assert.deepEqual(passes, [["/a.tif"], ["/a.tif"], ["/a.tif"], ["/b.tif"]]);
});

test("reference searches use only bytes, ignore stale windows and cancel only the matching request", async () => {
  const { EventEmitter } = require("node:events");
  const handlers = new Map();
  const calls = [];
  const sender = new EventEmitter();
  let currentCatalogPath = "/test";
  const browse = register({
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    catalog: { state: () => ({ currentCatalogPath, catalogHasDb: () => true }) },
    commands: {
      searchReference: (bytes, signal) => new Promise((resolve) => calls.push({ bytes, signal, resolve })),
    },
  });
  const search = (request) => handlers.get("workspace:search-reference")({ sender }, { catalogPath: "/test", ...request });
  const cancel = (id) => handlers.get("workspace:cancel-reference")({ sender }, id);
  assert.deepEqual(await search({ id: "path", bytes: "/not-an-image" }), { error: "invalid" });
  const bytes = Uint8Array.of(1, 2, 3);
  const a = search({ id: "a", bytes });
  const b = search({ id: "b", bytes });
  assert.equal(calls[0].signal.aborted, true);
  cancel("a");
  assert.equal(calls[1].signal.aborted, false);
  calls[0].resolve({ ids: ["old"] });
  assert.deepEqual(await a, { error: "cancelled" });
  cancel("b");
  assert.equal(calls[1].signal.aborted, true);
  calls[1].resolve({ ids: ["stale"] });
  assert.deepEqual(await b, { error: "cancelled" });
  const c = search({ id: "c", bytes });
  currentCatalogPath = "/another";
  calls[2].resolve({ ids: ["wrong-library"] });
  assert.deepEqual(await c, { error: "cancelled" });
  assert.deepEqual(await search({ id: "d", bytes }), { error: "cancelled" });
  assert.equal(calls.length, 3);
  currentCatalogPath = "/test";
  const last = search({ id: "e", bytes });
  sender.emit("destroyed");
  assert.equal(calls[3].signal.aborted, true);
  calls[3].resolve({ ids: [] });
  assert.deepEqual(await last, { error: "cancelled" });
  assert.equal(sender.listenerCount("destroyed"), 0);
  const switching = search({ id: "switch", bytes });
  browse.cancelReferences();
  assert.equal(calls[4].signal.aborted, true);
  calls[4].resolve({ ids: ["old"] });
  assert.deepEqual(await switching, { error: "cancelled" });
});

test("large clipboard bitmaps are bounded before PNG encoding", async () => {
  const { EventEmitter } = require("node:events");
  const handlers = new Map();
  const bytes = Uint8Array.of(1, 2);
  const image = {
    isEmpty: () => false,
    getSize: () => ({ width: 6000, height: 4000 }),
    resize(options) {
      assert.deepEqual(options, { width: 1536 });
      return { toPNG: () => bytes };
    },
  };
  register({
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    catalog: { state: () => ({ currentCatalogPath: "/test", catalogHasDb: () => true }) },
    clipboard: { readImage: () => image },
    commands: { searchReference: (input) => { assert.equal(input, bytes); return { ids: ["a"] }; } },
  });
  const lookup = () => handlers.get("workspace:search-reference")({ sender: new EventEmitter() },
    { id: "bitmap", catalogPath: "/test", clipboard: true });
  assert.deepEqual(await lookup(), { ids: ["a"] });
  image.getSize = () => ({ width: 12000, height: 9000 });
  assert.deepEqual(await lookup(), { error: "tooLarge" });
});

test("of the search box's questions the last one counts; one from elsewhere is always answered", async () => {
  const handlers = new Map();
  const asked = [];
  register({
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    commands: {
      find: (question) => new Promise((resolve, reject) => { asked.push({ question, resolve, reject }); }),
      warmFind: async () => ({ ready: true }),
    },
    catalog: { state: () => ({ currentCatalogPath: "/lib.afcatalog", catalogHasDb: () => true }) },
    heldOriginals: { isTakingIn: () => false },
  });
  const find = (text, box = true) => handlers.get("workspace:find")({}, { text, box });
  const turn = () => new Promise((resolve) => { setImmediate(resolve); });
  const first = find("s");
  await turn();
  const second = find("su");
  const third = find("sunset");
  const reveal = find("sea", false);
  await turn();
  assert.deepEqual(asked.map(({ question }) => question), [{ text: "s" }, { text: "sea" }]);
  asked[1].resolve("sea");
  assert.equal(await reveal, "sea");
  asked[0].reject(new Error("failed"));
  await assert.rejects(first, /failed/);
  assert.equal(await second, null);
  await turn();
  assert.deepEqual(asked.at(-1).question, { text: "sunset" });
  asked.at(-1).resolve("sunset");
  assert.equal(await third, "sunset");
  assert.deepEqual(await handlers.get("workspace:warm-find")({}), { ready: true });
});
