// The file Save As offers: IMG_1.jpg's copy is IMG_1_edited.jpg next to it, as it always
// was. A copy of a copy has that said once, and a number: IMG_1_edited 2.jpg.

import api from "../../api";
import { exportName } from "../../exports/presets";
import { EDITED_STEM, deriveEditedFileName, replaceFileName } from "./render/canvasHelpers";
import { pathParts } from "./pathParts";

/**
 * @param {string} path  the file it is a copy of
 * @param {object} options
 *   free: a name no file has, as one is likely there: another copy, or the file itself. It is
 *     always for one that is named as a copy
 *   not: paths that are no name for it, also where no file has them any more: one the edit is
 *     drawn from was deleted, and the copy would be taken for that one
 *   preset: the export preset, whose format it is written in
 */
export async function copyPathOf(path, { free = false, not = [], preset = null } = {}) {
  const copy = replaceFileName(path, exportName(deriveEditedFileName(path), preset));
  const isCopy = !!path && EDITED_STEM.test(pathParts(path).stem);
  if (!(free || isCopy) || !api.has("exportSetTargets")) return copy;
  const dir = replaceFileName(copy, "");
  const setOf = (at) => ({ dir, names: [at.slice(dir.length)] });
  const isThere = async (at) => (await api.exportSetTargets(setOf(at))).existing.length > 0;
  // A folder that can't be read is no reason not to ask where it goes.
  if (!not.includes(copy) && !(await isThere(copy).catch(() => false))) return copy;
  let { paths: [at] } = await api.exportSetTargets({ ...setOf(copy), keepBoth: true });
  while (not.includes(at)) {
    do at = at.replace(/\d+(?=\.\w+$)/, (n) => Number(n) + 1);
    while (await isThere(at));
  }
  return at;
}
