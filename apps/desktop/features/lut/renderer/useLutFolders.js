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
  const say = useCallback((code) => onError(t(`errors.${code}`, { defaultValue: code })), [onError, t]);

  // Picked in the system's dialog and added; null where none was.
  const add = useCallback(async () => {
    const res = await api.addLutFolder(null);
    if (res?.error) say(res.error);
    return !res || res.error || res.canceled ? null : res.folder;
  }, [say]);

  const addFolder = useCallback(async () => {
    if (await add()) await reload();
  }, [add, reload]);

  const relocateFolder = useCallback(async (oldPath) => {
    const folder = await add();
    if (!folder) return;
    const res = folder !== oldPath ? await api.removeLutFolder(oldPath) : null;
    // The new one is there either way. Settings takes away what it said before as it starts to
    // read; this is said then, not after, when a slow disk has let another try go through.
    const read = reload();
    if (res?.error) say(res.error);
    await read;
  }, [add, reload, say]);

  const removeFolder = useCallback(async (folderPath) => {
    const res = await api.removeLutFolder(folderPath);
    if (res?.error) say(res.error);
    else await reload();
  }, [reload, say]);

  return { addFolder, relocateFolder, removeFolder };
}
