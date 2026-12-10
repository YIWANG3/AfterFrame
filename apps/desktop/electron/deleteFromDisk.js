// Delete from Disk: the originals go to the Trash, then the photos leave the
// catalog. Trashing first means the file is already gone when the sidecar
// delete runs, so no tombstone is written (none is needed: a trashed file
// can't reappear in a watched folder).
//
// A photo leaves the catalog only once its files are gone (#518):
//   - one on a drive or network share that isn't connected (or that doesn't
//     answer in time) is left alone, file and record: its file is likely still
//     there;
//   - one whose file the Trash refused (an SMB share without a Trash, say)
//     keeps its record too, and is returned in `trashUnsupported` when the
//     volume appears to lack Trash support (rather than a permission/busy
//     error) so the renderer can offer an explicit permanent-delete confirmation;
//   - with `permanent: true` (only after that second confirmation), originals
//     are unlinked directly with the same offline/failure safeguards.
// A photo whose file is already gone just leaves the catalog, as before.
//
// Which files are a photo's, and whether they answer, the sidecar says
// (check-sources); a merged RAW+JPG pair is one photo, and its RAW goes with
// it. When the sidecar can't say, the paths the renderer sent are trashed and
// every photo leaves the catalog, as before (except in `permanent` mode, where
// catalog records stay if any unlink failed).

const fs = require("node:fs");
const path = require("node:path");
const originals = require("./media/originalFiles");

const UNREACHABLE = new Set(["offline", "unknown"]);
const PERMISSION_OR_BUSY_CODES = new Set(["EACCES", "EPERM", "EROFS", "EBUSY", "ETXTBSY"]);
const TRASH_UNSUPPORTED_CODES = new Set(["ENOSYS", "EXDEV", "ENOTSUP", "EOPNOTSUPP"]);
const PERMISSION_OR_BUSY_RE = /permission denied|operation not permitted|access is denied|read-only|resource busy|file is in use|being used by another process/i;
const TRASH_UNSUPPORTED_RE = /no trash|doesn['’]t have (?:a )?(?:trash|one)|does not support trash|cannot be moved to (?:the )?trash|couldn['’]t be moved to (?:the )?trash|failed to move item to trash|unable to trash|not supported|没有废纸篓|不支持废纸篓|移到废纸篓/i;

function isPermissionOrBusyError(err) {
  if (err?.code && PERMISSION_OR_BUSY_CODES.has(err.code)) return true;
  return PERMISSION_OR_BUSY_RE.test(String(err?.message || err || ""));
}

function isTrashUnsupportedError(err, file) {
  if (isPermissionOrBusyError(err)) return false;
  if (err?.code && TRASH_UNSUPPORTED_CODES.has(err.code)) return true;
  const message = String(err?.message || err || "");
  if (TRASH_UNSUPPORTED_RE.test(message)) return true;
  // On network / removable volumes (SMB, AFP, NFS, UNC shares), localized OS
  // Trash failures (not permission/busy) indicate the volume lacks Trash.
  return originals.onOtherVolume(file);
}

async function defaultCanUnlink(file) {
  try {
    await fs.promises.access(path.dirname(file), fs.constants.W_OK);
    return true;
  } catch (err) {
    return !PERMISSION_OR_BUSY_CODES.has(err?.code);
  }
}

async function defaultUnlink(file) {
  try {
    await fs.promises.unlink(file);
  } catch (err) {
    if (err?.code !== "ENOENT") throw err;
  }
}

async function deleteFromDisk({
  commands,
  assetIds,
  paths = [],
  trashItem,
  exists = originals.exists,
  permanent = false,
  unlinkFile = defaultUnlink,
  canUnlink = defaultCanUnlink,
}) {
  const ids = [...new Set((assetIds || []).filter(Boolean))];
  if (!ids.length) {
    return {
      deleted: [],
      trashed: 0,
      permanentlyDeleted: 0,
      failed: [],
      offline: [],
      trashUnsupported: [],
      trashUnsupportedPaths: [],
    };
  }
  const pairs = (await commands.rawPairFiles(ids).catch(() => [])) || [];
  const rawOf = new Map(pairs.filter((pair) => pair?.raw_path).map((pair) => [String(pair.asset_id), pair]));
  const asked = [...ids, ...[...rawOf.values()].map((pair) => pair.raw_asset_id).filter(Boolean)];
  const states = typeof commands.checkSources === "function"
    ? await commands.checkSources({ assetIds: asked }).catch(() => null)
    : null;

  let trashed = 0;
  let permanentlyDeleted = 0;
  const failed = [];
  const removeFile = async (file) => {
    if (!(await exists(file))) return { ok: true, unsupported: false };
    if (permanent) {
      try {
        await unlinkFile(file);
        permanentlyDeleted += 1;
        return { ok: true, unsupported: false };
      } catch (err) {
        if (err?.code === "ENOENT") return { ok: true, unsupported: false };
        failed.push({ path: file, error: err?.message || String(err) });
        return { ok: false, unsupported: false };
      }
    }
    try {
      await trashItem(file);
      trashed += 1;
      return { ok: true, unsupported: false };
    } catch (err) {
      failed.push({ path: file, error: err?.message || String(err) });
      const unsupported = isTrashUnsupportedError(err, file) && await canUnlink(file);
      return { ok: false, unsupported };
    }
  };

  if (!states) {
    const files = [...new Set([...(paths || []), ...[...rawOf.values()].map((pair) => pair.raw_path)].filter(Boolean))];
    for (const file of files) await removeFile(file);
    const deleted = permanent && failed.length ? [] : await commands.deleteImageAssets(ids);
    return {
      deleted,
      trashed,
      permanentlyDeleted,
      failed,
      offline: [],
      trashUnsupported: [],
      trashUnsupportedPaths: [],
    };
  }

  const offline = [];
  const going = [];
  const trashUnsupported = [];
  const trashUnsupportedPaths = [];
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
    let unsupported = false;
    for (const entry of own) {
      const outcome = await removeFile(entry.file);
      if (!outcome.ok) {
        ok = false;
        if (outcome.unsupported) {
          unsupported = true;
          trashUnsupportedPaths.push(entry.file);
        }
        break;
      }
    }
    if (ok) going.push(id);
    else if (unsupported) trashUnsupported.push(id);
  }
  const deleted = going.length ? await commands.deleteImageAssets(going) : [];
  return { deleted, trashed, permanentlyDeleted, failed, offline, trashUnsupported, trashUnsupportedPaths };
}

module.exports = { deleteFromDisk, isTrashUnsupportedError };
