// Folders on disk (docs/collections-and-folders-design.md §5): the tree the
// sidebar's Folders section shows, and what a folder's menu does. The tree is
// the sidecar's, derived from the photos' paths (db/folders.py); it is asked
// again whenever the library may have changed (`refreshKey`), one ask at a
// time. While an import runs (`busy`) the library's counts change every few
// seconds; the tree is asked at most every 30 s then, and once more when the
// import ends (docs/review/2026-12-05-前后台资源争用梳理.md, B4). Nothing here
// changes a folder on disk except Move to Trash, which goes through the same
// path a photo's does. `catalogKey`: the library on screen; the one given back
// is the library the tree is of, still the last one's until the new tree comes.

import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import api from "../api";
import { choose } from "../components/confirm";
import { canHideLevel, folderName, hasChildren as folderHasChildren, isSynced, isWithin, withHiddenLevels } from "../components/diskFolderTree";
import { topmostPaths } from "../components/diskFolderCards";
import { createRefreshGate } from "./refreshGate";
import { usePref } from "./usePref";
import { folderBase } from "./workspaceLogic";
import { diskDeletedFiles, filesOfPhotos } from "./assetMutationLogic";
import { strings } from "../utils/prefs";

// How often the tree is asked again while an import runs.
export const BUSY_REFRESH_INTERVAL_MS = 30_000;

// What Move to Trash on a folder says it did (diskDeletedFiles).
const DELETED_TOAST = { trash: "diskFolders.trashed", permanent: "diskFolders.deletedPermanently", mixed: "diskFolders.deletedMixed" };

