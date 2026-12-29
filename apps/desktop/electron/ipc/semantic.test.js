const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createSidecarCommands } = require("../sidecar/commands");
const browse = require("../mcp/tools/browse");
const { register } = require("./semantic");

function setup(commands, tasks = {}) {
  const handlers = {};
  const state = { currentCatalogPath: "A", catalogHasDb: () => true };
  register({
    commands, tasks, catalog: { state: () => state },
    getUserDataPath: () => "fake", ipcMain: { handle: (name, fn) => { handlers[name] = fn; } },
  });
  const sender = new EventEmitter();
  return { sender, state, call: (name, arg) => handlers["workspace:" + name]({ sender }, arg) };
}

test("descriptions use stdin, and a late cancel cannot kill a replacement search", async () => {
  const calls = [];
  const commands = createSidecarCommands(null, (argv, _timeout, { signal, input }) => {
    calls.push({ argv, signal, input });
    return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));
  });
  const { call, sender } = setup(commands);
  const query = "浮标上的海狮";
  const scope = { filters: { country: "CH" }, search: "rain" };
  const first = call("semantic-search", { id: "1", query, catalogPath: "A", scope });
  assert.deepEqual(calls[0].argv, ["semantic-search", "--scoped"]);
  assert.deepEqual(JSON.parse(calls[0].input.toString()), { query, scope });
  const next = call("semantic-search", { id: "2", query, catalogPath: "A" });
  await assert.rejects(first, /aborted/);
  call("cancel-semantic", "1");
  assert.deepEqual(calls[1].argv, ["semantic-search"]);
  assert.equal(calls[1].input.toString(), query);
  assert.equal(calls[1].signal.aborted, false);
  assert.equal(commands.semanticSearchActive(), true);
  commands.cancelSemanticQueries();
  await assert.rejects(next, /aborted/);
  assert.equal(commands.semanticSearchActive(), false);
  assert.equal(sender.listenerCount("destroyed"), 0);
});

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

test("MCP keeps the requested status and filters on ranked IDs, with no preview leak after switching", async () => {
  let catalog = "A";
  const requests = [];
  const commands = {
    semanticStatus: async () => ({ available: true, installed: true }),
    semanticSearch: async (query, _signal, scope) => {
      assert.equal(query, "tower");
      assert.deepEqual(scope, { status: "rated", search: "night", filters: {} });
      return { ids: ["b", "a"] };
    },
    browseImages: async (args) => { requests.push(args); return []; },
  };
  const tools = browse({ commands, requireCatalog: () => catalog, rememberPreview: () => assert.fail("preview leak") });
  const search = tools.find((t) => t.name === "search_assets").handler;
  const stats = tools.find((t) => t.name === "get_library_stats").handler;
  const args = { semantic: "tower", query: "night", status: "rated" };
  assert.equal((await search(args)).approximate, true);
  assert.deepEqual(requests[0].base, { visual_ids: ["b", "a"] });
  assert.equal(requests[0].status, "rated");
  assert.equal(requests[0].search, "night");
  await assert.rejects(search({ ...args, similar_to: "a" }), /Choose/);
  await assert.rejects(stats({ filters: { semantic: "tower" } }), /cannot narrow/);
  commands.browseImages = async () => { catalog = "B"; return [{ asset_id: "a" }]; };
  await assert.rejects(search(args), /Catalog changed/);
});

test("an empty scoped search distinguishes a missing index from no eligible photos", async () => {
  let indexed = 0;
  const commands = {
    semanticStatus: async (counts) => ({ available: true, installed: true, indexed: counts ? indexed : undefined }),
    semanticSearch: async () => ({ ids: [], hasIndex: indexed > 0 }),
    browseImages: async ({ base }) => { assert.deepEqual(base.visual_ids, []); return []; },
  };
  const search = browse({ commands, requireCatalog: () => "A" }).find((tool) => tool.name === "search_assets").handler;
  let sweeps = 0;
  commands.verifyAssets = async () => { sweeps++; };
  await assert.rejects(search({ semantic: " ", status: "missing" }), /Invalid description/);
  await assert.rejects(search({ semantic: "tower", status: "missing" }), /Index images/);
  assert.equal(sweeps, 0);
  const args = { semantic: "tower", query: "night" };
  await assert.rejects(search(args), /Index images/);
  indexed = 1;
  assert.equal((await search(args)).count, 0);
});

test("description vocabulary cannot cross catalogs", async () => {
  const { call, state } = setup({ semanticVocabulary: async () => {
    state.currentCatalogPath = "B";
    return { cameras: [{ value: "X2D" }] };
  } });
  await assert.rejects(call("semantic-vocabulary", "A"), /Catalog changed/);
});

test("a search inside a view sends it on stdin, refuses anything else and says how many matches are strong", async () => {
  const commands = createSidecarCommands(null, async (argv, _timeout, { input }) => {
    assert.deepEqual(argv, ["semantic-search", "--scoped"]);
    assert.deepEqual(JSON.parse(input.toString()), { query: "cat", scope: { collectionId: "trip", filters: { rating_min: 4 } } });
    return { ids: ["a", "b"], hasIndex: true, strong: 1 };
  });
  const { call } = setup(commands);
  const search = (scope) => call("semantic-search", { id: "1", query: "cat", catalogPath: "A", scope });
  for (const bad of [{ strongOnly: true }, { intent: {} }, [], "all"]) await assert.rejects(search(bad), /Invalid/);
  assert.deepEqual(await search({ collectionId: "trip", filters: { rating_min: 4 } }), { ids: ["a", "b"], hasIndex: true, strong: 1 });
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
