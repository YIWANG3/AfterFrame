// External-editor integration — detect installed photo editors and open the
// user's selected files in them. Format-agnostic: opens the original file(s)
// as-is (the external app decodes its own formats, incl. RAW).

const os = require("os");
const path = require("path");
const fs = require("fs");
const childProcess = require("node:child_process");
const originals = require("../media/originalFiles");

// Built-in editors to auto-detect, matched against the .app bundle name on
// macOS and the Start menu shortcut's name on Windows (case-insensitive
// prefix). Version suffixes (e.g. "Adobe Photoshop 2025") are covered by
// matching the prefix.
const KNOWN_EDITORS = [
  { label: "Photoshop", re: /^adobe photoshop/i },
  { label: "Lightroom Classic", re: /^adobe lightroom classic/i },
  { label: "Lightroom", re: /^adobe lightroom(?! classic)/i },
  { label: "像素蛋糕", re: /^(像素蛋糕|pixcake)/i },
  { label: "Affinity Photo", re: /^affinity photo/i },
  { label: "Pixelmator Pro", re: /^pixelmator/i },
  { label: "Photomator", re: /^photomator/i },
  { label: "RapidRAW", re: /^rapidraw/i },
  { label: "GIMP", re: /^gimp/i },
  { label: "Preview", re: /^preview$/i },
];

// Collect .app bundles in a dir AND one level deeper — Adobe installs e.g.
// Photoshop/Lightroom inside a per-app subfolder
// (/Applications/Adobe Photoshop 2026/Adobe Photoshop 2026.app).
function collectApps(dir, out) {
  let entries;
  try { entries = fs.readdirSync(dir); } catch { return; }
  for (const entry of entries) {
    const full = path.join(dir, entry);
    if (entry.toLowerCase().endsWith(".app")) {
      out.push({ name: entry.slice(0, -4), appPath: full });
    } else {
      let sub;
      try { sub = fs.readdirSync(full); } catch { continue; }
      for (const s of sub) {
        if (s.toLowerCase().endsWith(".app")) {
          out.push({ name: s.slice(0, -4), appPath: path.join(full, s) });
        }
      }
    }
  }
}

// Windows has no one folder of apps, and each vendor installs its own way
// (Program Files\Adobe\Adobe Photoshop 2026\Photoshop.exe, GIMP 2\bin\…). What
// they all leave is a Start menu shortcut named as the editor calls itself
// ("Adobe Photoshop 2026", "像素蛋糕"), here and in a vendor folder below it.
// The shortcut gives the .exe it starts.
function startMenuDirs(env = process.env) {
  return [env.ProgramData, env.APPDATA]
    .filter(Boolean)
    .map((root) => path.join(root, "Microsoft", "Windows", "Start Menu", "Programs"));
}

function collectShortcuts(dir, out, readShortcutLink, depth = 0) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (depth < 2) collectShortcuts(full, out, readShortcutLink, depth + 1);
      continue;
    }
    if (!entry.name.toLowerCase().endsWith(".lnk")) continue;
    let target;
    try { target = readShortcutLink(full)?.target; } catch { continue; }
    if (target && target.toLowerCase().endsWith(".exe") && fs.existsSync(target)) {
      out.push({ name: entry.name.slice(0, -4), appPath: target });
    }
  }
}

function defaultReadShortcutLink(file) {
  return require("electron").shell.readShortcutLink(file);
}

function detectEditors({ platform = process.platform, env = process.env, readShortcutLink = defaultReadShortcutLink } = {}) {
  const candidates = [];
  if (platform === "win32") {
    for (const dir of startMenuDirs(env)) collectShortcuts(dir, candidates, readShortcutLink);
  } else {
    collectApps("/Applications", candidates);
    collectApps(path.join(os.homedir(), "Applications"), candidates);
  }
  const byLabel = new Map();
  for (const known of KNOWN_EDITORS) {
    const matches = candidates.filter((c) => known.re.test(c.name));
    if (!matches.length) continue;
    // Prefer the highest-sorting name → latest version (2026 > 2024).
    matches.sort((a, b) => a.name.localeCompare(b.name));
    byLabel.set(known.label, matches[matches.length - 1].appPath);
  }
  return [...byLabel.entries()].map(([label, appPath]) => ({ label, appPath }));
}

