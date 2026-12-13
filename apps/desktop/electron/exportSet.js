// Where a set of files is written: Split's panels, a batch collage's pages. A set
// is the files of one export, named alike and numbered (pano_split_01.png …), in
// one folder. The renderer asks here which of its names are taken before anything
// is drawn, and the user chooses (src/exports/exportSet.js): written over, or the
// whole set under one free name, never each file numbered on its own.
//
// The writes that follow are exclusive (atomicReplace's writeNew) or replace the
// file of the name through a temporary one (writeOver), so a file that comes
// between this look and the write is not lost either.

const fs = require("node:fs");
const path = require("node:path");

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
 * request: { dir, folder, names, create, keepBoth }
 *   dir: the folder the set goes into, or holds its own folder; folder: that folder's
 *   name ("" for none); names: the files'
 *   create: where none of the files is there, make the folder (mkdir -p), as an export
 *   without a preset always did; a preset's folder is made by prepare-export-directory
 *   keepBoth: the whole set under the first free name instead: a new folder
 *   "<folder> n" (made here, so that no other export takes it), or where there is no
 *   folder, every name numbered alike
 * Resolves to { paths, existing, unreplaceable }: where each file goes; which of those
 * are taken (anything at the name: a file, a link, a folder); and which of the taken
 * are no file to write over (a link, which a write would follow out of the folder; a
 * folder), which Replace refuses.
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
    if (!entry.isFile()) unreplaceable.push(file);
  }
  if (!existing.length && request.create) await fs.promises.mkdir(home, { recursive: true });
  return { paths, existing, unreplaceable };
}

async function keepBoth({ dir, folder, names }) {
  for (let n = 2; n <= MOST; n += 1) {
    if (folder) {
      // A folder of its own that no one else has: made here, or the next one.
      const home = path.join(dir, `${folder} ${n}`);
      try {
        await fs.promises.mkdir(home);
      } catch (error) {
        if (error.code === "EEXIST") continue;
        throw error;
      }
      return { paths: names.map((name) => path.join(home, name)), existing: [], unreplaceable: [] };
    }
    const paths = numberedNames(names, n).map((name) => path.join(dir, name));
    const taken = await Promise.all(paths.map(entryAt));
    if (taken.every((entry) => entry === null)) return { paths, existing: [], unreplaceable: [] };
  }
  throw new Error(`No free name for ${folder || names[0]} in ${dir}`);
}

module.exports = { exportSetTargets, numberedNames };
