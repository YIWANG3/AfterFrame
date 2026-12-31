// The media:// allowlist. The media: protocol (and the localhost video
// server) must only serve files the app legitimately knows about: the catalog
// (previews/derived), registered raw/export roots, app data (sticker library),
// the HEIC transcode cache, and directories the app itself just wrote into
// (editor saves). Anything else is a renderer-compromise escalation to full
// disk read. Extracted from main.js (review 2026-09-16 §2); the path rules
// are unit-tested, the protocol wiring lives in ./protocol.js.
//   getCatalogPath / catalogHasDb   the open catalog (its whole tree is allowed)
//   loadCatalogRoots                async () => [{ path, exact }] — registered roots,
//                                   and (`exact`) the library's originals that are
//                                   in none of them, each a file and no more;
//                                   loaded lazily once per catalog
//   realpath, isDirectory           injected so tests can model symlinks
//                                   without a disk
//
// What a server asks (isAllowedMediaPathLoaded) never touches a disk
// synchronously: the paths are originals, often on a network share, and a
// synchronous realpath there stops the main process while the link is busy
// (./originalFiles.js). Only the app's own directories are resolved in step.

const path = require("node:path");
const fs = require("node:fs");
const originals = require("./originalFiles");

// The root of a drive (D:\, imported whole) ends in the separator already.
const isInside = (file, dir) => file === dir || file.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);

