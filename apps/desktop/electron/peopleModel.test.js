const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  BUNDLED_ARCFACE_R100,
  BUNDLED_MODEL_KEY,
  EARLIER_BUNDLED_MODEL_KEYS,
  bundledModelPath,
  canLoadBundledModel,
  isBundledModel,
  modelKey,
  pathDigest,
} = require("./peopleModel");
const peopleIpc = require("./ipc/people");

// The package bundled up to 0.6.3, which 0.5.5 downloaded.
const EARLIER_HASH = "743cae41246e637e62e67224211bafd71f2b297dcc696523ed8b4aeaa7613d6c";
const EARLIER_KEY = "arcface-r100-coreml@b51b655@743cae41246e637e";

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-people-model-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fakeModel(dir) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "Manifest.json"), "{}");
  return dir;
}

// register() with in-memory settings and a fake ipcMain, as main.js wires it.
function registerPeople(t, { settings = {}, prepare, bundled = true, jobs = {}, tasks = {}, dialog = {}, child, catalog = null, osRelease = "24.6.0" } = {}) {
  const root = tempDir(t);
  const userData = path.join(root, "userData");
  fs.mkdirSync(userData);
  if (prepare) settings = prepare(userData);
  const modelPath = path.join(root, "app", "native", "FaceEmbedding.mlpackage");
  if (bundled) fakeModel(modelPath);
  const previous = process.env.AFTERFRAME_BUNDLED_PEOPLE_MODEL;
  process.env.AFTERFRAME_BUNDLED_PEOPLE_MODEL = modelPath;
  t.after(() => {
    if (previous === undefined) delete process.env.AFTERFRAME_BUNDLED_PEOPLE_MODEL;
    else process.env.AFTERFRAME_BUNDLED_PEOPLE_MODEL = previous;
  });

  if (child) {
    const bin = path.join(root, "app", "native", "bin");
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, "people-worker"), "");
  }
  let stored = settings;
  const handlers = {};
  const launched = [];
  const api = peopleIpc.register({
    app: { getPath: () => userData, getVersion: () => "1.0.0" },
    ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } },
    dialog,
    isPackaged: true,
    resourcesPath: path.join(root, "app"),
    readAppSettings: () => stored,
    updateAppSettings: async (fn) => { stored = fn(stored); },
    catalog: { state: () => catalog || { currentCatalogPath: null, catalogHasDb: () => false } },
    launchSidecarJob: (argv) => { launched.push(argv); return child; },
    tasks: {
      createJob: async () => null,
      latestJobStatus: async () => ({ active: false }),
      formatJobStatus: (job) => job,
      ...tasks,
    },
    commands: {
      getJob: async (id) => jobs[id] || null,
      resumeJob: async (id) => ({ ...jobs[id], status: "queued" }),
    },
    platform: "darwin",
    osRelease,
  });
  return {
    api,
    launched,
    modelPath,
    userData,
    settings: () => stored,
    state: () => handlers["workspace:get-people-settings"](),
    invoke: (channel, ...args) => handlers[channel]({}, ...args),
  };
}

// What 0.5.5 stored after "Download ArcFace R100".
function downloadedRecord(userData) {
  const modelPath = path.join(userData, "people-models", EARLIER_KEY, "FaceEmbedding.mlpackage");
  fakeModel(modelPath);
  return {
    id: "arcface-r100-coreml",
    version: "b51b655",
    source: "official",
    manifestHash: EARLIER_HASH,
    modelPath,
  };
}

