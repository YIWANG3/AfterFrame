import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { RENAME_RETRY_DELAYS_MS, copyTree, ensureArchive, fileSha256, installFromStaging, renameWithRetry } from "./download.mjs";

const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-download-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("fileSha256 streams the file", async (t) => {
  const dir = scratch(t);
  const file = path.join(dir, "a.bin");
  fs.writeFileSync(file, "hello");
  assert.equal(await fileSha256(file), sha("hello"));
});

test("ensureArchive: fetches once into .partial, checks the hash, keeps an intact cached copy, replaces a corrupt one", async (t) => {
  const cacheDir = path.join(scratch(t), "cache");
  const fetched = [];
  const fetch = async (url, destination) => { fetched.push([url, path.basename(destination)]); fs.writeFileSync(destination, "payload"); };
  const spec = { cacheDir, name: "x.tar.gz", url: "https://example.test/x.tar.gz", sha256: sha("payload"), fetch };

  const file = await ensureArchive(spec);
  assert.equal(file, path.join(cacheDir, "x.tar.gz"));
  assert.deepEqual(fetched, [["https://example.test/x.tar.gz", "x.tar.gz.partial"]]);
  assert.equal(fs.existsSync(`${file}.partial`), false);

  await ensureArchive(spec);
  assert.equal(fetched.length, 1, "an intact cached archive is not fetched again");

  fs.writeFileSync(file, "corrupt");
  await ensureArchive(spec);
  assert.equal(fetched.length, 2, "a cached archive with the wrong hash is fetched again");
  assert.equal(fs.readFileSync(file, "utf8"), "payload");
});

test("ensureArchive: a download with the wrong hash is rejected and its .partial removed", async (t) => {
  const cacheDir = path.join(scratch(t), "cache");
  const fetch = async (_url, destination) => fs.writeFileSync(destination, "tampered");
  await assert.rejects(
    ensureArchive({ cacheDir, name: "x.zip", url: "https://example.test/x.zip", sha256: sha("payload"), fetch }),
    /x\.zip SHA-256 is .*, expected/,
  );
  assert.deepEqual(fs.readdirSync(cacheDir), []);
});

test("installFromStaging: the target is replaced only by a completed build, and the scratch dirs never survive", async (t) => {
  const dir = scratch(t);
  const cacheDir = path.join(dir, "cache");
  const target = path.join(dir, "tool");
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, "old"), "old");

  await assert.rejects(installFromStaging({
    cacheDir, target,
    build: (_staging, assembled) => { fs.mkdirSync(assembled); fs.writeFileSync(path.join(assembled, "half"), ""); throw new Error("unpack failed"); },
  }), /unpack failed/);
  assert.deepEqual(fs.readdirSync(target), ["old"], "a failed build leaves the old target alone");
  assert.deepEqual(fs.readdirSync(cacheDir), [], "no staging directory left behind");
  assert.equal(fs.existsSync(`${target}.partial`), false);

  await installFromStaging({
    cacheDir, target,
    build: (_staging, assembled) => { fs.mkdirSync(assembled); fs.writeFileSync(path.join(assembled, "new"), "new"); },
  });
  assert.deepEqual(fs.readdirSync(target), ["new"]);

  // A build may hand back a directory inside staging instead of assembling one.
  await installFromStaging({
    cacheDir, target,
    build: (staging) => { const made = path.join(staging, "unpacked"); fs.mkdirSync(made); fs.writeFileSync(path.join(made, "from-staging"), ""); return made; },
  });
  assert.deepEqual(fs.readdirSync(target), ["from-staging"]);
  assert.deepEqual(fs.readdirSync(cacheDir), []);
});

const inUse = (code) => Object.assign(new Error(`${code}: in use`), { code });

test("renameWithRetry: a rename refused as in use is retried with growing pauses until it goes through", async (t) => {
  const dir = scratch(t);
  const from = path.join(dir, "a");
  const to = path.join(dir, "b");
  fs.writeFileSync(from, "x");
  const refusals = ["EPERM", "EBUSY", "EACCES"];
  const waits = [];
  await renameWithRetry(from, to, {
    rename: (a, b) => { if (refusals.length) throw inUse(refusals.shift()); fs.renameSync(a, b); },
    sleep: async (ms) => { waits.push(ms); },
  });
  assert.deepEqual(waits, RENAME_RETRY_DELAYS_MS.slice(0, 3));
  assert.equal(fs.readFileSync(to, "utf8"), "x");
});

