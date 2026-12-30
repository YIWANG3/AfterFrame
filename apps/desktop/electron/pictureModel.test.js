const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { begun, directory, discard, install, remove, removeOld, source } = require("./pictureModel");

const REVISION = "1234567890abcdef";
const NAMES = ["onnx/text_model.onnx", "tokenizer.json"];

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "af-picture-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const folder = path.join(root, "source");
  const target = directory(root);
  fs.mkdirSync(path.join(folder, "onnx"), { recursive: true });
  const files = NAMES.map((name) => {
    fs.writeFileSync(path.join(folder, name), name);
    return [name, name.length, createHash("sha256").update(name).digest("hex")];
  });
  const controller = new AbortController();
  const options = { folder, target, manifest: { revision: REVISION, files }, signal: controller.signal,
    checkSpace: async () => {}, progress: () => {} };
  return { folder, target, options, controller, beside: () => fs.readdirSync(path.dirname(target)) };
}

// A server of the two files that answers a range, and stops after `cut` bytes of an answer.
function server({ cut = [], ranges = true } = {}) {
  const calls = [];
  const fetchFile = async (url, { headers }) => {
    const name = url.slice(source(REVISION).length);
    const from = Number(/bytes=(\d+)-/.exec(headers?.Range || "")?.[1] || 0);
    calls.push([name, from]);
    const start = ranges ? from : 0;
    const limit = cut[calls.length - 1];
    if (limit === "error") throw new TypeError("network");
    return new Response(name.slice(start, limit == null ? undefined : start + limit), { status: start ? 206 : 200 });
  };
  return { calls, fetchFile };
}

test("offline import verifies the files, accepts flat and nested sources and never touches the originals", async (t) => {
  const { folder, target, options } = setup(t);
  const fetchFile = () => assert.fail("offline import went online");
  await install({ ...options, fetchFile });
  assert.equal(fs.readFileSync(path.join(target, "text_model.onnx"), "utf8"), NAMES[0]);
  await remove(target, options.manifest);
  assert.equal(fs.existsSync(target), false);
  fs.renameSync(path.join(folder, NAMES[0]), path.join(folder, "text_model.onnx"));
  await install({ ...options, fetchFile });
  assert.equal(fs.readFileSync(path.join(folder, "tokenizer.json"), "utf8"), "tokenizer.json");
});

test("download reads only the pinned revision, with progress, and publishes the files together", async (t) => {
  const { target, options } = setup(t);
  const { calls, fetchFile } = server();
  let progress = 0;
  await install({ ...options, folder: null, fetchFile, progress(value) {
    assert.equal(fs.existsSync(target), false);
    assert.ok(value >= progress);
    progress = value;
  } });
  assert.equal(progress, 1);
  assert.deepEqual(calls, NAMES.map((name) => [name, 0]));
  assert.equal(source(REVISION), `https://huggingface.co/onnx-community/siglip2-base-patch16-224-ONNX/resolve/${REVISION}/`);
  assert.equal(fs.readdirSync(target).length, 2);
});

test("a connection that breaks off is taken up where it was, within the same download", async (t) => {
  const { target, options } = setup(t);
  const { calls, fetchFile } = server({ cut: [5, "error"] });
  await install({ ...options, folder: null, fetchFile });
  assert.deepEqual(calls, [[NAMES[0], 0], [NAMES[0], 5], [NAMES[0], 5], [NAMES[1], 0]]);
  assert.equal(fs.readFileSync(path.join(target, "text_model.onnx"), "utf8"), NAMES[0]);
});

test("a download that was stopped goes on later, and asks for no more room than it needs", async (t) => {
  const { target, options, controller, beside } = setup(t);
  const [first, second] = options.manifest.files.map((file) => file[1]);
  let seen = 0;
  await assert.rejects(install({ ...options, folder: null, fetchFile: server({ cut: [null, 4] }).fetchFile, progress(value) {
    seen = value;
    if (value * (first + second) >= first + 4) controller.abort();
  } }), /abort/i);
  assert.ok(seen < 1);
  assert.equal(fs.existsSync(target), false);
  const there = begun(target, options.manifest) * (first + second);
  assert.ok(there >= first && there < first + second, String(there));
  // By another run of the app: only what is missing.
  const { calls, fetchFile } = server();
  await install({ ...options, folder: null, signal: new AbortController().signal, fetchFile, checkSpace: async (_parent, bytes) => {
    assert.equal(bytes, Math.round(first + second - there));
  } });
  assert.deepEqual(calls, [[NAMES[1], there - first]]);
  assert.deepEqual(beside(), [path.basename(target)]);
  assert.equal(begun(target, options.manifest), 0);
});

