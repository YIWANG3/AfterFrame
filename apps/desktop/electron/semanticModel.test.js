const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { directory, install, remove } = require("./semanticModel");

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "af-semantic-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const folder = path.join(root, "source");
  const target = directory(root);
  fs.mkdirSync(path.join(folder, "onnx"), { recursive: true });
  const files = ["onnx/model_uint8.onnx", "tokenizer.json"].map((name) => {
    fs.writeFileSync(path.join(folder, name), name);
    return [name, name.length, createHash("sha256").update(name).digest("hex")];
  });
  const controller = new AbortController();
  const options = { folder, target, manifest: { revision: "1234", files }, signal: controller.signal,
    checkSpace: async () => {}, progress: () => {} };
  return { folder, target, options, controller };
}

test("offline import verifies both files, accepts flat and nested sources and never touches the originals", async (t) => {
  const { folder, target, options } = setup(t);
  t.mock.method(globalThis, "fetch", () => assert.fail("offline import went online"));
  await install(options);
  assert.equal(fs.readFileSync(path.join(target, "model_uint8.onnx"), "utf8"), "onnx/model_uint8.onnx");
  await remove(target, options.manifest);
  assert.equal(fs.existsSync(target), false);
  fs.renameSync(path.join(folder, "onnx/model_uint8.onnx"), path.join(folder, "model_uint8.onnx"));
  await install(options);
  assert.equal(fs.readFileSync(path.join(folder, "tokenizer.json"), "utf8"), "tokenizer.json");
});

test("download reads only the upstream revision, with progress, and publishes both files together", async (t) => {
  const { target, options } = setup(t);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    calls.push(url);
    return new Response(options.manifest.files[calls.length - 1][0]);
  });
  let progress = 0;
  await install({ ...options, folder: null, progress(value) {
    assert.equal(fs.existsSync(target), false);
    assert.ok(value > progress);
    progress = value;
  } });
  assert.equal(progress, 1);
  assert.deepEqual(calls, options.manifest.files.map(([name]) =>
    "https://huggingface.co/Xenova/chinese-clip-vit-base-patch16/resolve/1234/" + name));
  assert.equal(fs.readdirSync(target).length, 2);
});

test("digest mismatch, cancellation, oversized response and low space leave no partial model", async (t) => {
  const { folder, target, options, controller } = setup(t);
  const files = () => fs.readdirSync(path.dirname(target));
  fs.writeFileSync(path.join(folder, "tokenizer.json"), "x".repeat("tokenizer.json".length));
  await assert.rejects(install(options), /digest/);
  assert.deepEqual(files(), []);
  await assert.rejects(install({ ...options, progress: () => controller.abort() }), /abort/i);
  assert.deepEqual(files(), []);
  const download = { ...options, folder: null, signal: new AbortController().signal };
  const mock = t.mock.method(globalThis, "fetch", async () => new Response("x".repeat(100)));
  await assert.rejects(install({ ...download, checkSpace: async (parent, size, flags) => {
    assert.equal(parent, path.dirname(target));
    assert.equal(size, options.manifest.files.reduce((n, file) => n + file[1], 0));
    assert.equal(flags.background, true);
    throw new Error("ENOSPC");
  } }), /ENOSPC/);
  assert.equal(mock.mock.callCount(), 0);
  await assert.rejects(install(download), /size/);
  assert.deepEqual(files(), []);
});

test("an interrupted install, unrelated files and a non-directory cannot trap the user in a remove loop", async (t) => {
  const { target, options } = setup(t);
  const orphan = path.join(path.dirname(target), ".clip-abC123");
  fs.mkdirSync(orphan, { recursive: true });
  fs.writeFileSync(path.join(orphan, "model_uint8.onnx"), "incomplete");
  await install(options);
  assert.equal(fs.existsSync(orphan), false);
  fs.writeFileSync(path.join(target, ".DS_Store"), "preserve");
  await remove(target, options.manifest);
  assert.equal(fs.existsSync(target), false);
  fs.writeFileSync(target, "stray file");
  await remove(target, options.manifest);
  await install(options);
  const preserved = fs.readdirSync(path.dirname(target))
    .filter((name) => name.startsWith(".clip-retired-"))
    .map((name) => path.join(path.dirname(target), name))
    .map((file) => fs.readFileSync(fs.statSync(file).isDirectory() ? path.join(file, ".DS_Store") : file, "utf8"));
  assert.deepEqual(preserved.sort(), ["preserve", "stray file"]);
});

test("removing a linked model never deletes the linked files", async (t) => {
  const { folder, target, options } = setup(t);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.symlinkSync(folder, target, process.platform === "win32" ? "junction" : "dir");
  await remove(target, options.manifest);
  assert.equal(fs.readFileSync(path.join(folder, "tokenizer.json"), "utf8"), "tokenizer.json");
  await install(options);
  assert.equal(fs.readFileSync(path.join(folder, "tokenizer.json"), "utf8"), "tokenizer.json");
});
