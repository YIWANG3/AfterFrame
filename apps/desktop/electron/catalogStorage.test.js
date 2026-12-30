const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createStorageReader } = require("./catalogStorage");
const { cacheDirs } = require("./ipc/appSettings");

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-storage-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const catalog = path.join(dir, "Test.afcatalog");
  function put(file, size) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.alloc(size));
  }
  put(path.join(catalog, "catalog.sqlite3"), 100);
  let current = catalog;
  return { dir, catalog, put, change: (value) => { current = value; },
    read: createStorageReader(() => current, () => dir, cacheDirs) };
}

test("catalog size includes indexes, WAL and nested previews, never original links or shared models", async (t) => {
  const { dir, catalog, put, read } = fixture(t);
  put(path.join(catalog, "catalog.sqlite3-wal"), 17);
  put(path.join(catalog, "catalog.sqlite3-shm"), 9);
  for (let n = 0; n < 70; n++) put(path.join(catalog, "previews", "aa", n + ".jpg"), 10);
  put(path.join(catalog, "previews-hd", "a.jpg"), 45);
  put(path.join(catalog, "derived", "image"), 50);
  put(path.join(dir, "originals", "private.jpg"), 2000);
  put(path.join(dir, "raw-edit-cache", "raw.jpg"), 12);
  put(path.join(dir, "video-proxies", "video.mp4"), 14);
  put(path.join(dir, "models", "siglip2-base-patch16-224", "vision_model.onnx"), 49);
  put(path.join(dir, "people-compiled-models", "model", "bin"), 29);
  put(path.join(dir, "stickers", "custom"), 100);
  fs.symlinkSync(path.join(dir, "originals"), path.join(catalog, "previews", "link"),
    process.platform === "win32" ? "junction" : "dir");
  const first = read();
  assert.equal(first, read());
  assert.deepEqual(await first, {
    catalogPath: catalog, catalog: { thumbnails: 700, hd: 45, database: 126, other: 50 },
    shared: { cache: 26, models: 78 }, partial: false,
  });
  put(path.join(catalog, "previews-hd", "a.jpg"), 10);
  assert.equal((await read()).catalog.hd, 10);
});

test("a switch discards a pending reading, and a missing catalog is never reported as empty", async (t) => {
  const { read, change, dir } = fixture(t);
  const pending = read();
  change(path.join(dir, "missing"));
  assert.equal(await pending, null);
  assert.equal(await read(), null);
  change(null);
  assert.equal(await read(), null);
});

test("an unreadable file produces a partial snapshot", async (t) => {
  const { read, put, catalog } = fixture(t);
  put(path.join(catalog, "unreadable"), 512);
  const io = require("node:fs/promises");
  const original = io.lstat;
  t.mock.method(io, "lstat", async (file) => {
    if (path.basename(file) === "unreadable") throw Object.assign(new Error(), { code: "EACCES" });
    return original(file);
  });
  const result = await read();
  assert.equal(result.partial, true);
  assert.equal(result.catalog.database, 100);
  assert.equal(result.catalog.other, 0);
});

test("only a deliberately opened catalog root may be a link, linked model folders flag an incomplete result", async (t) => {
  const { catalog, dir, read, change } = fixture(t);
  const link = path.join(dir, "alias.afcatalog");
  const kind = process.platform === "win32" ? "junction" : "dir";
  fs.symlinkSync(catalog, link, kind);
  fs.symlinkSync(catalog, path.join(dir, "pet-models"), kind);
  change(link);
  const result = await read();
  assert.equal(result.catalog.database, 100);
  assert.equal(result.shared.models, 0);
  assert.equal(result.partial, true);
});
