// Replacing a file's contents in one step: the new bytes go to a temporary
// file beside it, which then takes its name. Whatever fails on the way (disk
// full, drive unplugged, read-only) leaves the old file as it was.

const crypto = require("node:crypto");
const { requireSpace } = require("./diskSpace");
const { copyExclusive } = require("./copyExclusive");
const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");

// Windows refuses to rename over a file another process has open, and to read one it has
// locked; that passes in a moment.
async function retryInUse(run, { attempts = 5, pauseMs = 100 } = {}) {
  for (let i = 1; ; i += 1) {
    try {
      return await run();
    } catch (err) {
      if (i >= attempts || !["EPERM", "EBUSY", "EACCES"].includes(err.code)) throw err;
      await new Promise((resolve) => setTimeout(resolve, pauseMs * i));
    }
  }
}

const renameWithRetry = (from, to, { rename = fs.promises.rename, ...options } = {}) => retryInUse(() => rename(from, to), options);

// A rename would go through where writing in place would not: a file marked
// read-only or locked is left alone.
async function assertReplaceable(file) {
  if (!(await fs.promises.stat(file)).isFile()) throw new Error(`Not a file: ${file}`);
  await fs.promises.access(file, fs.constants.W_OK);
}

// On a Mac the temporary file starts as a clone of the old one, so that what
// Node can't set (creation date, Finder tags and other extended attributes)
// stays. Where cp can't, the file is replaced without them.
function cloneOnMac(from, to) {
  if (process.platform !== "darwin") return Promise.resolve();
  return new Promise((resolve) => execFile("/bin/cp", ["-pc", from, to], () => resolve()));
}

async function writeThrough(file, bytes) {
  const handle = await fs.promises.open(file, "w");
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

const unfinished = new Set(); // the temporary files being written, settingsStore.js's too

// `write` makes the content, at the path it is given. The temporary name starts
// with a dot and has no image extension, so neither the folder watcher nor an
// import takes it for a photo. `mode`: the old file's, null when there is none.
async function throughTemp(target, write, { mode = null, beforeRename = null, rename, pauseMs, bytes = 0 } = {}) {
  await requireSpace(path.dirname(target), bytes);
  const temp = path.join(path.dirname(target), `.afterframe-${crypto.randomUUID()}.tmp`);
  unfinished.add(temp);
  try {
    if (mode !== null) await cloneOnMac(target, temp);
    let answer;
    try {
      answer = await write(temp);
    } catch (error) {
      // libvips can report only "unable to write". Check before removing
      // the partial image, which would make the volume look healthy again.
      await requireSpace(path.dirname(target)).catch((probe) => {
        if (probe.code === "ENOSPC") throw probe;
      });
      throw error;
    }
    // The encoder may only now know the file size. Another writer may
    // also have consumed the margin since the first check.
    await requireSpace(path.dirname(target));
    if (mode !== null && (await fs.promises.stat(temp)).mode !== mode) await fs.promises.chmod(temp, mode & 0o7777);
    await beforeRename?.();
    await renameWithRetry(temp, target, { rename, pauseMs });
    return answer;
  } catch (err) {
    await fs.promises.rm(temp, { force: true, maxRetries: 3 }).catch(() => {});
    throw err;
  } finally {
    unfinished.delete(temp);
  }
}

// A link stays a link: the file it points to is the one replaced.
// beforeRename: a last look at the old file; what it throws keeps it.
// write, rename: for the tests.
async function replaceFile(file, bytes, { write = writeThrough, ...options } = {}) {
  const target = await fs.promises.realpath(file);
  await assertReplaceable(target);
  const { mode } = await fs.promises.stat(target);
  await throughTemp(target, (temp) => write(temp, bytes), { mode, ...options, bytes: bytes.byteLength });
  return target;
}

// A file written by `write(path)`, over the one of that name if there is one:
// also where that one is what it is written from.
async function writeWhole(file, write, options) {
  const target = await fs.promises.realpath(file).catch((err) => {
    if (err.code === "ENOENT") return null;
    throw err;
  });
  if (target === null) return throughTemp(file, write, options);
  await assertReplaceable(target);
  const { mode } = await fs.promises.stat(target);
  return throughTemp(target, write, { mode, ...options });
}

// Preset exports never replace a file. Publish the completed image under the
// first free name, even when two exports finish at once. Filesystems without
// hard links still support an exclusive copy. Never create a missing volume.
// A collection preview reserves every name up front. In that case a
// late collision must not take the next photo's reserved name.
async function writeNew(file, write, { bytes = 0, exactName = false, beforeRename = null } = {}) {
  const { dir, name, ext } = path.parse(file);
  let saved;
  const result = await throughTemp(file, write, {
    bytes,
    beforeRename,
    async rename(temp) {
      for (let n = 1; ; n++) {
        const candidate = n === 1 ? file : path.join(dir, `${name} ${n}${ext}`);
        try {
          await fs.promises.link(temp, candidate).catch(async (error) => {
            if (error.code === "EEXIST") throw error;
            return copyExclusive(temp, candidate);
          });
          saved = candidate;
          break;
        } catch (error) {
          if (exactName || error.code !== "EEXIST") throw error;
        }
      }
      await fs.promises.unlink(temp).catch(() => {});
    },
  });
  return { result, path: saved };
}

// An export the user chose to write over the file of its name (Replace, for a
// split's panels or a batch collage's pages): a new file through a temporary one,
// in the folder it was asked for. Not through a link: what a link points to may be
// anywhere, so a link at the name is refused and left as it is, and so is a folder.
// Nothing of the old file is kept (it is another picture). A name that is free by
// now is written as writeNew writes it, never over a file that comes meanwhile.
// Resolves to { result, path }, as writeNew, and `replaced` where a file was written over.
async function writeOver(file, write, { bytes = 0 } = {}) {
  const old = await fs.promises.lstat(file).catch((err) => {
    if (err.code === "ENOENT") return null;
    throw err;
  });
  if (!old) return writeNew(file, write, { bytes });
  if (old.isSymbolicLink()) {
    throw Object.assign(new Error(`${file} is a link: an export does not write over what a link points to`), { code: "ELINK" });
  }
  await assertReplaceable(file);
  return { result: await throughTemp(file, write, { bytes }), path: file, replaced: true };
}

// Quitting in the middle of a write: the old file is there, what was written
// of the new one goes.
function removeUnfinished() {
  for (const temp of unfinished) {
    try { fs.rmSync(temp, { force: true }); } catch { /* nothing more to do for it */ }
  }
}

module.exports = { retryInUse, renameWithRetry, assertReplaceable, throughTemp, replaceFile, writeWhole, writeNew, writeOver, unfinished, removeUnfinished };
