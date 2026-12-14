// Where a set of files is written: Split's panels, a batch collage's pages. A set
// is the files of one export, named alike and numbered (pano_split_01.png …), in
// one folder. The renderer asks here which of its names are taken before anything
// is drawn, and the user chooses (src/exports/exportSet.js): written over, or the
// whole set under one free name, never each file numbered on its own.
//
// Nothing is made here: the set's folder is made by its first file's write
// (imageMetadata's `create`), so an export that fails before it leaves no empty
// folder behind. What is found here can change before the files are written, and
// no file is lost for it: Replace writes over only the files counted here (the
// `replace` list, replaces() below), in the folder they were counted in (`replaceIn`,
// its real path: not one made a link to somewhere else meanwhile), through a temporary
// file and never through a link; every other name is written exclusively
// (atomicReplace's writeNew), so a file that comes there meanwhile stays, and that one
// panel or page takes " 2" beside it. Keep Both's free name is not held either:
// another export into it at the same moment (none in the app runs two set exports at
// once) would number its files beside these the same way.

const fs = require("node:fs");
const path = require("node:path");
const util = require("node:util");

// How far a free name is looked for: "pano_split 2" … "pano_split 9999".
const MOST = 9999;

// One name in a folder, as the renderer builds it: not a path, not "." or "..".
function isName(value) {
  if (typeof value !== "string" || !value || value === "." || value === "..") return false;
  if (/[/\0]/.test(value)) return false;
  return process.platform !== "win32" || !/[\\:]/.test(value);
}

// What is at `file`, without following a link: null where there is nothing.
async function entryAt(file) {
  try {
    return await fs.promises.lstat(file);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
}

// A file Replace may write over: a file, not a link or a folder, and not read-only
// or locked, which atomicReplace's assertReplaceable refuses at the write, after
// the set's first files would be written over already.
async function replaceable(file, entry) {
  if (!entry.isFile()) return false;
  return fs.promises.access(file, fs.constants.W_OK).then(() => true, () => false);
}

// A folder's real path, as Replace counts its files in it (export-set-targets' `home`) and
// as the write checks it (replaces()): both the same way, so that they compare. Node's
// native realpath first, which spells a Windows folder as it is on disk (its long name,
// not an 8.3 one); where Windows can't give it (some RAM disks and virtual drives fail
// with EISDIR, which Vite works around the same way), Node's own, which follows links
// and junctions too. Rejects where neither can: the folder is gone, or unreadable.
async function realFolder(dir) {
  try {
    return await fs.promises.realpath(dir);
  } catch {
    return util.promisify(fs.realpath)(dir);
  }
}

// The set's names under the nth free name: " n" before each extension, as a preset's
// single file is numbered (atomicReplace's writeNew), and the same n for all of them
// (pano_split_01 2.png, pano_split_02 2.png …), never a set of mixed names.
function numberedNames(names, n) {
  return names.map((name) => {
    const { name: stem, ext } = path.parse(name);
    return `${stem} ${n}${ext}`;
  });
}

function check(request) {
  const { dir, folder = "", names } = request || {};
  if (typeof dir !== "string" || !path.isAbsolute(dir)) throw new Error("An export set's folder is an absolute path");
  if (folder && !isName(folder)) throw new Error(`Not a folder name: ${JSON.stringify(folder)}`);
  if (!Array.isArray(names) || !names.length || !names.every(isName)) throw new Error("An export set's files are names in its folder");
  if (new Set(names).size !== names.length) throw new Error("An export set's files have different names");
  return { dir, folder, names };
}

/**
 * request: { dir, folder, names, keepBoth }
 *   dir: the folder the set goes into, or holds its own folder; folder: that folder's
 *   name ("" for none); names: the files'
 *   keepBoth: the whole set under the first free name instead: "<folder> n", or where
 *   there is no folder, every name numbered alike
 * Resolves to { paths, existing, unreplaceable, home }: where each file goes; which of
 * those are taken (anything at the name: a file, a link, a folder); what Replace
 * refuses: a taken name that is no file to write over (a link, which a write would
 * follow out of the folder; a folder; a read-only or locked file), and the set's own
 * folder where that is a link (its files are elsewhere) or its real path can't be had;
 * and, where some are taken and it can, the real path of the folder they are in, which
 * Replace's writes check theirs against (`replaceIn`, replaces()).
 */
async function exportSetTargets(request) {
  const { dir, folder, names } = check(request);
  if (request.keepBoth) return keepBoth({ dir, folder, names });
  const home = folder ? path.join(dir, folder) : dir;
  const paths = names.map((name) => path.join(home, name));
  const existing = [];
  const unreplaceable = [];
  for (const file of paths) {
    const entry = await entryAt(file);
    if (!entry) continue;
    existing.push(file);
    if (!(await replaceable(file, entry))) unreplaceable.push(file);
  }
  if (!existing.length) return { paths, existing, unreplaceable };
  if (folder && (await entryAt(home))?.isSymbolicLink()) unreplaceable.unshift(home);
  // A folder whose real path can't be had can't be checked at the write: Replace is
  // refused for it, and the dialog still offers Keep Both and Cancel.
  const real = await realFolder(home).catch(() => null);
  if (real === null) {
    if (unreplaceable[0] !== home) unreplaceable.unshift(home);
    return { paths, existing, unreplaceable };
  }
  return { paths, existing, unreplaceable, home: real };
}

async function keepBoth({ dir, folder, names }) {
  for (let n = 2; n <= MOST; n += 1) {
    if (folder) {
      const home = path.join(dir, `${folder} ${n}`);
      if (await entryAt(home)) continue;
      return { paths: names.map((name) => path.join(home, name)), existing: [], unreplaceable: [] };
    }
    const paths = numberedNames(names, n).map((name) => path.join(dir, name));
    const taken = await Promise.all(paths.map(entryAt));
    if (taken.every((entry) => entry === null)) return { paths, existing: [], unreplaceable: [] };
  }
  throw new Error(`No free name for ${folder || names[0]} in ${dir}`);
}

// Whether a write's options (save-image's, process-and-save-panels's) chose to write over
// the file at `file`: it is one of the files the user was asked about (Replace's list),
// and its folder is still the one they were counted in (`replaceIn`, that folder's real
// path then). A set folder made a link to somewhere else while the dialog was open has
// other files at those names, which nobody was asked about. Any other name of the set,
// and these where the folder is another, are written exclusively.
async function replaces(options, file) {
  if (!Array.isArray(options?.replace) || typeof options.replaceIn !== "string") return false;
  const target = path.resolve(file);
  if (!options.replace.some((chosen) => typeof chosen === "string" && path.resolve(chosen) === target)) return false;
  return (await realFolder(path.dirname(target)).catch(() => null)) === options.replaceIn;
}

module.exports = { exportSetTargets, numberedNames, replaces };
