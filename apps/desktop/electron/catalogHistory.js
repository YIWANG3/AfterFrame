// History is local to this installation. Never stat every historic path on a
// menu rebuild: an unmounted share can block for minutes.
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { catalogDialogOptions } = require("./catalogDialog");
const originals = require("./media/originalFiles");
const { createCovers } = require("./libraryCovers");

function entries(settings, catalog) {
  const rows = Array.isArray(settings.catalogHistory) ? settings.catalogHistory : [{ path: settings.lastCatalogPath }];
  return rows.filter((row) => typeof row?.path === "string" && path.isAbsolute(row.path)
    && row.path.endsWith(".afcatalog") && row.path !== catalog.scratchCatalogPath && row.path !== catalog.samplePath());
}

function remember(settings, catalog, target, replaced = null, formerDatabase = null) {
  const rows = entries(settings, catalog).map((r) => r.path === formerDatabase ? { ...r, hadDb: true } : r);
  const old = rows.find((row) => row.path === (replaced || target));
  const keep = rows.filter((row) => row.path !== target && row.path !== replaced);
  const entry = { path: target, opened: Date.now(), pinned: !!old?.pinned, hadDb: catalog.hasDbAt(target), ...(Number.isInteger(old?.count) ? { count: old.count } : {}) };
  const excluded = target === catalog.scratchCatalogPath || target === catalog.samplePath();
  return { ...settings, lastCatalogPath: target, catalogHistory: excluded ? rows : [entry, ...keep] };
}

function change(settings, catalog, action, target) {
  const rows = entries(settings, catalog);
  if (action === "pin") {
    return { ...settings, catalogHistory: rows.map((r) => r.path === target ? { ...r, pinned: !r.pinned } : r) };
  }
  if (action !== "clear" && action !== "forget") throw new Error("Invalid history action");
  const forget = (p) => action === "clear" || p === target;
  return { ...settings, catalogHistory: rows.filter((r) => !forget(r.path)),
    lastCatalogPath: forget(settings.lastCatalogPath) ? null : settings.lastCatalogPath };
}

// How many photos an open library has, as its window says: shown of it in the
// switcher once another one is open.
function describe(settings, catalog, target, count) {
  if (!Number.isInteger(count) || count < 0) return settings;
  return { ...settings, catalogHistory: entries(settings, catalog).map((row) => (row.path === target ? { ...row, count } : row)) };
}

// One look at a library at a time: a share that has gone away can hold a stat
// for minutes, and the switcher is opened again meanwhile. Not known in time
// is not missing: opening it says so.
const LOOK_MS = 1200;
const looks = new Map();
function isGone(target) {
  if (!looks.has(target)) {
    looks.set(target, originals.exists(target).then((there) => !there).finally(() => looks.delete(target)));
  }
  let timer;
  return Promise.race([looks.get(target), new Promise((resolve) => { timer = setTimeout(resolve, LOOK_MS, false); })])
    .finally(() => clearTimeout(timer));
}

const overview = (rows, covers) => Promise.all(rows.map(async (row) => {
  const [pictures, missing] = await Promise.all([covers.read(row.path), isGone(row.path)]);
  return { path: row.path, opened: row.opened || 0, pinned: !!row.pinned, count: row.count ?? null, covers: pictures, missing };
}));

// This is an OPEN, never a create. Allow the intentionally empty directory
// left by New Catalog. A populated catalog must still have its database.
async function checkExisting(target, hadDb) {
  if (!target.endsWith(".afcatalog")) return false;
  try {
    const names = await fs.promises.readdir(target);
    if (!names.includes("catalog.sqlite3")) {
      if (hadDb) return false;
      for (const name of names) {
        if (name === ".DS_Store" || name === "desktop.ini") continue;
        const child = path.join(target, name);
        const stat = await fs.promises.lstat(child);
        if (name === "settings.json" && stat.isFile()) continue;
        if (!["previews", "previews-hd", "derived"].includes(name) || !stat.isDirectory()) return false;
        if ((await fs.promises.readdir(child)).length) return false;
      }
      return true;
    }
    const database = path.join(target, "catalog.sqlite3");
    if (!(await fs.promises.lstat(database)).isFile()) return false;
    // An unrelated SQLite database renamed catalog.sqlite3 must not be
    // initialized as an AfterFrame catalog by the sidecar.
    const { DatabaseSync } = require("node:sqlite");
    let db;
    try {
      db = new DatabaseSync(database, { readOnly: true });
      db.exec("PRAGMA trusted_schema=OFF");
      return !!db.prepare("SELECT schema_version FROM catalog_info WHERE catalog_id=1").get();
    } catch (error) {
      return !isNoCatalog(error) && !isUnrelated(DatabaseSync, database);
    } finally { db?.close(); }
  } catch { return false; }
}

