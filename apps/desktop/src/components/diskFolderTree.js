// Folders on disk in the sidebar (DiskFolders.jsx): pure helpers over the
// sidecar's flat rows ({path, name, parent, volume, direct, total, exists},
// db/folders.py list_folders), kept apart so they can be tested.
// docs/collections-and-folders-design.md §5.

const SEPARATOR = /[\\/]/;

// The last part of a path: what a folder is called.
export function folderName(path) {
  const parts = String(path || "").split(SEPARATOR).filter(Boolean);
  return parts[parts.length - 1] || String(path || "");
}

// `child` is `parent` or inside it.
export function isWithin(child, parent) {
  if (!child || !parent) return false;
  const a = String(child).replace(/[\\/]+$/, "");
  const b = String(parent).replace(/[\\/]+$/, "");
  if (a === b) return true;
  return a.startsWith(b) && SEPARATOR.test(a.charAt(b.length));
}

// Auto-sync is a watched folder (electron/watcher.js): a folder is synced
// when it, or a folder above it, is watched.
export const isSynced = (path, watchedDirs = []) => (watchedDirs || []).some((dir) => isWithin(path, dir));

// The watched folder that syncs it: itself, or the nearest one above it.
export function syncedBy(path, watchedDirs = []) {
  const covering = (watchedDirs || []).filter((dir) => isWithin(path, dir));
  return covering.sort((a, b) => String(b).length - String(a).length)[0] || null;
}

// In the sidebar tree, the watched root (or the highest visible folder when
// the watched folder sits above the tree, e.g. folded away or hidden as a
// level) carries the synced-folder icon; folders under an already-synced
// parent keep a plain folder icon so expanding a watched root does not repeat
// the mark on every child row.
export function showsAutoSync(folder, watchedDirs = []) {
  if (!folder) return false;
  const by = syncedBy(folder.path, watchedDirs);
  if (!by) return false;
  return isWithin(by, folder.path) || !isSynced(folder.parent, watchedDirs);
}

// The folders the given one holds directly.
export function childrenOf(folders, path) {
  return (folders || []).filter((folder) => folder.parent === path);
}

export const hasChildren = (folders, path) => (folders || []).some((folder) => folder.parent === path);

// The folders above `path` in the tree, nearest first.
export function ancestorsOf(folders, path) {
  const byPath = new Map((folders || []).map((folder) => [folder.path, folder]));
  const out = [];
  let current = byPath.get(path)?.parent ?? null;
  while (current && !out.includes(current)) {
    out.push(current);
    current = byPath.get(current)?.parent ?? null;
  }
  return out;
}

// A level the user can hide (Lightroom's "Hide This Parent"): a top folder
// that holds no photo itself and leads to others. Its photos are all in the
// folders under it, which take its place at the top.
export const canHideLevel = (folders, folder) => !!folder && folder.parent == null && !folder.direct && hasChildren(folders, folder.path);

// The tree with the levels the user hid taken away: each hidden top's folders
// become top folders, each knowing the level hidden right above it
// (`hiddenParent`) so it can be shown again. A level hides only while it can
// (canHideLevel): one that holds photos of its own now, or that is no longer
// at the top, shows.
export function withHiddenLevels(folders, hidden) {
  const list = folders || [];
  const set = hidden instanceof Set ? hidden : new Set(hidden || []);
  if (!set.size || !list.length) return list;
  const gone = new Set();
  const promoted = new Map();
  const queue = list.filter((folder) => folder.parent == null);
  while (queue.length) {
    const top = queue.shift();
    if (!set.has(top.path) || !canHideLevel(list, top)) continue;
    gone.add(top.path);
    for (const kid of childrenOf(list, top.path)) {
      promoted.set(kid.path, top.path);
      queue.push({ ...kid, parent: null });
    }
  }
  if (!gone.size) return list;
  return list
    .filter((folder) => !gone.has(folder.path))
    .map((folder) => (promoted.has(folder.path) ? { ...folder, parent: null, hiddenParent: promoted.get(folder.path) } : folder));
}

export const DISK_FOLDER_SORTS = ["name", "count"];

// The rows the sidebar shows: the tree depth-first, a folder's children only
// while it is expanded. A volume heading starts each volume's folders when
// there is more than one volume or the one there is not the startup disk
// ({kind:"volume", volume}); else just folders ({kind:"folder", folder,
// depth, expandable, expanded}).
//   sort   "name" (the sidecar's order) or "count" (most photos first, per level)
//   query  only the folders whose name holds it, with the folders above them,
//          opened so each match shows
export function visibleRows(folders, expanded, { sort = "name", query = "" } = {}) {
  let list = folders || [];
  let open = expanded instanceof Set ? expanded : new Set(expanded || []);
  const needle = String(query || "").trim().toLowerCase();
  if (needle) {
    const matches = list.filter((folder) => String(folder.name || "").toLowerCase().includes(needle));
    const keep = new Set(matches.map((folder) => folder.path));
    for (const match of matches) for (const above of ancestorsOf(list, match.path)) keep.add(above);
    list = list.filter((folder) => keep.has(folder.path));
    open = new Set([...open, ...[...keep].filter((path) => !matches.some((match) => match.path === path) || hasChildren(list, path))]);
  }
  const volumes = [...new Set(list.map((folder) => folder.volume || ""))];
  const headed = volumes.length > 1 || (volumes.length === 1 && volumes[0] !== "");
  const children = new Map();
  for (const folder of list) {
    const key = folder.parent ?? null;
    if (!children.has(key)) children.set(key, []);
    children.get(key).push(folder);
  }
  if (sort === "count") {
    for (const kids of children.values()) kids.sort((a, b) => (b.total || 0) - (a.total || 0));
  }
  const rows = [];
  let lastVolume = null;
  const walk = (folder, depth) => {
    const kids = children.get(folder.path) || [];
    const isOpen = open.has(folder.path);
    rows.push({ kind: "folder", folder, depth, expandable: kids.length > 0, expanded: isOpen && kids.length > 0 });
    if (isOpen) for (const kid of kids) walk(kid, depth + 1);
  };
  const tops = [...(children.get(null) || [])];
  // Volumes stay together whatever the sort.
  if (sort === "count") tops.sort((a, b) => String(a.volume || "").localeCompare(String(b.volume || "")) || (b.total || 0) - (a.total || 0));
  for (const top of tops) {
    const volume = top.volume || "";
    if (headed && volume !== lastVolume) rows.push({ kind: "volume", volume });
    lastVolume = volume;
    walk(top, 0);
  }
  return rows;
}
