// Overwrite: the editor's edit written back over the file it opened. The file
// is replaced in one step (../atomicReplace.js), from the copy of it the
// editor holds meanwhile (../heldOriginals.js), so a second overwrite starts
// from the original's pixels again. A saved file that is edited again from the
// photo it was made of is replaced the same way, by what a Save As of that edit
// would write (`from`).

const fs = require("node:fs");
const { replaceFile } = require("../atomicReplace");
const { writtenAs } = require("../editRecipes");
const { within } = require("../within");
const { DEFAULT_QUALITY } = require("../../shared/saveQuality.mjs");

// The catalog can be busy for a while (an import writes to it). Asked again
// after these pauses, by a process that waits its turn the way a job does; the
// window is answered before that.
const REFRESH_PAUSES_MS = [2_000, 10_000, 30_000];
const ANSWER_AFTER_MS = 20_000;

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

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
      // The page is gone, or loaded again: it knows of none of them.
      const releaseAll = () => { for (const id of ids.splice(0)) void heldOriginals.release(id); };
      sender.once("destroyed", releaseAll);
      sender.on("render-process-gone", releaseAll);
      sender.on("did-start-navigation", (_e, _url, isInPlace, isMainFrame) => { if (isMainFrame && !isInPlace) releaseAll(); });
    }
    idsByPage.get(sender).push(held.id);
    return held;
  }));

  ipcMain.handle("workspace:release-original", (_event, id) => heldOriginals.release(id));

  // Pixels and metadata come from the copy, or from `from`'s files, the format from the
  // file being replaced. `quality`: what a lossy file is encoded at.
  async function render(held, { bytes, transform, original, from = null, quality = DEFAULT_QUALITY } = {}) {
    if (original) {
      // The copy is the saved file, not the photo without its edit.
      if (from) throw new Error("A file edited from its original can't be put back as it was opened");
      return fs.promises.readFile(held.copy);
    }
    if (bytes) {
      return encodeImageWithSourceMetadata(held.target, Buffer.from(bytes), from?.path ?? held.copy, {
        quality, ...(from ? { ofAnotherFile: true, exifPath: from.metadataPath ?? null } : null),
      });
    }
    if (!transform) throw new Error("Nothing to write");
    const { quarterTurns, freeAngle, flipX, flipY, crop, lattice } = transform;
    const region = { quarterTurns, freeAngle, flipX, flipY, crop, lattice, quality };
    const pipeline = await (from
      ? services.saveFile.encodeCopy({ ...region, sourcePath: from.path, metadataPath: from.metadataPath }, held.format)
      : services.saveFile.encodeRegion({ ...region, sourcePath: held.copy, keepSource: true }, held.format));
    return pipeline.toBuffer();
  }

  // `from`'s files are still the ones the editor knows. The app's own picture of a RAW gets
  // another date whenever it is used, and its version is null: that it is there is all there
  // is to ask, and the RAW is held to its own.
  async function assertFrom({ path, version, metadataPath, metadataVersion }) {
    if (metadataPath) await heldOriginals.assertIs(metadataPath, metadataVersion);
    if (!metadataPath || version !== null) await heldOriginals.assertIs(path, version);
    else if (!(await heldOriginals.versionOf(path))) throw new Error(`Not a picture of this library: ${path}`);
  }

  // The catalog's record brought up to date, and the recipe with it; null when that can't
  // be done. A file has one refresh waiting, its newest overwrite's: an older one that was
  // turned away stops asking, or its recipe would come after the newer, and answers what
  // that one does.
  const waiting = new Map(); // target → { asWas, newer }

  function refresh(held, editRecipe) {
    const older = waiting.get(held.target);
    // The file as the catalog has read it: before the first overwrite it has not taken in.
    const own = { asWas: older ? older.asWas : held.takenIn ? null : held.copy, newer: null };
    waiting.set(held.target, own);
    const refreshing = ask(held, own, editRecipe).finally(() => { if (waiting.get(held.target) === own) waiting.delete(held.target); });
    if (older) older.newer = refreshing;
    return refreshing;
  }

  async function ask(held, own, editRecipe) {
    const path = catalog.path();
    for (let i = 0; ; i += 1) {
      try {
        const taken = await commands.refreshOverwritten(held.original, { asWas: own.asWas, patient: i > 0, editRecipe });
        held.takenIn = true;
        return own.newer ?? taken;
      } catch (err) {
        console.warn("[overwrite] the catalog was not refreshed:", err?.message || err);
      }
      if (!own.newer && i < refreshPausesMs.length) await pause(refreshPausesMs[i]);
      if (own.newer) return own.newer;
      if (i >= refreshPausesMs.length) return null;
      if (catalog.path() !== path) return null; // another library is open
    }
  }

  // edit: { bytes }, what the canvas rendered (a PNG for a WebP: it is encoded
  // here); { transform }, what the fast path renders ({ quarterTurns, freeAngle,
  // flipX, flipY, crop, lattice }); either with the `quality` a lossy file is
  // encoded at, DEFAULT_QUALITY where none is given; or { original: true }, the
  // file as it was opened, byte for byte. With the first two:
  //   from: { path, version, metadataPath, metadataVersion }, where the file is one that was
  //     saved, edited again from its photo: read from there and not from the copy, and
  //     written as a Save As of the edit is. path: the pixels; metadataPath: whose EXIF it
  //     has, where that is another file: the RAW they are a render of, the photo they are a
  //     repaint of; version, metadataVersion: what file-version answered of each before the
  //     editor loaded it, `version` null for a RAW's render
  //   recipe: the edit (shared/editRecipe.mjs createRecipe), to be the file's in the
  //     catalog; its `file` is filled in here with what was written
  // → { path, catalog, fingerprint, width, height }: `catalog` null when it still has the
  // photo as it was, else the refresh's answer; the rest, what was written.
  ipcMain.handle("workspace:overwrite-original", (_event, id, edit) => orRefused(async () => {
    const from = edit?.from ?? null;
    const { held, takenIn, written } = await heldOriginals.inTurn(id, async (hold) => {
      if (from) await assertFrom(from);
      const output = await render(hold, edit);
      // From here to the end of the refresh: the folder watcher and the grid,
      // which read a changed file as a new one, leave this one to it.
      const done = heldOriginals.startTakingIn(hold);
      try {
        await replaceFile(hold.target, output, {
          beforeRename: async () => {
            await heldOriginals.assertAsLeft(hold);
            if (from) await assertFrom(from); // read whole meanwhile
          },
        });
        const now = await writtenAs(hold.target);
        await heldOriginals.noteWritten(hold);
        return { held: hold, takenIn: done, written: now };
      } catch (err) {
        done();
        throw err;
      }
    });
    const editRecipe = edit?.recipe ? { ...edit.recipe, file: { ...edit.recipe.file, ...written } } : null;

    // The photo is saved whatever comes of this.
    let answered = false;
    const refreshing = refresh(held, editRecipe).then((taken) => {
      takenIn();
      if (answered && taken?.asset_id) agentBridge.broadcastCatalogChanged("assets", { reason: "overwrite", ids: [taken.asset_id] });
      return taken;
    });
    heldOriginals.keepFor(held, refreshing);
    const taken = await within(answerAfterMs, refreshing);
    answered = true;
    return { path: held.original, catalog: taken ?? null, ...written };
  }));
}

module.exports = { register };
