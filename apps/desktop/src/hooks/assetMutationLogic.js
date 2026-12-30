// The pure part of an optimistic asset write (useAssetMutations): a rating,
// a flag or a description is shown on the loaded records at once, written to
// the catalog, and put back if the write fails. What the records hold before
// and after is computed here, where it can be unit-tested without React.

// What a flag is stored as (sidecar db/assets.py FLAG_VALUES).
export const FLAG_VALUES = { pick: 1, reject: -1, none: 0 };

// The ids a mutation acts on: no blanks, no repeats, in the order given.
export function uniqueIds(assetIds) {
  return [...new Set((assetIds || []).filter(Boolean))];
}

// The fields `read` returns for each targeted record, keyed by asset id: the
// grid's rows and the Inspector's record alike (the latter need not be in the
// grid), the first occurrence of an id winning. A failed write is undone
// from this (rollbackPatch).
export function snapshotFields(records, targetSet, read) {
  const previous = new Map();
  for (const record of records) {
    if (!record || !targetSet.has(record.asset_id) || previous.has(record.asset_id)) continue;
    previous.set(record.asset_id, read(record));
  }
  return previous;
}

// The record with `patch(record)` applied when it is targeted; the same
// object otherwise, so an untouched row keeps its identity.
export function patchRecord(record, targetSet, patch) {
  return record && targetSet.has(record.asset_id) ? { ...record, ...patch(record) } : record;
}

export function patchList(list, targetSet, patch) {
  return list.map((record) => patchRecord(record, targetSet, patch));
}

// The patch that undoes an optimistic one: what the snapshot holds for the
// record, or nothing for a record loaded since.
export const rollbackPatch = (previous) => (record) => previous.get(record.asset_id) || {};

// ── the three writes ──

export const ratingFields = (record) => ({ app_rating: record.app_rating ?? null });
export const ratingPatch = (rating) => () => ({ app_rating: rating });

export const flagFields = (record) => ({ app_flag: record.app_flag ?? null });
export const flagPatch = (value) => () => ({ app_flag: value });

export const descriptionFields = (record) => ({
  description: record.description ?? null,
  description_source: record.description_source ?? null,
});

// The description as shown after the user's write: their text ("" leaves it
// empty, their choice), or with null the AI's caption again, where there is one.
export const descriptionPatch = (value) => (record) => {
  if (value !== null) return { description: value || null, description_source: "user" };
  const ai = (record.ai_caption || record.annotation?.caption || "").trim();
  return { description: ai || null, description_source: ai ? "ai" : null };
};

// The description value the catalog is sent: null hands the field back to
// the AI; anything else is trimmed text.
export function normalizeDescription(text) {
  return text === null ? null : String(text || "").trim();
}

// The photos a Delete from Disk took out of the catalog: the rows the sidecar
// deleted. A photo left alone (its drive not connected, its file refused by the
// Trash; electron/deleteFromDisk.js) stays in the loaded views. An answer
// without rows (an older main process) took every photo asked for.
export function deletedFromDisk(result, targetIds) {
  if (!Array.isArray(result?.deleted)) return targetIds;
  const deleted = new Set(result.deleted.map((row) => row?.asset_id).filter(Boolean));
  return targetIds.filter((id) => deleted.has(id));
}

// What the second confirmation of a Delete from Disk asks about: the photos
// the Trash refused for want of one (electron/deleteFromDisk.js
// `trashUnsupported`), how many files that is, how many of them a paired RAW,
// and the files per photo, which are exactly what the permanent delete is
// then sent: nothing the dialog didn't count.
export function permanentDeletePlan(trashUnsupported) {
  const entries = (Array.isArray(trashUnsupported) ? trashUnsupported : [])
    .map((entry) => ({
      assetId: entry?.assetId,
      files: (Array.isArray(entry?.files) ? entry.files : []).filter((file) => file?.path),
    }))
    .filter((entry) => entry.assetId && entry.files.length);
  const files = entries.flatMap((entry) => entry.files);
  return {
    assetIds: entries.map((entry) => entry.assetId),
    photos: entries.length,
    files: files.length,
    raw: files.filter((file) => file.raw).length,
    paths: new Set(files.map((file) => file.path)),
    filesByAsset: Object.fromEntries(entries.map((entry) => [entry.assetId, entry.files.map((file) => file.path)])),
  };
}

// The files of a photo, a row of the grid, say: a pair has two.
export const filesOfPhoto = (photo) => [photo.image_path, photo.pair_raw_path].filter(Boolean);

// How many files the first question of a Delete from Disk is about, and how
// many of them are a paired RAW, which the grid doesn't show.
export function filesOfPhotos(photos) {
  return { files: photos.flatMap(filesOfPhoto).length, raw: photos.filter((photo) => photo.pair_raw_path).length };
}

// What a finished Delete from Disk tells the user: all to the Trash, all
// deleted for good, or some of each, with both counts. Out of `total` photos,
// or in files, where the question counted those.
const deleted = (trashed, permanent) => {
  if (!permanent) return { kind: "trash", count: trashed };
  return trashed ? { kind: "mixed", count: trashed, permanent } : { kind: "permanent", count: permanent };
};
export function diskDeleteSummary(result, total) {
  const permanent = Math.min(Number(result?.permanentPhotos || 0), total);
  return deleted(total - permanent, permanent);
}
export const diskDeletedFiles = (result) => deleted(Number(result?.trashed || 0), Number(result?.permanentlyDeleted || 0));
