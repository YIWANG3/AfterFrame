// Asset-level IPC: quick-register (after a save), delete-image-assets, and the
// cross-platform "reveal in Finder/Explorer".

const { withCatalog } = require("./guard");
const { removeFromLibrary } = require("../derivedFiles");
const { deleteFromDisk } = require("../deleteFromDisk");
const { collectionExporter } = require("../collectionExport");
const { createPhotoExporter } = require("../photoExport");
const { transferFiles } = require("../fileTransfer");
const { createRevealer } = require("../revealFiles");
const { selectInExplorer } = require("../revealWindows");
const originals = require("../media/originalFiles");

function register({ ipcMain, services, shell, dialog, BrowserWindow, platform, nativeBin, commands, media: { addAllowedMediaDir, isAllowedMediaPathLoaded }, catalog: { state: getCatalogState }, getUserDataPath, t }) {
  const fs = require("node:fs");
  const path = require("node:path");
  const { rawEditSource } = require("../rawEditSource").createRawEditSource({ commands, getUserDataPath, addAllowedMediaDir });
  const photos = createPhotoExporter({
    getCatalogState, getUserDataPath, rawEditSource, isAllowed: isAllowedMediaPathLoaded,
    readSharingFields: commands.readSharingFields, fileLocation: commands.fileLocation,
    transcodeImage: commands.transcodeImage, encodeCopy: (...args) => services.saveFile.encodeCopy(...args),
  });
  ipcMain.handle("workspace:inspect-photo-export", (_event, sources) => photos.inspectBatch(sources));
  ipcMain.handle("workspace:measure-photo-export", (_event, options) => photos.measure(options));
  const windows = new WeakSet();
  ipcMain.handle("workspace:preview-photo-export", ({ sender }, options) => {
    const owner = sender.id;
    if (!windows.has(sender)) {
      windows.add(sender);
      sender.once("destroyed", () => photos.clearPreview(owner));
      sender.on("render-process-gone", () => photos.clearPreview(owner));
      sender.on("did-start-loading", () => photos.clearPreview(owner));
    }
    return photos.preview(options, owner);
  });
  ipcMain.handle("workspace:export-photo-copy", ({ sender }, options) => photos.write(options, sender.id));
  ipcMain.handle("workspace:is-photo-preview-current", ({ sender }, id) => photos.isCurrent(id, sender.id));
  ipcMain.handle("workspace:cancel-photo-export", (_event, id) => photos.cancel(id));
  const exporter = collectionExporter({
    getCatalogState, commands, rawEditSource, processAndSave: (opts) => services.saveFile.processAndSave(opts),
  });
  ipcMain.handle("workspace:plan-collection-export", withCatalog(getCatalogState, null, exporter.plan));
  ipcMain.handle("workspace:export-collection-item", exporter.write);
  // t() returns a translator bound to the current locale.
  const tr = () => t();

  // Show in Finder (../revealFiles.js). A moved or deleted original reveals
  // nothing and answers false, rather than opening Finder with nothing
  // selected.
  let fileDragAddon;
  const reveal = createRevealer({
    shell, platform, exists: originals.exists,
    loadAddon: () => {
      if (fileDragAddon === undefined) {
        fileDragAddon = null;
        try { fileDragAddon = require(path.join(nativeBin || "", "file-drag.node")); } catch (err) { console.warn("[reveal] addon unavailable:", err?.message || err); }
      }
      return fileDragAddon;
    },
    selectInExplorer,
    log: process.env.AFTERFRAME_REVEAL_LOG, appendFile: fs.appendFileSync,
  });
  ipcMain.handle("workspace:reveal", (_event, targetPath) => reveal(targetPath ? [targetPath] : []));
  // Several photos, every one selected.
  ipcMain.handle("workspace:reveal-paths", (_event, paths) => reveal(Array.isArray(paths) ? paths : []));

  // Full-library missing-file sweep (File ▸ Verify Files menu action).
  ipcMain.handle("workspace:verify-assets", withCatalog(getCatalogState, null, (_event, options) => commands.verifyAssets(options || {})));

  // Same-shot RAW+JPG pairs: shown as one photo or two (a catalog setting).
  ipcMain.handle("workspace:raw-pairs-status", withCatalog(getCatalogState, null, () => commands.rawPairsStatus()));
  ipcMain.handle("workspace:set-raw-pairs-mode", withCatalog(getCatalogState, null, (_event, mode) => commands.setRawPairsMode(mode)));
  ipcMain.handle("workspace:notice-raw-pairs", withCatalog(getCatalogState, null, () => commands.noticeRawPairs()));

  // "Add RAW Sources" left a match to confirm (pending_confirmation): the
  // Inspector confirms it, or says it is not this photo's RAW.
  ipcMain.handle("workspace:confirm-raw-source", withCatalog(getCatalogState, null, (_event, imagePath, rawAssetId) =>
    commands.confirmMatch({ imagePath, rawAssetId })));
  ipcMain.handle("workspace:reject-raw-source", withCatalog(getCatalogState, null, (_event, imagePath, rawAssetId) =>
    commands.rejectMatch({ imagePath, rawAssetId })));
  ipcMain.handle("workspace:unlink-raws", withCatalog(getCatalogState, null, (_event, request) => commands.unlinkRaws(request || {})));
  ipcMain.handle("workspace:undo-unlink-raws", withCatalog(getCatalogState, null, (_event, batch) => commands.undoUnlinkRaws(batch)));
  ipcMain.handle("workspace:rematch-raws", withCatalog(getCatalogState, null, (_event, assetIds) => commands.rematchRaws(assetIds)));
  ipcMain.handle("workspace:raw-sources", withCatalog(getCatalogState, null, () => commands.rawSources()));
  ipcMain.handle("workspace:remove-raw-source", withCatalog(getCatalogState, null, (_event, sourcePath) => commands.removeRawSource(sourcePath)));

  // Relink a missing asset to a new on-disk location. With no newPath we open a
  // native file picker. Returns the sidecar result verbatim, including the
  // {status:"fingerprint_mismatch"} case so the renderer can confirm + retry.
  ipcMain.handle("workspace:relink-asset", withCatalog(getCatalogState, null, async (_event, options) => {
    const opts = options || {};
    if (!opts.assetId) return null;
    const catalogPath = getCatalogState().currentCatalogPath;
    let newPath = opts.newPath;
    if (!newPath) {
      const parent = BrowserWindow.getFocusedWindow();
      const translate = tr();
      const result = await dialog.showOpenDialog(parent, {
        title: translate("dialog.relinkTitle"),
        properties: ["openFile"],
        message: translate("dialog.relinkMessage"),
      });
      if (result.canceled || !result.filePaths?.length) return { status: "cancelled" };
      // Another library was opened meanwhile, and may hold the same photo under the same id:
      // the file was picked for the first one's.
      if (getCatalogState().currentCatalogPath !== catalogPath) return { status: "cancelled" };
      newPath = result.filePaths[0];
    }
    const outcome = await commands.relinkAsset({ assetId: opts.assetId, newPath, force: !!opts.force });
    // Let media:// load the relinked original right away.
    if (outcome?.status === "relinked" && outcome.new_path) {
      addAllowedMediaDir(path.dirname(outcome.new_path));
    }
    return outcome;
  }));

  // The Missing view's batch relink: the given assets, looked for under a
  // folder the user picks (or `folder`, when the caller has one). Returns the
  // sidecar's counts, or {status:"cancelled"}.
  ipcMain.handle("workspace:relink-from-folder", withCatalog(getCatalogState, null, async (_event, options) => {
    const opts = options || {};
    const assetIds = [...new Set((opts.assetIds || []).filter(Boolean).map(String))];
    if (!assetIds.length) return null;
    let folder = opts.folder;
    if (!folder) {
      const translate = tr();
      const result = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow(), {
        title: translate("dialog.relinkFolderTitle"),
        properties: ["openDirectory"],
        message: translate("dialog.relinkFolderMessage"),
      });
      if (result.canceled || !result.filePaths?.length) return { status: "cancelled" };
      folder = result.filePaths[0];
    }
    const outcome = await commands.relinkFromFolder({ folder, assetIds });
    for (const dir of new Set((outcome?.items || []).filter((item) => item.new_path).map((item) => path.dirname(item.new_path)))) {
      addAllowedMediaDir(dir);
    }
    return outcome;
  }));

  // Copy Files To… / Move Files To… (../fileTransfer.js) on a collection
  // (`collectionId`) or on the photos selected in the gallery (`assetIds`):
  // asks for the folder unless `folder` says, then copies or moves the files
  // of those photos there, telling the window how far it got. Returns the
  // counts, {status:"cancelled"}, {status:"empty"} (nothing to take) or
  // {status:"inside_catalog"} (a folder inside the library).
  ipcMain.handle("workspace:transfer-files", withCatalog(getCatalogState, null, async (event, options) => {
    const opts = options || {};
    const mode = opts.mode === "move" ? "move" : "copy";
    const assetIds = Array.isArray(opts.assetIds) ? opts.assetIds.filter(Boolean) : [];
    if (!opts.collectionId && !assetIds.length) return null;
    const catalogPath = getCatalogState().currentCatalogPath;
    const entries = opts.collectionId ? await commands.collectionFiles(opts.collectionId) : await commands.assetFiles(assetIds);
    if (!entries?.length) return { status: "empty" };
    let folder = opts.folder;
    if (!folder) {
      const translate = tr();
      const result = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow(), {
        title: translate(mode === "move" ? "dialog.moveFilesTitle" : "dialog.copyFilesTitle"),
        buttonLabel: translate(mode === "move" ? "dialog.moveFilesButton" : "dialog.copyFilesButton"),
        properties: ["openDirectory", "createDirectory"],
      });
      if (result.canceled || !result.filePaths?.length) return { status: "cancelled" };
      folder = result.filePaths[0];
    }
    let last = 0;
    try {
      const outcome = await transferFiles({
        entries,
        dest: folder,
        mode,
        catalogPath,
        relinkMoved: (moves) => getCatalogState().currentCatalogPath === catalogPath
          ? commands.relinkMoved(moves) : null,
        onProgress: (progress) => {
          // A few times a second is enough for a toast.
          const now = Date.now();
          if (progress.done < progress.total && now - last < 150) return;
          last = now;
          if (!event.sender.isDestroyed()) event.sender.send("workspace:transfer-progress", progress);
        },
      });
      // The moved originals load from their new folder right away.
      if (mode === "move") addAllowedMediaDir(outcome.dest);
      return { status: "done", ...outcome };
    } catch (err) {
      if (err?.code === "INSIDE_CATALOG") return { status: "inside_catalog" };
      throw err;
    }
  }));

  // Folders taken out of the library: imports stop going over them (#789).
  ipcMain.handle("workspace:forget-roots", withCatalog(getCatalogState, null, (_event, paths) =>
    (Array.isArray(paths) && paths.length ? commands.forgetRoots(paths.map(String)) : null)));

  // Folders on disk (docs/collections-and-folders-design.md §5): the tree,
  // and a moved one located. Locate asks where it went unless `folder` says.
  // The tree says which library it is of: another can be open when it comes.
  ipcMain.handle("workspace:list-folders", withCatalog(getCatalogState, { folders: [] }, async () => {
    const { currentCatalogPath: catalogPath } = getCatalogState();
    return { ...(await commands.listFolders()), catalogPath };
  }));
  ipcMain.handle("workspace:locate-folder", withCatalog(getCatalogState, null, async (_event, options) => {
    const opts = options || {};
    if (!opts.old) return null;
    let folder = opts.folder;
    if (!folder) {
      const translate = tr();
      const result = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow(), {
        title: translate("dialog.locateFolderTitle"),
        properties: ["openDirectory"],
        // The main process's t() has no interpolation.
        message: translate("dialog.locateFolderMessage").replace("{{name}}", path.basename(String(opts.old))),
      });
      if (result.canceled || !result.filePaths?.length) return { status: "cancelled" };
      folder = result.filePaths[0];
    }
    const outcome = await commands.locateFolder({ old: opts.old, folder });
    for (const dir of new Set((outcome?.items || []).filter((item) => item.new_path).map((item) => path.dirname(item.new_path)))) {
      addAllowedMediaDir(dir);
    }
    return outcome;
  }));

  // The picture the editor edits a RAW from (../rawEditSource.js): its HD
  // preview when that is the RAW's full size, else a full-size render.
  // `neutral`: always the full render, never the camera's embedded JPEG — the
  // LUT page grades Apple's rendering of the RAW, without the camera's look
  // (docs/lut-plan.md). { path, full, renderer } or null when there is no RAW
  // to read; renderer is "image-io" / "libraw" for a render, null for the HD.
  const region = require("../rawZoomRegion").createRawZoomRegion({ platform, nativeBin, commands, getUserDataPath });
  ipcMain.handle("workspace:raw-zoom-region", withCatalog(getCatalogState, null, (_event, options) => region(options)));
  ipcMain.handle("workspace:raw-edit-source", (_event, options) => rawEditSource(options));

  ipcMain.handle("workspace:open-external", (_event, url) => {
    if (!url || typeof url !== "string") return false;
    // Only allow http(s) so a misuse can't, e.g., launch file:// or javascript:.
    if (!/^https?:\/\//i.test(url)) return false;
    shell.openExternal(url);
    return true;
  });

  // options: { collageSourceIds, editRecipe } (commands.quickRegister).
  ipcMain.handle("workspace:quick-register", async (_event, imagePath, originPath, options) => {
    if (!imagePath) return null;
    // The renderer will media:// this file right after registering it.
    addAllowedMediaDir(path.dirname(imagePath));
    const { collageSourceIds, editRecipe } = options ?? {};
    return await commands.quickRegister({ imagePath, originPath, collageSourceIds, editRecipe });
  });

  // Cheap watched-dir catch-up check (startup): returns only media files not yet
  // in the catalog (and not user-deleted). No EXIF/matching — the renderer then
  // imports just the new files, so an unchanged library shows no import at all.
  ipcMain.handle("workspace:scan-new-media", async (_event, dirs) => {
    const ds = [...new Set((dirs || []).filter(Boolean))];
    if (!ds.length) return { new_files: [], scanned: 0 };
    return await commands.scanNewMedia(ds) || { new_files: [], scanned: 0 };
  });

  // Both deletes take what somebody was asked about: `catalogPath`, the
  // library it was asked in; `files`, each photo's files then ({ assetId:
  // [path, …] }); and `only`: "rejected", or "missing", if that is why they
  // go. The question can stay open for long. A photo that is another now, or
  // in another library, is kept, and the answer says so.
  const isOpen = (catalogPath) => (catalogPath || null) === (getCatalogState().currentCatalogPath || null);

  // Remove from Library: the records go, the files stay, except the ones
  // AfterFrame made inside the catalog (../derivedFiles.js), which go to the Trash.
  ipcMain.handle("workspace:delete-image-assets", async (_event, { assetIds, files, only, catalogPath } = {}) => {
    const ids = [...new Set((assetIds || []).filter(Boolean))];
    if (!ids.length || !isOpen(catalogPath)) return { removed: [], kept: ids };
    return await removeFromLibrary({ commands, assetIds: ids, files, only, catalogPath, trashItem: (file) => shell.trashItem(file) });
  });

  // Delete from disk: the originals to the OS trash (recoverable), then the
  // photos out of the catalog; never a photo whose drive isn't connected, nor
  // one whose file the Trash refused (../deleteFromDisk.js). With `permanent:
  // true` (only after the renderer's second confirmation when a volume has no
  // Trash, e.g. SMB/NAS), unlinks exactly the files that confirmation named,
  // `files` again.
  ipcMain.handle("workspace:delete-image-assets-from-disk", async (_event, { assetIds, files, only, catalogPath, permanent } = {}) => deleteFromDisk({
    commands, assetIds, files, only,
    isCurrent: () => isOpen(catalogPath),
    permanent: Boolean(permanent),
    trashItem: (file) => shell.trashItem(file),
  }));
  return { clearPhotoPreview: () => photos.clearPreview(), photos };
}

module.exports = { register };
