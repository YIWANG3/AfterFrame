// The LUT library (docs/lut-plan.md §1), without Electron: plain folders of
// .cube files, scanned, so what the user does in Finder counts.
//
//  • The library folder (userData/afterframe/luts): imports are copied in,
//    subfolders are groups. Deduplicated by content on import.
//  • Folders the user adds: read where they are, never copied (a LUT pack on
//    an external drive costs nothing). Unavailable while the drive is away.
//  • The app's own (../builtIn/list.mjs), which come last. Not files the user
//    has: never changed, deleted or shown in Finder, and part of the app's
//    archive, where a file can only be read whole.
//
// A LUT's id is a hash of its absolute path: stable while it stays put, and
// what the editor refers to. The user's "Log" mark goes by name and size, so
// it follows a file moved elsewhere. The index file caches each file's header
// (by size + mtime) so a rescan reads only what changed — cheap enough to
// rescan whenever the window comes back to the front, which is how files the
// user drops into (or takes out of) these folders in Finder show up.
//
// A file replaced in place keeps its id; what tells the two apart is the LUT's
// revision (revisionOf), which list() and read() both give.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { promisify } = require("node:util");
const { brotliDecompress } = require("node:zlib");
const { readJsonInUse, writeJsonAtomic } = require("../../../electron/settingsStore");
const { readCubeHeader } = require("../../../shared/cubeLut.mjs");
const { guessLogInput } = require("../../../shared/lutLogGuess.mjs");
const { BUILT_IN_LUTS, BUILT_IN_SIZE } = require("../builtIn/list.mjs");

const INDEX_VERSION = 1;
const HEADER_BYTES = 64 * 1024; // headers are a few lines; data starts early
const MAX_FILE_BYTES = 64 * 1024 * 1024; // a 65³ .cube is ~7 MB
const MAX_FILES_PER_ROOT = 5000; // someone adding their home folder
const MAX_DEPTH = 8;
const FOLDERS_MAX = 20;
const RECENT_MAX = 12;
const IO_CONCURRENCY = 16;
const BUILT_IN_DIR = path.join(__dirname, "..", "builtIn");
const BUILT_IN = "builtin"; // their source, and their revision: they have no other
const builtInFile = (slug) => path.join(BUILT_IN_DIR, `${slug}.cube.br`);
const BUILT_IN_PLACES = new Map(BUILT_IN_LUTS.map(({ id, slug }) => [id, { path: builtInFile(slug), source: BUILT_IN, key: id }]));

const unpack = promisify(brotliDecompress);
const isCube = (name) => /\.cube$/i.test(name) && !name.startsWith(".");
// What the user's "Log" mark is remembered by: the file's name and size, so
// it survives the file being moved to another folder (its id, the path,
// doesn't). Renaming it is a new LUT as far as the mark goes.
const markKey = (name, size) => `${name.toLowerCase()}|${size}`;
const lutId = (absPath) => crypto.createHash("sha1").update(path.resolve(absPath)).digest("hex").slice(0, 16);
const sha1 = (buffer) => crypto.createHash("sha1").update(buffer).digest("hex");
// Which version of its file a LUT is: another one whenever the file was written or another
// put in its place, whatever its size and dates say. The size and the modification time
// alone don't tell: a pack's files are often as long as each other, and a copy or an
// unzipped file keeps the date it had. The change time does, as every write sets it and
// nothing sets it back, and the inode is another file's. Not a hash of the content, which
// every scan would have to read whole (a large library is a gigabyte). It may change with
// the content the same (the file touched, or copied over itself): that costs one more grade.
const revisionOf = (stat) => [stat.size, stat.mtimeMs, stat.ctimeMs, stat.ino].join("-");
const READ_TRIES = 3; // a file being written as it is read
const naturalCompare = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// Every .cube under `root`, as paths relative to it. Hidden entries skipped,
// symlinks not followed, bounded in depth and count.
async function walkCubes(root) {
  const found = [];
  async function walk(dir, depth) {
    if (depth > MAX_DEPTH || found.length >= MAX_FILES_PER_ROOT) return;
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => naturalCompare(a.name, b.name));
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full, depth + 1);
      else if (entry.isFile() && isCube(entry.name) && found.length < MAX_FILES_PER_ROOT) found.push(path.relative(root, full));
    }
  }
  await walk(root, 0);
  return found;
}

