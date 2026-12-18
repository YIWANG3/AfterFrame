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
  const first = call("semantic-search", { id: "1", query, catalogPath: "A" });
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

test("MCP keeps the requested status and filters on ranked IDs, with no preview leak after switching", async () => {
  let catalog = "A";
  const requests = [];
  const commands = {
    semanticStatus: async () => ({ available: true, installed: true }),
    semanticSearch: async () => ({ ids: ["b", "a"] }),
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

test("auto indexing waits for sources, acknowledges each batch once and rechecks the catalog", async () => {
  let settings = {};
  let sources = [null, null, null];
  let starts = 0, sweeps = 0, busy = false;
  const handlers = {};
  const state = { currentCatalogPath: "A", catalogHasDb: () => true };
  const commands = {
    semanticStatus: async () => ({ installed: true, available: true, sources, total: 4, indexed: 3 }),
    clearSemanticIndex: async () => {},
  };
  const { catchUp } = register({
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
  sources = [["a", "running"], null, null];
  await catchUp();
  assert.equal(starts, 1);
  sources[0][1] = "succeeded";
  busy = true;
  await catchUp();
  busy = false;
  await catchUp();
  await catchUp();
  assert.equal(starts, 2);
  sources[2] = ["p", "succeeded"];
  await catchUp();
  assert.equal(starts, 3);
  const pending = catchUp();
  state.currentCatalogPath = "B";
  await assert.rejects(pending, /changed/);
  state.currentCatalogPath = "A";
  await action("clear");
  assert.equal(settings.semanticAuto, null);
  await catchUp();
  assert.equal(starts, 3);
});
