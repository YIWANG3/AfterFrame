const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createMediaAllowlist } = require("./allowlist");

// No disk: realpath maps /tmp → /private/tmp like macOS, everything else is
// its own canonical form; roots are files unless listed as directories. Paths
// arrive resolved (C:\tmp\… on Windows), so the map uses resolved forms.
const TMP = path.resolve("/tmp");
const PRIVATE_TMP = path.resolve("/private/tmp");
const fakeRealpath = (p) => (p === TMP || p.startsWith(TMP + path.sep) ? PRIVATE_TMP + p.slice(TMP.length) : p);

function harness({ catalog = "/tmp/lib.afcatalog", roots = [], dirs = [] } = {}) {
  let loads = 0;
  const gate = createMediaAllowlist({
    getCatalogPath: () => catalog,
    catalogHasDb: () => true,
    loadCatalogRoots: async () => { loads += 1; return roots.map((p) => ({ path: p })); },
    realpath: fakeRealpath,
    isDirectory: (p) => dirs.includes(p),
  });
  return { gate, loads: () => loads };
}

test("the catalog tree is always allowed, through symlinked spellings too", () => {
  const { gate } = harness();
  assert.equal(gate.isAllowedMediaPath("/tmp/lib.afcatalog/previews/a.jpg"), true);
  assert.equal(gate.isAllowedMediaPath("/private/tmp/lib.afcatalog/previews/a.jpg"), true, "sidecar emits realpath'd paths");
  assert.equal(gate.isAllowedMediaPath("/tmp/lib.afcatalog-other/a.jpg"), false, "prefix must end at a separator");
  assert.equal(gate.isAllowedMediaPath("/Users/x/Documents/a.jpg"), false);
});

test("a file root also allows its directory; loading happens once per catalog", async () => {
  const { gate, loads } = harness({ roots: ["/photos/one.jpg", "/exports"], dirs: ["/exports"] });
  assert.equal(gate.isAllowedMediaPath("/photos/one-edit.jpg"), false, "before roots load");
  assert.equal(await gate.isAllowedMediaPathLoaded("/photos/one-edit.jpg"), true, "sibling derivative next to a per-file root");
  assert.equal(await gate.isAllowedMediaPathLoaded("/exports/sub/x.jpg"), true);
  assert.equal(await gate.isAllowedMediaPathLoaded("/elsewhere/x.jpg"), false);
  assert.equal(loads(), 1);
});

test("reset drops catalog roots but keeps baseline dirs", async () => {
  const { gate, loads } = harness({ roots: ["/photos"], dirs: ["/photos"] });
  gate.addBaselineMediaDir("/Users/x/Library/afterframe");
  await gate.ensureMediaRootsLoaded();
  assert.equal(gate.isAllowedMediaPath("/photos/a.jpg"), true);
  gate.resetMediaAllowlist();
  assert.equal(gate.isAllowedMediaPath("/photos/a.jpg"), false, "previous catalog's roots are gone");
  assert.equal(gate.isAllowedMediaPath(path.join("/Users/x/Library/afterframe", "stickers", "s.png")), true);
  await gate.ensureMediaRootsLoaded();
  assert.equal(loads(), 2, "roots reload lazily for the next catalog");
});

test("a failed roots load is retried on the next request", async () => {
  let fail = true;
  const gate = createMediaAllowlist({
    getCatalogPath: () => "/c", catalogHasDb: () => true,
    loadCatalogRoots: async () => { if (fail) throw new Error("sidecar down"); return [{ path: "/photos" }]; },
    realpath: (p) => p, isDirectory: () => true,
  });
  assert.equal(await gate.isAllowedMediaPathLoaded("/photos/a.jpg"), false);
  fail = false;
  assert.equal(await gate.isAllowedMediaPathLoaded("/photos/a.jpg"), true);
});

