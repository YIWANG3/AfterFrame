const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { requireSpace, backgroundReserve } = require("./diskSpace");
const { replaceFile, writeNew, writeWhole } = require("./atomicReplace");
const { createTranscoder } = require("./media/protocol");

const GB = 1e9;
const margin = 16 * 1024 ** 2;
const disk = (available) => ({ bsize: 1, blocks: 400 * GB, bfree: 400 * GB, bavail: available });

function folder(t) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-space-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("background reserve, the user's available blocks, and a small export volume", async (t) => {
  assert.equal(backgroundReserve(GB), GB / 10);
  assert.equal(backgroundReserve(64 * GB), 2 * GB);
  assert.equal(backgroundReserve(250 * GB), 5 * GB);
  assert.equal(backgroundReserve(10_000 * GB), 8 * GB);
  t.mock.method(fs.promises, "statfs", async () => ({ ...disk(6_000_000), blocks: 500_000_000 }));
  await requireSpace("out", 1_000_000);
  await assert.rejects(requireSpace("out", 1_000_001), { code: "ENOSPC" });
  await assert.rejects(requireSpace("out", 0, { background: true }), { code: "ENOSPC" });
});

test("disconnected, read-only and unknown destinations are not reported as full", async (t) => {
  t.mock.method(fs.promises, "statfs", async (code) => {
    if (code === "zero") return { ...disk(0), blocks: 0 };
    throw Object.assign(new Error(code), { code });
  });
  for (const code of ["ENOENT", "EROFS", "EACCES"]) await assert.rejects(requireSpace(code), { code });
  for (const code of ["zero", "ENOTSUP", "EIO"]) await assert.rejects(requireSpace(code), { code: "AF_SPACE_UNKNOWN" });
});

test("the original is still on disk when reserving the replacement's entire size", async (t) => {
  const dir = folder(t);
  const target = path.join(dir, "original.jpg");
  fs.writeFileSync(target, "old file");
  t.mock.method(fs.promises, "statfs", async (directory) => {
    assert.equal(directory, dir);
    return disk(margin + 9);
  });
  const write = t.mock.fn();
  await assert.rejects(replaceFile(target, Buffer.alloc(10), { write }), { code: "ENOSPC" });
  assert.equal(write.mock.callCount(), 0);
  assert.equal(fs.readFileSync(target, "utf8"), "old file");
  assert.deepEqual(fs.readdirSync(dir), ["original.jpg"]);
});

test("space taken by another writer during encoding removes only the temporary file", async (t) => {
  const dir = folder(t);
  const target = path.join(dir, "original.png");
  fs.writeFileSync(target, "old file");
  let available = GB;
  t.mock.method(fs.promises, "statfs", async () => disk(available));
  await assert.rejects(writeWhole(target, async (temp) => {
    await fs.promises.writeFile(temp, "new file");
    available = margin - 1;
  }), { code: "ENOSPC" });
  assert.equal(fs.readFileSync(target, "utf8"), "old file");
  assert.deepEqual(fs.readdirSync(dir), ["original.png"]);
});

test("a destination without hard links needs space for the exclusive copy too", async (t) => {
  const dir = folder(t);
  t.mock.method(fs.promises, "statfs", async () => disk(margin));
  t.mock.method(fs.promises, "link", async () => { throw Object.assign(new Error(), { code: "EPERM" }); });
  await assert.rejects(writeNew(path.join(dir, "new.jpg"), (temp) => fs.promises.writeFile(temp, "image")), { code: "ENOSPC" });
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("a cache miss defers conversion, a cache hit stays usable, and a later request retries", async (t) => {
  const dir = folder(t);
  const src = path.join(dir, "image.heic");
  fs.writeFileSync(src, "image");
  const cacheDir = path.join(dir, "renders");
  let available = GB;
  t.mock.method(fs.promises, "statfs", async (directory) => {
    assert.equal(directory, cacheDir);
    return disk(available);
  });
  const convert = t.mock.fn(async (_src, target) => fs.promises.writeFile(target, "render"));
  const transcode = createTranscoder({ cacheDir, convert });
  assert.equal(await transcode(src), null);
  assert.equal(convert.mock.callCount(), 0);
  available = 8 * GB;
  const cached = await transcode(src);
  assert.ok(cached);
  available = 0;
  assert.equal(await transcode(src), cached);
  assert.equal(convert.mock.callCount(), 1);
});

test("an opaque encoder failure is identified before deleting its partial file", async (t) => {
  const dir = folder(t);
  const file = path.join(dir, "old.png");
  fs.writeFileSync(file, "old");
  t.mock.method(fs.promises, "statfs", async () => disk(fs.readdirSync(dir).length === 1 ? GB : 0));
  await assert.rejects(writeWhole(file, async (temp) => {
    await fs.promises.writeFile(temp, "part");
    throw new Error("vips2png: unable to write");
  }), { code: "ENOSPC" });
  assert.deepEqual(fs.readdirSync(dir), ["old.png"]);
  assert.equal(fs.readFileSync(file, "utf8"), "old");
});

test("a RAW export without a fallback reports a full cache volume before decoding", async (t) => {
  const dir = folder(t);
  const raw = path.join(dir, "test.dng");
  fs.writeFileSync(raw, "raw");
  const { createRawEditSource } = require("./rawEditSource");
  const commands = { renderRawFull: t.mock.fn(async () => null) };
  const { rawEditSource } = createRawEditSource({ commands, getUserDataPath: () => dir });
  t.mock.method(fs.promises, "statfs", async () => disk(0));
  await assert.rejects(rawEditSource({ path: raw }), { code: "ENOSPC" });
  assert.equal(commands.renderRawFull.mock.callCount(), 0);
});
