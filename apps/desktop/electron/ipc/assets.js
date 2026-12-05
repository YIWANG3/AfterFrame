// Asset-level IPC: quick-register (after a save), delete-image-assets, and the
// cross-platform "reveal in Finder/Explorer".

const { withCatalog } = require("./guard");
const { removeFromLibrary } = require("../derivedFiles");
const { transferFiles } = require("../fileTransfer");
const { createRevealer } = require("../revealFiles");
const { selectInExplorer } = require("../revealWindows");

function register({ ipcMain, shell, dialog, BrowserWindow, platform, nativeBin, commands, media: { addAllowedMediaDir }, catalog: { state: getCatalogState }, getUserDataPath, t }) {
  const fs = require("node:fs");
  const path = require("node:path");
  const { cacheName, fullRenderNeeded, pruneCache, readRenderer, writeRenderer } = require("../rawEditSource");
  // t() returns a translator bound to the current locale.
  const tr = () => t();

  // Show in Finder (../revealFiles.js). A moved or deleted original reveals
  // nothing and answers false, rather than opening Finder with nothing
  // selected.
  let fileDragAddon;
  const reveal = createRevealer({
    shell, platform, exists: (file) => fs.existsSync(file),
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

  // Relink a missing asset to a new on-disk location. With no newPath we open a
  // native file picker. Returns the sidecar result verbatim, including the
  // {status:"fingerprint_mismatch"} case so the renderer can confirm + retry.
  ipcMain.handle("workspace:relink-asset", async (_event, options) => {
    const opts = options || {};
    if (!opts.assetId) return null;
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
      newPath = result.filePaths[0];
    }
    const outcome = await commands.relinkAsset({ assetId: opts.assetId, newPath, force: !!opts.force });
    // Let media:// load the relinked original right away.
    if (outcome?.status === "relinked" && outcome.new_path) {
      addAllowedMediaDir(path.dirname(outcome.new_path));
    }
    return outcome;
  });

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
        catalogPath: getCatalogState().currentCatalogPath,
        relinkMoved: (moves) => commands.relinkMoved(moves),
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

  // Folders on disk (docs/collections-and-folders-design.md §5): the tree,
  // and a moved one located. Locate asks where it went unless `folder` says.
  ipcMain.handle("workspace:list-folders", withCatalog(getCatalogState, { folders: [] }, () => commands.listFolders()));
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
  // LUT tool grades Apple's rendering of the RAW, without the camera's look
  // (docs/lut-plan.md). { path, full, renderer } or null when there is no RAW
  // to read; renderer is "image-io" / "libraw" for a render, null for the HD.
  ipcMain.handle("workspace:raw-edit-source", async (_event, options) => {
    const rawPath = options?.path ? String(options.path) : "";
    if (!rawPath || !fs.existsSync(rawPath)) return null;
    const hdPath = options?.hdPath ? String(options.hdPath) : "";
    if (!options?.neutral && hdPath && fs.existsSync(hdPath)) {
      const sharp = require("../sharp");
      const hdSize = await sharp(hdPath).metadata().catch(() => null);
      if (!fullRenderNeeded(hdSize, { width: options.width, height: options.height })) return { path: hdPath, full: false };
    }
    if (!getUserDataPath) return hdPath ? { path: hdPath, full: false } : null;
    const dir = path.join(getUserDataPath(), "raw-edit-cache");
    const target = path.join(dir, cacheName(rawPath, fs.statSync(rawPath)));
    let renderer;
    if (fs.existsSync(target)) {
      const now = new Date();
      fs.utimesSync(target, now, now); // most recently used
      renderer = readRenderer(target);
    } else {
      try {
        renderer = (await commands.renderRawFull(rawPath, target))?.renderer || null;
        if (renderer) writeRenderer(target, renderer);
      } catch (err) {
        // The HD is still something to edit; a render that failed is no reason
        // to keep the editor from opening. Its size goes with it, so the editor
        // can say a save will have that many pixels and not the RAW's (a JPEG
        // XL DNG on Windows, whose LibRaw has no JPEG XL decoder).
        console.warn("[workspace:raw-edit-source] full render failed:", err?.message || err);
        if (!hdPath) return null;
        const hdSize = await require("../sharp")(hdPath).metadata().catch(() => null);
        return {
          path: hdPath, full: false, renderer: null, error: String(err?.message || err),
          width: hdSize?.width || null, height: hdSize?.height || null,
        };
      }
      pruneCache(dir);
    }
    addAllowedMediaDir(dir);
    return { path: target, full: true, renderer };
  });

  ipcMain.handle("workspace:open-external", (_event, url) => {
    if (!url || typeof url !== "string") return false;
    // Only allow http(s) so a misuse can't, e.g., launch file:// or javascript:.
    if (!/^https?:\/\//i.test(url)) return false;
    shell.openExternal(url);
    return true;
  });

  ipcMain.handle("workspace:quick-register", async (_event, imagePath, originPath, collageSourceIds) => {
    if (!imagePath) return null;
    // The renderer will media:// this file right after registering it.
    addAllowedMediaDir(path.dirname(imagePath));
    return await commands.quickRegister({ imagePath, originPath, collageSourceIds });
  });

  // Cheap watched-dir catch-up check (startup): returns only media files not yet
  // in the catalog (and not user-deleted). No EXIF/matching — the renderer then
  // imports just the new files, so an unchanged library shows no import at all.
  ipcMain.handle("workspace:scan-new-media", async (_event, dirs) => {
    const ds = [...new Set((dirs || []).filter(Boolean))];
    if (!ds.length) return { new_files: [], scanned: 0 };
    return await commands.scanNewMedia(ds) || { new_files: [], scanned: 0 };
  });

  // Remove from Library: the records go, the files stay, except the ones
  // AfterFrame made inside the catalog (../derivedFiles.js), which go to the Trash.
  ipcMain.handle("workspace:delete-image-assets", async (_event, assetIds) => {
    const ids = [...new Set((assetIds || []).filter(Boolean))];
    if (!ids.length) return [];
    return await removeFromLibrary({
      commands, assetIds: ids,
      catalogPath: getCatalogState().currentCatalogPath,
      trashItem: (file) => shell.trashItem(file),
    });
  });

  // Delete from disk: move the originals to the OS trash (recoverable), THEN
  // drop them from the catalog. Trashing first means the file is already gone
  // when the sidecar delete runs, so no tombstone is written (none is needed —
  // a trashed file can't reappear in a watched dir). Paths come from the
  // renderer (it has image_path per asset); we still trash defensively.
  ipcMain.handle("workspace:delete-image-assets-from-disk", async (_event, payload) => {
    const ids = [...new Set((payload?.assetIds || []).filter(Boolean))];
    if (!ids.length) return { deleted: [], trashed: 0, failed: [] };
    // A merged RAW+JPG pair is one photo: its RAW goes to the trash with it.
    const pairs = await commands.rawPairFiles(ids).catch(() => []);
    const paths = [...new Set([...(payload?.paths || []), ...(pairs || []).map((pair) => pair.raw_path)].filter(Boolean))];
    const failed = [];
    let trashed = 0;
    for (const p of paths) {
      try {
        if (fs.existsSync(p)) {
          await shell.trashItem(p);
          trashed += 1;
        }
      } catch (err) {
        failed.push({ path: p, error: err?.message || String(err) });
      }
    }
    const deleted = await commands.deleteImageAssets(ids);
    return { deleted, trashed, failed };
  });
}

module.exports = { register };