// docs/review/2026-12-05-前后台资源争用梳理.md, B12: a synchronous realpath of
// an original on a busy share stopped the main process for seconds.
test("a server's check resolves the asked path and the roots on disk, never in step", async () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-allowlist-")));
  const photo = path.join(dir, "Shoot", "a.jpg");
  fs.mkdirSync(path.dirname(photo));
  fs.writeFileSync(photo, "x");
  const linked = path.join(dir, "linked");
  fs.symlinkSync(path.join(dir, "Shoot"), linked);
  const extra = path.join(dir, "Extra");
  const extraPhoto = path.join(extra, "b.jpg");
  fs.mkdirSync(extra);
  fs.writeFileSync(extraPhoto, "x");
  const linkedExtra = path.join(dir, "linked-extra");
  fs.symlinkSync(extra, linkedExtra);
  const inStep = [];
  const realpathSyncNative = fs.realpathSync.native;
  const statSync = fs.statSync;
  fs.realpathSync.native = (p, ...rest) => { inStep.push(String(p)); return realpathSyncNative(p, ...rest); };
  fs.statSync = (p, ...rest) => { inStep.push(String(p)); return statSync(p, ...rest); };
  try {
    const gate = createMediaAllowlist({
      getCatalogPath: () => path.join(dir, "lib.afcatalog"),
      catalogHasDb: () => true,
      loadCatalogRoots: async () => [{ path: photo }],
    });
    assert.equal(await gate.isAllowedMediaPathLoaded(path.join(linked, "a.jpg")), true, "through a symlink to a file root");
    assert.equal(await gate.isAllowedMediaPathLoaded(path.join(dir, "elsewhere.jpg")), false);
    assert.equal(await gate.isAllowedMediaPathLoaded(extraPhoto), false);
    gate.addAllowedMediaDir(linkedExtra);
    assert.equal(await gate.isAllowedMediaPathLoaded(extraPhoto), true, "addAllowedMediaDir resolves symlinks off the main thread");
    assert.deepEqual(inStep, []);
  } finally {
    fs.realpathSync.native = realpathSyncNative;
    fs.statSync = statSync;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a roots load the catalog changed under adds nothing to the next one", async () => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  let catalog = "/one";
  const gate = createMediaAllowlist({
    getCatalogPath: () => catalog, catalogHasDb: () => true,
    loadCatalogRoots: async () => { const roots = [{ path: `${catalog}-photos` }]; await held; return roots; },
    realpath: (p) => p, isDirectory: () => true,
  });
  const first = gate.ensureMediaRootsLoaded();
  catalog = "/two";
  gate.resetMediaAllowlist();
  release();
  await first;
  assert.equal(gate.isAllowedMediaPath("/one-photos/a.jpg"), false, "the first catalog's root");
  assert.equal(await gate.isAllowedMediaPathLoaded("/two-photos/a.jpg"), true);
});

test("external catalogs authorize individual files, not siblings or recursive roots", async () => {
  const file = path.resolve("/photos/lr.jpg");
  const gate = createMediaAllowlist({
    getCatalogPath: () => path.resolve("/lib.afcatalog"),
    catalogHasDb: () => true,
    loadCatalogRoots: async () => [{ exact: true, path: file }],
    realpath: (p) => p,
    isDirectory: () => assert.fail("One stat per referenced file would stall a large library"),
  });
  assert.equal(await gate.isAllowedMediaPathLoaded(file), true);
  assert.equal(await gate.isAllowedMediaPathLoaded(path.resolve("/photos/neighbour.jpg")), false);
  gate.resetMediaAllowlist();
  assert.equal(gate.isAllowedMediaPath(file), false);
});

test("an original on its own is known by the library's spelling where only the case differs, not through a symlink", async () => {
  const library = path.resolve("/photos/moved/IMG_1.jpg");
  const onDisk = path.resolve("/photos/Moved/img_1.JPG");
  const swapped = path.resolve("/photos/b.jpg"); // a link to something else by now
  const gate = createMediaAllowlist({
    getCatalogPath: () => path.resolve("/lib.afcatalog"),
    catalogHasDb: () => true,
    loadCatalogRoots: async () => [library, swapped].map((file) => ({ exact: true, path: file })),
    realpath: (p) => ({ [library]: onDisk, [swapped]: path.resolve("/private/secret.jpg") }[p] ?? p),
    isDirectory: () => assert.fail("no file is looked at"),
  });
  assert.equal(await gate.isAllowedMediaPathLoaded(library), true);
  assert.equal(gate.isAllowedMediaPath(library), true);
  assert.equal(await gate.isAllowedMediaPathLoaded(path.resolve("/photos/moved/IMG_2.jpg")), false);
  assert.equal(await gate.isAllowedMediaPathLoaded(swapped), false);
});

test("the top of a drive opens nothing on it, neither imported whole nor with a photo of its own there; an original does", async () => {
  const drive = path.parse(path.resolve("/")).root;
  const [photo, top, other] = [path.join(drive, "DCIM", "a.jpg"), path.join(drive, "b.jpg"), path.join(drive, "Private", "c.jpg")];
  const gate = createMediaAllowlist({
    getCatalogPath: () => path.resolve("/lib.afcatalog"), catalogHasDb: () => true,
    loadCatalogRoots: async () => [{ path: drive }, { path: top }, { exact: true, path: photo }],
    realpath: (p) => p, isDirectory: (p) => p === drive,
  });
  assert.equal(await gate.isAllowedMediaPathLoaded(photo), true);
  assert.equal(await gate.isAllowedMediaPathLoaded(top), true);
  assert.equal(await gate.isAllowedMediaPathLoaded(other), false);
});