// Windows hands the files to the editor on its command line, which can't be
// longer than 32K characters: a large selection goes in several launches, and
// a running editor takes the later ones in.
const WINDOWS_COMMAND_LINE_BUDGET = 30_000;

function commandLineBatches(appPath, files, budget = WINDOWS_COMMAND_LINE_BUDGET, sizeOf = (s) => s.length) {
  const batches = [];
  let batch = [];
  let length = sizeOf(appPath) + 3;
  for (const file of files) {
    const cost = sizeOf(file) + 3; // the quotes and the space around it
    if (batch.length && length + cost > budget) {
      batches.push(batch);
      batch = [];
      length = sizeOf(appPath) + 3;
    }
    batch.push(file);
    length += cost;
  }
  if (batch.length) batches.push(batch);
  return batches;
}

function openOnWindows(appPath, files, spawnProcess = childProcess.spawn) {
  return new Promise((resolve) => {
    let pending = 0;
    let failure = null;
    const batches = commandLineBatches(appPath, files);
    for (const batch of batches) {
      pending += 1;
      let child;
      try {
        child = spawnProcess(appPath, batch, { detached: true, stdio: "ignore" });
      } catch (err) {
        failure = failure || err;
        pending -= 1;
        continue;
      }
      // 'spawn' or 'error' says whether it started; the editor keeps running.
      child.once("spawn", () => { if (--pending === 0) finish(); });
      child.once("error", (err) => { failure = failure || err; if (--pending === 0) finish(); });
      child.unref();
    }
    if (pending === 0) finish();
    function finish() {
      if (failure) {
        console.error("[open-in-editor] failed:", failure.message);
        resolve({ ok: false, error: failure.message });
      } else {
        resolve({ ok: true, count: files.length });
      }
    }
  });
}

// Unlike Windows' UTF-16 limit, macOS counts bytes. Leave room for the
// environment and send an ordinary selection in a single open event.
async function openOnMac(appPath, files) {
  let count = 0;
  for (const batch of commandLineBatches(appPath, files, 128 * 1024, Buffer.byteLength)) {
    const error = await new Promise((resolve) => {
      childProcess.execFile("/usr/bin/open", ["-a", appPath, ...batch], (err) => resolve(err));
    });
    if (error) return { ok: false, count, error: error.message };
    count += batch.length;
  }
  return { ok: true, count };
}

// A built-in stays hidden across upgrades (e.g. Photoshop 2026 → 2027).
// An extra app is identified by the path returned by the native picker.
function editorPreferences(settings) {
  const { custom, hidden, defaultEditor } = settings?.externalEditors || {};
  return {
    custom: Array.isArray(custom) ? custom.filter((p) => typeof p === "string" && path.isAbsolute(p)) : [],
    hidden: Array.isArray(hidden) ? hidden : [],
    defaultEditor: typeof defaultEditor === "string" ? defaultEditor : null,
  };
}

