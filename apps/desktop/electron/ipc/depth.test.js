// A depth map is found by the picture it is of and the model that made it
// (review 2026-12-01 F29, N6), says in the file what it is of, and answers with
// ITS size, not the bundled model's 518×392 (review 2026-10-14 bug 4). Nothing
// that is not a whole map of the picture on screen gets into the cache, or out.
//
// compute-depth is stubbed, so these run on every platform; e2e/07-depth runs
// the real one.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { createRenditionInfo } = require("./renditionInfo");
const { createCompiledModelCache } = require("./compiledModelCache");
const { isCompletePng, readPngText, withPngText } = require("./pngText");
const {
  register, depthKeyOf, modelKeyOf, parseToolLine, DEPTH_PIPELINE_VERSION, DEPTH_MODEL_VERSION,
} = require("./depth");

const NOTE = "AfterFrame-Depth";
const BUNDLED = "DepthAnythingV2SmallF16.mlpackage";
const BUNDLED_ONNX = "DepthAnythingV2SmallF16.onnx";
const RESOURCES_PATH = process.resourcesPath;
const sha1 = (text) => crypto.createHash("sha1").update(text).digest("hex");
const png = (width, height) => sharp({ create: { width, height, channels: 3, background: "#777" } }).png().toBuffer();
const line = (fields) => `AFDEPTH ${JSON.stringify({ space: "S1", width: 518, height: 392, srcW: 60, srcH: 40, ...fields })}`;

// What rendition-info answers for a plain 60×40 photo.
const PHOTO = { renditionKey: "r1", orientation: 1, W0: 60, H0: 40 };

// The handler over a throwaway userData, a photo in it and a stubbed tool.
//   rendition  what rendition-info answers, or a function to answer with
//   tool       what compute-depth does: { map, stdout, stderr, code }, or
//              { error } when it never starts
//   cached     file name -> mtime: what is in the cache when the app starts
// The first two can be changed on what this returns; `runs` is the tool's
// arguments, one entry a run, and while `gate` is set a run waits for it.
function setup(t, { rendition = PHOTO, tool = {}, cached = {}, isPackaged = true, ...options } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-depth-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  t.after(() => { process.resourcesPath = RESOURCES_PATH; });
  process.resourcesPath = path.join(dir, "Resources");
  const toolPath = path.join(process.resourcesPath, "native", "bin", "compute-depth");
  write(toolPath, "a stub");

  const photo = path.join(dir, "photo.jpg");
  write(photo, "photo");
  const at = { dir, photo, toolPath, rendition, tool, runs: [], gate: null, settings: {} };
  at.cacheDir = path.join(dir, "userData", "depth-cache");
  for (const [name, mtime] of Object.entries(cached)) write(path.join(at.cacheDir, name), name, mtime);
  at.files = () => fs.readdirSync(at.cacheDir).sort();

  const handlers = new Map();
  const services = { renditionInfo: null };
  Object.assign(at, register({
    app: { getPath: () => path.join(dir, "userData"), getVersion: () => "0.0.0" },
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    dialog: {},
    isPackaged,
    readAppSettings: () => at.settings,
    updateAppSettings: async () => {},
    services,
    platform: "darwin",
    spawnTool: (command, args) => {
      at.runs.push(args);
      at.onRun?.();
      const child = Object.assign(new EventEmitter(), {
        stdin: {}, stdout: new EventEmitter(), stderr: new EventEmitter(), kill() {},
      });
      const { map, stdout = `${line()}\n`, stderr = "", code = 0, error = null } = at.tool;
      void (async () => {
        await (at.gate ?? new Promise(setImmediate));
        if (error) {
          child.emit("error", error);
          return;
        }
        fs.writeFileSync(args[1], map ?? await png(518, 392));
        child.stdout.emit("data", Buffer.from(stdout));
        child.stderr.emit("data", Buffer.from(stderr));
        child.emit("close", code);
      })();
      return child;
    },
    ...options,
  }));
  // Registered before depth in main.js, but read when a request comes.
  services.renditionInfo = async (args) => (typeof at.rendition === "function" ? at.rendition(args) : at.rendition);
  at.compute = (more) => handlers.get("workspace:compute-depth")({}, { sourcePath: photo, ...more });
  at.model = () => handlers.get("workspace:get-depth-model")();
  // A map as the handler leaves one, for the picture and model in use.
  at.cacheMap = async (width, height, { note, ...fields } = {}) => {
    const keys = { renditionKey: at.rendition.renditionKey, modelKey: modelKeyOf(at.resolveDepthModelPath(), at.bundled) };
    const file = at.depthMapPath(depthKeyOf(keys));
    const text = note ?? JSON.stringify({ v: DEPTH_PIPELINE_VERSION, space: "S1", srcW: 60, srcH: 40, ...keys, ...fields });
    fs.writeFileSync(file, withPngText(await png(width, height), NOTE, text));
    return file;
  };
  at.bundled = path.join(process.resourcesPath, "native", BUNDLED);
  at.compiledModels = createCompiledModelCache({ dir: path.join(dir, "userData", "depth-models"), appVersion: "0.0.0" });
  return at;
}

