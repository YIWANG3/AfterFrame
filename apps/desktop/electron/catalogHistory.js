// History is local to this installation. Never stat every historic path on a
// menu rebuild: an unmounted share can block for minutes.
const fs = require("node:fs");
const path = require("node:path");
const { catalogDialogOptions } = require("./catalogDialog");

function entries(settings, catalog) {
  const rows = Array.isArray(settings.catalogHistory) ? settings.catalogHistory : [{ path: settings.lastCatalogPath }];
  return rows.filter((row) => typeof row?.path === "string" && path.isAbsolute(row.path)
    && row.path.endsWith(".afcatalog") && row.path !== catalog.scratchCatalogPath && row.path !== catalog.samplePath());
}

function remember(settings, catalog, target, replaced = null, formerDatabase = null) {
  const rows = entries(settings, catalog).map((r) => r.path === formerDatabase ? { ...r, hadDb: true } : r);
  const old = rows.find((row) => row.path === (replaced || target));
  const keep = rows.filter((row) => row.path !== target && row.path !== replaced);
  const entry = { path: target, opened: Date.now(), pinned: !!old?.pinned, hadDb: catalog.hasDbAt(target) };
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
    const db = new DatabaseSync(database, { readOnly: true });
    try {
      db.exec("PRAGMA trusted_schema=OFF");
      return !!db.prepare("SELECT schema_version FROM catalog_info WHERE catalog_id=1").get();
    } finally { db.close(); }
  } catch { return false; }
}

function register({ ipcMain, readAppSettings, updateAppSettings, catalog, appShell, dialogs, t }, accept, switchTo) {
  ipcMain.handle("workspace:catalog-history", async (event, { action, path: target }) => {
    const list = () => entries(readAppSettings(), catalog);
    if (action === "list") return list();
    if (action === "open" || action === "locate") {
      const row = list().find((item) => item.path === target);
      if (!row) return { missing: true };
      const current = catalog.generation();
      let chosen = target;
      if (action === "locate") {
        const selection = await dialogs.showOpenDialogFor(event, catalogDialogOptions({ action: "open", defaultDir: require("node:os").homedir(), t: t() }));
        if (selection.canceled || !selection.filePaths[0]) return null;
        chosen = selection.filePaths[0];
      }
      if (!(await accept(event, chosen, "open")) || current !== catalog.generation()) return null;
      try { return { path: chosen, ...await switchTo(chosen, row) }; }
      catch { return { missing: true }; }
    }
    await updateAppSettings((s) => change(s, catalog, action, target));
    appShell.installMenu();
    return list();
  });
}

module.exports = { entries, change, remember, checkExisting, register };
