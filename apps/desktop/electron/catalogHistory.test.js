const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { entries, remember, change, describe, overview, checkExisting, register } = require("./catalogHistory");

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
    db.exec("CREATE TABLE catalog_info(catalog_id INTEGER, schema_version INTEGER)");
    assert.equal(await checkExisting(target, true), false, "no record in it");
    db.exec("INSERT INTO catalog_info VALUES(1,17)");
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

// A database as SQLite keeps it on a network volume, without a WAL, and what a
// writer killed in the middle of a write leaves of it in `stopped`. The write
// goes past the page cache, so the file has part of it and the journal what it
// replaced. `whileWriting` runs with the write still open.
async function interrupted(target, stopped, schema, whileWriting) {
  const { DatabaseSync } = require("node:sqlite");
  for (const folder of [target, stopped]) fs.mkdirSync(folder);
  const db = new DatabaseSync(path.join(target, "catalog.sqlite3"));
  try {
    db.exec(`PRAGMA journal_mode=DELETE; ${schema}; CREATE TABLE written(data BLOB)`);
    db.exec(`PRAGMA cache_size=1; BEGIN;
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 50) INSERT INTO written SELECT zeroblob(4000) FROM n`);
    for (const name of ["catalog.sqlite3", "catalog.sqlite3-journal"]) fs.copyFileSync(path.join(target, name), path.join(stopped, name));
    await whileWriting();
    db.exec("ROLLBACK");
  } finally { db.close(); }
  const reader = new DatabaseSync(path.join(stopped, "catalog.sqlite3"), { readOnly: true });
  try { assert.throws(() => reader.prepare("SELECT * FROM written"), { errcode: 776 }); } finally { reader.close(); }
}

test("a library is still one after an interrupted write, and while something writes to it", async (t) => {
  const { DatabaseSync } = require("node:sqlite");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-history-journal-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const [target, stopped] = ["Trip", "Stopped"].map((name) => path.join(dir, `${name}.afcatalog`));
  await interrupted(target, stopped, "CREATE TABLE catalog_info(catalog_id INTEGER, schema_version INTEGER); INSERT INTO catalog_info VALUES(1,16)",
    async () => assert.equal(await checkExisting(target, true), true, "locked by the import that writes"));
  assert.equal(await checkExisting(stopped, true), true);
  // As the sidecar's connection, which writes, finds it.
  const writer = new DatabaseSync(path.join(stopped, "catalog.sqlite3"));
  try { assert.equal(writer.prepare("SELECT count(*) AS n FROM written").get().n, 0); } finally { writer.close(); }
});

test("another program's database is refused in the same states, and left as it is", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-history-unrelated-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // A name a URL would take apart: the file is opened by one.
  const [target, stopped] = ["Recipes", "Stopped 100%41 #1 图库"].map((name) => path.join(dir, `${name}.afcatalog`));
  const files = () => fs.readdirSync(stopped).map((name) => [name, fs.readFileSync(path.join(stopped, name), "base64")]);
  await interrupted(target, stopped, "CREATE TABLE recipes(name TEXT)",
    async () => assert.equal(await checkExisting(target, true), false, "locked by the program that writes"));
  const before = files();
  assert.equal(await checkExisting(stopped, true), false);
  assert.deepEqual(files(), before);
});

test("what is certainly no library stays refused: no file, or a folder that can't be read", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-history-certain-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const target = path.join(dir, "Trip.afcatalog");
  fs.mkdirSync(path.join(target, "catalog.sqlite3"), { recursive: true });
  assert.equal(await checkExisting(target, true), false);
  if (process.platform === "win32") return; // no mode that hides a folder from its owner
  fs.chmodSync(target, 0o000);
  try { assert.equal(await checkExisting(target, true), false); } finally { fs.chmodSync(target, 0o755); }
});

test("a library keeps its count and covers for when it isn't open, and says when it is gone", async (t) => {
  const sharp = require("sharp");
  const { createCovers } = require("./libraryCovers");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-overview-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const [here, gone] = ["here", "gone"].map((name) => path.join(dir, `${name}.afcatalog`));
  const picture = (folder) => {
    fs.mkdirSync(folder, { recursive: true });
    const file = path.join(folder, "a.jpg");
    return sharp({ create: { width: 300, height: 200, channels: 3, background: "#456" } }).jpeg().toFile(file).then(() => file);
  };
  const kept = () => createCovers({ dir: path.join(dir, "covers"), sharp });
  const covers = kept();
  let s = remember(remember({}, catalog, gone), catalog, here);
  s = describe(s, catalog, gone, 12);
  // A thumbnail of its own, and a file from elsewhere, which is not copied.
  assert.equal((await covers.keep(gone, [await picture(path.join(gone, "previews")), await picture(path.join(dir, "elsewhere"))])).length, 1);
  // Opened again: what was noted stays. Then its folder goes, and so does the app.
  s = remember(remember(s, catalog, gone), catalog, here);
  fs.rmSync(gone, { recursive: true });
  fs.mkdirSync(here);
  const rows = await overview(entries(s, catalog), kept());
  assert.deepEqual(rows.map((row) => [row.path, row.count, row.covers.length, row.missing]), [[here, null, 0, false], [gone, 12, 1, true]]);
  assert.match(rows[1].covers[0], /^data:image\/jpeg;base64,/);
  assert.equal(describe(s, catalog, here, "many"), s);
  await covers.forget([gone]);
  assert.equal((await kept().read(gone)).length, 0);
});

test("all that is asked before a library is opened comes first, and then nothing is", async () => {
  let handler;
  const calls = [];
  let picked = { canceled: false, filePaths: [lib("found")] };
  let isAccepted = true;
  let generation = 1;
  const settings = { catalogHistory: [{ path: lib("old") }] };
  register({
    ipcMain: { handle: (_channel, run) => { handler = run; } }, readAppSettings: () => settings, updateAppSettings: async () => {},
    catalog: { ...catalog, generation: () => generation }, appShell: { installMenu() {} }, dialogs: { showOpenDialogFor: async () => { calls.push("dialog"); return picked; } }, sharp: null,
    getUserDataPath: () => os.tmpdir(), t: () => (key) => key,
  }, async (_event, folder) => { calls.push(["accept", folder]); return isAccepted; }, async (folder, row) => { calls.push(["switch", folder, row.path]); return { importJobId: "j" }; });
  const ask = (options) => handler({}, { path: lib("old"), ...options });

  const here = (folder) => ({ folder, generation });
  assert.deepEqual(await ask({ action: "choose", about: { isLost: false } }), here(lib("old")));
  assert.deepEqual(await ask({ action: "choose", about: { isLost: true } }), here(lib("found")));
  assert.deepEqual(calls.splice(0), [["accept", lib("old")], "dialog", ["accept", lib("found")]]);
  assert.deepEqual(await ask({ action: "open", chosen: here(lib("found")) }), { path: lib("found"), importJobId: "j" });
  assert.deepEqual(calls.splice(0), [["switch", lib("found"), lib("old")]]);

  isAccepted = false; // the warning about a network drive
  assert.equal(await ask({ action: "choose" }), null);
  picked = { canceled: true };
  assert.equal(await ask({ action: "choose", about: { isLost: true } }), null);
  assert.deepEqual(await handler({}, { action: "open", path: lib("forgotten"), chosen: here(lib("forgotten")) }), { missing: true });
  const before = here(lib("found"));
  generation += 1; // another one was opened while the editor was asked about
  assert.equal(await ask({ action: "open", chosen: before }), null);
  assert.ok(!calls.some(([what]) => what === "switch"));
});