const failure = (promise) => promise.then(() => assert.fail("it answered"), (error) => error.message);

test("a map is made from the file the editor decodes, and kept under its key with a note", async (t) => {
  const at = setup(t, { rendition: { ...PHOTO, decodedPath: "/render of the photo.jpg" } });
  const first = await at.compute();
  const modelKey = `bundled:${BUNDLED}:${DEPTH_MODEL_VERSION}`;
  const depthKey = sha1(`2|r1|${modelKey}`);
  const outputPath = path.join(at.cacheDir, `${depthKey}.png`);
  const answer = {
    outputPath, width: 518, height: 392, space: "S1", srcW: 60, srcH: 40, renditionKey: "r1", modelKey, depthKey,
  };
  assert.deepEqual(first, { ...answer, cached: false });

  assert.equal(at.runs.length, 1);
  const [input, output, model, ...flags] = at.runs[0];
  assert.equal(input, "/render of the photo.jpg");
  assert.equal(model, at.bundled);
  assert.deepEqual(flags, ["--orientation", "1", "--compiled-model", at.compiledModels.pathFor(at.bundled)]);
  // Not under its own name until it is whole, and not a name that counts as an entry.
  assert.equal(output, path.join(at.cacheDir, `.${depthKey}.${process.pid}.tmp`));
  assert.deepEqual(at.files(), [`${depthKey}.png`]);

  const kept = fs.readFileSync(outputPath);
  assert.ok(isCompletePng(kept));
  assert.deepEqual(JSON.parse(readPngText(kept, NOTE)), { v: 2, space: "S1", srcW: 60, srcH: 40, renditionKey: "r1", modelKey });
  assert.deepEqual(await sharp(kept).raw().toBuffer(), await sharp(await png(518, 392)).raw().toBuffer());

  assert.deepEqual(await at.compute(), { ...answer, cached: true });
  assert.deepEqual(await at.compute({ checkOnly: true }), { ...answer, cached: true });
  assert.equal(at.runs.length, 1, "from the cache");
  assert.deepEqual(await at.compute({ force: true }), { ...answer, cached: false });
  assert.equal(at.runs.length, 2, "asked to make it again");
});

