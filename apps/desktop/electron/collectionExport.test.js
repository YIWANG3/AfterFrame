const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { collectionExporter } = require("./collectionExport");

function fixture(t, { fileLocation = async () => null, ...options } = {}) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-tree-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const catalog = path.join(root, "Work.afcatalog");
  const out = path.join(root, "out");
  fs.mkdirSync(catalog);
  fs.mkdirSync(out);
  const photo = (name, type = "image") => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, name);
    return { path: file, type };
  };
  const nodes = [{ id: "root", parent: null, name: "Trip", photos: [photo("a.jpg")] }];
  const state = { currentCatalogPath: catalog };
  const exporter = collectionExporter({ getCatalogState: () => state, commands: { collectionTree: async () => nodes, fileLocation }, ...options });
  const event = { sender: {} };
  const plan = (folder = out, preset) => exporter.plan(event, { folder, collectionId: "root", preset });
  const write = (id, row) => exporter.write(event, id, row);
  return { root, out, catalog, nodes, state, plan, write, photo };
}

test("folder and file names share the same namespace; pairs get one number, even on a case-sensitive volume", async (t) => {
  const { plan, write, photo, nodes, out } = fixture(t);
  nodes[0].name = "..";
  nodes[0].photos = ["one", "two"].map((dir) => ({
    ...photo(dir + "/photo.JPG"), raw: photo(dir + "/photo.dng").path,
  }));
  for (const name of ["PHOTO.jpg", "a/b", "a:b", "COM1", "a\\b"]) {
    nodes.push({ id: name, parent: "root", name, photos: [] });
  }
  const { rows, id, bytes } = await plan();
  assert.deepEqual(fs.readdirSync(out), []);
  assert.deepEqual(rows.map((r) => path.basename(r.path)), [
    "_", "photo 2.JPG", "photo 2.dng", "photo 3.JPG", "photo 3.dng", "PHOTO.jpg", "a-b", "a-b 2", "_COM1", "a-b 3",
  ]);
  for (const i of rows.keys()) assert.equal(await write(id, i), null);
  const copied = rows.filter((r) => !r.folder).map((r) => fs.readFileSync(path.join(out, r.path), "utf8"));
  assert.deepEqual(copied, ["one/photo.JPG", "one/photo.dng", "two/photo.JPG", "two/photo.dng"]);
  assert.equal(bytes, copied.join("").length);
});

test("a newly occupied target, changed catalog or replaced parent cannot redirect an export", async (t) => {
  const { plan, write, catalog, state, out } = fixture(t);
  assert.equal((await plan(catalog)).invalid, true);
  const { id } = await plan();
  const dir = path.join(out, "Trip");
  fs.mkdirSync(dir);
  assert.equal(await write(id, 0), "taken");
  assert.equal(await write(id, 1), "failed");
  fs.rmdirSync(dir);
  assert.equal(await write(id, 0), null);
  const late = path.join(dir, "a.jpg");
  fs.writeFileSync(late, "keep");
  assert.equal(await write(id, 1), "taken");
  assert.equal(fs.readFileSync(late, "utf8"), "keep");
  fs.renameSync(dir, dir + "-old");
  fs.symlinkSync(catalog, dir, "junction");
  assert.equal(await write(id, 1), "failed");
  assert.deepEqual(fs.readdirSync(catalog), []);
  state.currentCatalogPath = out;
  await assert.rejects(write(id, 1), /Expired/);
  await write(id, -1);
  state.currentCatalogPath = catalog;
  await assert.rejects(write(id, 1), /Expired/);
});

test("a beside-source preset waits for confirmation, renders a standalone RAW and keeps video intact", async (t) => {
  const saved = [];
  // Where the user put the RAW goes with it, asked by its own path and not its rendition's.
  const gps = { latitude: 35.01, longitude: 135.77 };
  const { plan, write, nodes, photo, root } = fixture(t, {
    fileLocation: async (file) => (file.endsWith("mountain.dng") ? gps : null),
    rawEditSource: async (options) => ({ path: options.path + ".full" }),
    processAndSave: async (options) => saved.push(options),
  });
  const raw = photo("mountain.dng", "raw");
  nodes[0].photos = [raw, photo("clip.mp4", "video")];
  const preset = { format: "jpeg", quality: 87, destination: "source", subfolder: "Exports" };
  assert.equal((await plan("", { ...preset, subfolder: ".." })).invalid, true);
  const { id, folder, rows } = await plan("", preset);
  assert.equal(folder, path.join(root, "Exports"));
  assert.ok(!fs.existsSync(folder));
  for (const i of rows.keys()) assert.equal(await write(id, i), null);
  assert.deepEqual(saved, [{
    sourcePath: raw.path + ".full", metadataPath: raw.path, gps, quality: 87, unique: true, exactName: true,
    savePath: path.join(folder, "Trip", "mountain.jpg"),
  }]);
  assert.equal(fs.readFileSync(path.join(folder, "Trip", "clip.mp4"), "utf8"), "clip.mp4");
});

test("a preset subfolder may not resolve to the open catalog even without a filename suffix", async (t) => {
  const { plan, state, root } = fixture(t);
  state.currentCatalogPath = path.join(root, "Catalog");
  fs.mkdirSync(state.currentCatalogPath);
  const preset = { format: "png", destination: "source", subfolder: "Catalog" };
  assert.equal((await plan("", preset)).invalid, true);
});

test("a full disk after preview stops a copy and the same row can be retried", async (t) => {
  const { plan, write, out } = fixture(t);
  const { id } = await plan();
  assert.equal(await write(id, 0), null);
  const mock = t.mock.method(fs.promises, "statfs", async () => ({ blocks: 1e7, bsize: 4096, bavail: 0 }));
  await assert.rejects(write(id, 1), { code: "ENOSPC" });
  assert.deepEqual(fs.readdirSync(path.join(out, "Trip")), []);
  mock.mock.restore();
  assert.equal(await write(id, 1), null);
  assert.equal(fs.readFileSync(path.join(out, "Trip", "a.jpg"), "utf8"), "a.jpg");
});