// Whether SQLite is sure: 26, not a database; 1, one without the catalog's
// record (no such table, no such column). Whatever else it answers says
// nothing about what the file is: locked, or not readable without writing. On
// a network volume SQLite keeps a rollback journal, and what an interrupted
// write left of it can only be undone by a connection that writes (776, for
// good, to one that reads). The sidecar's is such a connection, so it decides.
const isNoCatalog = (error) => error?.errcode === 26 || error?.errcode === 1;

// Tables every catalog has had since the first. More than one: in a file cut
// off in the middle of a write any one of them can be missing.
const CATALOG_TABLES = new Set(["catalog_info", "catalog_roots", "assets"]);

// Whether a file SQLite wouldn't read is another program's database. The
// sidecar would undo its journal, switch it to WAL and put a catalog's folders
// beside it, so it is read here as it lies on the disk, without its journal or
// its locks, and nothing is written. Only tables that are none of a catalog's
// say so; none at all, or an error here too, says nothing.
function isUnrelated(DatabaseSync, database) {
  const url = pathToFileURL(database);
  url.search = "immutable=1";
  let db;
  try {
    db = new DatabaseSync(url, { readOnly: true });
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name);
    return names.length > 0 && !names.some((name) => CATALOG_TABLES.has(name));
  } catch { return false; } finally { db?.close(); }
}

function register({ ipcMain, readAppSettings, updateAppSettings, catalog, appShell, dialogs, sharp, getUserDataPath, t }, accept, switchTo) {
  const covers = createCovers({ dir: path.join(getUserDataPath(), "library-covers"), sharp });
  ipcMain.handle("workspace:catalog-history", async (event, { action, path: target, about, chosen }) => {
    const list = () => entries(readAppSettings(), catalog);
    if (action === "list") return list();
    if (action === "overview") return overview(list(), covers);
    if (action === "describe") {
      if (!list().some((row) => row.path === target)) return null;
      await updateAppSettings((s) => describe(s, catalog, target, about?.count));
      await covers.keep(target, about?.covers);
      return null;
    }
    // All that is asked of the user before one is opened, while this one still is: the editor is
    // left after it. What "open" is given as `chosen`, or null where it was called off.
    if (action === "choose") {
      const generation = catalog.generation();
      let folder = target;
      if (about?.isLost) {
        const selection = await dialogs.showOpenDialogFor(event, catalogDialogOptions({ action: "open", defaultDir: require("node:os").homedir(), t: t() }));
        if (selection.canceled || !selection.filePaths[0]) return null;
        folder = selection.filePaths[0];
      }
      return (await accept(event, folder, "open")) ? { folder, generation } : null;
    }
    // The one of the list at `path`, in the folder that was chosen, unless another was opened since.
    if (action === "open") {
      const row = list().find((item) => item.path === target);
      if (!row) return { missing: true };
      if (chosen.generation !== catalog.generation()) return null;
      try { return { path: chosen.folder, ...await switchTo(chosen.folder, row) }; }
      catch { return { missing: true }; }
    }
    const before = list().map((row) => row.path);
    await updateAppSettings((s) => change(s, catalog, action, target));
    const left = new Set(list().map((row) => row.path));
    void covers.forget(before.filter((file) => !left.has(file)));
    appShell.installMenu();
    return list();
  });
}

module.exports = { entries, change, remember, describe, overview, checkExisting, register };
