// Lightroom's "Delete Rejected Photos…": the rejected photos of the view on
// screen, out of the library or into the Trash, the user's choice.
//
// What is deleted is what the question was about. It can stay open for long,
// and a photo in it may be kept after all meanwhile (by an agent, say): the
// library is asked about each of them once it is answered, and if one isn't
// rejected any more, or is somewhere else, none is deleted. The same goes for
// the question that may follow, about the ones that have no Trash to go to.

import { useTranslation } from "react-i18next";
import api from "../api";
import { choose } from "../components/confirm";
import { shortcutLabel } from "../shortcuts/store";
import { deletedFromDisk, diskDeleteSummary } from "./assetMutationLogic";
import { showsRejected } from "./workspaceLogic";

const DELETED_TOAST = { trash: "rejected.trashed", permanent: "rejected.deletedPermanently", mixed: "rejected.deletedMixed" };

const written = (rows) => rows.map((row) => `${row.asset_id} ${row.image_path}`).sort().join("\n");

export default function useRejectedPhotos({ workspaceRef, pushToast }) {
  const { t } = useTranslation("app");

  return async function deleteRejected() {
    const failed = (error) => pushToast({ title: t("rejected.failed"), message: String(error?.message || error), tone: "error", ttl: 6000 });
    let rejected;
    try {
      rejected = await workspaceRef.current.collectRejected();
    } catch (error) {
      failed(error);
      return;
    }
    if (!rejected.length) {
      pushToast({ title: t("rejected.none"), message: t("rejected.noneHint", { key: shortcutLabel("flag.reject") || "X" }), ttl: 4000 });
      return;
    }
    const ids = rejected.map((row) => row.asset_id);
    const canTrash = api.can("fileSystem");
    const choice = await choose({
      title: t("rejected.title"),
      message: t(showsRejected(workspaceRef.current.filters) ? "rejected.msg" : "rejected.msgHidden", { count: ids.length }),
      detail: t(canTrash ? "rejected.detail" : "rejected.detailLibraryOnly"),
      choices: [
        { id: "library", label: t("rejected.removeFromLibrary") },
        ...(canTrash ? [{ id: "trash", label: t("rejected.moveToTrash"), danger: true }] : []),
      ],
      cancelLabel: t("cancel"),
      danger: true,
    });
    if (!choice) return;
    const stillMeant = async (some) => {
      const asked = new Set(some);
      return written(await workspaceRef.current.stillRejected(some)) === written(rejected.filter((row) => asked.has(row.asset_id)));
    };
    try {
      if (!(await stillMeant(ids))) throw new Error(t("rejected.changed"));
    } catch (error) {
      failed(error);
      return;
    }
    if (choice === "library") {
      await workspaceRef.current.deleteImageAssets(ids);
      pushToast({ title: t("rejected.removed", { count: ids.length }), ttl: 4000 });
    } else if (choice === "trash") {
      const paths = rejected.map((row) => row.image_path).filter(Boolean);
      const result = await workspaceRef.current.deleteImageAssetsFromDisk(ids, paths, { stillMeant });
      if (result?.changed) {
        const count = deletedFromDisk(result, ids).length;
        pushToast({ title: t("rejected.restKept"), message: count ? t("rejected.trashed", { count }) : undefined, tone: "error", ttl: 7000 });
      }
      if (result?.failed?.length) {
        pushToast({ title: t(result.permanentFailed ? "diskDeletePermanentFailed" : "diskDeleteFailed", { count: result.failed.length }), tone: "error", ttl: 5000 });
      } else if (!result?.offline?.length && !result?.cancelled) {
        // (Photos whose drive isn't connected stayed; the delete said so.)
        const summary = diskDeleteSummary(result, ids.length);
        pushToast({ title: t(DELETED_TOAST[summary.kind], { count: summary.count, permanent: summary.permanent }), ttl: 4000 });
      }
    }
  };
}
