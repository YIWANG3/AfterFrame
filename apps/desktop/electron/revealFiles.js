// Show in Finder / File Explorer, for one path or several: every "Reveal in
// Finder" (workspace:reveal), and the gallery's ⌘↩ and right-click on several
// photos (workspace:reveal-paths).
//
// One path on macOS (and Linux) is shell.showItemInFolder, as it always was.
// It can't select more than one: each call selects its file, and a second
// call for the same folder replaces the selection. So several files on macOS
// go to Finder in one call, NSWorkspace activateFileViewerSelectingURLs
// (native/file-drag.mm's reveal), which Electron's showItemInFolder makes
// with one URL. Measured on macOS 26: a1, a3 of folder A with b1, b2 of B and
// c1 of C open three windows, A with a1 and a3 selected, B with b1 and b2, C
// with c1, C in front; a window already showing one of the folders is reused
// rather than a second opened.
//
// On Windows every reveal, one path or several, is SHOpenFolderAndSelectItems
// once per folder (./revealWindows.js): a window per folder, as Finder opens,
// with that folder's files selected in it. One path goes there too because
// Windows 11's Explorer drops the selection the first time it opens a folder,
// showItemInFolder's included, and the script calls again until the window
// shows it. That costs the spawn of PowerShell. Measured on GitHub's Windows
// runners, keypress to window up: 0.67 s against showItemInFolder's 0.34
// (Server 2022), 0.87 s against 0.50 (Server 2025); the first reveal after the
// machine started, 1.6 to 4 s. On 2025's first visit to a folder the photo
// is selected about 2.4 s after the keypress, where showItemInFolder's never
// is.
//
// Where that can't be done — a Mac build without the addon (or one built
// before it had reveal), PowerShell failing on Windows — each folder shows
// its first file with showItemInFolder: one window per folder, one file
// selected in each.

const path = require("node:path");

function dirnameOf(platform) {
  return (platform === "win32" ? path.win32 : path.posix).dirname;
}

// [{ folder, files }]: the files by folder, folders in the order first given.
function groupByFolder(files, platform) {
  const dirname = dirnameOf(platform);
  const byFolder = new Map();
  for (const file of files) {
    const folder = dirname(file);
    if (!byFolder.has(folder)) byFolder.set(folder, []);
    byFolder.get(folder).push(file);
  }
  return [...byFolder].map(([folder, list]) => ({ folder, files: list }));
}

// One file per folder, the first given of each, in the order given.
function firstPerFolder(files, platform) {
  return groupByFolder(files, platform).map((group) => group.files[0]);
}

// What to do for `paths`: null when none of them is a file on disk, else
// { files, finder } — one Finder call selecting every file — or
// { files, explorer } — one Explorer call per folder, [{ folder, files }],
// for one file too — or { files, showItemInFolder } — one call per file
// listed (one file: itself).
function planReveal(paths, { platform, selectsMany, exists }) {
  const files = [...new Set((Array.isArray(paths) ? paths : [paths]).filter((p) => typeof p === "string" && p))]
    .filter((file) => exists(file));
  if (!files.length) return null;
  if (selectsMany && platform === "win32") return { files, explorer: groupByFolder(files, platform) };
  if (selectsMany && files.length > 1) return { files, finder: files };
  return { files, showItemInFolder: firstPerFolder(files, platform) };
}

// reveal(paths) → a promise of true when it showed something. `loadAddon()`
// returns the file-drag addon or null (macOS); `selectInExplorer(groups)`
// selects each group's files in its folder's window and answers the indices
// of the groups that failed (Windows, ./revealWindows.js). `log`, a file
// path, is for the e2e specs: each call appends { requested, ...plan } as a
// JSON line there and opens no window (AFTERFRAME_REVEAL_LOG).
function createRevealer({ shell, platform, exists, loadAddon, selectInExplorer, log, appendFile }) {
  return async function reveal(paths) {
    const addon = platform === "darwin" ? loadAddon() : null;
    const selectsMany = platform === "win32" ? typeof selectInExplorer === "function" : typeof addon?.reveal === "function";
    const candidates = [...new Set((Array.isArray(paths) ? paths : [paths]).filter((p) => typeof p === "string" && p))];
    const presentFlags = await Promise.all(candidates.map((file) => exists(file)));
    const present = candidates.filter((_file, index) => presentFlags[index]);
    const plan = planReveal(present, { platform, selectsMany, exists: () => true });
    if (log) appendFile(log, `${JSON.stringify({ requested: Array.isArray(paths) ? paths : [paths], ...plan })}\n`);
    if (!plan) return false;
    if (log) return true;
    if (plan.finder) {
      try {
        addon.reveal({ files: plan.finder });
        return true;
      } catch (err) {
        console.warn("[reveal] addon failed, one file per folder:", err?.message || err);
      }
    }
    if (plan.explorer) {
      try {
        const failed = await selectInExplorer(plan.explorer);
        for (const index of failed) shell.showItemInFolder(plan.explorer[index].files[0]);
        return true;
      } catch (err) {
        console.warn("[reveal] Explorer selection failed, one file per folder:", err?.message || err);
      }
    }
    for (const file of plan.showItemInFolder || firstPerFolder(plan.files, platform)) shell.showItemInFolder(file);
    return true;
  };
}

module.exports = { createRevealer, planReveal, firstPerFolder, groupByFolder };
