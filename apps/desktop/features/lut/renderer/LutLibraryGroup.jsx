// Settings → Library → LUT library (docs/lut-plan.md §1): where imported
// LUTs are kept and how much room they take, a way to empty it (to the Trash),
// and the folders read in place. The editor's LUT panel imports; this is
// where the space they take is seen and given back.

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FolderOpen, FolderPlus, Trash2, X } from "lucide-react";
import api from "../../../src/api";
import { confirm } from "../../../src/components/confirm";
import { fileName, formatBytes } from "../../../src/utils/format";
import { Group, FieldRow, SecondaryButton, IconActionButton } from "../../../src/components/settings/SettingsPrimitives";
import { useLutFolders } from "./useLutFolders";

export default function LutLibraryGroup() {
  const { t } = useTranslation("lut");
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [folderError, setFolderError] = useState(null);

  // Two reads can be under way, and the later one through first: only its answer counts.
  const reads = useRef(0);
  const refresh = useCallback(async () => {
    reads.current += 1;
    const read = reads.current;
    let next = null;
    try {
      const res = await api.listLuts();
      next = { library: res.library, folders: res.folders };
    } catch { /* shown as not read yet */ }
    if (read === reads.current) setState(next);
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  const reloadFolders = useCallback(() => {
    setFolderError(null);
    return refresh();
  }, [refresh]);
  const { addFolder, relocateFolder, removeFolder } = useLutFolders({ reload: reloadFolders, onError: setFolderError });

  const count = state?.library?.count || 0;
  const size = formatBytes(state?.library?.bytes) || "0 MB";

  async function clear() {
    const ok = await confirm({
      title: t("settings.clearTitle"),
      message: t("settings.clearMessage", { count }),
      confirmLabel: t("settings.clearConfirm"),
      cancelLabel: t("cancel"),
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.clearLutLibrary();
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Group title={t("settings.title")} subtitle={t("settings.subtitle")}>
      <FieldRow
        label={t("settings.library")}
        hint={state ? t("settings.libraryHint", { count, size }) : t("settings.libraryLoading")}
      >
        <SecondaryButton onClick={() => void api.openCacheDir("luts")}>
          <span className="inline-flex items-center gap-1.5"><FolderOpen className="h-4 w-4" />{t("settings:library.openFolder")}</span>
        </SecondaryButton>
        <SecondaryButton onClick={clear} disabled={busy || count === 0}>
          <span className="inline-flex items-center gap-1.5" data-testid="settings-clear-luts"><Trash2 className="h-4 w-4" />{t("settings.clear")}</span>
        </SecondaryButton>
      </FieldRow>
      <FieldRow label={t("settings.folders")} hint={t("settings.foldersHint")}>
        <SecondaryButton onClick={addFolder}>
          <span className="inline-flex items-center gap-1.5"><FolderPlus className="h-4 w-4" />{t("settings.addFolder")}</span>
        </SecondaryButton>
      </FieldRow>
      {folderError && <div role="alert" className="py-2 text-[11px] text-error">{folderError}</div>}
      {(state?.folders || []).map((folder) => (
        <FieldRow
          key={folder.path}
          label={fileName(folder.path) || folder.path}
          hint={folder.available
            ? t("settings.folderHint", { path: folder.path, count: folder.count })
            : t("settings.folderUnavailable", { path: folder.path })}
        >
          {folder.available ? (
            <SecondaryButton onClick={() => void api.revealPath(folder.path)}>
              <span className="inline-flex items-center gap-1.5"><FolderOpen className="h-4 w-4" />{t("settings:library.openFolder")}</span>
            </SecondaryButton>
          ) : (
            <SecondaryButton onClick={() => relocateFolder(folder.path)}>{t("settings.relocateFolder")}</SecondaryButton>
          )}
          {/* Stops reading the folder; its files are left alone. */}
          <IconActionButton title={t("settings.removeFolder")} onClick={() => removeFolder(folder.path)}><X /></IconActionButton>
        </FieldRow>
      ))}
    </Group>
  );
}
