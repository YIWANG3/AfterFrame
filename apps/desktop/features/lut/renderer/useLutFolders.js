// The folders of LUTs that are read where they are (docs/lut-plan.md §1), as the editor's
// panel and Settings change them: one more, one that moved pointed at where it is now, one no
// longer read. None of it touches a file.

import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import api from "../../../src/api";

// `reload` reads the library again. `onError` is given what went wrong, in words: a toast over
// the editor, a line in Settings.
export function useLutFolders({ reload, onError }) {
  const { t } = useTranslation("lut");

  // Picked in the system's dialog and added; null where none was.
  const add = useCallback(async () => {
    const res = await api.addLutFolder(null);
    if (res?.error) onError(t(`errors.${res.error}`, { defaultValue: res.error }));
    return !res || res.error || res.canceled ? null : res.folder;
  }, [onError, t]);

  const addFolder = useCallback(async () => {
    if (await add()) await reload();
  }, [add, reload]);

  const relocateFolder = useCallback(async (oldPath) => {
    const folder = await add();
    if (!folder) return;
    if (folder !== oldPath) await api.removeLutFolder(oldPath);
    await reload();
  }, [add, reload]);

  const removeFolder = useCallback(async (folderPath) => {
    await api.removeLutFolder(folderPath);
    await reload();
  }, [reload]);

  return { addFolder, relocateFolder, removeFolder };
}