test("renameWithRetry: gives up with the error after the last pause, and does not retry any other error", async () => {
  const waits = [];
  const sleep = async (ms) => { waits.push(ms); };
  let calls = 0;
  await assert.rejects(renameWithRetry("a", "b", { rename: () => { calls++; throw inUse("EPERM"); }, sleep }), { code: "EPERM" });
  assert.equal(calls, RENAME_RETRY_DELAYS_MS.length + 1);
  assert.deepEqual(waits, RENAME_RETRY_DELAYS_MS);

  calls = 0;
  waits.length = 0;
  await assert.rejects(renameWithRetry("a", "b", { rename: () => { calls++; throw inUse("ENOENT"); }, sleep }), { code: "ENOENT" });
  assert.equal(calls, 1);
  assert.deepEqual(waits, []);
});

// The Windows CI failure itself: Windows refuses to rename the unpacked
// directory while a file in it is open. The build here leaves one open for
// 150 ms, as a read stream that closes late or an antivirus scan does, and on
// Windows the real rename is refused until it is closed. macOS and Linux
// rename it anyway, so there the first rename is refused by hand: the retry
// is checked on every platform, not only on the Windows job, which does not
// gate merges.
test("installFromStaging: a file still open in the unpacked directory for a moment does not fail the install", async (t) => {
  const dir = scratch(t);
  const cacheDir = path.join(dir, "cache");
  const target = path.join(dir, "Model.mlpackage");
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, "old"), "old");
  const refused = [];
  const realRename = fs.renameSync;
  t.mock.method(fs, "renameSync", (from, to) => {
    if (process.platform !== "win32" && !refused.length) {
      refused.push("EPERM");
      throw inUse("EPERM");
    }
    try {
      return realRename(from, to);
    } catch (error) {
      refused.push(error.code);
      throw error;
    }
  });
  let closed = null;
  await installFromStaging({
    cacheDir, target,
    build: (staging) => {
      const made = path.join(staging, "Model.mlpackage");
      fs.mkdirSync(made);
      fs.writeFileSync(path.join(made, "weights.bin"), "new");
      const fd = fs.openSync(path.join(made, "weights.bin"), "r");
      closed = new Promise((resolve) => setTimeout(() => { fs.closeSync(fd); resolve(); }, 150));
      return made;
    },
  });
  await closed;
  assert.deepEqual(fs.readdirSync(target), ["weights.bin"]);
  assert.deepEqual(fs.readdirSync(cacheDir), [], "no staging directory left behind");
  assert.ok(refused.length > 0, "the rename was refused at least once");
  assert.equal(fs.renameSync.mock.callCount(), refused.length + 1, "and tried again until it went through");
});

test("ensureArchive: a rename of the downloaded .partial refused as in use is retried", async (t) => {
  const cacheDir = path.join(scratch(t), "cache");
  const realRename = fs.renameSync;
  let refusedOnce = false;
  t.mock.method(fs, "renameSync", (from, to) => {
    if (!refusedOnce) {
      refusedOnce = true;
      throw inUse("EBUSY");
    }
    return realRename(from, to);
  });
  const fetch = async (_url, destination) => fs.writeFileSync(destination, "payload");
  const file = await ensureArchive({ cacheDir, name: "x.zip", url: "https://example.test/x.zip", sha256: sha("payload"), fetch });
  assert.equal(fs.renameSync.mock.callCount(), 2);
  assert.equal(fs.readFileSync(file, "utf8"), "payload");
  assert.deepEqual(fs.readdirSync(cacheDir), ["x.zip"]);
});

test("copyTree copies recursively and honours the keep filter", (t) => {
  const dir = scratch(t);
  fs.mkdirSync(path.join(dir, "src", "lib"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src", "keep.pm"), "");
  fs.writeFileSync(path.join(dir, "src", "lib", "drop.pod"), "");
  fs.writeFileSync(path.join(dir, "src", "lib", "keep2.pm"), "");
  copyTree(path.join(dir, "src"), path.join(dir, "out"), (f) => !f.endsWith(".pod"));
  assert.deepEqual(fs.readdirSync(path.join(dir, "out")).sort(), ["keep.pm", "lib"]);
  assert.deepEqual(fs.readdirSync(path.join(dir, "out", "lib")), ["keep2.pm"]);
});
