const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const model = require("../pictureModel");
const { register } = require("./semantic");

function setup(commands, tasks = {}, stopSearch = undefined) {
  const handlers = {};
  const state = { currentCatalogPath: "A", catalogHasDb: () => true };
  register({
    commands, tasks, catalog: { state: () => state },
    getUserDataPath: () => "fake", ipcMain: { handle: (name, fn) => { handlers[name] = fn; } },
  }, undefined, stopSearch);
  const sender = new EventEmitter();
  return { sender, state, call: (name, arg) => handlers["workspace:" + name]({ sender }, arg) };
}

test("reject removal while another catalog uses the model, and discard status across a switch", async () => {
  const { call, state } = setup({ semanticStatus: async () => ({ present: true }) }, {
    latestJobStatus: async () => ({}), semanticInUse: () => true,
  });
  await assert.rejects(call("semantic-action", { action: "remove", catalogPath: "A" }), /in use/);
  const status = call("semantic-status", true);
  state.currentCatalogPath = "B";
  assert.equal(await status, null);
});

test("auto indexing waits for sources, acknowledges each batch once and rechecks the catalog", async () => {
  let settings = {};
  let sources = [null];
  let starts = 0, sweeps = 0, busy = false;
  const handlers = {};
  const state = { currentCatalogPath: "A", catalogHasDb: () => true };
  const commands = {
    semanticStatus: async () => ({ installed: true, available: true, sources, total: 4, indexed: 3 }),
    clearSemanticIndex: async () => {},
  };
  const { catchUp, watchMedia } = register({
    agentBridge: { broadcastCatalogChanged() {} },
    ipcMain: { handle: (key, fn) => { handlers[key] = fn; } },
    getUserDataPath: () => "fake", catalog: { state: () => state }, commands,
    readCatalogSettings: () => settings,
    updateCatalogSettings: async (fn) => { settings = { ...settings, ...fn(settings) }; },
    services: { pipeline: { requestSweep: () => { sweeps++; } } },
    tasks: {
      semanticInUse: () => false,
      latestJobStatus: async () => ({ active: busy }),
      startSemanticTask: async (check, options) => {
        check();
        assert.equal(options.auto, true);
        if (busy) return { busy: true };
        return { jobId: ++starts };
      },
    },
  });
  const action = (name) => handlers["workspace:semantic-action"](null, { catalogPath: "A", action: name });
  await catchUp();
  assert.equal(starts, 0);
  busy = true;
  await assert.rejects(action("auto-on"), /in use/);
  assert.equal(settings.semanticAuto, undefined);
  busy = false;
  await action("auto-on");
  assert.equal(sweeps, 1);
  await catchUp();
  await catchUp();
  assert.equal(starts, 1);
  sources = [["a", "running"]];
  await catchUp();
  assert.equal(starts, 1);
  sources[0][1] = "succeeded";
  busy = true;
  await catchUp();
  busy = false;
  await catchUp();
  await catchUp();
  assert.equal(starts, 2);
  // Direct thumbnail repair has no job row. A JPEG or a skipped RAW
  // does not invalidate the acknowledged pass.
  await watchMedia(async () => ({ generated: 1 }), ["bird.jpg"]);
  await watchMedia(async () => ({ generated: 0 }), ["bird.3FR"]);
  await catchUp();
  assert.equal(starts, 2);
  await watchMedia(async () => ({ generated: 1 }), ["bird.3FR"]);
  await catchUp();
  await catchUp();
  assert.equal(starts, 3);
  commands.clearSemanticIndex = async () => { throw new Error("Index in use"); };
  await assert.rejects(action("clear"), /in use/);
  assert.equal(settings.semanticAuto.enabled, true);
  commands.clearSemanticIndex = async () => {};
  const pending = catchUp();
  state.currentCatalogPath = "B";
  await assert.rejects(pending, /changed/);
  state.currentCatalogPath = "A";
  await action("clear");
  assert.equal(settings.semanticAuto, null);
  await catchUp();
  assert.equal(starts, 3);
});

test("auto indexing records a completed handoff in the original catalog without broadcasting across catalogs", async () => {
  const state = { currentCatalogPath: "A", catalogHasDb: () => true };
  const settings = { A: { semanticAuto: { enabled: true } }, B: {} };
  let starts = 0;
  const { catchUp } = register({
    ipcMain: { handle() {} }, getUserDataPath: () => "fake", catalog: { state: () => state },
    commands: { semanticStatus: async () => ({ installed: true, available: true, sources: [null], total: 1, indexed: 0 }) },
    readCatalogSettings: (path) => settings[path],
    updateCatalogSettings: async (fn, path) => { Object.assign(settings[path], fn(settings[path])); },
    tasks: {
      semanticInUse: () => false,
      startSemanticTask: async () => {
        state.currentCatalogPath = "B";
        return { jobId: ++starts };
      },
    },
  });
  assert.equal(await catchUp(), null);
  assert.ok(settings.A.semanticAuto.after);
  assert.deepEqual(settings.B, {});
  state.currentCatalogPath = "A";
  await catchUp();
  assert.equal(starts, 1);
});

