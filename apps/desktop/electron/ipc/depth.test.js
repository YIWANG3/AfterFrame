// A cached depth map answers with ITS size, read from the PNG header — not
// the bundled model's 518×392 (review 2026-10-14 bug 4) — and is found by the
// model that made it, not by that model's file name (review 2026-12-01 F29).
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { pngSize, register } = require("./depth");

const png = (file, width, height) => sharp({ create: { width, height, channels: 3, background: "#000" } }).png().toFile(file);

test("pngSize reads width and height from the IHDR chunk, null for anything else", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-depth-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  await png(path.join(dir, "d.png"), 7, 5);
  assert.deepEqual(pngSize(path.join(dir, "d.png")), { width: 7, height: 5 });
  await sharp({ create: { width: 7, height: 5, channels: 3, background: "#000" } }).jpeg().toFile(path.join(dir, "d.jpg"));
  assert.equal(pngSize(path.join(dir, "d.jpg")), null);
  fs.writeFileSync(path.join(dir, "short.png"), Buffer.from([0x89, 0x50]));
  assert.equal(pngSize(path.join(dir, "short.png")), null);
  assert.equal(pngSize(path.join(dir, "missing.png")), null);
});

test("a cache hit reports the cached map's own size; checkOnly without a map is null", { skip: process.platform !== "darwin" && "compute-depth is macOS-only" }, async (t) => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "af-depth-userdata-"));
  t.after(() => fs.rmSync(userData, { recursive: true, force: true }));
  const handlers = new Map();
  const { depthCachePath, resolveDepthModelPath } = register({
    app: { getPath: () => userData, getVersion: () => "0.0.0" },
    ipcMain: { handle: (c, fn) => handlers.set(c, fn) },
    dialog: {},
    isPackaged: false,
    readAppSettings: () => ({}),
    updateAppSettings: async () => {},
  });
  const source = path.join(userData, "photo.png");
  await png(source, 3, 3);
  const compute = handlers.get("workspace:compute-depth");
  assert.equal(await compute({}, { sourcePath: source, checkOnly: true }), null, "nothing cached: no inference on a check");
  // A map of a size the bundled model does not produce, where the handler looks for it.
  const mapPath = depthCachePath(source, resolveDepthModelPath());
  await png(mapPath, 640, 480);
  assert.deepEqual(await compute({}, { sourcePath: source }), { outputPath: mapPath, cached: true, width: 640, height: 480 });
  assert.deepEqual(await compute({}, { sourcePath: source, checkOnly: true }), { outputPath: mapPath, cached: true, width: 640, height: 480 });
});

// The key a photo's depth map is cached under, for a model path of our choice.
function depthKeys(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-depth-keys-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = path.join(dir, "photo.jpg");
  fs.writeFileSync(source, "photo");
  const open = (isPackaged = false) => register({
    app: { getPath: () => path.join(dir, "userData"), getVersion: () => "0.0.0" },
    ipcMain: { handle: () => {} },
    dialog: {},
    isPackaged,
    readAppSettings: () => ({}),
    updateAppSettings: async () => {},
  });
  const { depthCachePath } = open();
  return { dir, source, open, keyOf: (modelPath) => depthCachePath(source, modelPath) };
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
  const { dir, open, keyOf } = depthKeys(t);
  const bundled = open().resolveDepthModelPath();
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

test("the bundled model's key is its file name, whatever the app's path and the model's mtime", (t) => {
  const { dir, source, open, keyOf } = depthKeys(t);
  const { resourcesPath } = process;
  t.after(() => { process.resourcesPath = resourcesPath; });
  const keyIn = (appDir, at) => {
    process.resourcesPath = path.join(dir, appDir, "Resources");
    const { depthCachePath, resolveDepthModelPath } = open(true);
    const model = resolveDepthModelPath();
    assert.ok(model.startsWith(process.resourcesPath));
    makePackage(model);
    write(weightsOf(model), `weights of ${appDir}`, at);
    return depthCachePath(source, model);
  };
  const key = keyIn("AfterFrame.app", AT);
  assert.equal(keyIn("AfterFrame.app", LATER), key, "an update rewrites the model");
  assert.equal(keyIn("Moved.app", AT), key, "the app is somewhere else");
  assert.equal(keyOf(open().resolveDepthModelPath()), key, "and so does a checkout, with or without the model file");

  // The name every map cached before F29 has: those stay found.
  const stat = fs.statSync(source);
  const digest = crypto.createHash("sha1")
    .update(`${fs.realpathSync(source)}|${stat.size}|${Math.floor(stat.mtimeMs)}|DepthAnythingV2SmallF16.mlpackage`)
    .digest("hex");
  assert.equal(path.basename(key), `${digest}.png`);
});