export default function useDiskFolders({ workspaceRef, pushToast, refreshKey, catalogKey = null, busy = false }) {
  const { t } = useTranslation("nav");
  const { t: tApp } = useTranslation("app");
  const [{ folders, catalog }, setTree] = useState({ folders: [], catalog: null });
  const [watchedDirs, setWatchedDirs] = useState([]);
  const loadIdRef = useRef(0);
  // The latest: an action can end, and ask, after the library changed.
  const catalogKeyRef = useRef(catalogKey);
  catalogKeyRef.current = catalogKey;
  // The top levels the user hid (Lightroom's Hide This Parent), by path, a
  // remembered choice of this Mac. The sidebar and the manager show the tree
  // without them; Sync All and a folder's own menu still work on the whole.
  const [hiddenLevels, setHiddenLevels] = usePref("sidebar.diskFolderHiddenLevels", [], strings);
  const shown = useMemo(() => withHiddenLevels(folders, hiddenLevels), [folders, hiddenLevels]);

  async function refresh() {
    if (!api.has("listFolders")) return;
    const id = ++loadIdRef.current;
    const catalog = catalogKeyRef.current;
    const [tree, watched] = await Promise.all([
      Promise.resolve(api.listFolders()).catch(() => null),
      api.has("getWatchedDirs") ? Promise.resolve(api.getWatchedDirs()).catch(() => []) : [],
    ]);
    if (id !== loadIdRef.current) return;
    setTree({ folders: tree?.folders || [], catalog });
    setWatchedDirs(watched || []);
  }

  // The asks that follow the library's changes. (An action below that
  // changed the folders asks itself, at once.)
  const gateRef = useRef(null);
  const refreshForGate = useEffectEvent(() => refresh());
  useEffect(() => {
    const gate = createRefreshGate({ run: () => refreshForGate(), intervalMs: BUSY_REFRESH_INTERVAL_MS });
    gateRef.current = gate;
    return () => gate.stop();
  }, []);
  useEffect(() => {
    gateRef.current?.setBusy(busy);
  }, [busy]);
  useEffect(() => {
    gateRef.current?.request();
  }, [refreshKey]);

  const fail = (error) => pushToast?.({ title: t("diskFolders.failed"), message: String(error?.message || error), tone: "error", ttl: 7000 });

  // Every photo of a folder and the ones below it, as the gallery lists them.
  async function photosOf(path) {
    const rows = [];
    for (let offset = 0; ; offset += 500) {
      const page = await api.browseImages({ status: "all", base: folderBase(path, true), limit: 500, offset });
      for (const row of page || []) rows.push({ asset_id: row.asset_id, image_path: row.image_path, pair_raw_path: row.pair_raw_path });
      if (!page || page.length < 500) break;
    }
    return rows;
  }

  // A folder that moved: where is it now? Its photos are relinked to the same
  // places there, each checked by its content.
  async function locate(folder) {
    try {
      const result = await api.locateFolder({ old: folder.path });
      if (!result || result.status === "cancelled") return;
      const rest = [
        result.not_found ? t("missingView.notFound", { count: result.not_found }) : null,
        result.mismatch ? t("missingView.mismatch", { count: result.mismatch }) : null,
        result.in_use ? t("missingView.inUse", { count: result.in_use }) : null,
      ].filter(Boolean);
      pushToast?.({
        title: result.relinked ? t("missingView.relinked", { count: result.relinked }) : t("missingView.relinkedNone"),
        message: rest.length ? rest.join(" · ") : undefined,
        tone: result.relinked ? undefined : "error",
        ttl: rest.length ? 8000 : 4000,
      });
      await workspaceRef.current.refreshAll({ preserveView: true });
      await refresh();
    } catch (error) {
      fail(error);
    }
  }

  // The chosen folders that are not inside another chosen one: a folder's
  // photos include those below it, so those are already covered.
  const topmost = (list) => {
    const keep = new Set(topmostPaths(list.map((folder) => folder.path)));
    return list.filter((folder, index) => keep.has(folder.path) && list.findIndex((other) => other.path === folder.path) === index);
  };

  // Sync: what left the folders is marked missing, what arrived is imported
  // (a moved photo keeps its record, db.maintenance.claim_moved_original).
  // `asCount`: the toast says how many (Sync All), even for one.
  async function syncMany(list, { asCount = false } = {}) {
    const chosen = topmost(list || []);
    if (!chosen.length) return;
    try {
      let missing = 0;
      for (const folder of chosen) missing += (await api.verifyAssets({ under: folder.path }))?.newly_missing || 0;
      pushToast?.({
        title: chosen.length === 1 && !asCount ? t("diskFolders.synced", { name: chosen[0].name }) : t("diskFolders.syncedAll", { count: chosen.length }),
        message: missing ? t("diskFolders.syncedMissing", { count: missing }) : undefined,
        ttl: 4000,
      });
      // Asked now: the tree's `exists` is from when it was listed.
      const paths = chosen.map((folder) => folder.path);
      const there = api.has("statDirs") ? (await api.statDirs(paths)) || [] : chosen.filter((folder) => folder.exists).map((folder) => folder.path);
      if (there.length) await workspaceRef.current.addImagesFromPaths(there, { auto: true });
      else await workspaceRef.current.refreshAll({ preserveView: true });
      await refresh();
    } catch (error) {
      fail(error);
    }
  }
  const sync = (folder) => syncMany([folder]);
  // Every folder at once: each top folder checked and imported again.
  const syncAll = () => syncMany(folders.filter((folder) => folder.parent == null), { asCount: true });

  // Auto-sync is the folder being watched (electron/watcher.js).
  async function setAutoSyncMany(list, on) {
    const chosen = topmost(list || []).filter((folder) => (on ? folder.exists && !isSynced(folder.path, watchedDirs) : isSynced(folder.path, watchedDirs)));
    if (!chosen.length) return;
    try {
      if (on) {
        for (const folder of chosen) await api.addWatchedDir(folder.path);
        pushToast?.({
          title: chosen.length === 1 ? t("diskFolders.autoSyncOnToast", { name: chosen[0].name }) : t("diskFolders.autoSyncOnToastMany", { count: chosen.length }),
          ttl: 4000,
        });
      } else {
        // Off is the watched folder that covers each: itself, or one above it.
        const covering = new Set(watchedDirs.filter((dir) => chosen.some((folder) => isSynced(folder.path, [dir]))));
        for (const dir of covering) await api.removeWatchedDir(dir);
      }
      await refresh();
    } catch (error) {
      fail(error);
    }
  }
  const setAutoSync = (folder, on) => setAutoSyncMany([folder], on);

  // A one-time snapshot: a collection per folder holding its photos now, and
  // never following the disk afterwards. With folders under them, grouped by
  // subfolder or all in one, the same choice a Finder drop asks (once for
  // all of them).
  async function saveManyAsCollections(list) {
    const chosen = topmost(list || []);
    if (!chosen.length) return;
    let mirror = false;
    const nested = chosen.filter((folder) => folderHasChildren(folders, folder.path));
    if (nested.length) {
      const choice = await choose({
        title: chosen.length === 1 ? t("diskFolders.saveTitle", { name: chosen[0].name }) : t("diskFolders.saveTitleMany", { count: chosen.length }),
        choices: [
          { id: "flat", label: t("folders.dropFlatten") },
          { id: "mirror", label: t("folders.dropKeepSubfolders") },
        ],
        cancelLabel: tApp("cancel"),
      });
      if (!choice) return;
      mirror = choice === "mirror";
    }
    try {
      for (const folder of chosen) {
        const made = await workspaceRef.current.createCollection(folder.name);
        if (!made?.collection_id) continue;
        await api.collectionAddPaths(made.collection_id, [folder.path], { mirror });
      }
      await workspaceRef.current.refreshAll({ preserveView: true });
      pushToast?.({
        title: chosen.length === 1 ? t("diskFolders.saved", { name: chosen[0].name }) : t("diskFolders.savedMany", { count: chosen.length }),
        ttl: 4000,
      });
    } catch (error) {
      fail(error);
    }
  }
  const saveAsCollection = (folder) => saveManyAsCollections([folder]);

  // Out of the library, or into the Trash: the same two ways a photo goes.
  // One question for all of them, each photo counted once.
  async function removeMany(list) {
    const chosen = topmost(list || []);
    if (!chosen.length) return;
    const photos = [];
    const catalogPath = workspaceRef.current.info?.catalogPath;
    try {
      const seen = new Set();
      for (const folder of chosen) {
        for (const photo of await photosOf(folder.path)) {
          if (seen.has(photo.asset_id)) continue;
          seen.add(photo.asset_id);
          photos.push(photo);
        }
      }
    } catch (error) {
      fail(error);
      return;
    }
    if (!photos.length) return;
    const canTrash = api.can("fileSystem");
    const { files, raw } = filesOfPhotos(photos);
    const shownPaths = chosen.slice(0, 3).map((folder) => folder.path).join("\n") + (chosen.length > 3 ? "\n…" : "");
    const choice = await choose({
      title: chosen.length === 1 ? t("diskFolders.removeTitle", { name: chosen[0].name }) : t("diskFolders.removeTitleMany", { count: chosen.length }),
      message: chosen.length === 1 ? t("diskFolders.removeMsg", { count: photos.length }) : t("diskFolders.removeMsgMany", { count: photos.length }),
      detail: [
        t("diskFolders.removeDetail"),
        canTrash && raw ? tApp("trashIncludesRaw", { raw: tApp("pairedRawFiles", { count: raw }) }) : null,
        chosen.length === 1 ? chosen[0].path : `\n${shownPaths}`,
      ].filter(Boolean).join(" "),
      choices: [
        { id: "library", label: t("diskFolders.removeFromLibrary") },
        ...(canTrash ? [{ id: "trash", label: t("diskFolders.removeToTrash", { count: files }), danger: true }] : []),
      ],
      cancelLabel: tApp("cancel"),
      danger: true,
    });
    if (!choice) return;
    try {
      let kept = 0; // they changed while the question was open: the delete said so
      if (choice === "library") {
        const result = await workspaceRef.current.deleteImageAssets(photos, { catalogPath });
        kept = result.kept;
        if (result.removed) pushToast?.({ title: t("diskFolders.removed", { count: result.removed }), ttl: 4000 });
      } else {
        const result = await workspaceRef.current.deleteImageAssetsFromDisk(photos, { catalogPath });
        kept = result?.changed?.length || 0;
        if (result?.failed?.length) pushToast?.({ title: tApp(result.permanentFailed ? "diskDeletePermanentFailed" : "diskDeleteFailed", { count: result.failed.length }), tone: "error", ttl: 5000 });
        // (Photos whose drive isn't connected stayed; the delete said so, #518.)
        else if (!result?.offline?.length && !result?.cancelled && !kept) {
          const summary = diskDeletedFiles(result);
          pushToast?.({ title: t(DELETED_TOAST[summary.kind], { count: summary.count, permanent: summary.permanent }), ttl: 4000 });
        }
      }
      if (kept) {
        await refresh();
        return;
      }
      // The photos are out either way: only a later import would notice.
      await workspaceRef.current.forgetFolders(chosen.map((folder) => folder.path))
        .catch((error) => console.warn("[folders] still on the import list:", error?.message || error));
      // The folder on screen is gone from the tree: back to the library.
      if (chosen.some((folder) => isWithin(workspaceRef.current.activeFolderPath, folder.path))) workspaceRef.current.clearCollection();
      await refresh();
    } catch (error) {
      fail(error);
    }
  }
  const remove = (folder) => removeMany([folder]);

  // Hide a top folder that only leads to others: its folders move up.
  function hideLevel(folder) {
    if (!canHideLevel(shown, folder)) return;
    setHiddenLevels((current) => [...current.filter((path) => path !== folder.path), folder.path]);
  }

  // The level hidden right above a top folder, back again.
  function showLevelAbove(folder) {
    if (!folder?.hiddenParent) return;
    setHiddenLevels((current) => current.filter((path) => path !== folder.hiddenParent));
  }

  return {
    folders: shown,
    catalogKey: catalog,
    watchedDirs,
    refresh,
    hasChildren: (path) => folderHasChildren(folders, path),
    isSynced: (path) => isSynced(path, watchedDirs),
    folderName,
    locate,
    sync,
    syncMany,
    syncAll,
    setAutoSync,
    setAutoSyncMany,
    saveAsCollection,
    saveManyAsCollections,
    reveal: (folder) => api.revealPath(folder.path),
    remove,
    removeMany,
    hideLevel,
    showLevelAbove,
  };
}
