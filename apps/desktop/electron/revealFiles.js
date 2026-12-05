// Show in Finder / File Explorer, for one path or several: every "Reveal in
// Finder" (workspace:reveal), and the gallery's ⌘↩ and right-click on several
// photos (workspace:reveal-paths).
//
// One path is shell.showItemInFolder, as it always was. It can't select more
// than one: each call selects its file, and a second call for the same folder
// replaces the selection. So several files on macOS go to Finder in one call,
// NSWorkspace activateFileViewerSelectingURLs (native/file-drag.mm's reveal),
// which Electron's showItemInFolder makes with one URL. Measured on macOS 26:
// a1, a3 of folder A with b1, b2 of B and c1 of C open three windows, A with
// a1 and a3 selected, B with b1 and b2, C with c1, C in front; a window
// already showing one of the folders is reused rather than a second opened.
//
// Windows, and a Mac build without the addon (or one built before it had
// reveal), show the first file of each folder: one window per folder, as
// Finder opens, with one file selected in each. Selecting them all there is
// SHOpenFolderAndSelectItems, which needs a native helper Windows doesn't have.

const path = require("node:path");

// One file per folder, the first given of each, in the order given.
function firstPerFolder(files, platform) {
  const { dirname } = platform === "win32" ? path.win32 : path.posix;
  const byFolder = new Map();
  for (const file of files) {
    const folder = dirname(file);
    if (!byFolder.has(folder)) byFolder.set(folder, file);
  }
  return [...byFolder.values()];
}

// What to do for `paths`: null when none of them is a file on disk, else
// { files, finder } — one Finder call selecting every file — or
// { files, showItemInFolder } — one call per file listed (one file: itself).
function planReveal(paths, { platform, selectsMany, exists }) {
  const files = [...new Set((Array.isArray(paths) ? paths : [paths]).filter((p) => typeof p === "string" && p))]
    .filter((file) => exists(file));
  if (!files.length) return null;
  if (files.length > 1 && selectsMany) return { files, finder: files };
  return { files, showItemInFolder: firstPerFolder(files, platform) };
}

// reveal(paths) → true when it showed something. `loadAddon()` returns the
// file-drag addon or null. `log`, a file path, is for the e2e specs: each
// call appends { requested, ...plan } as a JSON line there and opens no
// window (AFTERFRAME_REVEAL_LOG).
function createRevealer({ shell, platform, exists, loadAddon, log, appendFile }) {
  return function reveal(paths) {
    const addon = platform === "darwin" ? loadAddon() : null;
    const plan = planReveal(paths, { platform, exists, selectsMany: typeof addon?.reveal === "function" });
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
    for (const file of plan.showItemInFolder || firstPerFolder(plan.files, platform)) shell.showItemInFolder(file);
    return true;
  };
}

module.exports = { createRevealer, planReveal, firstPerFolder };
