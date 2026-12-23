// What the panel lists as the photo's versions: the edit's own (the original,
// what was made of it since) and every repaint the library has of the photo.
import { newestFirst } from "../../../src/components/editor/doc/photoSources";
import { parseStamp } from "../../../src/components/foldersPage";
import { fileName } from "../../../src/utils/format";

/**
 * @param {object[]} versions  the edit's, as photoSources.sourceRowsOf has them:
 *   the original first, then the newest first:
 *   { sid, name, via, inUse, path, assetId, at, state, canUse, previewPath? }
 * @param {object[]} repaints  the library's, the newest first (api.listRepaintHistory)
 * @returns {object[]} the original, then both together, the newest first, each
 *   once: rows as in `versions`, with a `key` (the same once a repaint of the
 *   library's is used, and is the edit's), a small picture (`previewPath`) and
 *   what it was made with (`made`, or null). One that is not in the edit has no
 *   `sid`; used with the `at` it has here, it stays where it is.
 */
export function versionRows(versions, repaints) {
  // By the asset, never the path: the file may have been renamed since.
  const madeOf = (version) => repaints.find((made) => made.asset_id === version.assetId) ?? null;
  const row = (version) => {
    const made = madeOf(version);
    return { ...version, key: version.assetId ?? version.sid, previewPath: version.previewPath ?? made?.preview_path, made };
  };
  const [original, ...later] = versions;
  // The photo that is edited can be a repaint itself, and is listed as the original.
  const onlyInLibrary = repaints.filter((made) => !versions.some(({ assetId }) => assetId === made.asset_id)).map((made) => ({
    key: made.asset_id, name: fileName(made.output_path), via: "repaint", inUse: false, state: "ready", canUse: true,
    path: made.output_path, assetId: made.asset_id, job: made.job_id, previewPath: made.preview_path, made,
    at: parseStamp(made.finished_at, { zoneless: "utc" })?.toISOString() ?? null,
  }));
  return [...(original ? [row(original)] : []), ...newestFirst([...onlyInLibrary, ...later.map(row)])];
}
