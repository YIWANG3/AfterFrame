// Copies of the files the editor is overwriting. After the first overwrite the
// file on disk holds the edit, while the editor stays open with its layers and
// its undo: it goes on reading the photo as it was, from a copy made just
// before. A copy lives until its editor lets go of the photo, at most until
// the app quits; what a crash left is removed at the next start.
//
// There is no backup, so a file is only written while it is the one the editor
// knows: the version it loaded, then what it wrote itself (`version`).
//
// The copies are in userData, which media:// serves anyway: nothing is added
// to its allowlist (./media/allowlist.js), and a file it refuses is not copied.

const fs = require("node:fs");
const path = require("node:path");
const sharp = require("./sharp");
const { requireSpace } = require("./diskSpace");
const { assertReplaceable } = require("./atomicReplace");
const { fileIdentity } = require("./ipc/renditionInfo");
const { isAnimatedPng } = require("./ipc/pngText");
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

// A photo that is not overwritten, and why: the window has the words for
// `refused` (overlay.overwriteRefused).
const refusal = (refused, message) => Object.assign(new Error(message), { refused });

function assertVersion(now, version) {
  if (!version || now !== version) throw refusal("changed", "The photo has changed since it was opened");
}

// What the editor shows as a still 8-bit RGB picture, and would write back as one.
async function assertSurvivesEncoding(file, format) {
  const meta = await sharp(file, { limitInputPixels: false }).metadata();
  if (meta.format !== format) throw refusal("format", `A ${meta.format} under a ${path.extname(file)} name can't be overwritten`);
  if (meta.pages > 1 || (format === "png" && (await isAnimatedPng(file)))) {
    throw refusal("animated", "An animated picture can't be overwritten");
  }
  if (meta.space === "cmyk") throw refusal("cmyk", "A CMYK picture can't be overwritten");
  if (meta.depth === "ushort") throw refusal("depth", "A 16-bit picture can't be overwritten");
}

// dir         where the copies go, one folder per running app
// isAllowed   the media:// allowlist's check
function createHeldOriginals({ dir, isAllowed, pid = process.pid }) {
  const sessionDir = path.join(dir, String(pid));
  const holds = new Map();
  const queues = new Map(); // file → when the last task about it is over
  const takingIn = new Map(); // file → how many of its overwrites the catalog has yet to read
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

  // One task at a time per file, in the order asked for, whoever holds it.
  function enqueue(target, task) {
    const run = (queues.get(target) ?? Promise.resolve()).then(task);
    const over = run.then(() => {}, () => {}).then(() => { if (queues.get(target) === over) queues.delete(target); });
    queues.set(target, over);
    return run;
  }

  // The file as it is now, for holdOriginal to be given back: null for one
  // that can't be read.
  async function versionOf(file) {
    const original = path.resolve(String(file));
    return (await isAllowed(original)) ? fileIdentity(original) : null;
  }

  // Always a new copy: one made earlier is of the file as it was then.
  // version: what versionOf answered before the editor loaded the file.
  async function hold(file, version) {
    const original = path.resolve(String(file));
    if (!(await isAllowed(original))) throw new Error(`Not a photo of this library: ${original}`);
    if (holdAt(original)) throw new Error(`The editor's own copy: ${original}`);
    const target = await fs.promises.realpath(original);
    const format = exportFormatOf(target);
    if (!format) throw new Error(`${path.extname(target)} files can't be overwritten`);
    return enqueue(target, async () => {
      await assertReplaceable(target);
      assertVersion(await fileIdentity(target), version);
      await assertSurvivesEncoding(target, format);
      const id = String(++count);
      const folder = path.join(sessionDir, id);
      const copy = path.join(folder, copyName(target));
      try {
        await fs.promises.mkdir(folder, { recursive: true });
        await requireSpace(folder, (await fs.promises.stat(target)).size);
        await fs.promises.copyFile(target, copy, fs.constants.COPYFILE_FICLONE);
        // The copy's time is the file's: the catalog can tell whether it has
        // read this very version (refresh_overwritten).
        const { atimeMs, mtimeMs } = await fs.promises.stat(target);
        await fs.promises.utimes(copy, atimeMs / 1000, mtimeMs / 1000).catch(() => {});
        assertVersion(await fileIdentity(target), version);
      } catch (err) {
        await fs.promises.rm(folder, removal).catch(() => {});
        throw err;
      }
      holds.set(id, {
        id, original, target, format, folder, copy, pinned: false,
        identity: version, // of the picture in the copy
        version, // of the file on disk, as this hold left it
        takenIn: false, // has the catalog read what this hold wrote?
        users: new Set(),
      });
      return { id, path: copy };
    });
  }

  function inTurn(id, task) {
    const held = holdOf(id);
    return enqueue(held.target, () => task(held));
  }

  async function release(id) {
    const held = holds.get(String(id));
    if (!held) return;
    holds.delete(held.id);
    await queues.get(held.target);
    while (held.users.size) await Promise.allSettled([...held.users]);
    if (held.pinned) return;
    await fs.promises.rm(held.folder, removal)
      .catch((err) => console.warn("[overwrite] copy not removed:", err?.message || err));
  }

  return {
    versionOf,
    hold,
    inTurn,
    release,
    /** Throws when the file is no longer as this hold last knew it. */
    assertAsLeft: async (held) => assertVersion(await fileIdentity(held.target), held.version),
    /** This hold wrote the file. */
    async noteWritten(held) {
      held.version = await fileIdentity(held.target);
    },
    /** The copy stays until `work` is over. */
    keepFor(held, work) {
      held.users.add(work);
      const over = () => held.users.delete(work);
      work.then(over, over);
    },
    /** The file is about to be another than the one the catalog has read:
     *  until the returned function is called, what reads changed files on its
     *  own leaves this one alone (isTakingIn). */
    startTakingIn({ target }) {
      takingIn.set(target, (takingIn.get(target) ?? 0) + 1);
      return () => {
        const left = takingIn.get(target) - 1;
        if (left) takingIn.set(target, left);
        else takingIn.delete(target);
      };
    },
    isTakingIn(file) {
      if (!takingIn.size) return false;
      try {
        return takingIn.has(fs.realpathSync.native(file));
      } catch {
        return false;
      }
    },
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
