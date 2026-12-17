import { browserDecodesOriginal } from "../../shared/formats.mjs";

// Which loaded cards the gallery should repair from disk because the source
// changed under the catalog (or an image never got its dimensions), and which
// assets are healthy again and get their repair budget back.
//
// Grouped by asset: an asset is healthy only when every card showing it is.
// Two cards sharing an asset (byte-identical RAW copies, before the sidecar
// split them) used to hand the stale one its budget back on every pass, so it
// was repaired, and re-rendered, forever.
export function staleSourceRepairs(items) {
  const stale = new Map(); // asset_id -> its first stale card
  const healthy = new Set();
  for (const item of items || []) {
    if (!item?.asset_id || item.indexed) continue;
    const metadata = item.image_metadata || {};
    const missingImageMetadata = item.asset_type === "image" && (
      Number(metadata.width || 0) <= 0
      || Number(metadata.height || 0) <= 0
      || Number(metadata.file_size || metadata.size_bytes || 0) <= 0
    );
    if (item.source_changed || missingImageMetadata) {
      if (!stale.has(item.asset_id)) stale.set(item.asset_id, item);
    } else {
      healthy.add(item.asset_id);
    }
  }
  return {
    stale: [...stale.values()],
    healthyIds: [...healthy].filter((id) => !stale.has(id)),
  };
}

// The repairs that wait for the next batch (`pending`: asset_id -> why). A
// picture that failed to load is repaired whatever else is said of its photo.
export function addRepair(pending, assetId, reason) {
  if (pending.get(assetId) !== "preview-error") pending.set(assetId, reason);
}

// One whose source only looked changed is not, once the catalog has caught up:
// a photo the editor overwrote is stale until that overwrite has taken it in,
// and reading it once more would match it anew, as another file.
export function dropHealthyRepairs(pending, healthyIds) {
  for (const id of healthyIds) {
    if (pending.get(id) === "stale-source") pending.delete(id);
  }
}

// A card with nothing to show until its thumbnail is made: none yet, and an
// original Chromium doesn't decode itself (a RAW, a video, or a TIFF / HEIC
// that media:// would first have to render at full size, one card at a time).
// Loading a RAW could only fail, and the failure was taken for a broken
// preview: a full refresh from disk on the resident sidecar, during an
// import, for thumbnails the import was about to make. A missing file never
// gets one.
//
// An original that isn't on the system disk is waited for too (`source_local`
// false, from browse): on a NAS showing it meant reading the whole file over
// the network for every card in view (50 MB for a 100 MP JPEG), and on a
// drive that went away, a stat that blocks the main process.
export function awaitingThumbnail(item) {
  if (!item?.asset_id || item.asset_type === "audio" || item.preview_path || item.exists_on_disk === false) return false;
  return item.indexed || item.asset_type === "raw" || item.asset_type === "video" || item.source_local === false
    || !browserDecodesOriginal(item.image_path);
}

// A collection or Discover tile can show embedded art, never the recording.
export function coverImagePath(item) {
  if (item?.asset_type === "audio") return item.preview_path || null;
  return item?.preview_path || item?.image_path || null;
}

// The file a card shows: its thumbnail, else the original while the
// thumbnail is on the way, if that is something a card may load (see
// awaitingThumbnail); else nothing.
export function cardImagePath(item) {
  if (item?.asset_type === "audio") return item.preview_path || null;
  if (item?.preview_path) return item.preview_path;
  if (!item?.image_path || item.indexed || item.exists_on_disk === false || item.source_local === false) return null;
  return item.image_path;
}

// Which loaded assets await a thumbnail, and which don't (their budget of
// thumbnail passes goes back). By asset, as above: a RAW copy whose file is
// gone must not hand back the budget of the copy still waiting.
export function thumbnailNeeds(items) {
  const awaiting = new Set();
  const settled = new Set();
  for (const item of items || []) {
    if (!item?.asset_id || item.indexed) continue;
    if (awaitingThumbnail(item)) awaiting.add(item.asset_id);
    else settled.add(item.asset_id);
  }
  return { awaitingIds: [...awaiting], settledIds: [...settled].filter((id) => !awaiting.has(id)) };
}
