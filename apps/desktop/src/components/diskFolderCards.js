// The manager page's Folders tab (DiskFoldersManager.jsx): which folders it
// shows and in what order, over the sidecar's flat rows (db/folders.py
// list_folders: {path, name, parent, volume, direct, total, exists, missing,
// captured_from, captured_to, last_imported_at, cover_preview_paths}).
// Pure functions, kept apart so they can be tested.

import { ancestorsOf, isSynced, isWithin } from "./diskFolderTree";

export const DISK_PAGE_SORTS = ["name", "path", "count", "missing", "captured", "lastImported"];
export const DEFAULT_DISK_PAGE_SORT = "name";
export const DISK_PAGE_STATUSES = ["missing", "notFound", "synced", "notSynced"];

const text = (value) => String(value || "");

function comparator(sort, locale) {
  const byName = (a, b) => text(a.name).localeCompare(text(b.name), locale, { numeric: true, sensitivity: "base" })
    || text(a.path).localeCompare(text(b.path), locale, { numeric: true });
  const desc = (key) => (a, b) => text(b[key]).localeCompare(text(a[key])) || byName(a, b);
  switch (sort) {
    case "path": return (a, b) => text(a.path).localeCompare(text(b.path), locale, { numeric: true, sensitivity: "base" });
    case "count": return (a, b) => (b.total || 0) - (a.total || 0) || byName(a, b);
    case "missing": return (a, b) => (b.missing || 0) - (a.missing || 0) || byName(a, b);
    case "captured": return desc("captured_to");
    case "lastImported": return desc("last_imported_at");
    default: return byName;
  }
}

function matchesStatus(folder, status, watchedDirs) {
  switch (status) {
    case "missing": return (folder.missing || 0) > 0;
    case "notFound": return !folder.exists;
    case "synced": return isSynced(folder.path, watchedDirs);
    case "notSynced": return !isSynced(folder.path, watchedDirs);
    default: return true;
  }
}

// The folders the page shows.
//   browse   "all": every folder, as one wall; "levels": the folders right in
//            `level` (null = the top), as a file manager shows one folder
//   query    the folders whose name or path holds it, at any depth, whatever
//            `browse` says (a search looks everywhere, as the sidebar's does)
//   filters  { status, volume }
export function visibleDiskCards(folders, { browse = "all", level = null, sort = DEFAULT_DISK_PAGE_SORT, query = "", filters = {}, watchedDirs = [], locale } = {}) {
  const needle = query.trim().toLocaleLowerCase(locale);
  let list = folders || [];
  if (needle) {
    list = list.filter((folder) => text(folder.name).toLocaleLowerCase(locale).includes(needle)
      || text(folder.path).toLocaleLowerCase(locale).includes(needle));
  } else if (browse === "levels") {
    list = list.filter((folder) => (folder.parent ?? null) === (level ?? null));
  }
  if (filters.status) list = list.filter((folder) => matchesStatus(folder, filters.status, watchedDirs));
  if (filters.volume != null) list = list.filter((folder) => (folder.volume || "") === filters.volume);
  const compare = comparator(sort, locale);
  return [...list].sort(compare);
}

// How many folders each status would keep, with the other filters as they are.
export function diskStatusCounts(folders, options = {}) {
  const base = { ...(options.filters || {}) };
  delete base.status;
  return Object.fromEntries(DISK_PAGE_STATUSES.map((status) => [
    status,
    visibleDiskCards(folders, { ...options, filters: { ...base, status } }).length,
  ]));
}

// The volumes the folders are on, in order, "" (this Mac) first; offline when
// none of its folders is there (a drive that is not plugged in).
export function diskVolumes(folders) {
  const byVolume = new Map();
  for (const folder of folders || []) {
    const volume = folder.volume || "";
    const entry = byVolume.get(volume) || { volume, folders: 0, present: 0 };
    entry.folders += 1;
    if (folder.exists) entry.present += 1;
    byVolume.set(volume, entry);
  }
  return [...byVolume.values()]
    .sort((a, b) => (a.volume === "" ? -1 : b.volume === "" ? 1 : a.volume.localeCompare(b.volume)))
    .map(({ volume, folders: count, present }) => ({ volume, count, offline: present === 0 }));
}

// The cards as groups by volume, the page's sort kept inside each: what the
// top level shows when the folders are on more than one disk (or on one that
// is not this Mac's). One group with `volume: null` when no heading is needed.
export function groupByVolume(cards, volumes) {
  const keys = [...new Set((cards || []).map((card) => card.volume || ""))];
  if (!keys.length || (keys.length === 1 && keys[0] === "")) return [{ volume: null, offline: false, cards: cards || [] }];
  const order = (volumes || []).map((entry) => entry.volume);
  keys.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return keys.map((volume) => ({
    volume,
    offline: !!(volumes || []).find((entry) => entry.volume === volume)?.offline,
    cards: cards.filter((card) => (card.volume || "") === volume),
  }));
}

// The way down to `level`: its ancestors and itself, from the top.
export function levelTrail(folders, level) {
  if (!level) return [];
  const byPath = new Map((folders || []).map((folder) => [folder.path, folder]));
  if (!byPath.has(level)) return [];
  return [...ancestorsOf(folders, level).reverse(), level].map((path) => byPath.get(path)).filter(Boolean);
}

// The chosen folders that are not inside another chosen one, in the given
// order: what a batch acts on. A folder's photos include those below it, so
// one inside another chosen one is already covered.
export function topmostPaths(paths) {
  const list = [...new Set(paths || [])];
  return list.filter((path) => !list.some((other) => other !== path && isWithin(path, other)));
}

// How many photos the chosen folders hold, each counted once.
export function selectedDiskPhotoCount(folders, paths) {
  const byPath = new Map((folders || []).map((folder) => [folder.path, folder]));
  return topmostPaths(paths).reduce((sum, path) => sum + (byPath.get(path)?.total || 0), 0);
}

// "… / Photos / 2024": the ancestors' names, the last few kept.
export function locationLabel(folders, path, keep = 2) {
  const byPath = new Map((folders || []).map((folder) => [folder.path, folder]));
  const names = ancestorsOf(folders, path).reverse().map((above) => byPath.get(above)?.name || "").filter(Boolean);
  return (names.length > keep ? ["…", ...names.slice(-keep)] : names).join(" / ");
}

// A long path with its middle left out, so both the disk and the folder show.
export function middleEllipsis(value, max = 48) {
  const text = String(value || "");
  if (text.length <= max) return text;
  const tail = Math.ceil((max - 1) * 0.6);
  return `${text.slice(0, max - 1 - tail)}…${text.slice(-tail)}`;
}
