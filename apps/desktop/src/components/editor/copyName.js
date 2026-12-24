// What the editor calls the files it writes beside a photo. The file Save As offers: IMG_1.jpg's
// copy is IMG_1_edited.jpg next to it, as it always was. A copy of a copy has that said once,
// and a number: IMG_1_edited 2.jpg. A new version, which the edit goes on from, is
// IMG_1_version.jpg in the same way. Called as a copy it would be what the next Save As of the
// photo offers to write over. The library knows both by these names where it has nothing else
// to go by (resource_sets.py, _infer_origin_stem).

import api from "../../api";
import { exportName } from "../../exports/presets";
import { fileName } from "../../utils/format";
import { exportExtension } from "../../../shared/formats.mjs";
import { replaceFileName } from "./render/canvasHelpers";

// A name that says it already, with its number or without.
const SAID = { edited: /_edited(?: \d+)?$/, version: /_version(?: \d+)?$/ };

// How long a busy library is waited for before the name is asked for.
const LIBRARY_LIMIT_MS = 500;

// Whether saved edits are made of the file at `path`, and could not be opened again once
// another is there: also where the library doesn't say in time. One it doesn't have has none.
async function hasEditsOn(path) {
  const outputs = async () => (await api.listEditOutputs([(await api.getAssetDetail(path)).asset_id])).length > 0;
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, LIBRARY_LIMIT_MS, true); });
  try {
    return await Promise.race([outputs().catch(() => false), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * @param {string} path  the file it is a copy of
 * @param {object} options
 *   as: "edited" | "version", what the name says it is
 *   free: a name no file has, as one is likely there: another copy, or the file itself. It is
 *     always for one that is named as such a copy
 *   not: paths that are no name for it, also where no file has them any more: one the edit is
 *     drawn from was deleted, and the copy would be taken for that one
 *   preset: the export preset, whose format it is written in
 * @returns {Promise<string>}  never that of a file that saved edits are made of
 */
export async function copyPathOf(path, { as = "edited", free = false, not = [], preset = null } = {}) {
  const name = fileName(path || "image.jpg");
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const copy = replaceFileName(path, exportName(`${stem.replace(SAID[as], "")}_${as}.${exportExtension(name)}`, preset));
  if (!api.has("exportSetTargets")) return copy;
  const dir = replaceFileName(copy, "");
  const setOf = (at) => ({ dir, names: [at.slice(dir.length)] });
  const isThere = async (at) => (await api.exportSetTargets(setOf(at))).existing.length > 0;
  // A folder that can't be read is no reason not to ask where it goes.
  const isTaken = not.includes(copy) || (await isThere(copy).catch(() => false) && (free || SAID[as].test(stem) || await hasEditsOn(copy)));
  if (!isTaken) return copy;
  let { paths: [at] } = await api.exportSetTargets({ ...setOf(copy), keepBoth: true });
  while (not.includes(at)) {
    do at = at.replace(/\d+(?=\.\w+$)/, (n) => Number(n) + 1);
    while (await isThere(at));
  }
  return at;
}
