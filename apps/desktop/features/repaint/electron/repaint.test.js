const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createDialogs } = require("../../../electron/ipc/dialogs");
const { finishWrites } = require("../../../electron/settingsStore");
const { refuseReads } = require("../../../shared/fixtures/refuseReads.cjs");
const { register } = require("./repaint");
const mcpTools = require("./mcpTools");

// Every folder these tests make goes when the file is done (review
// 2026-11-27: each run left its folders in the temp dir).
const made = [];
test.after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); });
function tempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made.push(dir);
  return dir;
}

const DEFAULT_DIR = os.tmpdir();
const BrowserWindow = { fromWebContents: (sender) => ({ id: sender.id }) };
const event = { sender: { id: 7 } };

function registered(pick, { settings = {}, userData = tempDir("af-repaint-"), jobs = {}, catalogPath = "/c.afcatalog" } = {}) {
  const calls = [];
  const dialog = { showOpenDialog: async (...args) => { calls.push(args); return pick; } };
  const handlers = new Map();
  const allowed = [];
  const started = [];
  let stored = settings;
  register({
    app: { getPath: () => userData },
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    commands: {
      listRepaintHistory: async (assetPath) => [{ for: assetPath }],
      getJob: async (id) => jobs[id]?.() ?? null,
    },
    dialogs: createDialogs({
      dialog, BrowserWindow, platform: "darwin",
      readAppSettings: () => stored,
      updateAppSettings: async (mutate) => { stored = await mutate(stored); return stored; },
    }),
    catalog: { state: () => ({ currentCatalogPath: catalogPath, catalogHasDb: () => true }) },
    media: { addAllowedMediaDir: (dir) => allowed.push(dir) },
    tasks: {
      startAiRepaintTask: async (options) => { started.push(options); return { jobId: "j1", status: "queued" }; },
      latestJobStatus: async (type) => jobs.latest(type),
      formatJobStatus: (job) => ({ jobId: job?.id ?? null }),
    },
  });
  return { handlers, calls, allowed, started, settings: () => stored, userData };
}

test("the feature answers exactly the channels its manifest declares", async () => {
  const { default: manifest } = await import("../manifest.mjs");
  const { handlers } = registered({ canceled: true });
  assert.deepEqual([...handlers.keys()].sort(), manifest.contributes.ipc.map(([, channel]) => channel).sort());
});

test("start forwards to the host's task starter; history asks the sidecar, [] without a path", async () => {
  const { handlers, started } = registered({ canceled: true });
  assert.deepEqual(await handlers.get("workspace:ai-repaint-start")(event, { sourcePath: "/p.jpg", prompt: "x" }), { jobId: "j1", status: "queued" });
  assert.deepEqual(started, [{ sourcePath: "/p.jpg", prompt: "x" }]);
  assert.deepEqual(await handlers.get("workspace:list-repaint-history")(event, "/p.jpg"), [{ for: "/p.jpg" }]);
  assert.deepEqual(await handlers.get("workspace:list-repaint-history")(event, ""), []);
});

test("status: the job asked for, or the latest; the sidecar failing is not known, which is not over", async () => {
  const fails = () => { throw new Error("sidecar gone"); };
  const status = (options, over) => registered({ canceled: true }, over).handlers.get("workspace:ai-repaint-status")(event, options);
  const jobs = { latest: (type) => ({ jobId: `latest ${type}` }), r1: () => ({ id: "r1" }), r2: fails };
  assert.deepEqual(await status({ jobId: "r1" }, { jobs }), { jobId: "r1" });
  assert.deepEqual(await status(undefined, { jobs }), { jobId: "latest ai_repaint" });
  await assert.rejects(status({ jobId: "r2" }, { jobs }), /sidecar gone/);
  // No such job (another catalog was opened), and no catalog: an empty status.
  assert.deepEqual(await status({ jobId: "r3" }, { jobs }), { jobId: null });
  assert.deepEqual(await status({ jobId: "r1" }, { jobs, catalogPath: null }), { jobId: null });
});