test("visual search cancellation during preflight is scoped to one transfer", async () => {
  let resolve;
  const { call } = setup({ semanticStatus: () => new Promise((done) => { resolve = done; }) });
  const start = call("semantic-action", { action: "download", catalogPath: "A", transferId: "current" });
  await call("semantic-action", { action: "cancel", catalogPath: "A", transferId: "old" });
  resolve({ available: false });
  await assert.rejects(start, /Unavailable/);
  const retry = call("semantic-action", { action: "download", catalogPath: "A", transferId: "retry" });
  await call("semantic-action", { action: "cancel", catalogPath: "A", transferId: "retry" });
  resolve({ available: false });
  assert.equal(await retry, undefined);
  const status = call("semantic-status", false);
  resolve({ available: true });
  assert.equal((await status).progress, null);
  const next = call("semantic-action", { action: "download", catalogPath: "A", transferId: "new" });
  resolve({ available: false });
  await assert.rejects(next, /Unavailable/);
});

test("search preparation checks the library and approved count and joins an existing job", async () => {
  const { call, state } = setup({
    semanticStatus: async () => ({ installed: true, available: true, total: 10, indexed: 2 }),
  }, { latestJobStatus: async () => ({ jobId: "existing", active: true }) });
  const index = (expectedTotal) => call("semantic-action", { action: "index", catalogPath: "A", expectedTotal });
  assert.deepEqual(await index(9), { changed: true });
  assert.equal((await index(10)).jobId, "existing");
  const starting = index(10);
  state.currentCatalogPath = "B";
  await assert.rejects(starting, /changed/);
  await assert.rejects(index(10), /changed/);
});

test("stopping preparation never cancels another job or follows a catalog switch", async () => {
  const stopped = [];
  const { call, state } = setup({ cancelJob: (id) => stopped.push(id) },
    { latestJobStatus: async () => ({ active: true, jobId: "current" }) });
  const stop = (jobId) => call("semantic-action", { action: "stop", jobId, catalogPath: "A" });
  await stop("previous");
  await stop("current");
  const pending = stop("current");
  state.currentCatalogPath = "B";
  await assert.rejects(pending, /changed/);
  assert.deepEqual(stopped, ["current"]);
});

test("the model is removed only once the search has let go of its files", async () => {
  const steps = [];
  const { call } = setup({ semanticStatus: async () => ({ present: true, installed: true, files: [] }) },
    { latestJobStatus: async () => ({}), semanticInUse: () => false }, async () => { steps.push("stopped"); });
  // There is no such folder: what matters is that it was reached after the stop.
  await assert.rejects(call("semantic-action", { action: "remove", catalogPath: "A" }), /ENOENT/);
  assert.deepEqual(steps, ["stopped"]);
});

test("asked to analyze once the model is there, a catalog is, whoever downloads it and whenever", async (t) => {
  const handlers = {};
  const state = { currentCatalogPath: "A", catalogHasDb: () => true };
  const settings = {};
  let installed = false, sweeps = 0, starts = 0, finish;
  t.mock.method(model, "install", () => new Promise((resolve, reject) => { finish = { resolve, reject }; }));
  const { catchUp } = register({
    ipcMain: { handle: (key, fn) => { handlers[key] = fn; } },
    getUserDataPath: () => "fake", catalog: { state: () => state },
    commands: { semanticStatus: async () => ({ available: true, installed, present: installed, sources: [null], indexed: 0, total: 2 }) },
    tasks: { semanticInUse: () => false, latestJobStatus: async () => ({}), startSemanticTask: async () => ({ jobId: ++starts }) },
    readCatalogSettings: (path) => settings[path],
    updateCatalogSettings: async (fn, path) => { settings[path] = { ...settings[path], ...fn(settings[path] || {}) }; },
    services: { pipeline: { requestSweep: () => { sweeps++; } } },
  });
  const action = (name) => handlers["workspace:semantic-action"](null, { catalogPath: state.currentCatalogPath, action: name });
  const begun = () => new Promise((done) => setImmediate(done));

  // While a download from Settings runs already, and it breaks off.
  const broken = action("download");
  await begun();
  await action("auto-later");
  const joined = action("download");
  finish.reject(new Error("offline"));
  await assert.rejects(broken, /offline/);
  await assert.rejects(joined, /offline/);
  await catchUp();
  assert.equal(starts, 0);

  // Gone on with in Settings, and over while another catalog is open.
  const resumed = action("download");
  await begun();
  state.currentCatalogPath = "B";
  sweeps = 0;
  installed = true;
  finish.resolve();
  await resumed;
  assert.equal(sweeps, 0);
  assert.equal(settings.B, undefined);
  state.currentCatalogPath = "A";
  await catchUp();
  assert.equal(starts, 1);
});