test("a cache hit reports the cached map's own size; checkOnly without a map has the keys and no path", async (t) => {
  const at = setup(t);
  const modelKey = `bundled:${BUNDLED}:${DEPTH_MODEL_VERSION}`;
  const keys = { space: "S1", renditionKey: "r1", modelKey, depthKey: sha1(`2|r1|${modelKey}`) };
  assert.deepEqual(await at.compute({ checkOnly: true }), {
    outputPath: null, cached: false, width: null, height: null, srcW: null, srcH: null, ...keys,
  }, "nothing cached: no inference on a check");
  // A map of a size the bundled model does not produce, where the handler looks for it.
  const outputPath = await at.cacheMap(640, 480);
  const answer = { outputPath, cached: true, width: 640, height: 480, srcW: 60, srcH: 40, ...keys };
  const before = new Date(Date.now() - 3_600_000);
  fs.utimesSync(outputPath, before, before);
  assert.deepEqual(await at.compute(), answer);
  assert.ok(fs.statSync(outputPath).mtimeMs > before.getTime(), "used now: the last to be trimmed");
  assert.deepEqual(await at.compute({ checkOnly: true }), answer);
  assert.deepEqual(at.runs, []);
});

test("a cached map that is cut short, or not one of ours, is made again", async (t) => {
  const at = setup(t);
  const file = await at.cacheMap(518, 392);
  const whole = fs.readFileSync(file);
  for (const [what, bytes] of [
    ["cut short", whole.subarray(0, whole.length - 5)],
    ["empty", Buffer.alloc(0)],
    ["no note: from before maps had one", await png(518, 392)],
    ["a note that is not JSON", withPngText(whole, NOTE, "{")],
    ["a note of nothing", withPngText(whole, NOTE, "null")],
  ]) {
    fs.writeFileSync(file, bytes);
    assert.equal((await at.compute({ checkOnly: true })).outputPath, null, what);
  }
  for (const [what, fields] of [
    ["another pipeline version", { v: DEPTH_PIPELINE_VERSION - 1 }],
    ["another space", { space: "S0" }],
    ["no width of the photo", { srcW: undefined }],
    ["no height of the photo", { srcH: undefined }],
    ["another picture", { renditionKey: "r2" }],
    ["another model", { modelKey: "custom:other" }],
  ]) {
    await at.cacheMap(518, 392, fields);
    assert.equal((await at.compute({ checkOnly: true })).outputPath, null, what);
  }
  assert.deepEqual(at.runs, []);
  fs.writeFileSync(file, whole.subarray(0, whole.length - 5));
  const made = await at.compute();
  assert.deepEqual([made.cached, made.outputPath], [false, file]);
  assert.ok(isCompletePng(fs.readFileSync(file)));
  assert.equal((await at.compute()).cached, true);
});

test("a photo shown another way up has a depth map of its own", async (t) => {
  const at = setup(t);
  at.rendition = createRenditionInfo({
    transcodeToJpeg: async () => null, isAllowed: async () => true, rawEditCacheDir: path.join(at.dir, "raw-edit-cache"),
  });
  const tagged = (orientation) => sharp({ create: { width: 60, height: 40, channels: 3, background: "#369" } })
    .withMetadata({ orientation }).jpeg().toBuffer();
  write(at.photo, await tagged(6));
  const before = await at.compute({ checkOnly: true });
  // The tag rewritten by something that keeps the file's size and time.
  const size = fs.statSync(at.photo).size;
  write(at.photo, await tagged(8));
  assert.equal(fs.statSync(at.photo).size, size);
  const after = await at.compute({ checkOnly: true });
  assert.equal(after.modelKey, before.modelKey);
  assert.notEqual(after.renditionKey, before.renditionKey);
  assert.notEqual(after.depthKey, before.depthKey);
});

