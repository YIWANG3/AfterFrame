// What the panel lists as the photo's versions: the edit's own (the original,
// what was made of it since) and every repaint the library has of the photo.
// How each is called is versionNames.js's.
import { newestFirst } from "../../../src/components/editor/doc/photoSources";
import { parseStamp } from "../../../src/components/foldersPage";

// The library keeps a photo, the copies saved of it and the repaints of each
// together. Of those repaints, the ones made of this photo, of a picture of
// the edit or of one of these again, however long the chain; a saved copy is a
// photo of its own, and so its repaints are not this one's versions. What
// nobody can tell that of is kept: one whose origin is not known (any more),
// and all of them where it is the photo's own name in the library that is not.
function repaintsOfThis(versions, repaints) {
  const ids = new Set(versions.map(({ assetId }) => assetId));
  const isOfThis = ({ parent_asset_id: of }) => of == null || versions[0]?.assetId == null || ids.has(of);
  // Until there is none more: what came by an import is in no order of its own.
  for (let had = -1; had < ids.size;) {
    had = ids.size;
    for (const made of repaints) if (isOfThis(made)) ids.add(made.asset_id);
  }
  return repaints.filter(isOfThis);
}

/**
 * @param {object[]} versions  the edit's, as photoSources.sourceRowsOf has them:
 *   the original first, then the newest first:
 *   { sid, via, number, inUse, path, assetId, at, state, canUse, previewPath? }
 * @param {object[]} repaints  the library's, the newest first (api.listRepaintHistory)
 * @param {string[]} unreadable  those of the library's, by their asset, whose
 *   picture could not be read: nobody looks before one is pressed
 * @returns {object[]} the original, then both together, the newest first, each
 *   once: rows as in `versions`, with a `key` (the same once a repaint of the
 *   library's is used, and is the edit's), a small picture (`previewPath`) and
 *   what it was made with (`made`, or null). One that is not in the edit has no
 *   `sid` and no `number`; used with the `at` it has here, it stays where it is.
 */
export function versionRows(versions, repaints, unreadable) {
  // By the asset, never the path: the file may have been renamed since.
  const madeOf = (version) => repaints.find((made) => made.asset_id === version.assetId) ?? null;
  const row = (version) => {
    const made = madeOf(version);
    return { ...version, key: version.assetId ?? version.sid, previewPath: version.previewPath ?? made?.preview_path, made };
  };
  const [original, ...later] = versions;
  // The photo that is edited can be a repaint itself, and is listed as the original.
  const onlyInLibrary = repaintsOfThis(versions, repaints).filter((made) => !versions.some(({ assetId }) => assetId === made.asset_id)).map((made) => ({
    key: made.asset_id, via: "repaint", inUse: false,
    ...(unreadable.includes(made.asset_id) ? { state: "missing", canUse: false } : { state: "ready", canUse: true }),
    path: made.output_path, assetId: made.asset_id, job: made.job_id, previewPath: made.preview_path, made,
    at: parseStamp(made.finished_at, { zoneless: "utc" })?.toISOString() ?? null,
  }));
  return [...(original ? [row(original)] : []), ...newestFirst([...onlyInLibrary, ...later.map(row)])];
}