async function waitFor(condition) {
  for (let i = 0; i < 100 && !condition(); i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(condition());
}

// Every library's faces are filed under this id and version. Changing either
// makes the next scan read every photo again, and the faces it finds are never
// compared with those of the people already there.
test("the bundled model keeps the id and version faces are filed under", () => {
  assert.equal(BUNDLED_ARCFACE_R100.id, "arcface-r100-coreml");
  assert.equal(BUNDLED_ARCFACE_R100.version, "b51b655");
  assert.equal(BUNDLED_MODEL_KEY, `arcface-r100-coreml@b51b655@${BUNDLED_ARCFACE_R100.manifest_hash.slice(0, 16)}`);
  assert.deepEqual(EARLIER_BUNDLED_MODEL_KEYS, [EARLIER_KEY]);
  assert.notEqual(BUNDLED_MODEL_KEY, EARLIER_KEY);
  assert.equal(modelKey("custom", "1", "0123456789abcdef0123"), "custom@1@0123456789abcdef");
});

test("the bundled model lives in Resources/native when packaged and in native/ in dev", () => {
  const env = {};
  assert.equal(
    bundledModelPath({ isPackaged: true, resourcesPath: "/App/Contents/Resources", desktopDir: "/repo/apps/desktop", env }),
    path.join("/App/Contents/Resources", "native", "FaceEmbedding.mlpackage"),
  );
  assert.equal(
    bundledModelPath({ isPackaged: false, resourcesPath: "/unused", desktopDir: "/repo/apps/desktop", env }),
    path.join("/repo/apps/desktop", "native", "FaceEmbedding.mlpackage"),
  );
  assert.equal(
    bundledModelPath({ isPackaged: true, resourcesPath: "/x", desktopDir: "/y", env: { AFTERFRAME_BUNDLED_PEOPLE_MODEL: "/e2e/Model.mlpackage" } }),
    path.resolve("/e2e/Model.mlpackage"),
  );
});

test("only the exact id, version and hash of a package that was bundled count as the bundled model", () => {
  const bundled = { modelId: "arcface-r100-coreml", modelVersion: "b51b655", manifestHash: BUNDLED_ARCFACE_R100.manifest_hash };
  assert.equal(isBundledModel(bundled), true);
  assert.equal(isBundledModel({ ...bundled, manifestHash: EARLIER_HASH }), true);
  assert.equal(isBundledModel({ ...bundled, modelVersion: "1" }), false);
  assert.equal(isBundledModel({ ...bundled, manifestHash: "743cae41246e637e" }), false);
});

test("pathDigest covers names and contents, and refuses symlinks", async (t) => {
  const root = tempDir(t);
  const model = fakeModel(path.join(root, "A.mlpackage"));
  const first = await pathDigest(model);
  assert.equal(first.sizeBytes, 2);
  assert.equal((await pathDigest(model)).sha256, first.sha256);
  fs.writeFileSync(path.join(model, "Manifest.json"), "[]");
  assert.notEqual((await pathDigest(model)).sha256, first.sha256);
  // Windows needs Developer Mode or admin rights to create a symlink.
  if (process.platform === "win32") return;
  fs.symlinkSync(path.join(model, "Manifest.json"), path.join(model, "link"));
  await assert.rejects(pathDigest(model), /symbolic links/);
});

// A read stream emits "end" before its file is closed. pathDigest waits for
// the close: fetch-models renames the directory it has just hashed, and
// Windows refuses that while a file in it is open (CI, 2026-11-28). Each
// close here is held back 30 ms, so a digest that resolved at "end" would
// resolve with a file still open.
test("pathDigest resolves only once every file it read is closed", async (t) => {
  const model = fakeModel(path.join(tempDir(t), "A.mlpackage"));
  fs.mkdirSync(path.join(model, "Data"));
  fs.writeFileSync(path.join(model, "Data", "weights.bin"), "weights");
  const realClose = fs.close;
  const open = new Set();
  t.mock.method(fs, "close", (fd, callback) => {
    open.add(fd);
    setTimeout(() => realClose(fd, (error) => { open.delete(fd); callback?.(error); }), 30);
  });
  await pathDigest(model);
  assert.ok(fs.close.mock.callCount() >= 2, "every file read is closed through fs.close");
  assert.equal(open.size, 0, "a file was still open when pathDigest resolved");
});

test("with no model chosen, the bundled one is active", (t) => {
  const people = registerPeople(t);
  const state = people.state();
  assert.equal(state.activeModelKey, BUNDLED_MODEL_KEY);
  assert.equal(state.activeModel.source, "bundled");
  assert.equal(state.activeModel.available, true);
  assert.deepEqual(state.models.map((model) => model.key), [BUNDLED_MODEL_KEY]);
  assert.equal("download" in state, false);
});

test("a build without the bundled model has no active model", (t) => {
  const people = registerPeople(t, { bundled: false });
  assert.equal(people.state().activeModelKey, null);
  assert.deepEqual(people.state().models, []);
});

test("a chosen model stays active; the bundled one is listed first", (t) => {
  const root = tempDir(t);
  const custom = fakeModel(path.join(root, "Custom.mlpackage"));
  const people = registerPeople(t, {
    settings: { peopleRecognition: { activeModelKey: "custom@1@abc", models: { "custom@1@abc": { id: "custom", version: "1", modelPath: custom } } } },
  });
  const state = people.state();
  assert.equal(state.activeModelKey, "custom@1@abc");
  assert.deepEqual(state.models.map((model) => model.key), [BUNDLED_MODEL_KEY, "custom@1@abc"]);
});

test("a chosen model that's gone falls back to the bundled one", (t) => {
  const people = registerPeople(t, {
    settings: { peopleRecognition: { activeModelKey: "custom@1@abc", models: { "custom@1@abc": { modelPath: "/gone/Custom.mlpackage" } } } },
  });
  assert.equal(people.state().activeModelKey, BUNDLED_MODEL_KEY);
});

test("0.5.5's downloaded copy is replaced by the bundled model and deleted", async (t) => {
  let download;
  const people = registerPeople(t, {
    prepare: (userData) => {
      download = downloadedRecord(userData);
      return { peopleRecognition: { activeModelKey: EARLIER_KEY, autoIndexOnImport: true, models: { [EARLIER_KEY]: download } } };
    },
  });
  assert.equal(people.state().activeModel.source, "bundled");
  await waitFor(() => !fs.existsSync(path.dirname(download.modelPath)));
  await waitFor(() => Object.keys(people.settings().peopleRecognition.models).length === 0);
  assert.equal(people.settings().peopleRecognition.autoIndexOnImport, true);
  assert.equal(people.state().activeModelKey, BUNDLED_MODEL_KEY);
});

test("without the bundled model, 0.5.5's download is kept and used", async (t) => {
  let download;
  const people = registerPeople(t, {
    bundled: false,
    prepare: (userData) => {
      download = downloadedRecord(userData);
      return { peopleRecognition: { activeModelKey: EARLIER_KEY, models: { [EARLIER_KEY]: download } } };
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(fs.existsSync(download.modelPath), true);
  assert.equal(people.state().activeModel.source, "official");
});

test("choosing the bundled model in an earlier version still means the bundled model", (t) => {
  const custom = fakeModel(path.join(tempDir(t), "Custom.mlpackage"));
  const people = registerPeople(t, {
    settings: { peopleRecognition: { activeModelKey: EARLIER_KEY, models: { "custom@1@abc": { id: "custom", version: "1", modelPath: custom } } } },
  });
  const state = people.state();
  assert.equal(state.activeModelKey, BUNDLED_MODEL_KEY);
  assert.deepEqual(state.models.map((model) => model.key), [BUNDLED_MODEL_KEY, "custom@1@abc"]);
});

test("a task paused on an earlier package of the bundled model resumes on the one there is now", async (t) => {
  const job = {
    job_id: "j1",
    job_type: "people_index",
    status: "paused",
    payload: {
      model_id: "arcface-r100-coreml",
      model_version: "b51b655",
      manifest_hash: EARLIER_HASH,
      model_path: "/Users/someone/Library/Application Support/afterframe/people-models/x/FaceEmbedding.mlpackage",
    },
  };
  const people = registerPeople(t, { jobs: { j1: job } });
  await people.api.resumePeopleIndexJob("j1");
  const [argv] = people.launched;
  assert.equal(argv[argv.indexOf("--model-path") + 1], people.modelPath);
  assert.equal(argv[argv.indexOf("--manifest-hash") + 1], BUNDLED_ARCFACE_R100.manifest_hash);
});

function pausedJob(id, payload = {}) {
  return {
    job_id: id,
    job_type: "people_index",
    status: "paused",
    payload: {
      model_id: "arcface-r100-coreml",
      model_version: "b51b655",
      manifest_hash: EARLIER_HASH,
      ...payload,
    },
  };
}
const flagValue = (argv, flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);

test("a scan's workers keep each model compiled in one place in userData, the same every launch", async (t) => {
  const root = tempDir(t);
  const petModel = fakeModel(path.join(root, "pets", "PetEmbedding.mlpackage"));
  const pets = { pet_model_id: "pets", pet_model_version: "1", pet_manifest_hash: "ph", pet_model_path: petModel };
  const people = registerPeople(t, { jobs: { j1: pausedJob("j1", pets), j2: pausedJob("j2", pets), j3: pausedJob("j3") } });
  await people.api.resumePeopleIndexJob("j1");
  await people.api.resumePeopleIndexJob("j2");
  await people.api.resumePeopleIndexJob("j3");
  const [first, second, facesOnly] = people.launched;

  const face = flagValue(first, "--compiled-model-path");
  const pet = flagValue(first, "--pet-compiled-model-path");
  for (const compiled of [face, pet]) {
    assert.equal(path.dirname(compiled), path.join(people.userData, "people-compiled-models"));
    assert.match(path.basename(compiled), /^[0-9a-f]{40}\.mlmodelc$/);
  }
  assert.notEqual(face, pet);
  assert.equal(flagValue(second, "--compiled-model-path"), face);
  assert.equal(flagValue(second, "--pet-compiled-model-path"), pet);
  assert.equal(flagValue(facesOnly, "--compiled-model-path"), face);
  assert.equal(facesOnly.includes("--pet-compiled-model-path"), false);
});

test("a model that is compiled already is loaded as it is", async (t) => {
  const root = tempDir(t);
  const compiledModel = fakeModel(path.join(root, "Custom.mlmodelc"));
  const job = pausedJob("j1", { model_id: "custom", model_version: "1", manifest_hash: "abc", model_path: compiledModel });
  const people = registerPeople(t, { jobs: { j1: job } });
  await people.api.resumePeopleIndexJob("j1");
  const [argv] = people.launched;
  assert.equal(flagValue(argv, "--model-path"), compiledModel);
  assert.equal(argv.includes("--compiled-model-path"), false);
});

test("compiled copies of models no longer in use go when one still has to be compiled, not before", async (t) => {
  const people = registerPeople(t, { jobs: { j1: pausedJob("j1"), j2: pausedJob("j2") } });
  const dir = path.join(people.userData, "people-compiled-models");
  const stale = path.join(dir, `${"0".repeat(40)}.mlmodelc`);
  fs.mkdirSync(stale, { recursive: true });

  await people.api.resumePeopleIndexJob("j1");
  const face = flagValue(people.launched[0], "--compiled-model-path");
  assert.equal(fs.existsSync(stale), false);

  // The workers compiled it: from now on nothing is pruned at launch.
  fs.mkdirSync(face);
  fs.mkdirSync(stale);
  await people.api.resumePeopleIndexJob("j2");
  assert.equal(flagValue(people.launched[1], "--compiled-model-path"), face);
  assert.equal(fs.existsSync(stale), true);
  assert.equal(fs.existsSync(face), true);
});

test("the built-in model can't be removed", async (t) => {
  const root = tempDir(t);
  const custom = fakeModel(path.join(root, "Custom.mlpackage"));
  const people = registerPeople(t, {
    settings: { peopleRecognition: { activeModelKey: "custom@1@abc", models: { "custom@1@abc": { modelPath: custom } } } },
  });
  await assert.rejects(people.invoke("workspace:remove-people-model", BUNDLED_MODEL_KEY), /built-in model/);
});

test("the bundled model needs macOS 14", () => {
  assert.equal(canLoadBundledModel({ platform: "darwin", osRelease: "22.6.0" }), false); // macOS 13
  assert.equal(canLoadBundledModel({ platform: "darwin", osRelease: "23.6.0" }), true); // macOS 14
  assert.equal(canLoadBundledModel({ platform: "darwin", osRelease: "25.6.0" }), true); // macOS 26
  assert.equal(canLoadBundledModel({ platform: "win32", osRelease: "10.0.26100" }), false);
});

test("on macOS 13 the bundled model isn't offered, and state says which macOS it needs", (t) => {
  const people = registerPeople(t, { osRelease: "22.6.0" });
  const state = people.state();
  assert.equal(state.activeModelKey, null);
  assert.deepEqual(state.models, []);
  assert.equal(state.builtInNeedsMacOS, 14);
  assert.equal(registerPeople(t).state().builtInNeedsMacOS, null);
});

test("a pet worker from another catalog protects the download until the worker exits", async (t) => {
  const { EventEmitter } = require("node:events");
  const { directory } = require("./petDownload");
  const child = Object.assign(new EventEmitter(), { pid: 123 });
  const catalog = { currentCatalogPath: "A", catalogHasDb: () => true };
  const jobs = {};
  const people = registerPeople(t, { jobs, child, catalog });
  const pkg = fakeModel(directory(people.userData));
  jobs.j1 = pausedJob("j1", { pet_model_id: "pet", pet_model_version: "v1", pet_manifest_hash: "h", pet_model_path: pkg });
  await people.api.resumePeopleIndexJob("j1");
  catalog.currentCatalogPath = "B";
  assert.equal(people.state().pets.download.inUse, true);
  const remove = () => people.invoke("workspace:pet-model-action", "remove");
  await assert.rejects(remove(), /in use/);
  child.emit("error", new Error("worker still running"));
  await assert.rejects(remove(), /in use/);
  assert.ok(fs.existsSync(pkg));
  child.emit("close");
  assert.equal(people.state().pets.download.inUse, false);
  await remove();
  assert.equal(fs.existsSync(pkg), false);
});

test("a one-off pet scan uses the chosen model but leaves automatic scans and preferences alone", async (t) => {
  const catalog = { currentCatalogPath: "A", catalogHasDb: () => true };
  const custom = fakeModel(path.join(tempDir(t), "Pet.mlpackage"));
  const settings = {
    peopleRecognition: { autoIndexOnImport: true },
    petRecognition: { enabled: false, activeModelKey: "custom", models: {
      custom: { id: "pet-test", modelPath: custom, version: "1", manifestHash: "test" },
    } },
  };
  const jobs = [];
  const people = registerPeople(t, {
    catalog, settings, child: {},
    tasks: { createJob: async (type, payload) => {
      jobs.push(payload);
      return { job_type: type, job_id: "job" + jobs.length, payload, status: "queued" };
    } },
  });
  await people.api.startPeopleIndex({ includePetsOnce: true, catalogPath: "A" });
  assert.equal(jobs[0].pet_model_id, "pet-test");
  assert.deepEqual(people.settings(), settings);
  catalog.currentCatalogPath = "B";
  await assert.rejects(people.api.startPeopleIndex({ includePetsOnce: true, catalogPath: "A" }), /Catalog changed/);
  await people.api.startPeopleIndex({ auto: true });
  assert.equal(jobs.length, 2);
  assert.equal(jobs[1].pet_model_id, undefined);
});

test("a switch during preflight and overlapping requests cannot launch another library's scan", async (t) => {
  const catalog = { currentCatalogPath: "A", catalogHasDb: () => true };
  let release;
  const people = registerPeople(t, { catalog, tasks: {
    latestJobStatus: () => new Promise((resolve) => { release = resolve; }),
    createJob: () => assert.fail("must not create a job"),
  } });
  const start = () => people.api.startPeopleIndex({ includePetsOnce: true, catalogPath: "A" });
  const first = start();
  await assert.rejects(start(), /scan is starting/);
  catalog.currentCatalogPath = "B";
  release({ active: false });
  await assert.rejects(first, /Catalog changed/);
  assert.equal(people.launched.length, 0);
});

test("cancelling or switching while choosing an offline pet file releases the transfer", async (t) => {
  const catalog = { currentCatalogPath: "A", catalogHasDb: () => true };
  let pick;
  const people = registerPeople(t, { catalog, child: {}, dialog: {
    showOpenDialog: () => new Promise((resolve) => { pick = resolve; }),
  } });
  const act = (action, transferId) => people.invoke("workspace:pet-model-action", { action, transferId, catalogPath: "A" });
  const progress = () => people.state().pets.download.progress;
  const cancelled = act("import", "first");
  assert.equal(progress(), 0);
  pick({ canceled: true });
  await cancelled;
  assert.equal(progress(), null);
  const again = act("import", "next");
  await act("cancel", "first");
  catalog.currentCatalogPath = "B";
  pick({ filePaths: ["unused"] });
  await assert.rejects(again, /Catalog changed/);
  assert.equal(progress(), null);
  catalog.currentCatalogPath = "A";
  const last = act("import", "last");
  catalog.currentCatalogPath = "B";
  await act("cancel", "last");
  pick({ filePaths: ["unused"] });
  await last;
  assert.equal(progress(), null);
  assert.deepEqual(people.launched, []);
});

test("repair refuses to remove active or already complete pet files", async (t) => {
  const download = require("./petDownload");
  const catalog = { currentCatalogPath: "A", catalogHasDb: () => true };
  const people = registerPeople(t, { catalog, child: {}, tasks: { latestJobStatus: async () => ({ active: true }) } });
  const pkg = fakeModel(download.directory(people.userData));
  const repair = () => people.invoke("workspace:pet-model-action", { catalogPath: "A", action: "remove-incomplete" });
  await assert.rejects(repair(), /in use/);
  t.mock.method(download, "complete", () => true);
  await repair();
  assert.ok(fs.existsSync(pkg));
});
