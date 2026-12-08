// Delete from Disk: the originals go to the Trash, then the photos leave the
// catalog. Trashing first means the file is already gone when the sidecar
// delete runs, so no tombstone is written (none is needed: a trashed file
// can't reappear in a watched folder).
//
// A photo leaves the catalog only once its files are in the Trash (#518):
//   - one on a drive or network share that isn't connected (or that doesn't
//     answer in time) is left alone, file and record: the dialog promised the
//     Trash, and its file is likely still there;
//   - one whose file the Trash refused (an SMB share without a Trash, say)
//     keeps its record too.
// A photo whose file is already gone just leaves the catalog, as before.
//
// Which files are a photo's, and whether they answer, the sidecar says
// (check-sources); a merged RAW+JPG pair is one photo, and its RAW goes with
// it. When the sidecar can't say, the paths the renderer sent are trashed and
// every photo leaves the catalog, as before.

const originals = require("./media/originalFiles");

const UNREACHABLE = new Set(["offline", "unknown"]);

async function deleteFromDisk({ commands, assetIds, paths = [], trashItem, exists = originals.exists }) {
  const ids = [...new Set((assetIds || []).filter(Boolean))];
  if (!ids.length) return { deleted: [], trashed: 0, failed: [], offline: [] };
  const pairs = (await commands.rawPairFiles(ids).catch(() => [])) || [];
  const rawOf = new Map(pairs.filter((pair) => pair?.raw_path).map((pair) => [String(pair.asset_id), pair]));
  const asked = [...ids, ...[...rawOf.values()].map((pair) => pair.raw_asset_id).filter(Boolean)];
  const states = typeof commands.checkSources === "function"
    ? await commands.checkSources({ assetIds: asked }).catch(() => null)
    : null;

  let trashed = 0;
  const failed = [];
  const trash = async (file) => {
    if (!(await exists(file))) return true;
    try {
      await trashItem(file);
      trashed += 1;
      return true;
    } catch (err) {
      failed.push({ path: file, error: err?.message || String(err) });
      return false;
    }
  };

  if (!states) {
    const files = [...new Set([...(paths || []), ...[...rawOf.values()].map((pair) => pair.raw_path)].filter(Boolean))];
    for (const file of files) await trash(file);
    const deleted = await commands.deleteImageAssets(ids);
    return { deleted, trashed, failed, offline: [] };
  }

  const offline = [];
  const going = [];
  for (const id of ids) {
    const raw = rawOf.get(id);
    const own = [
      { assetId: id, file: states[id]?.image_path, state: states[id]?.state },
      ...(raw ? [{ assetId: raw.raw_asset_id, file: raw.raw_path, state: states[raw.raw_asset_id]?.state }] : []),
    ].filter((entry) => entry.file);
    if (own.some((entry) => UNREACHABLE.has(entry.state))) {
      offline.push(id);
      continue;
    }
    let ok = true;
    for (const entry of own) ok = (await trash(entry.file)) && ok;
    if (ok) going.push(id);
  }
  const deleted = going.length ? await commands.deleteImageAssets(going) : [];
  return { deleted, trashed, failed, offline };
}

module.exports = { deleteFromDisk };
