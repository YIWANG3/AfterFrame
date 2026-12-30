// The Missing Originals view's batch actions (MissingFilesBar): remove the
// photos from the library, or look for their originals under a folder and
// relink the ones whose content matches. Each acts on the given ids, or on
// every photo of the view when there are none. Catalog writes go through
// useWorkspace (reached through `workspaceRef`, like useAssetActions).
//
// The view's photos are the ones the last check of the disk found missing,
// and a file put back since is still among them until the next check. So
// Remove checks the photos it is about to remove first and leaves out the
// ones that are back, or of which a RAW paired with them is there, and the
// ones that can't be looked for now (useWorkspace.stillMissing): what it
// counts is what is missing now. The question can stay open while a drive is
// plugged in, or taken out, so the sidecar looks for each once more as it
// removes them. Relink needs no such check: the sidecar looks at each
// original's own place first, and one that is back is only marked so.

import { useState } from "react";
import { useTranslation } from "react-i18next";
import api from "../api";
import { confirm } from "../components/confirm";

export default function useMissingFiles({ workspaceRef, pushToast }) {
  const { t } = useTranslation("nav");
  const { t: tApp } = useTranslation("app");
  const [busy, setBusy] = useState(false);

  const targetsOf = async (ids) => {
    const list = [...new Set((ids || []).filter(Boolean))];
    if (list.length) return list;
    return (await workspaceRef.current.collectView()).map((row) => row.asset_id);
  };

  const run = async (failedTitle, work) => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
    } catch (error) {
      pushToast?.({ title: failedTitle, message: String(error?.message || error), tone: "error", ttl: 7000 });
    } finally {
      setBusy(false);
    }
  };

  const remove = (ids) => run(t("missingView.removeFailed"), async () => {
    const catalogPath = workspaceRef.current.info?.catalogPath;
    const targets = await targetsOf(ids);
    if (!targets.length) return;
    // Left alone as there is no telling of them, and why none is removed.
    const leftAlone = (count) => (count ? t("missingView.unsure", { count }) : undefined);
    const nothingRemoved = (left, count) => pushToast?.({ title: leftAlone(left) || t("missingView.allBack", { count }), ttl: left ? 7000 : 5000 });
    const { missing, unsure } = await workspaceRef.current.stillMissing(targets);
    if (!missing.length) {
      nothingRemoved(unsure, targets.length);
      return;
    }
    const ok = await confirm({
      title: t("missingView.removeTitle"),
      message: t("missingView.removeMsg", { count: missing.length }),
      detail: [t("missingView.removeDetail"), leftAlone(unsure)].filter(Boolean).join(" "),
      confirmLabel: t("missingView.removeConfirm"),
      cancelLabel: tApp("cancel"),
      danger: true,
    });
    if (!ok) return;
    const result = await workspaceRef.current.deleteImageAssets(missing.map((id) => ({ asset_id: id })), { catalogPath, only: "missing" });
    const left = unsure + result.unsure;
    if (!result.removed) nothingRemoved(left, missing.length);
    else pushToast?.({ title: t("missingView.removed", { count: result.removed }), message: leftAlone(left), ttl: left ? 7000 : 4000 });
  });

  const relink = (ids) => run(t("missingView.failed"), async () => {
    const list = await targetsOf(ids);
    if (!list.length) return;
    const result = await api.relinkFromFolder({ assetIds: list });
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
    // Relinked photos (and ones found back in place) leave the view.
    await workspaceRef.current.refreshAll({ preserveView: true });
  });

  return { busy, remove, relink };
}
