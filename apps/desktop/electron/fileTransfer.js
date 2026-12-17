// Copy Files To… / Move Files To… on a collection or on the photos selected
// in the gallery: the originals of the photos (a collection's, and those of
// the collections under it) go to a folder on disk the user picks. The
// sidecar says which files (`collection-files`, `asset-files`, db/transfer.py);
// this copies or moves them, here in the main process so a shoot of RAWs
// doesn't hold up the resident sidecar; after a move the sidecar points the
// records at the new paths (`relink-moved`), so a moved photo keeps its
// rating, tags, collections and versions.
//
// The rules:
// - A photo's paired RAW goes with it: a pair is one photo.
// - Nothing is overwritten. A name already taken in the folder (or by an
//   earlier file of the same run) gets " 2", " 3", … as Finder does, the
//   same number for a photo and its RAW, so they still pair by name.
// - A file already in that folder stays as it is; a missing one is counted.
// - Move leaves a file AfterFrame made inside the catalog (an edit, a crop,
//   a collage: <catalog>/derived/) where the app keeps it and copies it
//   instead, as Remove from Library and the rest of the app count on that.
// - A move never removes the source name before the catalog commits the new
//   path. An interruption may leave both names, but the record has a file.

const fs = require("node:fs");
const path = require("node:path");
const { copyExclusive } = require("./copyExclusive");
const { requireSpace, isSpaceError } = require("./diskSpace");
const { isDerivedFile, realOrResolved } = require("./derivedFiles");

// A folder's real path, symlinks and Windows' short names resolved, also
// for one that doesn't exist yet (by its nearest existing parent).
const realDir = (dir) => realOrResolved(dir);

function inside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === "" || (rel.split(path.sep)[0] !== ".." && !path.isAbsolute(rel));
}

// The names `files` take in `dest`: each its own, or, when any of them is
// taken, every one with the same smallest free " n". `taken` holds the names
// (lower-cased) earlier files of this run took.
function targetNames(files, dest, taken, exists = fs.existsSync) {
  const free = (names) => names.every((name) => !taken.has(name.toLowerCase()) && !exists(path.join(dest, name)));
  const named = (n) => files.map((file) => {
    const ext = path.extname(file);
    const stem = path.basename(file, ext);
    return n === 1 ? `${stem}${ext}` : `${stem} ${n}${ext}`;
  });
  for (let n = 1; ; n += 1) {
    const names = named(n);
    if (free(names)) {
      for (const name of names) taken.add(name.toLowerCase());
      return { names, renamed: n > 1 };
    }
  }
}

const snapshot = (file) => fs.promises.lstat(file, { bigint: true });

async function unchanged(file, before) {
  const now = await snapshot(file);
  return now.isFile() && now.dev === before.dev && now.ino === before.ino
    && now.size === before.size && now.mtimeNs === before.mtimeNs;
}

// A second name on the same disk keeps large moves cheap and, unlike rename,
// cannot overwrite a destination that appeared since targetNames. Across disks
// (or on a filesystem without hard links), write the copy before committing.
async function prepareMove(file, target) {
  const src = file.path;
  const before = await snapshot(src);
  if (!before.isFile()) return null;
  try {
    await fs.promises.link(src, target);
  } catch (err) {
    if (err?.code === "EEXIST") throw err;
    const destination = await copyExclusive(src, target, { keepTimes: true, sync: true });
    return { before, destination };
  }
  return { before, destination: before };
}

async function finishMove(file, target, before, destination, relinkMoved) {
  const src = file.path;
  // A timeout can mean the commit succeeded and only its reply was lost.
  // In that case both files must stay. The sidecar checks the fingerprint.
  try {
    if (!destination.isFile() || destination.size !== before.size) return false;
    if (!(await unchanged(target, destination)) || !(await unchanged(src, before))) return false;
    const outcome = await relinkMoved([{ asset_id: file.asset_id, new_path: target }]);
    if (outcome?.relinked !== 1 || outcome.failed?.length !== 0) return false;
    // The source could have been replaced, or the new drive ejected.
    if (!(await unchanged(target, destination)) || !(await unchanged(src, before))) return false;
    await fs.promises.unlink(src);
    return true;
  } catch {
    return false;
  }
}

