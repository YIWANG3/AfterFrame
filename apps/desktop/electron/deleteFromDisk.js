// Delete from Disk: the originals go to the Trash, then the photos leave the
// catalog. Trashing first means the file is already gone when the sidecar
// delete runs, so no tombstone is written (none is needed: a trashed file
// can't reappear in a watched folder).
//
// A photo leaves the catalog only once its files are gone (#518):
//   - one on a drive or network share that isn't connected (or that doesn't
//     answer in time) is left alone, file and record: its file is likely still
//     there;
//   - one whose file the Trash refused keeps its record too. When the refusal
//     is because the volume has no Trash (a network share, or the system says
//     so: isTrashUnsupportedError) and the file could be deleted, the photo is
//     returned in `trashUnsupported` with the files the Trash refused, so the
//     renderer can ask before deleting those for good;
//   - with `permanent: true` (only after that second confirmation), exactly
//     the files the renderer was told about (`files`: asset id → paths) are
//     unlinked, never another, with the same offline/failure safeguards.
// A photo whose file is already gone just leaves the catalog, as before.
//
// Which files are a photo's, and whether they answer, the sidecar says
// (check-sources); a merged RAW+JPG pair is one photo, and its RAW goes with
// it. When the sidecar can't say, the paths the renderer sent are trashed and
// every photo leaves the catalog, as before; `permanent` then deletes nothing.

const fs = require("node:fs");
const path = require("node:path");
const originals = require("./media/originalFiles");
const { networkVolumeOf } = require("./networkVolume");

