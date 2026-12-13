// Where the files of one export go when there are several of them, named alike and
// numbered: Split's panels (pano_split_01.png …), a batch collage's pages
// (collage_01.jpg …). Before anything is drawn the main process says which of their
// names are taken (electron/exportSet.js). None: they are written, never over a file
// that comes meanwhile. Some: the user chooses once for the export, Replace (written
// over, through a temporary file, never through a link), Keep Both (the whole set
// under one free name: a "pano_split 2" folder, or "collage_01 2.jpg", "collage_02
// 2.jpg" …) or Cancel. An export preset never writes over a file: its set takes the
// free name unasked.
//
// Replace writes the set's own names. Files of an earlier, larger set (its _09 and
// _10 where this one has 8) are left as they are: nothing the export does not write
// is touched, and they are not counted.

import api from "../api";
import { choose } from "../components/confirm";
import { fileName } from "../utils/format";
import { inFolder } from "./presets";

/** The user said Cancel: nothing is written. */
const CANCELLED = null;

/**
 * @param {object} set
 *   dir: the folder the files go into, or holds their own folder; folder: that folder's
 *   name ("" none); names: the files', in order
 *   preset: the export preset, or null (the tool's defaults)
 *   create: make the folder where it is missing, as the tool always did without a
 *   preset (a preset's folder is prepare-export-directory's)
 *   t: a translator
 * @returns {Promise<{ paths: string[], output: object } | null>} where each file goes,
 *   and how it is written (saveImage's / processAndSavePanels's `unique` or `replace`);
 *   null where the user cancelled. Throws where Replace would write over a link or a
 *   folder.
 */
export async function claimExportSet({ dir, folder = "", names, preset = null, create = !preset, t }) {
  // The browser downloads them, and a download never replaces a file.
  if (!api.has("exportSetTargets")) {
    const home = folder ? inFolder(dir, folder) : dir;
    return { paths: names.map((name) => inFolder(home, name)), output: {} };
  }
  const request = { dir, folder, names };
  const found = await api.exportSetTargets({ ...request, create });
  if (!found.existing.length) return { paths: found.paths, output: { unique: true } };

  const choice = preset ? "keep" : await choose({
    title: t("exports.clashTitle", { ns: "settings" }),
    message: t("exports.clashMessage", { ns: "settings", count: found.existing.length, folder: fileName(folder || dir) || dir }),
    choices: [
      { id: "replace", label: t("exports.replace", { ns: "settings" }), danger: true },
      { id: "keep", label: t("exports.keepBoth", { ns: "settings" }) },
    ],
    cancelLabel: t("actions.cancel", { ns: "common" }),
    danger: true,
  });
  if (choice === "replace") {
    // What a link points to is outside the folder, and a folder is no picture: neither
    // is written over, and then nothing of the set is.
    if (found.unreplaceable.length) {
      throw new Error(t("exports.notReplaced", { ns: "settings", name: fileName(found.unreplaceable[0]) }));
    }
    return { paths: found.paths, output: { replace: true } };
  }
  if (choice !== "keep") return CANCELLED;
  const free = await api.exportSetTargets({ ...request, keepBoth: true });
  return { paths: free.paths, output: { unique: true } };
}