function register({ ipcMain, dialogs, app, nativeBin, readAppSettings, updateAppSettings, platform = process.platform }) {
  const windows = platform === "win32";
  const ext = windows ? "exe" : "app";
  const key = (p) => windows ? p.toLowerCase() : p;
  let detected = [];

  // A built-in follows version upgrades. A custom application is the exact
  // executable the user picked, even when two apps have the same name.
  const builtinAt = (appPath) => detected.find((ed) => key(ed.appPath) === key(appPath));
  const editorKey = (appPath) => builtinAt(appPath)?.label ?? key(appPath);

  function configured(settings = readAppSettings()) {
    const { custom, hidden, defaultEditor } = editorPreferences(settings);
    const list = detected.map((ed) => ({
      ...ed,
      hidden: hidden.includes(ed.label),
      isDefault: !hidden.includes(ed.label) && ed.label === defaultEditor,
    }));
    for (const appPath of custom) {
      if (!appPath.toLowerCase().endsWith("." + ext) || list.some((ed) => key(ed.appPath) === key(appPath))) continue;
      list.push({ appPath, label: path.parse(appPath).name, isDefault: key(appPath) === defaultEditor });
    }
    return list;
  }

  // One lookup per app. Don't synchronously ask AppKit about a removable
  // or network volume, and keep a moved app removable even without its icon.
  const icons = new Map();
  async function withIcon(ed) {
    if (!icons.has(ed.appPath)) {
      let icon;
      try {
        if (windows) {
          const image = await app.getFileIcon(ed.appPath, { size: "normal" });
          if (!image.isEmpty()) icon = image.toDataURL();
        } else if (nativeBin && !originals.onOtherVolume(ed.appPath)) {
          const addon = require(path.join(nativeBin, "file-drag.node"));
          const png = addon.appIcon?.({ files: [ed.appPath] });
          if (png) icon = "data:image/png;base64," + png.toString("base64");
        }
      } catch { /* A build without the addon shows the name alone. */ }
      icons.set(ed.appPath, icon);
    }
    return { ...ed, icon: icons.get(ed.appPath) };
  }
  const withIcons = () => Promise.all(configured().map(withIcon));

  ipcMain.handle("app:detect-editors", () => {
    try { detected = detectEditors({ platform }); } catch (err) {
      console.warn("[detect-editors] failed:", err.message);
    }
    return withIcons();
  });

  async function setVisible(appPath, visible) {
    const builtin = builtinAt(appPath);
    await updateAppSettings((settings) => {
      const { custom, hidden, defaultEditor } = editorPreferences(settings);
      const next = {
        defaultEditor: !visible && defaultEditor === editorKey(appPath) ? null : defaultEditor,
        custom: custom.filter((p) => key(p) !== key(appPath)),
        hidden: hidden.filter((label) => label !== builtin?.label),
      };
      if (builtin && !visible) next.hidden.push(builtin.label);
      if (!builtin && visible) next.custom.push(appPath);
      return { ...settings, externalEditors: next };
    });
    return withIcons();
  }

  // Only the picker can authorize a new executable, never a renderer-supplied path.
  ipcMain.handle("app:add-editor", async (event) => {
    const { canceled, filePaths } = await dialogs.showOpenDialogFor(event, {
      properties: ["openFile"],
      filters: [{ name: "*." + ext, extensions: [ext] }],
      ...(!windows && { defaultPath: "/Applications" }),
    });
    if (canceled || !filePaths?.length) return null;
    const picked = filePaths[0];
    if (!path.isAbsolute(picked) || !picked.toLowerCase().endsWith("." + ext)) return false;
    if (!(await (windows ? originals.isFile(picked) : originals.isDirectory(picked)))) return false;
    return setVisible(picked, true);
  });

  ipcMain.handle("app:set-editor-visible", (_event, appPath, visible) => {
    const editor = configured().find((ed) => ed.appPath === appPath);
    if (!editor || typeof visible !== "boolean") return false;
    return setVisible(appPath, visible);
  });

  ipcMain.handle("app:set-default-editor", async (_event, appPath) => {
    await updateAppSettings((settings) => {
      const preferences = editorPreferences(settings);
      if (appPath !== null && !configured(settings).some((ed) => ed.appPath === appPath && !ed.hidden)) {
        throw new Error("Unknown or hidden external editor");
      }
      preferences.defaultEditor = appPath === null ? null : editorKey(appPath);
      return { ...settings, externalEditors: preferences };
    });
    return withIcons();
  });

  ipcMain.handle("app:open-in-editor", async (_event, filePaths, appPath) => {
    if (!Array.isArray(filePaths) || !configured().some((ed) => ed.appPath === appPath && !ed.hidden)) return { ok: false };
    const candidates = [...new Set(filePaths.filter((p) => typeof p === "string" && path.isAbsolute(p)))];
    const present = await Promise.all(candidates.map((p) => originals.isFile(p)));
    const files = candidates.filter((_p, index) => present[index]);
    if (!files.length) return { ok: false, unavailable: true };
    return windows ? openOnWindows(appPath, files) : openOnMac(appPath, files);
  });
}

module.exports = { register, detectEditors, commandLineBatches, openOnWindows };