test("a map of a photo of another shape than the one on screen is refused, and not kept", async (t) => {
  const at = setup(t);
  // [on screen: the stored raster and its tag, what the tool says it read, is that the same]
  for (const [rendition, srcW, srcH, same] of [
    [{ W0: 6000, H0: 4000, orientation: 1 }, 6000, 4000, true],
    [{ W0: 4000, H0: 6000, orientation: 6 }, 6000, 4000, true],
    [{ W0: 4000, H0: 6000, orientation: 3 }, 4000, 6000, true],
    [{ W0: 4000, H0: 6000, orientation: 6 }, 4000, 6000, false],
    [{ W0: 4000, H0: 6000, orientation: 1 }, 6000, 4000, false],
    // Cut differently: 0.4 % off is rounding, 0.6 % is not.
    [{ W0: 1000, H0: 1000, orientation: 1 }, 1004, 1000, true],
    [{ W0: 1000, H0: 1000, orientation: 1 }, 1006, 1000, false],
    [{ W0: 1000, H0: 1000, orientation: 1 }, 1000, 1006, false],
  ]) {
    at.rendition = { renditionKey: JSON.stringify([rendition, srcW, srcH]), ...rendition };
    at.tool = { stdout: `${line({ srcW, srcH })}\n` };
    const before = at.files();
    const what = `${JSON.stringify(rendition)} read as ${srcW}x${srcH}`;
    if (same) {
      const made = await at.compute();
      assert.deepEqual([made.srcW, made.srcH], [srcW, srcH], what);
      // Turned as the editor turns it, not by what the tool finds in the file.
      assert.deepEqual(at.runs.at(-1).slice(3, 5), ["--orientation", String(rendition.orientation)], what);
    } else {
      assert.match(await failure(at.compute()), /read a \d+x\d+ photo where the editor shows \d+x\d+/, what);
      assert.deepEqual(at.files(), before, what);
    }
  }
});

// An overwrite that turns nothing and crops nothing: the same shape, so only
// the key tells the photo the tool read from the one it was asked about.
test("a map of a photo that was replaced while it was made is refused, and not kept", async (t) => {
  let calls = 0;
  const at = setup(t, { rendition: () => (++calls === 1 ? PHOTO : { ...PHOTO, renditionKey: "r2" }) });
  assert.match(await failure(at.compute()), /photo changed/);
  assert.deepEqual(at.files(), []);
  assert.equal((await at.compute()).renditionKey, "r2", "and the next one is of the new photo");
});

test("a run that fails, or writes no whole map, leaves nothing behind", async (t) => {
  const at = setup(t);
  const whole = await png(518, 392);
  for (const [tool, message] of [
    [{ code: 69, stderr: "Inference failed: no\n" }, /^Inference failed: no$/],
    [{ code: 1 }, /^Depth inference failed \(exit 1\)\.$/],
    [{ map: whole.subarray(0, whole.length - 5) }, /no whole depth map/],
    // What a compute-depth from before the third line prints.
    [{ stdout: "/some/where.png\n518x392\n" }, /^compute-depth is out of date/],
    [{ stdout: `${line({ space: "S0" })}\n` }, /^compute-depth is out of date/],
  ]) {
    at.tool = tool;
    assert.match(await failure(at.compute()), message);
    assert.deepEqual(at.files(), []);
  }
  // A map there already stays.
  const file = await at.cacheMap(640, 480);
  assert.match(await failure(at.compute({ force: true })), /out of date/);
  assert.deepEqual(at.files(), [path.basename(file)]);
  assert.equal((await at.compute()).width, 640);
  at.tool = {};
  assert.equal((await at.compute({ force: true })).width, 518, "and the next try is a new run");
});

test("a tool that can't be started, or isn't there, is an error, and the next try is a new run", async (t) => {
  const at = setup(t, { tool: { error: new Error("spawn compute-depth EACCES") } });
  assert.equal(await failure(at.compute()), "spawn compute-depth EACCES");
  assert.deepEqual(at.files(), []);
  at.tool = {};
  fs.rmSync(at.toolPath);
  assert.match(await failure(at.compute()), /^Depth tool missing at .*compute-depth$/);
  assert.equal(at.runs.length, 1);
  write(at.toolPath, "a stub");
  assert.equal((await at.compute()).cached, false);
  assert.equal(at.runs.length, 2);
});

