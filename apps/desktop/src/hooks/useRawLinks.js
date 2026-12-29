// The way back from Add RAW Sources (docs/raw-source-management.md): photos
// unlinked from the RAW they were matched to, one, several or a collection's,
// each with an undo; matched again; and a source taken away. Links only: no
// file is touched.

import { useTranslation } from "react-i18next";
import api from "../api";
import { confirm } from "../components/confirm";

const UNDO_TTL = 8000;

// How many of these photos have a RAW to unlink, and how many could be
// matched again, by their gallery rows. null when a row doesn't say: the
// compact ones of a long list, or a photo not loaded.
export function countRawRows(ids, itemById) {
  const counts = { linked: 0, rematchable: 0 };
  for (const id of ids) {
    const item = itemById.get(id);
    if (item?.raw_linked === undefined) return null;
    if (item.raw_linked) counts.linked += 1;
    if (item.raw_ruled_out) counts.rematchable += 1;
  }
  return counts;
}

export default function useRawLinks({ workspaceRef, itemById, pushToast }) {
  const { t } = useTranslation("nav");
  const { t: ts } = useTranslation("settings");
  const available = api.has("unlinkRaws");
  const fail = (title, error) => pushToast({ title, message: error?.message || String(error), tone: "error", ttl: 6000 });

  async function redraw() {
    await workspaceRef.current.refreshAll({ preserveView: true });
    await workspaceRef.current.reloadDetail?.();
  }

  // Where the rows don't say, the sidecar counts (a promise).
  const countRaws = (ids) => countRawRows(ids, itemById) || api.unlinkRaws({ assetIds: ids, dryRun: true });

  async function run(request) {
    try {
      const result = await api.unlinkRaws(request);
      if (!result?.unlinked) return;
      pushToast({
        title: t("rawLinks.unlinked", { count: result.unlinked }),
        ttl: UNDO_TTL,
        actions: [{ label: t("rawLinks.undo"), onClick: () => void undo(result.batch) }],
      });
      await redraw();
    } catch (error) {
      fail(t("rawLinks.unlinkFailed"), error);
    }
  }

  async function undo(batch) {
    try {
      await api.undoUnlinkRaws(batch);
      await redraw();
    } catch (error) {
      fail(t("rawLinks.undoFailed"), error);
    }
  }

  const unlink = (assetIds) => run({ assetIds });

  // A collection holds more than is on screen, so this one asks, with the count.
  async function unlinkCollection(collectionId) {
    const name = workspaceRef.current.collections.find((c) => c.collection_id === collectionId)?.name || "";
    let count;
    try {
      count = (await api.unlinkRaws({ collectionId, dryRun: true }))?.linked || 0;
    } catch (error) {
      fail(t("rawLinks.unlinkFailed"), error);
      return;
    }
    if (!count) {
      pushToast({ title: t("rawLinks.collectionNone", { name }), ttl: 4000 });
      return;
    }
    const approved = await confirm({
      title: t("rawLinks.collectionTitle", { name }),
      message: t("rawLinks.collectionMessage", { count }),
      confirmLabel: t("rawLinks.collectionAction"),
      cancelLabel: t("rawLinks.cancel"),
    });
    if (approved) await run({ collectionId });
  }

  async function rematch(assetIds) {
    try {
      const result = await api.rematchRaws(assetIds);
      pushToast(result?.linked ? {
        title: t("rawLinks.rematched", { count: result.linked }),
        message: result.pending ? t("rawLinks.rematchedPending", { count: result.pending }) : undefined,
        ttl: 5000,
      } : { title: t("rawLinks.rematchedNone"), ttl: 4000 });
      await redraw();
    } catch (error) {
      fail(t("rawLinks.rematchFailed"), error);
    }
  }

  // `source`: a row of api.rawSources(). Resolves true once it is gone.
  async function removeSource(source, { name, others, onStart }) {
    const message = source.unlinks
      ? ts(others ? "library.rawSourceRemoveUnlinks" : "library.rawSourceRemoveLast", { count: source.unlinks })
      : ts(source.photos ? "library.rawSourceRemoveInside" : "library.rawSourceRemoveNone");
    const approved = await confirm({
      title: ts("library.rawSourceRemoveTitle", { name }),
      message,
      confirmLabel: ts("library.remove"),
      cancelLabel: t("rawLinks.cancel"),
      danger: true,
    });
    if (!approved) return false;
    onStart?.();
    try {
      const result = await api.removeRawSource(source.path);
      if (result?.busy) {
        pushToast({ title: ts("library.rawSourceBusy"), message: ts("library.rawSourceBusyHint"), ttl: 6000 });
        return false;
      }
      pushToast({
        title: ts("library.rawSourceRemoved", { name }),
        message: [
          result?.unlinked ? t("rawLinks.unlinked", { count: result.unlinked }) : null,
          result?.relinked ? ts("library.rawSourceRelinked", { count: result.relinked }) : null,
        ].filter(Boolean).join(ts("library.rawSourceJoin")) || undefined,
        ttl: 6000,
      });
      await redraw();
      return true;
    } catch (error) {
      fail(ts("library.rawSourceRemoveFailed"), error);
      return false;
    }
  }

  return available ? { countRaws, unlink, unlinkCollection, rematch, removeSource } : null;
}
