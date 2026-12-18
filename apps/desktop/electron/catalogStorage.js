// A snapshot of logical file sizes, only when requested from Settings.
// Only the active catalog entry point may be a symlink. Never resolve
// original paths from the database or follow links inside the catalog.
const fs = require("node:fs/promises");
const path = require("node:path");

function category(name) {
  if (name === "previews") return "thumbnails";
  if (name === "previews-hd") return "hd";
  if (/^(?:.+\.sqlite3|catalog\.db)(?:-(?:wal|shm|journal))?$/i.test(name)) return "database";
  return "other";
}

async function measureStorage(catalogPath, userData, caches, stillCurrent = () => true) {
  const catalog = { database: 0, thumbnails: 0, hd: 0, other: 0 };
  const shared = { cache: 0, models: 0 };
  let partial = false;
  // Limit filesystem concurrency even for a folder of 100,000 previews.
  // Queue directories separately so a deep tree never holds parent handles.
  const pending = [{ file: catalogPath, sizes: catalog, required: true }];
  for (const file of [caches.depth, caches.videoProxies, caches.videoFrames, caches.renders,
    path.join(userData, "raw-edit-cache"), path.join(userData, "handwriting-cache")]) {
    if (file) pending.push({ file, sizes: shared, key: "cache" });
  }
  for (const dir of ["models", "people-models", "pet-models", "people-compiled-models", "depth-models"]) {
    pending.push({ file: path.join(userData, dir), sizes: shared, key: "models" });
  }

  async function count(file, sizes, key) {
    try {
      const stat = await fs.lstat(file);
      if (stat.isFile()) sizes[key] += stat.size;
    } catch (error) {
      if (error.code !== "ENOENT") partial = true;
    }
  }

  while (pending.length) {
    if (!stillCurrent()) return null;
    const { file, sizes, key, required } = pending.pop();
    try {
      const stat = required ? await fs.stat(file) : await fs.lstat(file);
      if (!stat.isDirectory()) {
        if (required) return null;
        partial = true;
        continue;
      }
      const dir = await fs.opendir(file, { bufferSize: 64 });
      let batch = [];
      for await (const entry of dir) {
        const child = path.join(file, entry.name);
        const group = key || category(entry.name);
        if (entry.isDirectory()) pending.push({ file: child, sizes, key: group });
        if (entry.isFile()) batch.push(count(child, sizes, group));
        if (batch.length === 16) {
          await Promise.all(batch);
          if (!stillCurrent()) return null;
          batch = [];
        }
      }
      await Promise.all(batch);
    } catch (error) {
      if (required) return null;
      if (error.code !== "ENOENT") partial = true;
    }
  }
  return stillCurrent() ? { catalogPath, catalog, shared, partial } : null;
}

// A second click after reopening Settings joins an in-flight scan.
function createStorageReader(getCatalogPath, getUserDataPath, cacheDirs) {
  let active;
  return () => {
    const catalogPath = getCatalogPath();
    if (!catalogPath) return null;
    if (active?.catalogPath === catalogPath) return active.result;
    const userData = getUserDataPath();
    const scan = { catalogPath };
    active = scan;
    scan.result = measureStorage(catalogPath, userData, cacheDirs(userData),
      () => active === scan && getCatalogPath() === catalogPath)
      .finally(() => { if (active === scan) active = null; });
    return scan.result;
  };
}

module.exports = { createStorageReader };