async function readPrefix(file, bytes) {
  const handle = await fs.promises.open(file, "r");
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await handle.close();
  }
}

// A LUT's heading in the panel: the pack (the first folder under the root)
// and the folder it sits in ("LUTIFY / ALEXA"). A vendor's deep tree in
// between says nothing, and the pack is what tells two copies apart.
// Files right in an added folder are headed by that folder's name.
function groupTitle(source, rootLabel, dirs) {
  if (!dirs.length) return source === "library" ? "" : rootLabel;
  const pack = dirs[0];
  const parent = dirs[dirs.length - 1];
  return pack === parent ? pack : `${pack} / ${parent}`;
}

// What the library needs to show without reading the table: size, title,
// a reason it can't be used, and the Log guess's inputs.
async function describe(file, stat) {
  if (stat.size > MAX_FILE_BYTES) return { lutSize: 0, title: "", error: "too_large", comments: [] };
  try {
    const header = readCubeHeader(await readPrefix(file, HEADER_BYTES));
    return { lutSize: header.size, title: header.title, error: header.error || null, comments: header.comments };
  } catch {
    return { lutSize: 0, title: "", error: "unreadable", comments: [] };
  }
}

function createLutLibrary({ libraryDir, indexPath, readFolders, changeFolders, logger = console, platform = process.platform }) {
  let index = { files: {}, logMarks: {}, favorites: {}, recent: [] };
  let indexRead = false; // while the file can't be read, `index` is without the user's marks, and isn't written over it
  let reading = null;
  let byId = new Map(); // id → { path, source, key } from the last scan; key: what its mark, favourite and last use go by

  // Once it is read, `index` has it. One that isn't there or is no JSON starts empty; one that
  // is there and can't be read is asked for again the next time. Who asks meanwhile waits for the
  // same read, and so changes are made in the order they were asked for.
  const loadIndex = async () => {
    if (!indexRead) await (reading ??= readIndex().finally(() => { reading = null; }));
  };

  async function readIndex() {
    let raw;
    try {
      raw = await readJsonInUse(indexPath);
    } catch (error) {
      logger.warn?.("[luts] could not read the index:", error?.message || error);
      return;
    }
    const saved = raw?.version === INDEX_VERSION ? raw : {};
    index = {
      files: { ...saved.files, ...index.files },
      logMarks: saved.logMarks || {},
      favorites: saved.favorites || {},
      recent: Array.isArray(saved.recent) ? saved.recent : [],
    };
    indexRead = true;
  }

  async function saveIndex() {
    if (!indexRead) return;
    try {
      await writeJsonAtomic(indexPath, {
        version: INDEX_VERSION, files: index.files, logMarks: index.logMarks, favorites: index.favorites, recent: index.recent,
      });
    } catch (error) {
      logger.warn?.("[luts] could not write the index:", error?.message || error);
    }
  }

  const foldersIn = (list) => (Array.isArray(list) ? list.filter((p) => typeof p === "string" && p).slice(0, FOLDERS_MAX) : []);
  const folders = () => foldersIn(readFolders?.());

  // `change` gets the list as it is when this is saved: another change can be on its way till then.
  // `ok`, or why the list is still as it was. The settings store has logged it by then.
  async function saveFolders(change) {
    try {
      await changeFolders((list) => change(foldersIn(list)));
    } catch {
      return { error: "not_saved" };
    }
    return { ok: true };
  }

  async function scanRoot(root, source, label, seen) {
    let available;
    try {
      available = (await fs.promises.stat(root)).isDirectory();
    } catch {
      available = false;
    }
    if (!available) return { available, entries: [], bytes: 0 };
    const rels = await walkCubes(root);
    let bytes = 0;
    const entries = await mapLimit(rels, IO_CONCURRENCY, async (rel) => {
      const file = path.join(root, rel);
      let stat;
      try {
        stat = await fs.promises.stat(file);
      } catch {
        return null;
      }
      bytes += stat.size;
      seen.add(file);
      const cached = index.files[file];
      let info = cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs ? cached : null;
      if (!info) {
        info = { size: stat.size, mtimeMs: stat.mtimeMs, ...(await describe(file, stat)) };
        index.files[file] = info;
      }
      const dirs = path.dirname(rel) === "." ? [] : path.dirname(rel).split(path.sep);
      const name = path.basename(rel).replace(/\.cube$/i, "");
      const id = lutId(file);
      const key = markKey(name, stat.size);
      const mark = index.logMarks[key];
      const guess = guessLogInput({ name, folders: source === "library" ? dirs : [label, ...dirs], title: info.title, comments: info.comments });
      return {
        id,
        key,
        name,
        source,
        root,
        path: file,
        group: groupTitle(source, label, dirs),
        bytes: stat.size,
        revision: revisionOf(stat),
        lutSize: info.lutSize,
        title: info.title,
        error: info.error,
        logGuess: guess,
        log: mark === "log" ? true : mark === "normal" ? false : !!guess,
        logMarked: mark === "log" || mark === "normal",
        ...usedBy(key),
      };
    });
    return { available, entries: entries.filter(Boolean), bytes };
  }

  const usedBy = (key) => ({
    favorite: !!index.favorites[key],
    // 0 = used last; -1 = not among the recent ones.
    recent: index.recent.indexOf(key),
  });

  const builtIns = () => BUILT_IN_LUTS.map(({ id, slug, name, group }) => ({
    id, key: id, name, group, source: BUILT_IN, root: "", path: builtInFile(slug),
    revision: BUILT_IN, lutSize: BUILT_IN_SIZE, title: name, error: null,
    logGuess: null, log: false, logMarked: false, ...usedBy(id),
  }));

  async function list() {
    await loadIndex();
    const seen = new Set();
    const lib = await scanRoot(libraryDir, "library", "", seen);
    const extra = [];
    for (const folder of folders()) {
      const scanned = await scanRoot(folder, "folder", path.basename(folder) || folder, seen);
      extra.push({ folder, ...scanned });
    }
    // Forget headers of files that are gone, so the index doesn't grow forever.
    for (const file of Object.keys(index.files)) if (!seen.has(file)) delete index.files[file];
    await saveIndex();

    const sortEntries = (a, b) => naturalCompare(a.group, b.group) || naturalCompare(a.name, b.name);
    const luts = [...lib.entries.sort(sortEntries)];
    for (const f of extra) luts.push(...f.entries.sort(sortEntries));
    luts.push(...builtIns());
    byId = new Map(luts.map((l) => [l.id, { path: l.path, source: l.source, key: l.key }]));
    return {
      library: { dir: libraryDir, count: lib.entries.length, bytes: lib.bytes },
      folders: extra.map((f) => ({
        path: f.folder, name: path.basename(f.folder) || f.folder, available: f.available, count: f.entries.length,
      })),
      luts,
    };
  }

  async function locate(id) {
    if (!byId.has(id)) await list();
    return byId.get(id) || null;
  }

  // A LUT's text and the revision it is of: one reading of the file, not a stat of one and
  // the text of the next, nor half of each. `hash` is of the same bytes: what a saved edit
  // knows its LUT by, as the revision and the id are of this computer alone.
  async function read(id) {
    // One of the app's own waits for no scan: a folder of the user's may be on a slow drive.
    const where = BUILT_IN_PLACES.get(id) ?? await locate(id);
    if (!where) return { error: "missing" };
    try {
      if (where.source === BUILT_IN) {
        const bytes = await unpack(await fs.promises.readFile(where.path));
        return { text: bytes.toString("utf8"), revision: BUILT_IN, hash: sha1(bytes) };
      }
      for (let tries = 0; tries < READ_TRIES; tries += 1) {
        const handle = await fs.promises.open(where.path, "r");
        try {
          const stat = await handle.stat();
          if (stat.size > MAX_FILE_BYTES) return { error: "too_large" };
          const bytes = await handle.readFile();
          const revision = revisionOf(stat);
          if (revisionOf(await handle.stat()) === revision) return { text: bytes.toString("utf8"), revision, hash: sha1(bytes) };
        } finally {
          await handle.close();
        }
      }
      return { error: "unreadable" };
    } catch {
      return { error: where.source === BUILT_IN ? "unreadable" : "missing" }; // no user moved a file of the app's
    }
  }

  // Light check of a whole file before it is copied in: a usable header and
  // N³ data rows. The numbers themselves are checked when the LUT is applied
  // (parsing every value of an 800-file pack here would stall the app).
  function validate(text) {
    const header = readCubeHeader(text);
    if (header.error) return header.error;
    let rows = 0;
    for (const line of text.split(/\r\n|\r|\n/)) {
      const c = line.trimStart().charCodeAt(0);
      if ((c >= 48 && c <= 57) || c === 45 || c === 46 || c === 43) rows += 1; // 0-9 - . +
    }
    return rows === header.size ** 3 ? null : "row_count";
  }

  // Content hashes of what is already in the library, cached in the index.
  async function libraryHashes() {
    const hashes = new Map(); // hash → path
    const rels = await walkCubes(libraryDir);
    await mapLimit(rels, IO_CONCURRENCY, async (rel) => {
      const file = path.join(libraryDir, rel);
      try {
        const stat = await fs.promises.stat(file);
        const cached = index.files[file];
        let hash = cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs ? cached.hash : null;
        if (!hash) {
          hash = sha1(await fs.promises.readFile(file));
          const info = cached || await describe(file, stat);
          index.files[file] = { ...info, size: stat.size, mtimeMs: stat.mtimeMs, hash }; // `index` by now
        }
        hashes.set(hash, file);
      } catch {
        // gone mid-scan
      }
    });
    return hashes;
  }

  // The library's own LUT with this content, wherever in it and by whatever name, or null.
  // Not of the folders the user added: they are read where they are, a drive's included. It
  // is read again to be sure: the index knows a file by its size and date alone.
  async function idOfHash(hash) {
    await loadIndex();
    const file = (await libraryHashes()).get(hash);
    await saveIndex();
    if (!file) return null;
    const id = lutId(file);
    return (await read(id)).hash === hash ? id : null;
  }

  function freeName(dir, base) {
    let candidate = `${base}.cube`;
    for (let n = 1; fs.existsSync(path.join(dir, candidate)); n++) candidate = `${base} (${n}).cube`;
    return candidate;
  }

  // On Windows with no dot or space at the end either, which the name can have or the cut leave:
  // its own programs can't open or delete a folder called that.
  function safeSegment(name) {
    const cut = name.replace(/[/\\:*?"<>|]/g, "_").replace(/^\.+/, "").trim().slice(0, 80);
    return (platform === "win32" ? cut.replace(/[. ]+$/, "") : cut) || "LUT";
  }

  /**
   * Copies .cube files (and the .cube files inside folders) into the library.
   * A folder keeps its name as the group, plus the folder each file sat in
   * ("LUTIFY / LOG"); a file keeps the name of the folder it came from.
   * @returns {{ imported: string[], duplicates: string[], failed: {name, error}[] }} ids
   */
  async function importPaths(paths) {
    await loadIndex();
    const jobs = []; // { file, group: string[] }
    for (const p of paths || []) {
      let stat;
      try {
        stat = await fs.promises.stat(p);
      } catch {
        continue;
      }
      if (stat.isDirectory()) {
        for (const rel of await walkCubes(p)) {
          const parent = path.dirname(rel) === "." ? null : path.basename(path.dirname(rel));
          jobs.push({ file: path.join(p, rel), group: [path.basename(p), ...(parent ? [parent] : [])] });
        }
      } else if (stat.isFile() && isCube(path.basename(p))) {
        jobs.push({ file: p, group: [path.basename(path.dirname(p))] });
      }
    }
    const result = { imported: [], duplicates: [], failed: [] };
    if (!jobs.length) return result;
    await fs.promises.mkdir(libraryDir, { recursive: true });
    const hashes = await libraryHashes();
    for (const job of jobs) {
      const name = path.basename(job.file);
      try {
        const stat = await fs.promises.stat(job.file);
        if (stat.size > MAX_FILE_BYTES) {
          result.failed.push({ name, error: "too_large" });
          continue;
        }
        const buffer = await fs.promises.readFile(job.file);
        const hash = sha1(buffer);
        if (hashes.has(hash)) {
          result.duplicates.push(lutId(hashes.get(hash)));
          continue;
        }
        const error = validate(buffer.toString("utf8"));
        if (error) {
          result.failed.push({ name, error });
          continue;
        }
        const dir = path.join(libraryDir, ...job.group.map(safeSegment));
        await fs.promises.mkdir(dir, { recursive: true });
        const target = path.join(dir, freeName(dir, safeSegment(name.replace(/\.cube$/i, ""))));
        await fs.promises.writeFile(target, buffer, { flag: "wx" });
        hashes.set(hash, target);
        result.imported.push(lutId(target));
      } catch (error) {
        result.failed.push({ name, error: error?.code === "EACCES" ? "unreadable" : "failed" });
      }
      // Let the event loop breathe between files of a big pack.
      await new Promise((resolve) => setImmediate(resolve));
    }
    await saveIndex();
    return result;
  }

  async function addFolder(folder) {
    const resolved = path.resolve(String(folder || ""));
    try {
      if (!(await fs.promises.stat(resolved)).isDirectory()) return { error: "not_a_folder" };
    } catch {
      return { error: "not_a_folder" };
    }
    // The library folder itself, or a folder inside it, is already listed.
    if (resolved === libraryDir || resolved.startsWith(libraryDir + path.sep)) return { error: "inside_library" };
    let there = false;
    let full = false;
    const saved = await saveFolders((list) => {
      there = list.includes(resolved);
      full = !there && list.length >= FOLDERS_MAX;
      return there || full ? list : [...list, resolved];
    });
    if (full) return { error: "too_many_folders" };
    return there || saved.ok ? { ok: true, folder: resolved } : saved;
  }

  const removeFolder = (folder) => saveFolders((list) => list.filter((f) => f !== folder));

  async function setLogMark(id, mark) {
    await loadIndex();
    const where = await locate(id);
    if (!where) return { error: "missing" };
    if (where.source === BUILT_IN) return { error: "not_in_library" };
    if (!indexRead) return { error: "not_saved" };
    if (mark === "log" || mark === "normal") index.logMarks[where.key] = mark;
    else delete index.logMarks[where.key];
    await saveIndex();
    return { ok: true };
  }

  // Favourites and the recently used, kept like the Log mark: by name and
  // size, so they follow a file the user moves.
  async function setFavorite(id, on) {
    await loadIndex();
    const where = await locate(id);
    if (!where) return { error: "missing" };
    if (!indexRead) return { error: "not_saved" };
    if (on) index.favorites[where.key] = true;
    else delete index.favorites[where.key];
    await saveIndex();
    return { ok: true, favorite: !!on };
  }

  // A LUT the user settled on: first among the recent ones. Answers the ids
  // of the recent LUTs, most recent first, for the panel to reorder in place.
  async function noteUsed(id) {
    await loadIndex();
    const where = await locate(id);
    if (!where) return { error: "missing" };
    if (!indexRead) return { error: "not_saved" };
    const { key } = where;
    index.recent = [key, ...index.recent.filter((k) => k !== key)].slice(0, RECENT_MAX);
    await saveIndex();
    const idByKey = new Map([...byId].map(([lid, w]) => [w.key, lid]));
    return { ok: true, recent: index.recent.map((k) => idByKey.get(k)).filter(Boolean) };
  }

  // Only the library's own copies can be deleted from the app; a referenced
  // folder belongs to the user, and the built-in ones to the app.
  async function libraryPath(id) {
    const where = await locate(id);
    return where?.source === "library" ? where.path : null;
  }

  return {
    libraryDir,
    list,
    read,
    idOfHash,
    importPaths,
    addFolder,
    removeFolder,
    setLogMark,
    setFavorite,
    noteUsed,
    libraryPath,
    locate,
    folders,
    forget(id) {
      byId.delete(id);
    },
  };
}

module.exports = { createLutLibrary, lutId };
