// The main process's look at an original, off its thread
// (docs/review/2026-12-05-前后台资源争用梳理.md, B12).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const originals = require("./originalFiles");

test("a removable or network volume, from the path alone, as the sidecar has it", () => {
  assert.equal(originals.onOtherVolume("/Volumes/NAS/Photos/a.jpg"), true);
  assert.equal(originals.onOtherVolume("/Volumes/NAS"), false, "the volume itself, not a file on it");
  assert.equal(originals.onOtherVolume("/Users/x/Pictures/a.jpg"), false);
  assert.equal(originals.onOtherVolume("\\\\server\\share\\a.jpg"), true);
  assert.equal(originals.onOtherVolume("D:\\Photos\\a.jpg", "C:"), true);
  assert.equal(originals.onOtherVolume("c:\\Photos\\a.jpg", "C:"), false);
});

test("a stat, a realpath, and no stat for a file that isn't there", async () => {
  // The native realpath, as the app's own: on Windows the JS one keeps a
  // short name (RUNNER~1) that the native one writes out.
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-originals-")));
  try {
    const file = path.join(dir, "a.jpg");
    fs.writeFileSync(file, "four");
    assert.equal((await originals.stat(file)).size, 4);
    assert.equal((await originals.statOrNull(file)).size, 4);
    assert.equal(await originals.exists(file), true);
    assert.equal(await originals.isFile(file), true);
    assert.equal(await originals.isDirectory(file), false);
    assert.equal(await originals.isDirectory(dir), true);
    assert.deepEqual((await originals.readdir(dir)).sort(), ["a.jpg"]);
    assert.equal(await originals.statOrNull(path.join(dir, "gone.jpg")), null);
    assert.equal(await originals.exists(path.join(dir, "gone.jpg")), false);
    await assert.rejects(originals.stat(path.join(dir, "gone.jpg")), { code: "ENOENT" });
    fs.symlinkSync(file, path.join(dir, "link.jpg"));
    assert.equal(await originals.realpath(path.join(dir, "link.jpg")), file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the specs' slow share delays a look at a file on another volume, and only that", async (t) => {
  const before = process.env.AFTERFRAME_E2E_SOURCE_STAT_DELAY_MS;
  t.after(() => {
    if (before === undefined) delete process.env.AFTERFRAME_E2E_SOURCE_STAT_DELAY_MS;
    else process.env.AFTERFRAME_E2E_SOURCE_STAT_DELAY_MS = before;
  });
  process.env.AFTERFRAME_E2E_SOURCE_STAT_DELAY_MS = "120";
  let startedAt = Date.now();
  assert.equal(await originals.statOrNull("/Volumes/AFE2E-none/a.jpg"), null);
  assert.ok(Date.now() - startedAt >= 110, "a file on a share");
  // The temporary folder is on the system disk; the checkout may not be (D: on
  // the Windows runners).
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-originals-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "a.jpg");
  fs.writeFileSync(file, "four");
  assert.equal(originals.onOtherVolume(file), false, file);
  startedAt = Date.now();
  await originals.stat(file);
  assert.ok(Date.now() - startedAt < 100, "a file on the system disk");
});
