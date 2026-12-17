const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { directory, install, remove, complete } = require("./petDownload");
const { BUNDLED_DINOV2_SMALL: model } = require("./petModel");

test("the pinned pet package layout accounts for every byte of the model", () => {
  const total = (files) => Object.values(files).reduce((n, value) => n + (typeof value === "number" ? value : total(value)), 0);
  assert.equal(total(require("./petDownload").contents), model.size_bytes);
});

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "af-pet-download-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const controller = new AbortController();
  const target = directory(root);
  return {
    controller, root, target, parent: path.dirname(target),
    options: { target, signal: controller.signal, progress: () => {}, checkSpace: async () => {} },
  };
}

test("reserve space for the archive and extracted package before sending a request", async (t) => {
  const { options, parent } = setup(t);
  const fetchFile = t.mock.fn();
  await assert.rejects(install({ ...options, fetchFile, checkSpace: async (dir, bytes, flags) => {
    assert.equal(dir, parent);
    assert.equal(bytes, model.size_bytes + model.archive_bytes);
    assert.equal(flags.background, true);
    throw new Error("ENOSPC");
  } }), /ENOSPC/);
  assert.equal(fetchFile.mock.callCount(), 0);
  assert.deepEqual(fs.readdirSync(parent), []);
});

test("cancellation, truncated downloads and same-size incorrect archives never reach extraction", async (t) => {
  const { controller, options, root, parent, target } = setup(t);
  const fetchFile = async (url, { credentials }) => {
    assert.equal(url, model.archive_url);
    assert.equal(credentials, "omit");
    return new Response("first chunk");
  };
  const orphan = path.join(parent, ".pet-123Abc");
  fs.mkdirSync(orphan, { recursive: true });
  fs.writeFileSync(path.join(orphan, "archive"), "incomplete");
  await assert.rejects(install({ ...options, fetchFile }), /digest/);
  const archive = path.join(root, "wrong.tar.gz");
  fs.writeFileSync(archive, "");
  fs.truncateSync(archive, model.archive_bytes);
  await assert.rejects(install({ ...options, archive }), /digest/);
  assert.equal(fs.statSync(archive).size, model.archive_bytes);
  let progress;
  await assert.rejects(install({ ...options, fetchFile, progress: (value) => {
    progress = value;
    controller.abort();
  } }), /abort/i);
  assert.ok(progress > 0 && progress < 1);
  assert.equal(complete(target), false);
  assert.deepEqual(fs.readdirSync(parent), []);
});

test("removing an incomplete model preserves extra files and never follows links", async (t) => {
  const { target, parent, root } = setup(t);
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, "Manifest.json"), "{}");
  fs.writeFileSync(path.join(target, "unrelated"), "mine");
  const folder = path.join(root, "outside");
  fs.mkdirSync(path.join(folder, "com.apple.CoreML"), { recursive: true });
  const modelFile = path.join(folder, "com.apple.CoreML", "model.mlmodel");
  fs.writeFileSync(modelFile, "protected");
  fs.symlinkSync(folder, path.join(target, "Data"), "junction");
  assert.equal(complete(target), false);
  await remove(target);
  assert.equal(fs.existsSync(target), false);
  const retired = path.join(parent, fs.readdirSync(parent)[0]);
  assert.equal(fs.readFileSync(path.join(retired, "unrelated"), "utf8"), "mine");
  assert.equal(fs.readFileSync(modelFile, "utf8"), "protected");
  assert.equal(fs.existsSync(path.join(retired, "Manifest.json")), false);
});