test("a server that sends the whole file again, and a partial file that isn't right, start over", async (t) => {
  const { target, options } = setup(t);
  const again = server({ cut: [6], ranges: false });
  await install({ ...options, folder: null, fetchFile: again.fetchFile });
  assert.deepEqual(again.calls.slice(0, 2), [[NAMES[0], 0], [NAMES[0], 6]]);
  assert.equal(fs.readFileSync(path.join(target, "text_model.onnx"), "utf8"), NAMES[0]);
  await remove(target, options.manifest);
  const stage = path.join(path.dirname(target), ".picture-" + REVISION.slice(0, 12));
  fs.mkdirSync(stage);
  fs.writeFileSync(path.join(stage, "text_model.onnx.part"), "xxxxx");
  await assert.rejects(install({ ...options, folder: null, fetchFile: server().fetchFile }), /digest/);
  await install({ ...options, folder: null, fetchFile: server().fetchFile });
  assert.equal(fs.readFileSync(path.join(target, "text_model.onnx"), "utf8"), NAMES[0]);
});

test("a partial download can be thrown away", async (t) => {
  const { target, options, beside } = setup(t);
  await assert.rejects(install({ ...options, folder: null, fetchFile: server({ cut: [5, "error", "error", "error"] }).fetchFile }), /network/);
  assert.ok(begun(target, options.manifest) > 0);
  await discard(target, options.manifest);
  assert.deepEqual(beside(), []);
  await discard(target, options.manifest);
});

test("a wrong file, cancelled import, oversized response and low space publish nothing", async (t) => {
  const { folder, target, options, controller, beside } = setup(t);
  fs.writeFileSync(path.join(folder, "tokenizer.json"), "x".repeat("tokenizer.json".length));
  await assert.rejects(install(options), /digest/);
  assert.deepEqual(beside(), []);
  await assert.rejects(install({ ...options, progress: () => controller.abort() }), /abort/i);
  assert.deepEqual(beside(), []);
  const download = { ...options, folder: null, signal: new AbortController().signal };
  let asked = 0;
  const fetchFile = async () => { asked++; return new Response("x".repeat(100)); };
  await assert.rejects(install({ ...download, fetchFile, checkSpace: async (parent, size, flags) => {
    assert.equal(parent, path.dirname(target));
    assert.equal(size, options.manifest.files.reduce((n, file) => n + file[1], 0));
    assert.equal(flags.background, true);
    throw new Error("ENOSPC");
  } }), /ENOSPC/);
  assert.equal(asked, 0);
  await assert.rejects(install({ ...download, fetchFile }), /size/);
  assert.equal(asked, 1);
  assert.equal(begun(target, options.manifest), 0);
  assert.equal(fs.existsSync(target), false);
});

test("the model before this one goes, and nothing else does", async (t) => {
  const { target, options, beside } = setup(t);
  const userData = path.dirname(path.dirname(target));
  await removeOld(userData); // no models at all
  await install(options);
  const put = (folder, ...names) => {
    fs.mkdirSync(path.join(target, "..", folder), { recursive: true });
    for (const name of names) fs.writeFileSync(path.join(target, "..", folder, name), name);
  };
  put("chinese-clip-b16-u8", "model_uint8.onnx", "tokenizer.json");
  put(".clip-a1B2c3", "model_uint8.onnx");
  put("other-model", "tokenizer.json");
  await removeOld(userData);
  assert.deepEqual(beside().sort(), ["other-model", path.basename(target)].sort());
  put("chinese-clip-b16-u8", "tokenizer.json", "mine.txt");
  await removeOld(userData);
  assert.deepEqual(fs.readdirSync(path.join(target, "..", "chinese-clip-b16-u8")), ["mine.txt"]);
  assert.equal(fs.existsSync(path.join(target, "tokenizer.json")), true);
});

test("unrelated files and a non-directory cannot trap the user in a remove loop", async (t) => {
  const { target, options } = setup(t);
  await install(options);
  fs.writeFileSync(path.join(target, ".DS_Store"), "preserve");
  await remove(target, options.manifest);
  assert.equal(fs.existsSync(target), false);
  fs.writeFileSync(target, "stray file");
  await remove(target, options.manifest);
  await install(options);
  const preserved = fs.readdirSync(path.dirname(target))
    .filter((name) => name.startsWith(".picture-retired-"))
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
