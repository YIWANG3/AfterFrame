// What the panel lists as the photo's versions: the edit's own (the original,
// what was made of it since) and every repaint the library has of the photo.
import { fileName } from "../../../src/utils/format";

/**
 * @param {object[]} versions  the edit's, the original first:
 *   { sid, name, via, inUse, path, assetId, state, canUse, previewPath? }
 * @param {object[]} repaints  the library's, the newest first (api.listRepaintHistory)
 * @returns {object[]} the original, the edit's that the library has not as a
 *   repaint, then the library's: rows as in `versions`, with a `key` (the same
 *   once a repaint of the library's is used, and is the edit's), a small picture
 *   (`previewPath`) and what it was made with (`made`, or null). One that is not
 *   in the edit has no `sid`.
 */
export function versionRows(versions, repaints) {
  // By the asset, never the path: the file may have been renamed since.
  const madeOf = (version) => repaints.find((made) => made.asset_id === version.assetId) ?? null;
  const row = (version) => {
    const made = madeOf(version);
    return { ...version, key: version.assetId ?? version.sid, previewPath: version.previewPath ?? made?.preview_path, made };
  };
  const [original, ...later] = versions;
  return [
    ...(original ? [row(original)] : []),
    ...later.filter((version) => !madeOf(version)).reverse().map(row),
    // The photo that is edited can be a repaint itself, and is listed above.
    ...repaints.filter((made) => made.asset_id !== original?.assetId).map((made) => {
      const inEdit = later.find((version) => version.assetId === made.asset_id);
      return inEdit ? row(inEdit) : {
        key: made.asset_id, name: fileName(made.output_path), via: "repaint", inUse: false, state: "ready", canUse: true,
        path: made.output_path, assetId: made.asset_id, job: made.job_id, previewPath: made.preview_path, made,
      };
    }),
  ];
}
