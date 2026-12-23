// Where the files of one export go when there are several of them, named alike and
// numbered: Split's panels (pano_split_01.png …), a batch collage's pages
// (collage_01.jpg …). Before anything is drawn the main process says which of their
// names are taken (electron/exportSet.js). None: they are written, never over a file
// that comes meanwhile. Some: the user chooses once for the export, Replace (the files
// counted written over, through a temporary file, never through a link), Keep Both
// (the whole set under one free name: a "pano_split 2" folder, or "collage_01 2.jpg",
// "collage_02 2.jpg" …) or Cancel. An export preset never writes over a file: its set
// takes the free name unasked, and so does one that is made again of a panel that was
// saved (`keepsBoth`).
//
// Replace writes the set's own names. Files of an earlier, larger set (its _09 and
// _10 where this one has 8) are left as they are: nothing the export does not write
// is touched, and they are not counted. A file that comes at one of the set's other
// names while the dialog is open is not written over either: Replace is for the files
// the dialog counted.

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
 *   keepsBoth: whether it is Keep Both without a question where names are taken
 *   t: a translator
 * @returns {Promise<{ paths: string[], output: object } | null>} where each file goes,
 *   and how it is written (saveImage's / processAndSavePanels's `unique`, or `replace`:
 *   the files to write over, in the folder `replaceIn` (its real path, as the main
 *   process found it), and `create`: the folder made first, as the tool always made it
 *   without a preset; a preset's is prepare-export-directory's); null where the user
 *   cancelled. Throws where Replace would write over a link, a folder or a locked file.
 */
export async function claimExportSet({ dir, folder = "", names, preset = null, keepsBoth = false, t }) {
  const fresh = { unique: true, ...(preset ? null : { create: true }) };
  // The browser downloads them, and a download never replaces a file. A main process
  // older than this (a dev window's, not restarted) is not asked, and writes them never
  // over a file either; nor does it know `create`, so the set's own folder is made
  // here (prepare-export-directory, which makes that one folder in one that is there).
  if (!api.has("exportSetTargets")) {
    const home = folder ? inFolder(dir, folder) : dir;
    if (folder && api.has("prepareExportDirectory")) await api.prepareExportDirectory(dir, folder);
    return { paths: names.map((name) => inFolder(home, name)), output: fresh };
  }
  const request = { dir, folder, names };
  const found = await api.exportSetTargets(request);
  if (!found.existing.length) return { paths: found.paths, output: fresh };

  const choice = preset || keepsBoth ? "keep" : await choose({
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
    // What a link points to is outside the folder, a folder is no picture, and a locked
    // file is not written over: then nothing of the set is.
    if (found.unreplaceable.length) {
      throw new Error(t("exports.notReplaced", { ns: "settings", name: fileName(found.unreplaceable[0]) }));
    }
    return { paths: found.paths, output: { replace: found.existing, replaceIn: found.home, create: true } };
  }
  if (choice !== "keep") return CANCELLED;
  const free = await api.exportSetTargets({ ...request, keepBoth: true });
  return { paths: free.paths, output: fresh };
}
