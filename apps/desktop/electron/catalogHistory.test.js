const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { entries, remember, change, checkExisting } = require("./catalogHistory");

const lib = (name) => path.resolve(name + ".afcatalog");
const catalog = { scratchCatalogPath: lib("scratch"), samplePath: () => lib("sample"), hasDbAt: () => true };

test("upgrade the last path, keep older libraries beyond the menu and skip private examples", () => {
  let s = { lastCatalogPath: lib("old") };
  for (let i = 0; i < 10; i++) s = remember(s, catalog, lib(i));
  s = change(s, catalog, "pin", lib(0));
  s = remember(s, catalog, lib(0));
  s = remember(s, catalog, catalog.samplePath());
  s = remember(s, catalog, catalog.scratchCatalogPath);
  assert.equal(entries(s, catalog).length, 11);
  assert.equal(s.catalogHistory.at(-1).path, lib("old"));
  assert.equal(s.catalogHistory[0].pinned, true);
  s = remember(s, catalog, lib("moved"), lib(0));
  assert.equal(s.catalogHistory[0].pinned, true);
  assert.equal(s.catalogHistory.length, 11);
  assert.equal(change(s, catalog, "forget", lib("moved")).lastCatalogPath, null);
  assert.deepEqual(entries(change(s, catalog, "clear"), catalog), []);
});

test("a missing or invalid target is never created or treated as a new catalog", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-history-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const p = path.join(dir, "empty.afcatalog");
  assert.equal(await checkExisting(p), false);
  assert.equal(fs.existsSync(p), false);
  fs.mkdirSync(p);
  assert.equal(await checkExisting(p, false), true);
  assert.equal(await checkExisting(p, true), false);
  fs.writeFileSync(path.join(p, "catalog.sqlite3"), "not a database");
  assert.equal(await checkExisting(p, true), false);
});

test("reject unrelated SQLite files and remember when an empty catalog gains a database", async (t) => {
  const { DatabaseSync } = require("node:sqlite");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-history-db-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const target = path.join(dir, "Trip.afcatalog");
  fs.mkdirSync(target);
  const db = new DatabaseSync(path.join(target, "catalog.sqlite3"));
  try {
    db.exec("CREATE TABLE unrelated(id INTEGER)");
    assert.equal(await checkExisting(target, true), false);
    db.exec("CREATE TABLE catalog_info(catalog_id INTEGER, schema_version INTEGER); INSERT INTO catalog_info VALUES(1,17)");
    assert.equal(await checkExisting(target, true), true);
  } finally { db.close(); }
  const before = { catalogHistory: [{ path: target, hadDb: false }] };
  assert.equal(remember(before, catalog, lib("next"), null, target).catalogHistory[1].hadDb, true);
});

test("an empty library stays openable after changing settings, never after losing its database", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-history-settings-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const target = path.join(dir, "Trip.afcatalog");
  fs.mkdirSync(path.join(target, "derived"), { recursive: true });
  fs.writeFileSync(path.join(target, "settings.json"), "{}");
  assert.equal(await checkExisting(target, false), true);
  assert.equal(await checkExisting(target, true), false);
  fs.writeFileSync(path.join(target, "derived", "kept.jpg"), "content");
  assert.equal(await checkExisting(target, false), false);
});