test("the model is compiled once and kept, the one before it is not", async (t) => {
  const at = setup(t);
  const compiled = at.compiledModels.pathFor(at.bundled);
  const before = path.join(path.dirname(compiled), `${sha1("the model before")}.mlmodelc`);
  // Nothing is dropped while the one in use is there.
  for (const model of [compiled, before]) write(path.join(model, "model.mil"), "compiled");
  await at.compute();
  assert.deepEqual([compiled, before].map(fs.existsSync), [true, true]);
  // About to be compiled: the others go first.
  fs.rmSync(compiled, { recursive: true });
  await at.compute({ force: true });
  assert.ok(!fs.existsSync(before));
  // A chosen model that already is compiled is loaded as it is.
  at.settings = { depthModelPath: path.join(at.dir, "Chosen.mlmodelc") };
  write(path.join(at.settings.depthModelPath, "model.mil"), "compiled");
  await at.compute();
  assert.deepEqual(at.runs.map((run) => run.slice(2)), [
    [at.bundled, "--orientation", "1", "--compiled-model", compiled],
    [at.bundled, "--orientation", "1", "--compiled-model", compiled],
    [at.settings.depthModelPath, "--orientation", "1"],
  ]);
});

test("a map left half made by a quit is removed when the app starts again", (t) => {
  const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000);
  const name = (text, ending) => `${sha1(text)}${ending}`;
  const kept = {
    // Another AfterFrame's, about to be renamed into the cache.
    [`.${name("new", ".4321.tmp")}`]: minutesAgo(1),
    [name("a map", ".png")]: minutesAgo(60 * 24 * 365),
    ".DS_Store": minutesAgo(60),
    ".notes.1.tmp": minutesAgo(60),
  };
  const at = setup(t, { cached: { ...kept, [`.${name("old", ".4321.tmp")}`]: minutesAgo(11) } });
  assert.deepEqual(at.files(), Object.keys(kept).sort());
});

test("requests for one map while it is made share one run", async (t) => {
  const at = setup(t);
  const other = path.join(at.dir, "other.jpg");
  write(other, "other photo");
  // File checks finish in any order. A cache lookup can beat a request
  // started before it, so wait for the requests and tool starts themselves.
  const entered = Promise.withResolvers();
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  let requests = 0;
  at.rendition = ({ path: file }) => {
    if (++requests === 4) entered.resolve();
    return file === other ? { ...PHOTO, renditionKey: "r2" } : PHOTO;
  };
  at.onRun = () => { if (at.runs.length === 2) started.resolve(); };
  at.gate = release.promise;
  const asked = [at.compute(), at.compute(), at.compute({ force: true }), at.compute({ sourcePath: other })];
  await Promise.all([entered.promise, started.promise]);
  // Another picture is another run, and a look in the cache waits for none.
  assert.equal((await at.compute({ checkOnly: true })).outputPath, null);
  assert.equal(at.runs.length, 2);
  release.resolve();
  const answers = await Promise.all(asked);
  assert.deepEqual(answers.slice(1, 3), [answers[0], answers[0]]);
  assert.notEqual(answers[3].outputPath, answers[0].outputPath);
  assert.equal(at.runs.length, 2);
  assert.equal(at.files().length, 2);
  await at.compute({ force: true });
  assert.equal(at.runs.length, 3, "done: a forced one runs again");
});

test("no picture the editor can show: nothing to find, and nothing is run", async (t) => {
  const at = setup(t, { rendition: null });
  assert.equal(await at.compute({ checkOnly: true }), null);
  assert.match(await failure(at.compute()), /^Not a picture the editor can show: /);
  assert.deepEqual(at.runs, []);
  assert.match(await failure(at.compute({ sourcePath: path.join(at.dir, "gone.jpg") })), /^Source not found/);
  assert.match(await failure(at.compute({ sourcePath: "" })), /^Missing source path/);
  const linux = setup(t, { platform: "linux" });
  assert.match(await failure(linux.compute()), /requires macOS or Windows/);
});

