// Writes to the photos themselves, extracted from useWorkspace (review S1-b):
// rating, flag, description, tags, and the two deletes. The grid and the
// Inspector live in useWorkspace; this hook reaches them through
// `bridgeRef.current` (reassigned every render, so a call that lands after an
// await still sees the current state):
//   t, pushToast                    the failure toast
//   itemsRef, detailRef             the loaded records, for the snapshot
//   setItems, setDetail             the optimistic patch and its rollback
//   scopeRef                        whether the view selects by the field
//   writing(kind)                   a write (GOES_BY) is on its way; what it
//                                   returns is told once it is in, or isn't
//   refreshBrowse(ids), refreshShownDetail()  re-read the view, keeping the
//                                   scroll, and the photo in the Inspector
//   loadCollections(), hasSmartCollections()  live smart-collection counts
//   loadFacetValues()               the tag filter's options
//   refreshSummarySoon()            the sidebar counts (Rated)
//   bumpCatalogRevision()           the map's point cache
//   readsBegun(), photosWritten(ids, since)   a write that a read may have missed
//   selectedAssetIdRef, setSelectedAssetId, setBrowserOffset, takeOut(call), photosDropped(since),
//   missingChecked()                the deletes, and what follows a check of the disk

import { useRef } from "react";
import api from "../api";
import { confirm } from "../components/confirm";
import { invalidateTags } from "../components/annotation/tagStore";
import { GOES_BY } from "./workspaceLogic";
import {
  FLAG_VALUES, descriptionFields, descriptionPatch, flagFields, flagPatch, normalizeDescription,
  deletedFromDisk, patchList, patchRecord, permanentDeletePlan, ratingFields, ratingPatch, rollbackPatch, snapshotFields, uniqueIds,
} from "./assetMutationLogic";

