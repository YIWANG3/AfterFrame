// Overwrite: the editor's edit written back over the file it opened. The file
// is replaced in one step (../atomicReplace.js), from the copy of it the
// editor holds meanwhile (../heldOriginals.js), so a second overwrite starts
// from the original's pixels again.

const fs = require("node:fs");
const { replaceFile } = require("../atomicReplace");

// What a save encodes at where it asks for no quality (./saveFile.js).
const QUALITY = 92;

// The catalog can be busy for a while (an import writes to it). Asked again
// after these pauses, by a process that waits its turn the way a job does; the
// window is answered before that.
const REFRESH_PAUSES_MS = [2_000, 10_000, 30_000];
const ANSWER_AFTER_MS = 20_000;

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// What `work` answers, or null when it takes longer than that.
function within(ms, work) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, ms, null); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

// Two names for one file: a link, or another case on a disk that doesn't tell
// them apart. False when one isn't there.
async function isSameFile(a, b) {
  try {
    const [x, y] = await Promise.all([a, b].map((file) => fs.promises.stat(String(file), { bigint: true })));
    if (x.ino && y.ino) return x.dev === y.dev && x.ino === y.ino;
    // A file system without file numbers.
    const [realA, realB] = await Promise.all([a, b].map((file) => fs.promises.realpath(String(file))));
    return realA === realB;
  } catch {
    return false;
  }
}

// A photo that can't be overwritten is an answer, and the window says why.
async function orRefused(run) {
  try {
    return await run();
  } catch (err) {
    if (err.refused) return { refused: err.refused };
    throw err;
  }
}

function register({
  ipcMain, heldOriginals, encodeImageWithSourceMetadata, commands, services, catalog, agentBridge,
  refreshPausesMs = REFRESH_PAUSES_MS, answerAfterMs = ANSWER_AFTER_MS,
}) {
  const idsByPage = new WeakMap(); // webContents → the ids it holds

  ipcMain.handle("workspace:is-same-file", (_event, a, b) => isSameFile(a, b));

  // Which version of a file this is. Asked before the editor loads it, and
  // given back to hold-original.
  ipcMain.handle("workspace:file-version", (_event, file) => heldOriginals.versionOf(file));

  // → { id, path }: the copy, and what to call it by.
  ipcMain.handle("workspace:hold-original", ({ sender }, file, version) => orRefused(async () => {
    const held = await heldOriginals.hold(file, version);
    if (!idsByPage.has(sender)) {
      const ids = [];
      idsByPage.set(sender, ids);
      sender.once("destroyed", () => { for (const id of ids) void heldOriginals.release(id); });
    }
    idsByPage.get(sender).push(held.id);
    return held;
  }));

  ipcMain.handle("workspace:release-original", (_event, id) => heldOriginals.release(id));

  // Pixels and metadata come from the copy, the format from the file being replaced.
  // `quality`: what a lossy file is encoded at.
  async function render(held, { bytes, transform, original, quality = QUALITY } = {}) {
    if (original) return fs.promises.readFile(held.copy);
    if (bytes) {
      return encodeImageWithSourceMetadata(held.target, Buffer.from(bytes), held.copy, { quality });
    }
    if (!transform) throw new Error("Nothing to write");
    const { quarterTurns, freeAngle, flipX, flipY, crop, lattice } = transform;
    const pipeline = await services.saveFile.encodeRegion(
      { sourcePath: held.copy, quarterTurns, freeAngle, flipX, flipY, crop, lattice, quality, keepSource: true },
      held.format,
    );
    return pipeline.toBuffer();
  }

  // The catalog's record brought up to date; null when that can't be done.
  async function refresh(held) {
    const path = catalog.path();
    for (let i = 0; ; i += 1) {
      try {
        const taken = await commands.refreshOverwritten(held.original, {
          asWas: held.takenIn ? null : held.copy, patient: i > 0,
        });
        held.takenIn = true;
        return taken;
      } catch (err) {
        console.warn("[overwrite] the catalog was not refreshed:", err?.message || err);
      }
      if (i >= refreshPausesMs.length) return null;
      await pause(refreshPausesMs[i]);
      if (catalog.path() !== path) return null; // another library is open
    }
  }

  // edit: { bytes }, what the canvas rendered (a PNG for a WebP: it is encoded
  // here); { transform }, what the fast path renders ({ quarterTurns, freeAngle,
  // flipX, flipY, crop, lattice }); either with the `quality` a lossy file is
  // encoded at, 92 where none is given; or { original: true }, the file as it
  // was opened, byte for byte.
  // → { path, catalog }: `catalog` null when it still has the photo as it was.
  ipcMain.handle("workspace:overwrite-original", (_event, id, edit) => orRefused(async () => {
    const { held, takenIn } = await heldOriginals.inTurn(id, async (hold) => {
      const output = await render(hold, edit);
      // From here to the end of the refresh: the folder watcher and the grid,
      // which read a changed file as a new one, leave this one to it.
      const done = heldOriginals.startTakingIn(hold);
      try {
        await replaceFile(hold.target, output, { beforeRename: () => heldOriginals.assertAsLeft(hold) });
        await heldOriginals.noteWritten(hold);
      } catch (err) {
        done();
        throw err;
      }
      return { held: hold, takenIn: done };
    });

    // The photo is saved whatever comes of this.
    let answered = false;
    const refreshing = refresh(held).then((taken) => {
      takenIn();
      if (answered && taken?.asset_id) agentBridge.broadcastCatalogChanged("assets", { reason: "overwrite", ids: [taken.asset_id] });
      return taken;
    });
    heldOriginals.keepFor(held, refreshing);
    const taken = await within(answerAfterMs, refreshing);
    answered = true;
    return { path: held.original, catalog: taken ?? null };
  }));
}

module.exports = { register, isSameFile };
