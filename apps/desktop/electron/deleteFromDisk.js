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
//     the files the renderer was told about are unlinked, never another, with
//     the same offline/failure safeguards.
// A photo whose file is already gone just leaves the catalog, as before.
//
// What goes is what was agreed to: `files`, the files each photo had when it
// was asked (asset id → paths), and `only`: "rejected" if that is why they go.
// A question may stay open for long, and a photo may be kept after all
// meanwhile, moved, paired with its RAW, or the library may not be the one
// that is open any more (`isCurrent`). So a photo is asked about once more
// right before its files go, and one that isn't as agreed is left alone as a
// whole, in `changed`.
//
// Which files are a photo's, and whether they answer, the sidecar says
// (photo-files, check-sources); a merged RAW+JPG pair is one photo, and its
// RAW goes with it. Without an answer for every file of a photo, leave the
// photo alone.

const fs = require("node:fs");
const path = require("node:path");
const originals = require("./media/originalFiles");
const { networkVolumeOf } = require("./networkVolume");
const { CHECK_SOURCES_MAX } = require("./sidecar/commands");

// Each photo can have a merged RAW. Keep both in the same source check.
const BATCH_SIZE = CHECK_SOURCES_MAX / 2;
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
  } catch {
    return false; // A disconnected share cannot confirm it is writable.
  }
}

// Only a definite absence can corroborate a "missing" answer. In
// particular, statOrNull would turn a lost connection into absence too.
async function fileExists(file) {
  try {
    await originals.stat(file);
    return true;
  } catch (err) {
    return err?.code === "ENOENT" ? false : null;
  }
}

// A drive can drop after check-sources. Check both halves before touching
// either, including files already trashed in the first pass.
async function stillMatches(own, exists) {
  for (const { file, state } of own) {
    if (state !== "present" && state !== "missing") return false;
    if ((await exists(file)) !== (state === "present")) return false;
  }
  return true;
}

// Of the photos in the catalog, the files and whether each is there.
async function checkBatch(commands, ids) {
  const photos = await commands.photoFiles(ids);
  const asked = Object.values(photos).flatMap(({ files }) => files.map((file) => file.asset_id));
  const states = asked.length ? await commands.checkSources({ assetIds: asked }) : {};
  return new Map(Object.entries(photos).map(([id, { files }]) => [id, files.map(({ asset_id: owner, path: file, raw }) => (
    { file, raw, state: states[owner]?.image_path === file ? states[owner].state : "unknown" }
  ))]));
}

const EMPTY = Object.freeze({
  deleted: [],
  trashed: 0,
  permanentlyDeleted: 0,
  failed: [],
  offline: [],
  changed: [],
  trashUnsupported: [],
});

async function deleteFromDisk({
  commands,
  assetIds,
  files,
  only = null,
  isCurrent = () => true,
  trashItem,
  exists = fileExists,
  permanent = false,
  unlinkFile = fs.promises.unlink,
  canUnlink = defaultCanUnlink,
  onNetworkVolume = defaultOnNetworkVolume,
}) {
  const ids = [...new Set((assetIds || []).filter(Boolean))];
  if (!ids.length) return { ...EMPTY };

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
    if (permanent) {
      try {
        await unlinkFile(file);
        permanentlyDeleted += 1;
        return "ok";
      } catch (err) {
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

  // `now`: what the library says of the photo. (Of a pair that comes back for
  // the permanent delete, one file may have gone to the Trash already.)
  const isAsAgreed = (id, own, now) => now?.files.length === own.length
    && files?.[id]?.every((agreed) => own.some(({ file }) => file === agreed))
    && own.every(({ file, state }) => now.files.some((one) => one.path === file) && ((permanent && state === "missing") || files[id].includes(file)))
    && (only !== "rejected" || now.rejected);

  const offline = []; // Includes files we could not check, as with an unknown source state.
  const changed = [];
  const deleted = [];
  const trashUnsupported = [];
  const removePhoto = async (id, checked) => {
    // It has left the library, or the library is another one.
    if (!isCurrent() || (checked && !checked.has(id))) {
      changed.push(id);
      return false;
    }
    const own = checked?.get(id);
    const now = own && await stillMatches(own, exists) && await commands.photoFiles([id]).catch(() => null);
    if (!now) {
      (isCurrent() ? offline : changed).push(id);
      return false;
    }
    if (!isCurrent() || !isAsAgreed(id, own, now[id])) {
      changed.push(id);
      return false;
    }
    const noTrash = [];
    for (const entry of own) {
      if (entry.state === "missing") continue;
      const outcome = await removeFile(entry.file);
      if (outcome === "failed") return false;
      if (outcome === "no-trash") noTrash.push({ path: entry.file, raw: entry.raw });
    }
    if (noTrash.length) trashUnsupported.push({ assetId: id, files: noTrash });
    return !noTrash.length;
  };

  for (let start = 0; start < ids.length; start += BATCH_SIZE) {
    const batch = ids.slice(start, start + BATCH_SIZE);
    const checked = await checkBatch(commands, batch).catch(() => null);
    const going = [];
    for (const id of batch) {
      if (await removePhoto(id, checked)) going.push(id);
    }
    if (!going.length) continue;
    // Its files are gone; not if it has been given another one since.
    const answer = isCurrent()
      ? await commands.deleteImageAssets(going, { files: Object.fromEntries(going.map((id) => [id, checked.get(id).map(({ file }) => file)])) })
      : { removed: [], kept: going };
    deleted.push(...answer.removed);
    changed.push(...answer.kept);
  }
  return { deleted, trashed, permanentlyDeleted, failed, offline, changed, trashUnsupported };
}

module.exports = { deleteFromDisk, isTrashUnsupportedError };
