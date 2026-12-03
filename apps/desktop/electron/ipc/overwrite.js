// Overwrite: the editor's edit written back over the file it opened. The file
// is replaced in one step (../atomicReplace.js), from the copy of it the
// editor holds meanwhile (../heldOriginals.js), so a second overwrite starts
// from the original's pixels again.

const { replaceFile } = require("../atomicReplace");

// What every save encodes at (./saveFile.js).
const QUALITY = 92;

function register({ ipcMain, heldOriginals, encodeImageWithSourceMetadata, commands, services }) {
  const idsByPage = new WeakMap(); // webContents → the ids it holds

  // → { id, path }: the copy, and what to call it by.
  ipcMain.handle("workspace:hold-original", async ({ sender }, file) => {
    const held = await heldOriginals.hold(file);
    if (!idsByPage.has(sender)) {
      const ids = [];
      idsByPage.set(sender, ids);
      sender.once("destroyed", () => { for (const id of ids) void heldOriginals.release(id); });
    }
    idsByPage.get(sender).push(held.id);
    return held;
  });

  ipcMain.handle("workspace:release-original", (_event, id) => heldOriginals.release(id));

  // edit: { bytes }, what the canvas rendered, or { transform }, what the fast
  // path renders ({ quarterTurns, freeAngle, flipX, flipY, crop }). Pixels and
  // metadata come from the copy, the format from the file being replaced.
  ipcMain.handle("workspace:overwrite-original", (_event, id, edit) => heldOriginals.inTurn(id, async (held) => {
    const { bytes, transform } = edit || {};
    if (!bytes && !transform) throw new Error("Nothing to write");
    let output;
    if (bytes) {
      output = await encodeImageWithSourceMetadata(held.target, Buffer.from(bytes), held.copy, { quality: QUALITY });
    } else {
      const { quarterTurns, freeAngle, flipX, flipY, crop } = transform;
      const pipeline = await services.saveFile.encodeRegion(
        { sourcePath: held.copy, quarterTurns, freeAngle, flipX, flipY, crop, quality: QUALITY },
        held.format,
      );
      output = await pipeline.toBuffer();
    }
    await replaceFile(held.target, output);

    // Before the folder watcher reports the change: it finds the catalog up to
    // date then and imports nothing. The photo is saved whatever comes of it.
    let catalog = null;
    try {
      catalog = await commands.refreshOverwritten(held.original);
    } catch (err) {
      console.warn("[overwrite] the catalog was not refreshed:", err?.message || err);
    }
    return { path: held.original, catalog };
  }));
}

module.exports = { register };