const BUILT_IN = [{ id: "oil", name: "Oil", prompt: "oil" }];
const mine = (id) => ({ id, name: id, prompt: id });
function withStyles(saved) {
  const { handlers, userData } = registered({ canceled: true });
  const file = path.join(userData, "afterframe", "ai-styles.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (saved) fs.writeFileSync(file, saved);
  const get = () => handlers.get("workspace:get-ai-styles")(event);
  const update = (change) => handlers.get("workspace:update-ai-styles")(event, change, BUILT_IN);
  return { file, get, save: (style) => update({ kind: "save", style }), remove: (id) => update({ kind: "delete", id }), start: () => update({ kind: "start" }) };
}

test("styles that can't be read are an error, not that there are none", async (t) => {
  const { file, get } = withStyles(JSON.stringify([mine("a")]));
  const moment = refuseReads(t, file, { refused: (n) => n === 1 });
  assert.deepEqual(await get(), [mine("a")]);
  assert.equal(moment.reads, 2);
  const held = refuseReads(t, file, { code: "EPERM" });
  await assert.rejects(get(), { code: "EPERM" });
  held.release();
  assert.deepEqual(await get(), [mine("a")]);
  await fs.promises.writeFile(file, "[{");
  assert.equal(await get(), null);
});

test("styles that can't be read are left as they are, and the next change is made to all of them", async (t) => {
  const saved = JSON.stringify([mine("a"), mine("b")]); // not as it is written: other bytes
  const { file, get, save, remove, start } = withStyles(saved);
  const held = refuseReads(t, file);
  for (const change of [save(mine("c")), remove("a"), start()]) await assert.rejects(change, { code: "EBUSY" });
  assert.equal(await fs.promises.readFile(file, "utf-8"), saved);
  held.release();
  assert.deepEqual(await save(mine("c")), [mine("a"), mine("b"), mine("c")]);
  assert.deepEqual(await get(), [mine("a"), mine("b"), mine("c")]);
});

test("each change to the styles is made to what the one before left, also those that wait at a quit", async (t) => {
  const { file, get, save, remove, start } = withStyles(JSON.stringify([{ ...mine("a"), since: 1 }, mine("b")]));
  const answers = await Promise.all([save(mine("c")), remove("b"), save({ ...mine("a"), prompt: "new" }), start()]);
  const left = [{ ...mine("a"), since: 1, prompt: "new" }, mine("c")];
  assert.deepEqual(answers.at(-1), left);
  assert.deepEqual(await get(), left);

  const held = refuseReads(t, file, { refused: (n) => n === 1 });
  const removing = remove("c");
  await Promise.resolve();
  assert.equal(held.reads, 1);
  finishWrites();
  assert.deepEqual(JSON.parse(await fs.promises.readFile(file, "utf-8")), left.slice(0, 1));
  await removing; // no quit here: made again
});

test("the styles start from the built-in ones where none are saved, and from none where all were deleted", async () => {
  const { get, start } = withStyles();
  assert.equal(await get(), null);
  assert.deepEqual(await start(), BUILT_IN);
  assert.deepEqual(await get(), BUILT_IN);
  assert.deepEqual(await withStyles("[]").start(), BUILT_IN);
  assert.deepEqual(await withStyles().save(mine("a")), [...BUILT_IN, mine("a")]);
  assert.deepEqual(await withStyles("[]").save(mine("a")), [mine("a")]);
});

test("pick-repaint-refs: several images at once, each folder allowed through media://, [] when cancelled", async () => {
  const picked = registered({ canceled: false, filePaths: ["/refs/a.jpg", "/refs/b.png", "/other/c.jpg"] });
  assert.deepEqual(await picked.handlers.get("workspace:pick-repaint-refs")(event), ["/refs/a.jpg", "/refs/b.png", "/other/c.jpg"]);
  assert.deepEqual(picked.allowed, ["/refs", "/other"]);
  assert.ok(picked.calls[0][0].properties.includes("multiSelections"));
  assert.deepEqual(await registered({ canceled: true }).handlers.get("workspace:pick-repaint-refs")(event), []);
});

test("the picker opens in the folder it was last used in, and remembers the new one", async () => {
  // Nothing remembered yet: no defaultPath, the panel decides.
  const first = registered({ canceled: false, filePaths: [path.join(DEFAULT_DIR, "a.jpg"), path.join(DEFAULT_DIR, "b.jpg")] });
  await first.handlers.get("workspace:pick-repaint-refs")(event);
  assert.equal(first.calls[0][0].defaultPath, undefined);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(first.settings().pickerDirs.repaintReference, DEFAULT_DIR);

  // Remembered and still there: the picker starts in it. A cancelled pick changes nothing.
  const again = registered({ canceled: true }, { settings: { pickerDirs: { repaintReference: DEFAULT_DIR } } });
  await again.handlers.get("workspace:pick-repaint-refs")(event);
  assert.equal(again.calls[0][0].defaultPath, DEFAULT_DIR);
  assert.equal(again.settings().pickerDirs.repaintReference, DEFAULT_DIR);

  // A remembered folder that is gone is not offered (the panel would show an error).
  const gone = registered({ canceled: true }, { settings: { pickerDirs: { repaintReference: path.join(DEFAULT_DIR, "no-such-folder-af") } } });
  await gone.handlers.get("workspace:pick-repaint-refs")(event);
  assert.equal(gone.calls[0][0].defaultPath, undefined);
});

// The tool on a host whose starter gives `answer`: what it starts is put in `started`.
function repaintAsset({ answer = { jobId: "r1", status: "queued", origin: { assetId: "a.jpg", path: "/photos/a.jpg" } }, started = [], said = [] } = {}) {
  const [tool] = mcpTools({
    requireCatalog: () => {},
    commands: { assetDetail: async ({ assetId }) => ({ asset_id: assetId, image_path: `/photos/${assetId}` }) },
    // A RAW's is a render of it: what opens as a picture in the RAW itself can be its thumbnail.
    editSourceFor: async ({ image_path: file }) => ({ path: file.endsWith(".dng") ? `/renders/${path.basename(file)}.jpg` : file }),
    deps: {
      activeRepaintProvider: () => ({ provider: { id: "p", type: "openai", name: "Mine" }, model: "m" }),
      startAiRepaintTask: async (options) => { started.push(options); return answer; },
      broadcastCatalogChanged: (...args) => said.push(args),
    },
  });
  return tool;
}

test("repaint_asset: made from the picture the editor edits the photo from, of the photo that was named", async () => {
  const started = [];
  const said = [];
  const tool = repaintAsset({ started, said });
  const answer = await tool.handler({ asset_id: "a.jpg", prompt: "warmer" });
  assert.deepEqual({ ...answer, note: null }, { job_id: "r1", already_running: false, status: "queued", provider: "Mine", note: null });
  assert.deepEqual(said, [["jobs", { jobId: "r1", jobType: "ai_repaint" }]]);
  await tool.handler({ asset_id: "b.dng", prompt: "warmer", reference_asset_ids: ["a.jpg", "c.dng"], reference_paths: ["/refs/d.jpg"] });
  assert.deepEqual(started.map(({ sourcePath, outputBasePath, originAssetId, referencePaths }) => [sourcePath, outputBasePath, originAssetId, referencePaths]), [
    ["/photos/a.jpg", "/photos/a.jpg", "a.jpg", []],
    ["/renders/b.dng.jpg", "/photos/b.dng", "b.dng", ["/photos/a.jpg", "/renders/c.dng.jpg", "/refs/d.jpg"]],
  ]);
});

// One repaint at a time: the answer is the job that is running, whatever was asked for.
test("repaint_asset: with a repaint running it says that none was started, and of which photo the one is", async () => {
  const running = (origin) => ({ jobId: "r0", status: "running", running: true, alreadyRunning: true, origin });
  const ask = (origin) => repaintAsset({ answer: running(origin) }).handler({ asset_id: "a.jpg", prompt: "warmer" });

  const other = await ask({ assetId: "b.jpg", path: "/photos/trip/b.jpg" });
  assert.match(other.note, /^Nothing was started.*\/photos\/trip\/b\.jpg \(asset_id b\.jpg\) is running already/);
  // Whose provider it goes to is not known: the one in use can be another by now.
  assert.deepEqual({ ...other, note: null }, { job_id: "r0", already_running: true, status: "running", note: null });
  assert.match((await ask({ assetId: "a.jpg", path: "/photos/a.jpg" })).note, /^Nothing was started.*, and one of this photo is running already/);
  // One of a photo that is not in the library, and one that does not say, as an older version's.
  const unlisted = await ask({ assetId: null, path: "/desk/c.jpg" });
  assert.match(unlisted.note, /\/desk\/c\.jpg/);
  assert.doesNotMatch(unlisted.note, /asset_id/);
  assert.match((await ask(null)).note, /^Nothing was started.*, and one is running already\./);
});
