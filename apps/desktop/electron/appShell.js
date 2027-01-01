// The window, the application menu, fullscreen, and the queue of files macOS
// hands us through open-file (dock drop / Finder "Open With"). Extracted from
// main.js (review 2026-09-16 §2). Everything renderer-facing here is a
// webContents.send to a channel preload.js subscribes to.
//   app, BrowserWindow, Menu   electron
//   makeT                 i18n — the menu follows the app language
//   getLocale             current locale (main owns it; see main.js applyLocale)
//   devServerUrl          VITE_DEV_SERVER_URL in dev, undefined when packaged
//   preloadPath / indexHtml   what the window loads
//   isSomebodyHere        () => whether somebody is at the computer (stuckGraphics.js)
//   screen, nativeTheme   electron (the window fits the work area; Windows
//                         paints its first frame in the theme's colour)
//   placement             { read, save }: where the window was left (windowPlacement.js)
//   platform              process.platform (a parameter so tests can pick)
//   getShortcuts          the user's shortcut overrides (shared/shortcuts.mjs);
//                         the menu's accelerators follow them
//   stepUiScale           View ▸ Interface Scale ▸ Larger / Smaller / Reset: +1, -1, 0 (uiScale.js)

const { windowChromeOptions, WIN_SYMBOL_COLOR } = require("./windowChrome");
const { placeWindow, sameBounds, trackWindow } = require("./windowPlacement");
const { splitsImport } = require("./importDialog");
const { watchStuckGraphics } = require("./stuckGraphics");
const { menuAccelerator } = require("../shared/shortcuts.mjs");

// Menu roles that only mean something on macOS; elsewhere they are omitted.
const MAC_ONLY_ROLES = new Set(["services", "hide", "hideOthers", "unhide", "zoom", "front"]);

function withoutMacOnlyItems(template) {
  return template.map((menu) => {
    const items = (menu.submenu || []).filter((item) => !MAC_ONLY_ROLES.has(item.role));
    // Drop the separators the removed items leave stacked or trailing.
    const tidy = items.filter((item, i) => item.type !== "separator"
      || (i > 0 && i < items.length - 1 && items[i - 1].type !== "separator"));
    return { ...menu, submenu: tidy };
  });
}

// A reload of the page the window already shows (Settings → import, Vite's full
// reload), as opposed to going anywhere else.
function isReloadOf(currentUrl, targetUrl) {
  const page = (url) => String(url || "").split("#")[0];
  return Boolean(page(currentUrl)) && page(currentUrl) === page(targetUrl);
}

