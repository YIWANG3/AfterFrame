// Copy Files To… / Move Files To… on a collection or on the photos selected
// in the gallery (electron/fileTransfer.js): the main process asks for the
// folder and copies or moves the originals of the photos there, a paired RAW
// with its photo. A toast says how far it got, then what happened. After a
// move the records point at the new paths, so the gallery and the folders on
// disk are asked again.

import { useRef } from "react";
import { useTranslation } from "react-i18next";
import api from "../api";
import { spaceMessage } from "../api/spaceError";
import { folderName } from "../components/diskFolderTree";

export function transferSummary(result, t) {
  const move = result.mode === "move";
  const title = result.photos
    ? t(move ? "transfer.moved" : "transfer.copied", { count: result.photos, folder: folderName(result.dest) })
    : t(result.relinkFailed ? "transfer.incomplete" : move ? "transfer.movedNone" : "transfer.copiedNone");
  const failed = result.failed || [];
  const notes = [
    result.files > result.photos ? t("transfer.files", { count: result.files }) : null,
    result.renamed ? t("transfer.renamed", { count: result.renamed }) : null,
    result.alreadyThere ? t("transfer.alreadyThere", { count: result.alreadyThere }) : null,
    result.missing ? t("transfer.missing", { count: result.missing }) : null,
    result.copiedInstead ? t("transfer.copiedInstead", { count: result.copiedInstead }) : null,
    result.relinkFailed ? t("transfer.relinkFailed", { count: result.relinkFailed }) : null,
    failed.length ? t(move ? "transfer.moveFailed" : "transfer.copyFailed", { count: failed.length, error: spaceMessage(failed[0].error, t) || failed[0].error }) : null,
  ].filter(Boolean);
  const trouble = failed.length || result.relinkFailed || !result.photos;
  return { title, message: notes.length ? notes.join(" · ") : undefined, tone: trouble ? "error" : undefined };
}

export default function useCollectionTransfer({ pushToast, updateToast, dismissToast, onMoved }) {
  const { t } = useTranslation("app");
  const busyRef = useRef(false);
  const available = api.has("transferFiles");

  // `target`: {collectionId} or {assetIds}.
  async function run(target, mode) {
    if (busyRef.current) {
      pushToast?.({ title: t("transfer.busy"), ttl: 4000 });
      return;
    }
    busyRef.current = true;
    let toastId = null;
    // The toast shows up once there is something to count: not while the
    // folder picker is open.
    const stop = api.onTransferProgress?.(({ done, total }) => {
      const message = t("transfer.progress", { done, total });
      if (toastId == null) toastId = pushToast?.({ title: t(mode === "move" ? "transfer.moving" : "transfer.copying"), message, ttl: 0 });
      else updateToast?.(toastId, { message });
    });
    try {
      const result = await api.transferFiles({ ...target, mode });
      if (!result || result.status === "cancelled") return;
      if (result.status === "empty") {
        pushToast?.({ title: t("transfer.empty"), ttl: 4000 });
        return;
      }
      if (result.status === "inside_catalog") {
        pushToast?.({ title: t("transfer.insideCatalog"), tone: "error", ttl: 7000 });
        return;
      }
      const summary = transferSummary(result, t);
      pushToast?.({ ...summary, ttl: summary.message ? 9000 : 5000 });
      if (mode === "move" && (result.files || result.relinkFailed)) await onMoved?.();
    } catch (error) {
      pushToast?.({ title: t(mode === "move" ? "transfer.moveError" : "transfer.copyError"), message: String(error?.message || error), tone: "error", ttl: 7000 });
    } finally {
      stop?.();
      if (toastId != null) dismissToast?.(toastId);
      busyRef.current = false;
    }
  }

  return {
    available,
    transfer: (collectionId, mode) => run({ collectionId }, mode),
    transferAssets: (assetIds, mode) => run({ assetIds }, mode),
  };
}