// Windows has no compute-depth: the sidecar's answers, as depth_model.py gives them.
function setupWindows(t, options) {
  const asked = [];
  const sidecar = { said: { space: "S1", width: 518, height: 392, srcW: 60, srcH: 40 }, map: null };
  const at = setup(t, {
    platform: "win32",
    commands: {
      computeDepth: async (request) => {
        asked.push(request);
        if (sidecar.error) throw sidecar.error;
        fs.writeFileSync(request.target, sidecar.map ?? await png(518, 392));
        return sidecar.said;
      },
    },
    ...options,
  });
  at.onnx = path.join(process.resourcesPath, "native", BUNDLED_ONNX);
  write(at.onnx, "a stub");
  return { at, asked, sidecar };
}

test("on Windows the sidecar makes the map, of the same picture, and it is kept the same way", async (t) => {
  const { at, asked } = setupWindows(t, { rendition: { ...PHOTO, orientation: 8, W0: 40, H0: 60, decodedPath: "/render of the photo.jpg" } });
  const made = await at.compute();
  const modelKey = `bundled:${BUNDLED_ONNX}:${DEPTH_MODEL_VERSION}`;
  const depthKey = sha1(`${DEPTH_PIPELINE_VERSION}|r1|${modelKey}`);
  assert.deepEqual(asked, [{
    source: "/render of the photo.jpg", target: path.join(at.cacheDir, `.${depthKey}.${process.pid}.tmp`), model: at.onnx, orientation: 8,
  }]);
  assert.deepEqual(made, {
    outputPath: path.join(at.cacheDir, `${depthKey}.png`), cached: false,
    width: 518, height: 392, space: "S1", srcW: 60, srcH: 40, renditionKey: "r1", modelKey, depthKey,
  });
  assert.deepEqual(at.files(), [`${depthKey}.png`]);
  assert.deepEqual(await at.compute(), { ...made, cached: true });
  assert.equal(asked.length, 1, "from the cache");
  assert.deepEqual(at.runs, [], "compute-depth is a Mac's");
});

test("on Windows a model that was picked on a Mac is not used", async (t) => {
  const { at, asked } = setupWindows(t);
  at.settings = { depthModelPath: path.join(at.dir, "Mine.mlpackage") };
  makePackage(at.settings.depthModelPath);
  assert.equal(at.resolveDepthModelPath(), at.onnx);
  assert.deepEqual(await at.model(), { available: true, path: at.onnx, name: BUNDLED_ONNX, isCustom: false, bundledPath: at.onnx });
  await at.compute();
  assert.equal(asked[0].model, at.onnx);
});

test("on Windows too, what is no whole map of the picture on screen is refused, and not kept", async (t) => {
  const { at, asked, sidecar } = setupWindows(t);
  const whole = await png(518, 392);
  for (const [change, message] of [
    [{ error: new Error("2026 [E:onnxruntime:] a node\r\nDepth inference failed: a node\r\n") }, /^Depth inference failed: a node$/],
    [{ map: whole.subarray(0, whole.length - 5) }, /no whole depth map/],
    [{ said: { space: "S1", width: 518, height: 392, srcW: 40, srcH: 60 } }, /read a 40x60 photo where the editor shows 60x40/],
  ]) {
    const before = { ...sidecar };
    Object.assign(sidecar, change);
    assert.match(await failure(at.compute()), message);
    assert.deepEqual(at.files(), []);
    Object.assign(sidecar, { error: null, ...before });
  }
  const runs = asked.length;
  fs.rmSync(at.onnx);
  assert.match(await failure(at.compute()), /^Depth model missing at .*DepthAnythingV2SmallF16\.onnx$/);
  assert.equal((await at.model()).available, false);
  assert.equal(asked.length, runs);
});

test("rendition-info is asked about the file the editor shows", async (t) => {
  const asked = [];
  const at = setup(t, { rendition: (args) => { asked.push(args); return PHOTO; } });
  await at.compute({ checkOnly: true });
  assert.deepEqual(asked, [{ path: at.photo }]);
});