function createAppShell({
  app, BrowserWindow, Menu, makeT, getLocale, devServerUrl, preloadPath, indexHtml,
  screen, nativeTheme, isSomebodyHere, platform = process.platform, getShortcuts = () => ({}),
  stepUiScale = () => {}, getRecentCatalogs = () => [], placement = null,
}) {
  const anyWindow = () => BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
  // The menu's rebindable accelerators are off while Settings records a new
  // key, so ⌘N reaches the recorder instead of opening a catalog.
  let acceleratorsOn = true;

  // ── external "Open With…" / dock-icon drop import ──
  // macOS fires `open-file` once per dropped file. We batch them in a 50ms
  // window then push the list to the renderer. If the window isn't ready yet
  // (a launch with files), we queue and flush once it has stopped loading.
  let pendingExternalImports = [];
  let externalImportFlushTimer = null;
  function flushExternalImports() {
    externalImportFlushTimer = null;
    if (!pendingExternalImports.length) return;
    const win = BrowserWindow.getAllWindows()[0];
    if (!win || !win.webContents || win.webContents.isLoading()) {
      // Try again once the window is ready.
      return;
    }
    const paths = pendingExternalImports.slice();
    pendingExternalImports = [];
    sentInThisLoad = true;
    win.webContents.send("workspace:external-import", paths);
  }
  function queueExternalImport(filePath) {
    if (!filePath) return;
    pendingExternalImports.push(filePath);
    if (externalImportFlushTimer) clearTimeout(externalImportFlushTimer);
    externalImportFlushTimer = setTimeout(flushExternalImports, 50);
  }

  // Whether this page load comes with files, which the page may ask before or
  // after they were sent to it.
  let sentInThisLoad = false;
  const hasExternalImports = () => pendingExternalImports.length > 0 || sentInThisLoad;

  function createWindow() {
    // Tahoe 皮肤(macOS):去掉系统标题栏,红绿灯落进侧栏面板;Windows:原生窗口按钮盖在自绘标题条上。见 windowChrome.js
    const primary = screen?.getPrimaryDisplay?.();
    const left = placement ? placeWindow(placement.read(), { displays: screen.getAllDisplays(), primary, platform }) : null;
    const window = new BrowserWindow({
      ...windowChromeOptions(platform, {
        workArea: left?.workArea ?? primary?.workAreaSize,
        theme: nativeTheme?.shouldUseDarkColors === false ? "light" : "dark",
      }),
      ...left?.bounds,
      // maximize() shows it: not first at the size it goes back to.
      show: !left?.maximized,
      webPreferences: {
        preload: preloadPath,
      },
    });
    if (left) {
      // On a display of another scale than the main one, Windows gives a new
      // window a size worked out with the main one's.
      if (!sameBounds(window.getBounds(), left.bounds)) window.setBounds(left.bounds);
      if (left.maximized) {
        window.maximize();
        window.focus();
      }
    }
    if (placement) trackWindow(window, placement.save, { platform, wanted: left?.wanted });
    // The window only ever shows the app. A file drop the page didn't take
    // gets Blink's default: every dropped file opens in a new tab, which here
    // is a new BrowserWindow each (one 68-photo drop left 68 image windows),
    // and a single file or link replaces the app itself.
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event, url) => {
      if (!isReloadOf(window.webContents.getURL(), url)) event.preventDefault();
    });
    // Window shows immediately with splash; React replaces it when ready.
    window.webContents.on("console-message", (_event, level, message, line, sourceId) => {
      console.log(`[renderer:${level}] ${sourceId}:${line} ${message}`);
    });
    window.webContents.on("did-fail-load", (_event, code, description, validatedURL) => {
      console.error(`[renderer:did-fail-load] ${code} ${description} ${validatedURL}`);
    });
    // A page that stops answering (a renderer stuck in a synchronous call: no
    // timer of its own fires) leaves nothing else in the log.
    window.webContents.on("unresponsive", () => console.error("[renderer:unresponsive]"));
    window.webContents.on("responsive", () => console.log("[renderer:responsive]"));
    watchStuckGraphics(window, { app, isSomebodyHere });
    window.webContents.on("render-process-gone", (_event, details) => {
      console.error("[renderer:gone]", details);
    });
    window.webContents.on("preload-error", (_event, preloadPath_, error) => {
      console.error(`[renderer:preload-error] ${preloadPath_}`, error);
    });
    window.webContents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
      if (isMainFrame && !isSameDocument) sentInThisLoad = false;
    });
    // A launch with files (a dock drop that starts the app, or on Windows the
    // files it was opened with) queues them before the page has loaded. Flush
    // on did-stop-loading, not did-finish-load: isLoading() is still true
    // during did-finish-load, so a flush there gave up and they were never sent.
    window.webContents.on("did-stop-loading", () => {
      if (pendingExternalImports.length) flushExternalImports();
    });
    window.webContents.on("did-finish-load", () => {
      // vibepin overlay (dev only): ⌥A to drop a pin on any UI element, type a
      // note, Send → posts to the local daemon on :7331 → /vpin picks it up.
      // The daemon must be running (see .vibepin/ + README); harmless if it isn't.
      if (devServerUrl) {
        window.webContents.executeJavaScript(`
          (function () {
            if (document.getElementById("__vibepin_overlay")) return;
            var s = document.createElement("script");
            s.id = "__vibepin_overlay";
            s.src = "http://127.0.0.1:7331/annotate.js";
            document.body.appendChild(s);
          })();
        `).catch(() => {});
      }
    });
    for (const [evt, flag] of [["enter-full-screen", true], ["leave-full-screen", false]]) {
      window.on(evt, () => { if (!window.isDestroyed()) window.webContents.send("window:fullscreen", flag); });
    }
    if (devServerUrl) {
      window.loadURL(devServerUrl);
      return window;
    }
    window.loadFile(indexHtml);
    return window;
  }

  function sendMenuAction(action) {
    const window = anyWindow();
    if (!window) return;
    window.webContents.send("workspace:menu-action", action);
  }

  function toggleAppFullscreen(browserWindow) {
    const window = browserWindow || anyWindow();
    if (!window || window.isDestroyed()) return;
    // Native macOS fullscreen immediately bounces a transparent BrowserWindow
    // back to windowed mode. Simple fullscreen is the supported equivalent for
    // our transparent Tahoe shell; other platforms keep the native behavior.
    const next = platform === "darwin"
      ? !window.isSimpleFullScreen()
      : !window.isFullScreen();
    if (platform === "darwin") window.setSimpleFullScreen(next);
    else window.setFullScreen(next);
    window.webContents.send("window:fullscreen", next);
  }

  function buildAppMenu() {
    // We give every `role` item an explicit translated `label` so the whole menu
    // follows the app language, not the OS language. (macOS still auto-injects a
    // few items into the Edit menu — Writing Tools, AutoFill, Dictation, Emoji &
    // Symbols — which we don't create and can't relabel; those stay OS-localized,
    // exactly like every other Mac app.) The app-menu title stays the brand name.
    const t = makeT(getLocale());
    // Accelerators the user can rebind (Settings → Keyboard Shortcuts); a
    // menu item they unbound shows no keys.
    const shortcuts = getShortcuts() || {};
    const keys = (menuId) => (acceleratorsOn ? menuAccelerator(menuId, shortcuts, platform) : undefined);
    const template = [
      {
        label: "AfterFrame",
        submenu: [
          { label: t("menu.about"), role: "about" },
          // Settings ▸ About, checking (electron/updater.js).
          { id: "check-updates", label: t("menu.checkUpdates"), click: () => sendMenuAction("app:check-updates") },
          { type: "separator" },
          { label: t("menu.settings"), accelerator: keys("app:open-settings"), click: () => sendMenuAction("app:open-settings") },
          { type: "separator" },
          { label: t("menu.scratchCatalog"), click: () => sendMenuAction("catalog:scratch") },
          { type: "separator" },
          { label: t("menu.services"), role: "services" },
          { type: "separator" },
          { label: t("menu.hide"), role: "hide" },
          { label: t("menu.hideOthers"), role: "hideOthers" },
          { label: t("menu.showAll"), role: "unhide" },
          { type: "separator" },
          { label: t("menu.quit"), role: "quit" },
        ],
      },
      {
        label: t("menu.file"),
        submenu: [
          { label: t("menu.newCatalog"), accelerator: keys("catalog:new"), click: () => sendMenuAction("catalog:new") },
          { label: t("menu.openCatalog"), accelerator: keys("catalog:open"), click: () => sendMenuAction("catalog:open") },
          { type: "separator" },
          { label: t("menu.recentCatalogs"), submenu: [
            ...getRecentCatalogs().slice(0, 8).map(({ path: target }) => ({
              label: target.replace(/&/g, "&&"), click: () => sendMenuAction("catalog:recent:" + target),
            })),
            { label: t("menu.allCatalogs"), click: () => sendMenuAction("catalog:history") },
          ] },
          { type: "separator" },
          ...(splitsImport(platform)
            ? [
              { label: t("menu.importFiles"), click: () => sendMenuAction("import:pick-export-files") },
              { label: t("menu.importFolder"), click: () => sendMenuAction("import:pick-export-folders") },
            ]
            : [{ label: t("menu.import"), click: () => sendMenuAction("import:pick-export") }]),
          { label: t("menu.catalogSources"), click: () => sendMenuAction("catalog:sources") },
          { label: t("menu.addRawSources"), click: () => sendMenuAction("import:pick-source") },
          { type: "separator" },
          { label: t("menu.runImport"), accelerator: keys("import:start"), click: () => sendMenuAction("import:start") },
          { label: t("menu.runEnrichment"), click: () => sendMenuAction("import:enrich") },
          { label: t("menu.generatePreviews"), click: () => sendMenuAction("import:previews") },
          { type: "separator" },
          { label: t("menu.verifyFiles"), click: () => sendMenuAction("library:verify") },
        ],
      },
      {
        label: t("menu.edit"),
        submenu: [
          // Text-editing roles target the focused element natively.
          { label: t("menu.undo"), role: "undo" },
          { label: t("menu.redo"), role: "redo" },
          { type: "separator" },
          { label: t("menu.cut"), role: "cut" },
          // ⌘C is routed to the renderer like ⌘A: in a text field it copies the
          // text, in the gallery it puts the selected photos on the clipboard as
          // files (Finder's Copy). Not role:"copy", which only knows text. The
          // editor keeps its own ⌘C (copy layers): its keydown preventDefaults,
          // which stops the accelerator. Fixed keys, so not from `keys`; dropped
          // with the rest while Settings records a shortcut.
          { label: t("menu.copy"), accelerator: acceleratorsOn ? "CmdOrCtrl+C" : undefined, click: () => sendMenuAction("edit:copy") },
          { label: t("menu.paste"), role: "paste" },
          { label: t("menu.pasteMatchStyle"), role: "pasteAndMatchStyle" },
          { type: "separator" },
          // Asset-level actions — the renderer acts on the current selection.
          { label: t("menu.copyPath"), click: () => sendMenuAction("edit:copy-path") },
          { label: t("menu.copyName"), click: () => sendMenuAction("edit:copy-name") },
          // No accelerator: a global ⌫ would hijack typing. The renderer owns the
          // Delete/Backspace shortcut and skips it inside text fields.
          { label: t("menu.delete"), click: () => sendMenuAction("edit:delete") },
          // No accelerator either: ⇧⌫ deletes a character in a text field.
          { label: t("menu.trash"), click: () => sendMenuAction("edit:trash") },
          // No accelerator either (⌘⌫ deletes to the line start in a text field).
          { label: t("menu.deleteRejected"), click: () => sendMenuAction("edit:delete-rejected") },
          { type: "separator" },
          // ⌘A is routed to the renderer so it can pick text-select vs gallery
          // select-all based on focus, instead of role:"selectAll" (text only).
          { label: t("menu.selectAll"), accelerator: keys("edit:select-all"), click: () => sendMenuAction("edit:select-all") },
        ],
      },
      {
        label: t("menu.view"),
        submenu: [
          { label: t("menu.refresh"), accelerator: keys("view:refresh"), click: () => sendMenuAction("view:refresh") },
          { label: t("menu.toggleSidebar"), accelerator: keys("view:toggle-sidebar"), click: () => sendMenuAction("view:toggle-sidebar") },
          { label: t("menu.toggleTheme"), click: () => sendMenuAction("view:toggle-theme") },
          { type: "separator" },
          // The picture in front, which the renderer knows (App.jsx, zoomPictures).
          { id: "view-zoom-in", label: t("menu.zoomIn"), accelerator: keys("view:zoom-in"), click: () => sendMenuAction("view:zoom-in") },
          { id: "view-zoom-out", label: t("menu.zoomOut"), accelerator: keys("view:zoom-out"), click: () => sendMenuAction("view:zoom-out") },
          { id: "view-actual-size", label: t("menu.actualSize"), accelerator: keys("view:actual-size"), click: () => sendMenuAction("view:actual-size") },
          { type: "separator" },
          { label: t("menu.uiScale"), submenu: [
            { id: "view-ui-larger", label: t("menu.uiLarger"), accelerator: keys("view:ui-larger"), click: () => stepUiScale(1) },
            { id: "view-ui-smaller", label: t("menu.uiSmaller"), accelerator: keys("view:ui-smaller"), click: () => stepUiScale(-1) },
            { id: "view-ui-reset", label: t("menu.uiReset"), accelerator: keys("view:ui-reset"), click: () => stepUiScale(0) },
          ] },
          { type: "separator" },
          { label: t("menu.devTools"), role: "toggleDevTools", accelerator: "Alt+CommandOrControl+I" },
          { type: "separator" },
          {
            id: "toggle-fullscreen",
            label: t("menu.toggleFullscreen"),
            accelerator: keys("toggle-fullscreen"),
            click: (_item, browserWindow) => toggleAppFullscreen(browserWindow),
          },
        ],
      },
      {
        label: t("menu.window"),
        submenu: [
          { label: t("menu.minimize"), role: "minimize" },
          { label: t("menu.zoom"), role: "zoom" },
          { type: "separator" },
          { label: t("menu.front"), role: "front" },
        ],
      },
    ];
    return Menu.buildFromTemplate(platform === "darwin" ? template : withoutMacOnlyItems(template));
  }

  const installMenu = () => Menu.setApplicationMenu(buildAppMenu());
  const setMenuAccelerators = (on) => {
    if (acceleratorsOn === !!on) return;
    acceleratorsOn = !!on;
    installMenu();
  };

  // Windows: the title strip's menu button (WindowTitleBar.jsx). The window
  // has no menu bar of its own (titleBarStyle "hidden"), so the application
  // menu opens as a popup under the button; its accelerators stay registered.
  function popupAppMenu(window, x, y) {
    const menu = Menu.getApplicationMenu();
    if (!menu || !window || window.isDestroyed()) return false;
    menu.popup({ window, x: Math.round(Number(x) || 0), y: Math.round(Number(y) || 0) });
    return true;
  }

  // Windows: the caption buttons' glyph colour follows the app theme (the
  // renderer reports it; the overlay background stays transparent).
  function setTitleBarTheme(window, theme) {
    if (platform !== "win32" || !window || window.isDestroyed() || typeof window.setTitleBarOverlay !== "function") return false;
    window.setTitleBarOverlay({ color: "#00000000", symbolColor: WIN_SYMBOL_COLOR[theme === "light" ? "light" : "dark"] });
    return true;
  }

  return {
    createWindow, buildAppMenu, installMenu, setMenuAccelerators, toggleAppFullscreen, queueExternalImport, hasExternalImports,
    popupAppMenu, setTitleBarTheme,
  };
}

module.exports = { createAppShell, isReloadOf };
