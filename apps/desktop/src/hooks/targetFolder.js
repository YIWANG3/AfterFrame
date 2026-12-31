// The target folder: where B puts the selected photos (Lightroom's target
// collection). It is the folder the user last made or last added photos to,
// by any means — the field in the sidebar, a drop, the context menu, the key
// itself. Remembered per catalog, so it survives a restart; it only counts
// while it is still a folder (not deleted, not a smart collection).

import { adoptLegacyPrefs, clearPref, readPref, text, writePref } from "../utils/prefs";

const PREF = "targetFolder:";
// Up to 0.6.1 bare localStorage keys; they move once.
adoptLegacyPrefs("afterframe-target-folder:", PREF);

export function readTargetFolderId(catalogKey) {
  return (catalogKey && readPref(PREF + catalogKey, null, text(200))) || null;
}

export function writeTargetFolderId(catalogKey, collectionId) {
  if (!catalogKey) return;
  if (collectionId) writePref(PREF + catalogKey, collectionId);
  else clearPref(PREF + catalogKey);
}

// The folder `collectionId` names among `collections`, or null.
export function resolveTargetFolder(collections, collectionId) {
  if (!collectionId) return null;
  return (collections || []).find((c) => c.collection_id === collectionId && c.kind === "manual") || null;
}
