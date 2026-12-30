// The gallery's asset actions, extracted from App.jsx (review S2): the two
// deletes (each behind a confirm), copy path / name, and the two disk
// refreshes the cards ask for. Each resolves ids to the loaded records
// through `itemById` and reports through toasts; the catalog writes
// themselves are useWorkspace's (reached through `workspaceRef`, so a
// confirm that stays open across a re-render still acts on the live hook).

import { useTranslation } from "react-i18next";
import api from "../api";
import { confirm } from "../components/confirm";
import { fileName } from "../utils/format";
import { madeInCatalog } from "../utils/madeInCatalog";
import { filesOfPhotos } from "./assetMutationLogic";

// Missing thumbnails made in one background pass: a short wait for the first
// of them to show, and few enough processes for a long list.
const THUMBNAIL_PASS = 100;

// The versions that are left behind without what they can be edited from, once these photos are
// gone: how many without their original, and how many without the picture made of it, a repaint
// say, that their edit is on. The question doesn't wait for a busy library: it says nothing of
// them then.
const COUNT_LIMIT_MS = 500;
async function versionsLeftBehind(ids) {
  if (!api.has("listEditOutputs")) return {};
  const late = new Promise((resolve) => { setTimeout(resolve, COUNT_LIMIT_MS, []); });
  const outputs = await Promise.race([api.listEditOutputs(ids), late]).catch(() => []);
  const going = new Set(ids);
  const left = outputs.filter((output) => !going.has(output.asset_id));
  const onVersion = left.filter((output) => output.made_from === "version").length;
  return { edited: left.length - onVersion, onVersion };
}

export default function useAssetActions({ workspaceRef, itemById, pushToast }) {
  const { t } = useTranslation("app");
  const withVersions = async (detail, ids) => {
    const { edited, onVersion } = await versionsLeftBehind(ids);
    return [
      detail,
      edited && t("deleteDetailEdited", { count: edited }),
      onVersion && t("deleteDetailOnVersion", { count: onVersion }),
    ].filter(Boolean).join(" ");
  };
  // The photos, of the grid or the Inspector (which can show one that isn't in
  // the grid: a version the search leaves out).
  const photosOf = (ids) => {
    const shown = workspaceRef.current.detail;
    return [...new Set(ids || [])].map((id) => itemById.get(id) || (shown?.asset_id === id ? shown : null)).filter(Boolean);
  };
  const pathsOf = (ids) => [...new Set((ids || []).map((id) => itemById.get(id)?.image_path).filter(Boolean))];

  const deleteAssets = async (ids) => {
    const photos = photosOf(ids);
    if (!photos.length) return;
    const list = photos.map((photo) => photo.asset_id);
    const catalogPath = workspaceRef.current.info?.catalogPath;
    const made = photos.filter((photo) => madeInCatalog(photo.image_path, catalogPath)).length;
    const ok = await confirm({
      title: t("deleteTitle"),
      message: t("deleteMsg", { count: list.length }),
      detail: await withVersions(made ? t("deleteDetailMade", { count: made }) : t("deleteDetail"), list),
      confirmLabel: t("remove"),
      cancelLabel: t("cancel"),
      danger: true,
    });
    if (!ok) return;
    await workspaceRef.current.deleteImageAssets(photos, { catalogPath });
  };

  const deleteFromDisk = async (ids) => {
    const photos = photosOf(ids);
    if (!photos.length) return;
    const list = photos.map((photo) => photo.asset_id);
    const { files, raw } = filesOfPhotos(photos);
    const catalogPath = workspaceRef.current.info?.catalogPath;
    const ok = await confirm({
      title: t("diskDeleteTitle"),
      message: t("diskDeleteMsg", { count: files }),
      detail: await withVersions(raw ? t("diskDeleteDetailRaw", { raw: t("pairedRawFiles", { count: raw }) }) : t("diskDeleteDetail"), list),
      confirmLabel: t("diskDeleteConfirm"),
      cancelLabel: t("cancel"),
      danger: true,
    });
    if (!ok) return;
    const result = await workspaceRef.current.deleteImageAssetsFromDisk(photos, { catalogPath });
    if (result?.failed?.length) {
      pushToast?.({
        title: t(result.permanentFailed ? "diskDeletePermanentFailed" : "diskDeleteFailed", { count: result.failed.length }),
        tone: "error",
        ttl: 5000,
      });
    }
  };

  // field: "path" | "name"
  const copyAssetField = async (ids, field) => {
    const paths = (ids || [])
      .map((id) => itemById.get(id)?.image_path)
      .filter(Boolean);
    if (!paths.length) return;
    const texts = field === "name" ? paths.map((p) => fileName(p)) : paths;
    await api.copyText(texts.join("\n"));
    pushToast?.({
      title: t(field === "name" ? "copiedName" : "copiedPath", { count: texts.length }),
      ttl: 2000,
    });
  };

  // Thumbnails the gallery is missing, made in the background where missing,
  // THUMBNAIL_PASS at a time from the top of the grid down. After each pass
  // the grid is asked again, so they show as they come. Something skipped as
  // ready was made since the grid loaded (by an import, say): that too.
  const ensureThumbnails = async (ids) => {
    const paths = pathsOf(ids);
    for (let start = 0; start < paths.length; start += THUMBNAIL_PASS) {
      let result;
      try {
        result = await api.ensurePreviews(paths.slice(start, start + THUMBNAIL_PASS));
      } catch {
        return; // the pass failed: the cards go on saying "No preview"
      }
      // An import runs that the window hadn't heard of yet: its own pass
      // makes these. The job poll learns of it now, and this was no try.
      if (result?.importing) {
        workspaceRef.current?.pokeJobs?.({ jobId: result.importing, jobType: "import" });
        return { importing: true };
      }
      if (Number(result?.generated || 0) + Number(result?.skipped || 0) > 0) {
        await workspaceRef.current.refreshAll({ preserveView: true });
      }
    }
  };

  const refreshAssetsFromDisk = async (ids, { silent = false } = {}) => {
    const paths = pathsOf(ids);
    if (!paths.length) return null;
    if (!silent) pushToast?.({ title: t("refreshingAssets", { count: paths.length }), ttl: 2500 });
    try {
      const result = await api.refreshAssets(paths);
      await workspaceRef.current.refreshAll({ preserveView: true });
      const deferred = Number(result?.deferred || 0);
      const failed = Number(result?.failed || 0);
      const completed = Math.max(0, paths.length - deferred);
      if (!silent) {
        pushToast?.({
          title: completed
            ? t("refreshAssetsComplete", { count: completed })
            : t("refreshAssetsPostponed"),
          message: deferred
            ? t("refreshAssetsDeferred", { count: deferred })
            : failed
              ? t("refreshAssetsSomeFailed", { count: failed })
              : t("refreshAssetsCompleteMsg"),
          tone: failed ? "error" : undefined,
          ttl: 5000,
        });
      }
      return result;
    } catch (error) {
      if (!silent) {
        pushToast?.({
          title: t("refreshAssetsFailed"),
          message: error?.message || String(error),
          tone: "error",
          ttl: 6000,
        });
      }
      return null;
    }
  };

  return { deleteAssets, deleteFromDisk, copyAssetField, ensureThumbnails, refreshAssetsFromDisk };
}