test("the cache's trimming takes the oldest maps, never one being written", async (t) => {
  const at = setup(t, { cacheBudgetBytes: 1 });
  // Found by no one since the keys changed, and one another run is writing.
  write(path.join(at.cacheDir, `${sha1("an old key")}.png`), "old map");
  write(path.join(at.cacheDir, ".other.1.tmp"), "being written");
  const { outputPath } = await at.compute();
  assert.deepEqual(at.files(), [".other.1.tmp", path.basename(outputPath)].sort());
});

test("compute-depth's line is found among whatever else is printed", () => {
  const said = { space: "S1", width: 518, height: 392, srcW: 60, srcH: 40 };
  const usual = `/cache/.key.1.tmp\n518x392\n${line()}\n`;
  for (const stdout of [
    usual,
    line(),
    `MPSGraph: compiling {1}\nloc(unknown)\n${usual}MPSGraph: done {2}\n`,
    `MPSGraph: no newline${line()}\n`,
    `AFDEPTH {not json}\n${usual}`,
    usual.replaceAll("\n", "\r\n"),
  ]) assert.deepEqual(parseToolLine(stdout), said, stdout);
  for (const stdout of [
    "",
    "/cache/.key.1.tmp\n518x392\n",
    "AFDEPTH",
    "AFDEPTH {}",
    "AFDEPTH null",
    line().replace("}", ""),
    line({ space: "S0" }),
    line({ srcW: 0 }),
    line({ srcH: "40" }),
    line({ width: undefined }),
    line().replace("AFDEPTH ", ""),
  ]) assert.equal(parseToolLine(stdout), null, stdout);
});

// The key of one photo's depth map, for a model path of our choice.
function depthKeys(t) {
  const at = setup(t, { isPackaged: false });
  const bundled = at.resolveDepthModelPath();
  return { dir: at.dir, bundled, keyOf: (modelPath) => depthKeyOf({ renditionKey: "r1", modelKey: modelKeyOf(modelPath, bundled) }) };
}

// Two writes in one test can land in the same millisecond, so every mtime is set.
const AT = new Date("2026-12-02T00:00:00Z");
const LATER = new Date("2026-12-02T01:00:00Z");
function write(file, text, at = AT) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  fs.utimesSync(file, at, at);
}

const weightsOf = (model) => path.join(model, "Data", "com.apple.CoreML", "weights", "weight.bin");
function makePackage(model) {
  write(path.join(model, "Manifest.json"), "{}");
  write(path.join(model, "Data", "com.apple.CoreML", "model.mlmodel"), "model");
  write(weightsOf(model), "weights");
  return model;
}

test("two custom models of one name have their own keys", (t) => {
  const { dir, keyOf } = depthKeys(t);
  // Byte for byte the same files with the same mtimes: only the place differs.
  const a = makePackage(path.join(dir, "a", "Depth.mlpackage"));
  const b = makePackage(path.join(dir, "b", "Depth.mlpackage"));
  assert.ok(keyOf(a));
  assert.equal(keyOf(a), keyOf(a), "an untouched model keeps its key");
  assert.notEqual(keyOf(a), keyOf(b));
  // Reached through a link, it is still the same model.
  fs.symlinkSync(path.join(dir, "a"), path.join(dir, "link"), "junction");
  assert.equal(keyOf(path.join(dir, "link", "Depth.mlpackage")), keyOf(a));
});

test("a custom model named like the bundled one has its own key", (t) => {
  const { dir, bundled, keyOf } = depthKeys(t);
  const custom = makePackage(path.join(dir, path.basename(bundled)));
  assert.notEqual(keyOf(custom), keyOf(bundled));
});