export default function useAssetMutations(bridgeRef) {
  // The optimistic writes: how many have begun and how many are out, and which
  // was the last to write each kind of thing to each photo while there are any.
  const writesRef = useRef({ begun: 0, out: 0, last: new Map() });
  // One optimistic write: snapshot what the loaded records show (`read`),
  // show the change (`patch`), send it (`call`), and on failure put the
  // snapshot back and say so. After a successful write the change is shown
  // again: a detail asked for just before (click, then a key at once) answers
  // after the change was shown, with the old value — the sidecar takes
  // requests in order. Then the views that select by the field (`kind`)
  // follow: the smart-collection counts, and the grid when the view is one of
  // them, as a photo that no longer qualifies has already left the sidebar
  // count.
  async function optimisticAssetPatch({ kind, assetIds, read, patch, call, failedTitle }) {
    const bridge = bridgeRef.current;
    const targetIds = uniqueIds(assetIds);
    if (!targetIds.length) return false;
    const previous = snapshotFields([...bridge.itemsRef.current, bridge.detailRef.current], new Set(targetIds), read);
    const writes = writesRef.current;
    const turn = ++writes.begun;
    writes.out += 1;
    for (const id of targetIds) writes.last.set(`${kind} ${id}`, turn);
    // Not to a photo that something else was written to since.
    const apply = (next) => {
      const mine = new Set(targetIds.filter((id) => writes.last.get(`${kind} ${id}`) === turn));
      bridge.setItems((current) => patchList(current, mine, next));
      bridge.setDetail((current) => patchRecord(current, mine, next));
    };
    const since = bridge.readsBegun();
    const written = bridge.writing(kind);
    apply(patch);
    try {
      await call(targetIds);
      apply(patch);
    } catch (error) {
      apply(rollbackPatch(previous));
      written(false);
      // What was there before is of when it was written: another write may have
      // failed beside it, and one from elsewhere, or a read of it, come in
      // since. Only the library knows.
      void bridge.refreshBrowse(targetIds);
      bridge.refreshShownDetail();
      bridge.pushToast?.({ title: bridge.t(failedTitle), message: String(error?.message || error), tone: "error", ttl: 6000 });
      // Handled in full here (rolled back + surfaced); the callers invoke
      // these as `void setAssetRating(...)`, so rethrowing would just produce
      // an unhandled rejection.
      return false;
    } finally {
      writes.out -= 1;
      if (!writes.out) writes.last.clear();
    }
    if (bridge.hasSmartCollections()) void bridge.loadCollections();
    if (!follow(kind, targetIds)) bridge.photosWritten(targetIds, since);
    written(true);
    return true;
  }

  // The grid, and the map's points. → whether the grid is read again.
  function follow(kind, targetIds) {
    const bridge = bridgeRef.current;
    // A view that selects by it loses a photo that no longer qualifies now —
    // and the selection with it, like a delete, so nothing else gets rated by
    // the next key press.
    const moves = GOES_BY[kind](bridge.scopeRef.current);
    if (moves) void bridge.refreshBrowse(targetIds);
    bridge.bumpCatalogRevision();
    return moves;
  }

  async function setAssetRating(assetIds, rating) {
    // 0 is a rating of its own (cleared), as the catalog stores it.
    const nextRating = Number(rating) || 0;
    const written = await optimisticAssetPatch({
      kind: "rating",
      assetIds,
      read: ratingFields,
      patch: ratingPatch(nextRating),
      call: (ids) => api.setAssetRating(ids, nextRating),
      failedTitle: "ratingFailed",
    });
    // The sidebar's Rated count, and its entry (shown once something is
    // rated, gone when the last rating is cleared).
    if (written) bridgeRef.current.refreshSummarySoon();
    return written;
  }

  // Pick / reject / none, as Lightroom's P / X / U.
  function setAssetFlag(assetIds, flag) {
    const value = FLAG_VALUES[flag];
    if (value === undefined) return Promise.resolve(false);
    return optimisticAssetPatch({
      kind: "flag",
      assetIds,
      read: flagFields,
      patch: flagPatch(value),
      call: (ids) => api.setAssetFlag(ids, flag),
      failedTitle: "flagFailed",
    });
  }

  // The description the user writes (Inspector), shown at once. "" leaves
  // it empty (their choice); null hands it back to the AI's caption.
  function setAssetDescription(assetIds, text) {
    const value = normalizeDescription(text);
    return optimisticAssetPatch({
      kind: "description",
      assetIds,
      read: descriptionFields,
      patch: descriptionPatch(value),
      call: (ids) => api.setAssetDescription(ids, value),
      failedTitle: "descriptionFailed",
    });
  }

  // The gallery's "Add Tags…": every tag onto every photo, in one write. The
  // Inspector's tags, the tag filter's options and a view that selects by
  // tag all follow.
  const addTagsToAssets = (assetIds, tags) => writeTags(assetIds, tags, (...write) => api.addAssetTags(...write));

  // The gallery's "Remove Tags…": every tag off every photo, in one write.
  const removeTagsFromAssets = (assetIds, tags) => writeTags(assetIds, tags, (...write) => api.removeAssetTags(...write));

  async function writeTags(assetIds, tags, call) {
    const targetIds = uniqueIds(assetIds);
    const clean = [...new Set((tags || []).map((tag) => String(tag || "").trim()).filter(Boolean))];
    if (!targetIds.length || !clean.length) return null;
    return tagWrite(() => call(targetIds, clean), () => targetIds);
  }

  const applyTagShortcut = (options) => tagWrite(() => api.applyTagShortcut(options), (result) => result?.asset_ids || []);

  // `changed`: which photos have other tags now, of the write's answer.
  async function tagWrite(call, changed) {
    const written = bridgeRef.current.writing("tags");
    let targetIds = [];
    try {
      const result = await call();
      targetIds = changed(result);
      if (targetIds.length) {
        invalidateTags(targetIds);
        followFacet("tags", targetIds);
      }
      return result;
    } finally {
      written(targetIds.length > 0);
    }
  }

  // Photos were put somewhere, or their location cleared (usePhotoLocation).
  function locationsChanged(targetIds) {
    const written = bridgeRef.current.writing("location");
    followFacet("location", targetIds);
    written(true);
  }

  function followFacet(kind, targetIds) {
    const bridge = bridgeRef.current;
    bridge.loadFacetValues();
    if (bridge.hasSmartCollections()) void bridge.loadCollections();
    follow(kind, targetIds);
  }

  // The rows just left the list the server pages through (deleted, or taken
  // out of the folder on screen). Paging is by offset, so the offset falls by
  // every one of them that was loaded; otherwise the next page starts that
  // many rows late and skips them. Ids past the loaded range never counted.
  // `since` is takeOut's.
  function dropLoadedItems(assetIds, since) {
    const bridge = bridgeRef.current;
    const loadedIds = new Set(bridge.itemsRef.current.map((item) => item.asset_id));
    const loaded = assetIds.filter((id) => loadedIds.has(id)).length;
    const dropped = new Set(assetIds);
    bridge.setItems((current) => current.filter((item) => !dropped.has(item.asset_id)));
    // Not inside the setItems updater: StrictMode runs updaters twice.
    if (loaded) bridge.setBrowserOffset((offset) => Math.max(0, offset - loaded));
    bridge.photosDropped(since);
  }

  // The records are gone: out of the grid, and out of the Inspector when the
  // photo shown was one of them.
  function forgetDeleted(targetIds, since) {
    const bridge = bridgeRef.current;
    bridge.bumpCatalogRevision();
    dropLoadedItems(targetIds, since);
    const selectedId = bridge.selectedAssetIdRef.current;
    if (selectedId && targetIds.includes(selectedId)) {
      bridge.setSelectedAssetId(null);
      bridge.setDetail(null);
    }
  }

  // Both deletes take what somebody was asked about: the photos as they were
  // then ({ asset_id, image_path, pair_raw_path }, a row of the grid, say), and
  // the library it was asked in (`catalogPath`). `only`: "rejected", or
  // "missing", if that is why they go. A question can stay open for long; main
  // looks again as it removes them, and a photo that is another now is kept.
  const agreedOn = (photos, { catalogPath, only }) => ({
    assetIds: uniqueIds(photos.map((photo) => photo.asset_id)),
    files: Object.fromEntries(photos.map((photo) => [photo.asset_id, [photo.image_path, photo.pair_raw_path].filter(Boolean)])),
    catalogPath, only,
  });

  // The grid follows, whatever they are now, and it is said that they stay.
  function keptAsChanged(ids) {
    if (!ids.length) return;
    const { t, pushToast, refreshBrowse } = bridgeRef.current;
    void refreshBrowse(ids);
    pushToast?.({ title: t("deleteChanged", { count: ids.length }), message: t("deleteChangedMsg"), tone: "error", ttl: 7000 });
  }

  // → `removed` and `kept`, how many. Of missing ones, `unsure` too: how many
  // of the kept there is no telling of. (The others have a file again: the
  // Missing view says so.)
  async function deleteImageAssets(photos, { catalogPath, only } = {}) {
    const agreed = agreedOn(photos, { catalogPath, only });
    if (!agreed.assetIds.length) return { removed: 0, kept: 0, unsure: 0 };
    const [{ kept, unsure = [] }, since] = await bridgeRef.current.takeOut(() => api.deleteImageAssets(agreed));
    const staying = new Set(kept);
    const going = agreed.assetIds.filter((id) => !staying.has(id));
    forgetDeleted(going, since);
    if (only !== "missing") keptAsChanged(kept);
    else if (kept.length) void bridgeRef.current.missingChecked();
    return { removed: going.length, kept: kept.length, unsure: unsure.length };
  }

  // Delete from disk: trash the originals AND drop the catalog records. Main
  // trashes the files first, so no tombstone is written (a trashed file can't
  // reappear in a watched dir).
  // A photo whose drive isn't connected is left alone, file and record, and
  // so is one whose file the Trash refused (electron/deleteFromDisk.js): when
  // its volume has no Trash (an SMB/NAS share, say), a second confirmation
  // says how many photos and files, the paired RAWs among them, would be
  // deleted for good, and those files, no others, are.
  //
  // → main's answer, with `permanentPhotos` (how many photos left the catalog
  // deleted for good, for diskDeleteSummary), `permanentFailed` (how many of
  // `failed` the permanent delete couldn't remove) and `cancelled` (the second
  // confirmation was declined).
  async function deleteImageAssetsFromDisk(photos, { catalogPath, only } = {}) {
    const agreed = agreedOn(photos, { catalogPath, only });
    const targetIds = agreed.assetIds;
    if (!targetIds.length) return null;
    const notifyOffline = (offlineIds) => {
      if (!offlineIds?.length) return;
      const { t, pushToast } = bridgeRef.current;
      pushToast?.({
        title: t("diskDeleteOffline", { count: offlineIds.length }),
        message: t("diskDeleteOfflineMsg"),
        tone: "error",
        ttl: 7000,
      });
    };

    const { takeOut } = bridgeRef.current;
    const [first, since] = await takeOut(() => api.deleteImageAssetsFromDisk(agreed));
    forgetDeleted(deletedFromDisk(first, targetIds), since);
    notifyOffline(first?.offline);
    keptAsChanged(first?.changed || []);
    const counted = { permanentPhotos: 0, permanentFailed: 0, cancelled: false };

    const plan = permanentDeletePlan(first?.trashUnsupported);
    if (!plan.photos) return { ...first, ...counted };

    const otherFailed = (first?.failed || []).filter((entry) => !plan.paths.has(entry?.path));
    const { t } = bridgeRef.current;
    const approved = await confirm({
      title: t("diskDeletePermanentTitle"),
      message: t("diskDeletePermanentMsg", { count: plan.photos }),
      detail: plan.raw
        ? t("diskDeletePermanentDetailRaw", { count: plan.files, raw: t("diskDeletePermanentRawFiles", { count: plan.raw }) })
        : t("diskDeletePermanentDetail", { count: plan.files }),
      confirmLabel: t("diskDeletePermanentConfirm"),
      cancelLabel: t("cancel"),
      danger: true,
    });
    if (!approved) return { ...first, ...counted, failed: otherFailed, cancelled: true };

    const [second, sinceThen] = await takeOut(() => api.deleteImageAssetsFromDisk({ ...agreed, assetIds: plan.assetIds, files: plan.filesByAsset, permanent: true }));
    const permanentIds = deletedFromDisk(second, plan.assetIds);
    forgetDeleted(permanentIds, sinceThen);
    notifyOffline(second?.offline);
    keptAsChanged(second?.changed || []);
    const secondFailed = second?.failed || [];
    return {
      deleted: [...(first?.deleted || []), ...(second?.deleted || [])],
      trashed: Number(first?.trashed || 0),
      permanentlyDeleted: Number(second?.permanentlyDeleted || 0),
      failed: [...otherFailed, ...secondFailed],
      offline: [...(first?.offline || []), ...(second?.offline || [])],
      changed: [...(first?.changed || []), ...(second?.changed || [])],
      trashUnsupported: [],
      ...counted,
      permanentPhotos: permanentIds.length,
      permanentFailed: secondFailed.length,
    };
  }

  return {
    setAssetRating,
    setAssetFlag,
    setAssetDescription,
    applyTagShortcut,
    addTagsToAssets,
    removeTagsFromAssets,
    locationsChanged,
    dropLoadedItems,
    deleteImageAssets,
    deleteImageAssetsFromDisk,
  };
}
