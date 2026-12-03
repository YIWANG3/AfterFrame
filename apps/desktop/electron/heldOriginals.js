// Copies of the files the editor is overwriting. After the first overwrite the
// file on disk holds the edit, while the editor stays open with its layers and
// its undo: it goes on reading the photo as it was, from a copy made just
// before. A copy lives until its editor lets go of the photo, at most until
// the app quits; what a crash left is removed at the next start.
//
// The copies are in userData, which media:// serves anyway: nothing is added
// to its allowlist (./media/allowlist.js), and a file it refuses is not copied.

const fs = require("node:fs");
const path = require("node:path");
const { assertReplaceable } = require("./atomicReplace");
const { fileIdentity } = require("./ipc/renditionInfo");
const { exportFormatOf } = require("../shared/formats.mjs");

// Long enough for any camera's names. The copy's whole path has to fit in
// what Windows allows, and its folder may be deeper than the photo's.
const NAME_LIMIT = 100;

function copyName(file) {
  const { name, ext } = path.parse(file);
  return [...name].slice(0, NAME_LIMIT).join("") + ext;
}

function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM"; // running, and not ours to signal
  }
}

const removal = { recursive: true, force: true, maxRetries: 3 };

// dir         where the copies go, one folder per running app
// isAllowed   the media:// allowlist's check
function createHeldOriginals({ dir, isAllowed, pid = process.pid }) {
  const sessionDir = path.join(dir, String(pid));
  const holds = new Map();
  let count = 0;

  function holdOf(id) {
    const hold = holds.get(String(id));
    if (!hold) throw new Error("This photo is no longer open in the editor");
    return hold;
  }

  function holdAt(file) {
    const copy = path.resolve(String(file));
    return [...holds.values()].find((hold) => hold.copy === copy) || null;
  }

  // Always a new copy: one made earlier is of the file as it was then.
  async function hold(file) {
    const original = path.resolve(String(file));
    if (!(await isAllowed(original))) throw new Error(`Not a photo of this library: ${original}`);
    if (holdAt(original)) throw new Error(`The editor's own copy: ${original}`);
    const target = await fs.promises.realpath(original);
    const format = exportFormatOf(target);
    if (!format) throw new Error(`${path.extname(target)} files can't be overwritten`);
    await assertReplaceable(target);

    const identity = await fileIdentity(target);
    const id = String(++count);
    const folder = path.join(sessionDir, id);
    const copy = path.join(folder, copyName(target));
    try {
      await fs.promises.mkdir(folder, { recursive: true });
      await fs.promises.copyFile(target, copy, fs.constants.COPYFILE_FICLONE);
    } catch (err) {
      await fs.promises.rm(folder, removal).catch(() => {});
      throw err;
    }
    holds.set(id, { id, original, target, format, identity, folder, copy, pinned: false, queue: Promise.resolve() });
    return { id, path: copy };
  }

  // One task at a time per photo, in the order asked for.
  function inTurn(id, task) {
    const held = holdOf(id);
    const run = held.queue.then(() => task(held));
    held.queue = run.catch(() => {});
    return run;
  }

  async function release(id) {
    const held = holds.get(String(id));
    if (!held) return;
    holds.delete(held.id);
    await held.queue;
    if (held.pinned) return;
    await fs.promises.rm(held.folder, removal)
      .catch((err) => console.warn("[overwrite] copy not removed:", err?.message || err));
  }

  return {
    hold,
    inTurn,
    release,
    // The version of the file a copy was made of (renditionInfo.js), so that
    // what hangs on the photo's pixels outlives the switch to the copy.
    identityOf: (file) => holdAt(file)?.identity || null,
    // A job that reads the copy after the editor closed: kept to the next start.
    pin(file) {
      const held = holdAt(file);
      if (held) held.pinned = true;
    },
    // Quitting: nothing can be awaited any more.
    releaseAll() {
      for (const held of holds.values()) {
        if (held.pinned) continue;
        try { fs.rmSync(held.folder, removal); } catch { /* the next start does it */ }
      }
      holds.clear();
      try { fs.rmdirSync(sessionDir); } catch { /* not there, or a pinned copy is */ }
    },
    // The folders of apps that are gone. Another instance's (dev beside the
    // release) are its own.
    async removeLeftovers() {
      const names = await fs.promises.readdir(dir).catch(() => []);
      for (const name of names) {
        if (!/^\d+$/.test(name) || (Number(name) !== pid && isRunning(Number(name)))) continue;
        await fs.promises.rm(path.join(dir, name), removal).catch(() => {});
      }
    },
  };
}

module.exports = { createHeldOriginals };
