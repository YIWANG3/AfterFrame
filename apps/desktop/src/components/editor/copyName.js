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
 *   preset: the export preset, whose format it is written in
 */
export async function copyPathOf(path, { free = false, preset = null } = {}) {
  const copy = replaceFileName(path, exportName(deriveEditedFileName(path), preset));
  const isCopy = !!path && EDITED_STEM.test(pathParts(path).stem);
  if (!(free || isCopy) || !api.has("exportSetTargets")) return copy;
  const dir = replaceFileName(copy, "");
  const set = { dir, names: [copy.slice(dir.length)] };
  // A folder that can't be read is no reason not to ask where it goes.
  const { existing } = await api.exportSetTargets(set).catch(() => ({ existing: [] }));
  return existing.length ? (await api.exportSetTargets({ ...set, keepBoth: true })).paths[0] : copy;
}