const UNREACHABLE = new Set(["offline", "unknown"]);
const PERMISSION_OR_BUSY_CODES = new Set(["EACCES", "EPERM", "EROFS", "EBUSY", "ETXTBSY"]);
// shell.trashItem rejects with the system's sentence and no code. What it
// says on macOS 26 (measured, en and zh-Hans):
//   locked (chflags uchg) or a folder that isn't writable:
//     "“a.jpg” couldn’t be moved to the trash because you don’t have permission to access it."
//     "未能将“a.jpg”移到废纸篓，因为你没有访问该诊断报告的许可。"
//   a volume without a Trash (WebDAV share, read-only disk image):
//     "“a.jpg” couldn’t be moved to the trash because the volume “V” doesn’t have one."
//     "未能将“a.jpg”移到废纸篓，因为宗卷“V”没有废纸篓。"
//   anything else, a damaged .Trashes folder say:
//     "“a.jpg” couldn’t be moved to the trash." / "未能将“a.jpg”移到废纸篓。"
// On Windows the sentence never says why ("Failed to perform delete
// operation", "Operation was aborted": platform_util_win.cc), so there only
// the volume can tell.
const PERMISSION_OR_BUSY_RE = /permission denied|operation not permitted|don['’]t have permission|access is denied|read-only|resource busy|file is in use|being used by another process|没有访问|没有权限|许可/i;
const NO_TRASH_RE = /because the volume .+ doesn['’]t have one|因为宗卷.+没有废纸篓/i;

function isPermissionOrBusyError(err) {
  if (err?.code && PERMISSION_OR_BUSY_CODES.has(err.code)) return true;
  return PERMISSION_OR_BUSY_RE.test(String(err?.message || err || ""));
}

// Whether the Trash refused `file` because its volume has no Trash: the
// system says so, or the file is on a network share (SMB, AFP, NFS, WebDAV …,
// ./networkVolume.js), which has none, and the refusal isn't about
// permission. Anything else is a plain failure: a locked file, a damaged
// .Trashes, a file in use on a local drive.
async function isTrashUnsupportedError(err, file, onNetworkVolume = defaultOnNetworkVolume) {
  if (isPermissionOrBusyError(err)) return false;
  if (NO_TRASH_RE.test(String(err?.message || err || ""))) return true;
  return Boolean(await onNetworkVolume(file));
}

// The folder's real path first, without a synchronous stat: networkVolumeOf
// would stat it on the main process, and on a busy share that stops the app.
async function defaultOnNetworkVolume(file) {
  const dir = path.dirname(String(file || ""));
  const real = await originals.realpath(dir).catch(() => dir);
  return Boolean(await networkVolumeOf(real, { exists: () => true, realpath: (value) => value }).catch(() => null));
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

// The files the renderer was told about, per photo: { assetId: [path, …] }.
function approvedFiles(files) {
  const approved = new Map();
  for (const [assetId, paths] of Object.entries(files || {})) {
    if (Array.isArray(paths)) approved.set(String(assetId), new Set(paths.filter((file) => typeof file === "string" && file)));
  }
  return approved;
}

const EMPTY = Object.freeze({
  deleted: [],
  trashed: 0,
  permanentlyDeleted: 0,
  failed: [],
  offline: [],
  trashUnsupported: [],
});

async function deleteFromDisk({
  commands,
  assetIds,
  paths = [],
  trashItem,
  exists = originals.exists,
  permanent = false,
  files = null,
  unlinkFile = defaultUnlink,
  canUnlink = defaultCanUnlink,
  onNetworkVolume = defaultOnNetworkVolume,
}) {
  const ids = [...new Set((assetIds || []).filter(Boolean))];
  if (!ids.length) return { ...EMPTY };
  const pairs = (await commands.rawPairFiles(ids).catch(() => [])) || [];
  const rawOf = new Map(pairs.filter((pair) => pair?.raw_path).map((pair) => [String(pair.asset_id), pair]));
  const asked = [...ids, ...[...rawOf.values()].map((pair) => pair.raw_asset_id).filter(Boolean)];
  const states = typeof commands.checkSources === "function"
    ? await commands.checkSources({ assetIds: asked }).catch(() => null)
    : null;

  // One look at the mounts per folder, not per file.
  const networkByDir = new Map();
  const onNetwork = (file) => {
    const dir = path.dirname(String(file || ""));
    if (!networkByDir.has(dir)) networkByDir.set(dir, Promise.resolve(onNetworkVolume(file)).catch(() => false));
    return networkByDir.get(dir);
  };

  let trashed = 0;
  let permanentlyDeleted = 0;
  const failed = [];
  // → "ok" (gone), "no-trash" (its volume has no Trash, and it could be
  // deleted) or "failed".
  const removeFile = async (file) => {
    if (!(await exists(file))) return "ok";
    if (permanent) {
      try {
        await unlinkFile(file);
        permanentlyDeleted += 1;
        return "ok";
      } catch (err) {
        if (err?.code === "ENOENT") return "ok";
        failed.push({ path: file, error: err?.message || String(err) });
        return "failed";
      }
    }
    try {
      await trashItem(file);
      trashed += 1;
      return "ok";
    } catch (err) {
      failed.push({ path: file, error: err?.message || String(err) });
      return (await isTrashUnsupportedError(err, file, onNetwork)) && (await canUnlink(file)) ? "no-trash" : "failed";
    }
  };

  if (!states) {
    // Without the sidecar nothing says which files are the photos': nothing
    // is deleted for good on the renderer's word alone.
    if (permanent) {
      const named = approvedFiles(files);
      const unchecked = [...new Set(ids.flatMap((id) => [...(named.get(id) || [])]))];
      return { ...EMPTY, failed: unchecked.map((file) => ({ path: file, error: "Couldn't check the photo's files" })) };
    }
    const all = [...new Set([...(paths || []), ...[...rawOf.values()].map((pair) => pair.raw_path)].filter(Boolean))];
    for (const file of all) await removeFile(file);
    const deleted = await commands.deleteImageAssets(ids);
    return { ...EMPTY, deleted, trashed, failed };
  }

  const approved = permanent ? approvedFiles(files) : null;
  const offline = [];
  const going = [];
  const trashUnsupported = [];
  for (const id of ids) {
    const raw = rawOf.get(id);
    const own = [
      { file: states[id]?.image_path, state: states[id]?.state, raw: false },
      ...(raw ? [{ file: raw.raw_path, state: states[raw.raw_asset_id]?.state, raw: true }] : []),
    ].filter((entry) => entry.file);
    if (own.some((entry) => UNREACHABLE.has(entry.state))) {
      offline.push(id);
      continue;
    }
    if (permanent) {
      // Exactly the files the second confirmation counted: one of the
      // photo's that it didn't name and that is still there keeps the photo.
      const named = approved.get(id) || new Set();
      let ok = true;
      for (const entry of own) {
        if (named.has(entry.file)) {
          if ((await removeFile(entry.file)) !== "ok") { ok = false; break; }
        } else if (await exists(entry.file)) {
          failed.push({ path: entry.file, error: "Not among the files confirmed for permanent deletion" });
          ok = false;
          break;
        }
      }
      if (ok) going.push(id);
      continue;
    }
    // Every file is offered to the Trash; a photo whose files the Trash
    // refused only for want of one is returned with exactly those files.
    const noTrash = [];
    let ok = true;
    for (const entry of own) {
      const outcome = await removeFile(entry.file);
      if (outcome === "no-trash") noTrash.push({ path: entry.file, raw: entry.raw });
      else if (outcome === "failed") { ok = false; break; }
    }
    if (!ok) continue;
    if (noTrash.length) trashUnsupported.push({ assetId: id, files: noTrash });
    else going.push(id);
  }
  const deleted = going.length ? await commands.deleteImageAssets(going) : [];
  return { deleted, trashed, permanentlyDeleted, failed, offline, trashUnsupported };
}

module.exports = { deleteFromDisk, isTrashUnsupportedError };