// entries: the sidecar's collection-files or asset-files rows, {asset_id, path, exists, raw}.
// mode: "copy" | "move". relinkMoved(moves) → {relinked, failed}: the
// sidecar's relink-moved. onProgress({done, total}) after each photo and its RAW.
async function transferFiles({ entries, dest, mode, catalogPath, relinkMoved, onProgress = () => {} }) {
  if (mode !== "copy" && mode !== "move") throw new Error(`unknown mode: ${mode}`);
  if (catalogPath && inside(realDir(dest), realDir(catalogPath))) {
    const error = new Error("the folder is inside the library");
    error.code = "INSIDE_CATALOG";
    throw error;
  }
  await fs.promises.mkdir(dest, { recursive: true });
  const destDir = realDir(dest);

  const result = {
    mode,
    dest: destDir,
    photos: 0,
    files: 0,
    renamed: 0,
    missing: 0,
    alreadyThere: 0,
    copiedInstead: 0,
    failed: [],
    relinkFailed: 0,
  };
  const groups = (entries || []).map((entry) => [entry, entry.raw].filter(Boolean));
  const total = groups.reduce((sum, group) => sum + group.length, 0);
  const taken = new Set();
  let done = 0;

  for (const group of groups) {
    const present = group.filter((file) => file.exists !== false && fs.existsSync(file.path));
    result.missing += group.length - present.length;
    const going = present.filter((file) => realDir(path.dirname(file.path)) !== destDir);
    result.alreadyThere += present.length - going.length;
    done += group.length - going.length;
    if (!going.length) {
      onProgress({ done, total });
      continue;
    }
    const { names, renamed } = targetNames(going.map((file) => file.path), destDir, taken);
    // A RAW and its JPEG travel as a pair. Prepare both names before
    // relinking either, so a drive filling mid-copy keeps both originals.
    const prepared = [];
    for (let i = 0; i < going.length; i += 1) {
      const file = going[i];
      const target = path.join(destDir, names[i]);
      try {
        if (i === 0 && going.length > 1) {
          // Moves on this volume normally add hard links. Any fallback
          // copy still checks its own size before creating a destination.
          const device = mode === "move" ? (await fs.promises.stat(destDir)).dev : null;
          const sizes = await Promise.all(going.map(async (member) => {
            const stat = await fs.promises.stat(member.path);
            if (device != null && stat.dev === device && !isDerivedFile(member.path, catalogPath)) return 0;
            return stat.size;
          }));
          const bytes = sizes.reduce((sum, size) => sum + size, 0);
          if (bytes) await requireSpace(destDir, bytes);
        }
        const move = mode === "move" && !isDerivedFile(file.path, catalogPath);
        const stage = move
          ? await prepareMove(file, target)
          : { destination: await copyExclusive(file.path, target, { keepTimes: true }) };
        if (!stage) {
          result.relinkFailed += 1;
          continue;
        }
        prepared.push({ file, target, ...stage });
      } catch (err) {
        result.failed.push({ path: file.path, error: err?.message || String(err) });
        if (isSpaceError(err)) {
          // No catalog change yet. Clean up only the copies we made.
          for (const { file: source, target, before, destination } of prepared) {
            if (before && !(await unchanged(source.path, before).catch(() => false))) continue;
            if (destination.ino && await unchanged(target, destination).catch(() => false)) {
              await fs.promises.unlink(target).catch(() => {});
            }
          }
          return result;
        }
      }
    }
    let moved = 0;
    for (const { file, target, before, destination } of prepared) {
      if (before && !(await finishMove(file, target, before, destination, relinkMoved))) {
        result.relinkFailed += 1;
        continue;
      }
      if (mode === "move" && !before) result.copiedInstead += 1;
      moved += 1;
      result.files += 1;
    }
    done += going.length;
    onProgress({ done, total });
    if (moved) {
      result.photos += 1;
      if (renamed) result.renamed += 1;
    }
  }

  return result;
}

module.exports = { transferFiles, targetNames };