test("a custom model replaced in place gets a new key", (t) => {
  const { dir, keyOf } = depthKeys(t);
  for (const name of ["Depth.mlpackage", "no-extension", "Depth.mlmodelc"]) {
    const model = makePackage(path.join(dir, name));
    const folderTimes = fs.statSync(model).mtimeMs;
    const seen = new Set([keyOf(model)]);
    const expectNew = (what) => {
      const key = keyOf(model);
      assert.ok(key && !seen.has(key), `${name}: ${what}`);
      seen.add(key);
    };
    write(weightsOf(model), "WEIGHTS", LATER);
    expectNew("same size, later mtime");
    write(weightsOf(model), "other weights", LATER);
    expectNew("another size, same mtime");
    fs.renameSync(weightsOf(model), path.join(path.dirname(weightsOf(model)), "0.bin"));
    expectNew("a file under another name");
    // What the package folder's own mtime would have missed.
    assert.equal(fs.statSync(model).mtimeMs, folderTimes);
  }

  const file = path.join(dir, "Depth.mlmodel");
  write(file, "model");
  const before = keyOf(file);
  write(file, "MODEL", LATER);
  assert.ok(before && keyOf(file));
  assert.notEqual(keyOf(file), before, "a single-file model");
});

test("a folder that is no model is not walked", (t) => {
  const { dir, keyOf } = depthKeys(t);
  const folder = path.join(dir, "Photos");
  write(path.join(folder, "2026", "a.jpg"), "a");
  const before = keyOf(folder);
  write(path.join(folder, "2026", "a.jpg"), "another", LATER);
  assert.ok(before);
  assert.equal(keyOf(folder), before);
});

test("the bundled model's key is its file name and version, whatever the app's path and the model's mtime", (t) => {
  const at = setup(t);
  const keyIn = (appDir, changed) => {
    process.resourcesPath = path.join(at.dir, appDir, "Resources");
    const { resolveDepthModelPath } = register({
      app: { getPath: () => path.join(at.dir, "userData"), getVersion: () => "0.0.0" },
      ipcMain: { handle: () => {} },
      isPackaged: true,
      platform: "darwin",
      readAppSettings: () => ({}),
    });
    const model = resolveDepthModelPath();
    assert.ok(model.startsWith(process.resourcesPath));
    makePackage(model);
    write(weightsOf(model), `weights of ${appDir}`, changed);
    return depthKeyOf({ renditionKey: "r1", modelKey: modelKeyOf(model, model) });
  };
  const key = keyIn("AfterFrame.app", AT);
  assert.equal(keyIn("AfterFrame.app", LATER), key, "an update rewrites the model");
  assert.equal(keyIn("Moved.app", AT), key, "the app is somewhere else");
  const checkout = depthKeys(t);
  assert.equal(checkout.keyOf(checkout.bundled), key, "and so does a checkout, with or without the model file");
  assert.equal(key, sha1(`2|r1|bundled:${BUNDLED}:1`));
});

// The bundled model's key is its name and a version, so a map made with the old
// model would go on being shown: a new model in scripts/bundled-models.mjs needs
// a new DEPTH_MODEL_VERSION, and a line here.
const BUNDLED_MODELS = {
  1: {
    depth: [BUNDLED, "a846ba9a5c2400b2d14f8ba84827015f0acfa602c7657aaf3b15a196de0dc174"],
    "depth-onnx": [BUNDLED_ONNX, "ae03673575a34bc7caea2c5fbc304bbaa306706ba1fc01c4ce8ccdae6f95f511"],
  },
};
test("DEPTH_MODEL_VERSION goes up with the bundled model", async () => {
  const { MODELS } = await import("../../scripts/bundled-models.mjs");
  const pinned = MODELS.filter(({ id }) => id.startsWith("depth")).map(({ id, target, dirHash }) => [id, [target, dirHash]]);
  assert.deepEqual(Object.fromEntries(pinned), BUNDLED_MODELS[DEPTH_MODEL_VERSION]);
});

test("a cleared depth cache is recreated before checking available space", async (t) => {
  const at = setup(t);
  fs.rmSync(at.cacheDir, { recursive: true, force: true });
  const result = await at.compute();
  assert.equal(result.cached, false);
  assert.ok(fs.existsSync(result.outputPath));
});