function createMediaAllowlist({ getCatalogPath, catalogHasDb, loadCatalogRoots, realpath, isDirectory }) {
  const realpathSync = realpath || fs.realpathSync.native;
  const realpathLater = realpath ? async (p) => realpath(p) : originals.realpath;
  const isDirectoryLater = isDirectory ? async (p) => isDirectory(p) : async (p) => (await originals.stat(p)).isDirectory();
  const allowedMediaDirs = new Set();
  const exactFiles = new Set();
  const baselineMediaDirs = []; // catalog-independent entries, survive resets
  const pendingDirs = new Set(); // in-flight addAllowedMediaDir resolutions
  let mediaRootsLoaded = null; // promise — lazily refreshed per catalog
  let generation = 0; // bumped by a reset: a roots load from before it adds nothing
  let catalogCanonical = null; // { path, canonical } of the open catalog

  // Symlink-safe canonical form. On macOS /var → /private/var, /tmp → /private/tmp:
  // the sidecar emits realpath'd absolute paths while config strings keep the
  // symlinked form — naive prefix comparison 403's entire catalogs under /tmp.
  function canonicalize(p) {
    const resolved = path.resolve(String(p));
    try {
      return realpathSync(resolved);
    } catch {
      return resolved; // not on disk (yet) — compare as-is
    }
  }
  async function canonicalizeLater(p) {
    const resolved = path.resolve(String(p));
    try {
      return await realpathLater(resolved);
    } catch {
      return resolved;
    }
  }

  // Adds a catalog/user directory without touching a network share in step:
  // the resolved spelling is allowed immediately, and its realpath resolves on
  // libuv's threads (awaited by isAllowedMediaPathLoaded if still pending).
  function addAllowedMediaDir(dir) {
    if (!dir) return;
    allowedMediaDirs.add(path.resolve(String(dir)));
    const loading = generation;
    const job = canonicalizeLater(dir)
      .then((canonical) => { if (loading === generation) allowedMediaDirs.add(canonical); })
      .finally(() => { pendingDirs.delete(job); });
    pendingDirs.add(job);
    return job;
  }

  // App-owned baseline directories (userData, caches): strictly local disk,
  // resolved in step so synchronous allowlist checks see them right away.
  function addBaselineMediaDir(dir) {
    if (!dir) return;
    baselineMediaDirs.push(path.resolve(String(dir)));
    allowedMediaDirs.add(canonicalize(dir));
  }

  function resetMediaAllowlist() {
    allowedMediaDirs.clear();
    exactFiles.clear();
    pendingDirs.clear();
    mediaRootsLoaded = null;
    generation += 1;
    for (const dir of baselineMediaDirs) allowedMediaDirs.add(canonicalize(dir));
  }

  function ensureMediaRootsLoaded() {
    if (!mediaRootsLoaded) {
      const loading = generation;
      mediaRootsLoaded = (async () => {
        if (!getCatalogPath() || !catalogHasDb()) return;
        try {
          const roots = await loadCatalogRoots();
          if (loading !== generation) return;
          // An original in no root (another catalog's, one linked again elsewhere) is
          // allowed alone, by the path the library has for it: thousands of them can be
          // on a network share, and none is looked at here.
          for (const root of roots) if (root?.exact && root.path) exactFiles.add(path.resolve(root.path));
          // Roots are on any disk, network shares among them: resolved
          // together, none in step (see the top).
          const dirs = await Promise.all(roots.filter((root) => root?.path && !root.exact).map(async (root) => {
            const found = [await canonicalizeLater(root.path)];
            // Roots are often registered per-file (the user imports individual
            // images from anywhere), which would only allow that exact file and
            // block sibling derivatives written next to it — AI repaint outputs,
            // editor saves, crops. Allow the containing directory too so anything
            // in a folder the user imported from can be served.
            try {
              if (!(await isDirectoryLater(root.path))) found.push(await canonicalizeLater(path.dirname(root.path)));
            } catch { /* path vanished from disk — skip */ }
            return found;
          }));
          if (loading !== generation) return;
          for (const dir of dirs.flat()) allowedMediaDirs.add(dir);
        } catch (err) {
          console.warn("[media] failed to load catalog roots for allowlist:", err.message);
          mediaRootsLoaded = null; // retry on next request
        }
      })();
    }
    return mediaRootsLoaded;
  }

  // The library's path of an original has its symlinks resolved but, on a Mac, the case of
  // whatever it was linked with, where realpath gives the disk's.
  const sameButForCase = (a, b) => a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();

  function isAllowedCanonical(resolved, catalog, requestedPath) {
    if (exactFiles.has(resolved)) return true;
    const asked = path.resolve(String(requestedPath));
    if (exactFiles.has(asked) && sameButForCase(asked, resolved)) return true;
    if (catalog && isInside(resolved, catalog)) return true;
    for (const dir of allowedMediaDirs) {
      if (isInside(resolved, dir)) return true;
    }
    return false;
  }

  // Resolves in step: for tests, and paths known to be the app's own.
  function isAllowedMediaPath(requestedPath) {
    const catalogPath = getCatalogPath();
    return isAllowedCanonical(canonicalize(requestedPath), catalogPath ? canonicalize(catalogPath) : null, requestedPath);
  }

  // The open catalog, resolved once per catalog (it may be on an external disk).
  async function catalogResolved() {
    const catalogPath = getCatalogPath();
    if (!catalogPath) return null;
    if (catalogCanonical?.path !== catalogPath) catalogCanonical = { path: catalogPath, canonical: await canonicalizeLater(catalogPath) };
    return catalogCanonical.canonical;
  }

  // The check every server does: allowed, or allowed once pending dirs and the
  // catalog's roots are loaded (roots load lazily — the first original-file
  // view after startup).
  async function isAllowedMediaPathLoaded(requestedPath) {
    const resolved = await canonicalizeLater(requestedPath);
    const catalog = await catalogResolved();
    const allowed = () => isAllowedCanonical(resolved, catalog, requestedPath);
    if (allowed()) return true;
    if (pendingDirs.size) {
      await Promise.all([...pendingDirs]);
      if (allowed()) return true;
    }
    await ensureMediaRootsLoaded();
    return allowed();
  }

  return {
    addAllowedMediaDir,
    addBaselineMediaDir,
    resetMediaAllowlist,
    ensureMediaRootsLoaded,
    isAllowedMediaPath,
    isAllowedMediaPathLoaded,
  };
}

module.exports = { createMediaAllowlist };
