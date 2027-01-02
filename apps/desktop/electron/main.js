// Read before anything else runs. Node makes it on its first read, from a module it loads then,
// and a read that comes while that module is half loaded, as a debugger's or a test's can, left
// it undefined until the app was quit: every media:// picture failed, whose Response asks it for
// the time (e2e/253-performance-read-early.spec.js). One that comes while this line runs does no
// harm: this read ends after it, with the whole module.
void globalThis.performance;

const { app, BrowserWindow, Menu, dialog, ipcMain, shell, protocol, net, safeStorage, clipboard, nativeImage, nativeTheme, screen, sharedTexture, powerMonitor } = require("electron");
const path = require("node:path");
const fs = require("node:fs");

// stdout/stderr are usually a pipe, and the reader can go away while we keep
// running: Playwright tearing down a test app, `npm run dev`'s concurrently
// exiting before Electron does, the launching terminal closing. Without an
// 'error' listener the next console.log — the renderer console forwarder in
// createWindow fires on EVERY renderer message — throws EPIPE as an uncaught
// exception, and Electron turns each one into a modal "Uncaught Exception"
// dialog. Swallow EPIPE only; anything else is still a real error.
for (const stream of [process.stdout, process.stderr]) {
  stream.on("error", (err) => {
    if (err?.code !== "EPIPE") throw err;
  });
}

const os = require("node:os");
const sharp = require("./sharp");

const { makeT } = require("./i18n");
const depthIpc = require("./ipc/depth");
const collectionsIpc = require("./ipc/collections");
const aiIpc = require("./ipc/ai");
const jobsIpc = require("./ipc/jobs");
const browseIpc = require("./ipc/browse");
const assetsIpc = require("./ipc/assets");
const renditionInfoIpc = require("./ipc/renditionInfo");
const saveFileIpc = require("./ipc/saveFile");
const overwriteIpc = require("./ipc/overwrite");
const editAssetsIpc = require("./ipc/editAssets");
const annotationIpc = require("./ipc/annotation");
const peopleIpc = require("./ipc/people");
const frameLogosIpc = require("./ipc/frameLogos");
const frameTemplatesIpc = require("./ipc/frameTemplates");
const editorsIpc = require("./ipc/editors");
const agentClientsIpc = require("./ipc/agentClients");
const settingsTransferIpc = require("./ipc/settingsTransfer");
const dialogsIpc = require("./ipc/dialogs");
const appSettingsIpc = require("./ipc/appSettings");
const proofIpc = require("./ipc/proof");
const systemFontsIpc = require("./ipc/systemFonts");
const videoIpc = require("./ipc/video");
const nativeDragIpc = require("./ipc/nativeDrag");
const nativeVideoIpc = require("./ipc/nativeVideo");
const nativeMapIpc = require("./ipc/nativeMap");
const largeImageIpc = require("./ipc/largeImage");
const { watchTrackpad } = require("./trackpad");
const { importableRoots } = require("./importRoots");
const { createAgentBridge } = require("./agentBridge");
const watcherModule = require("./watcher");
const { createMcpServer } = require("./mcp/server");
const { createSidecarCommands } = require("./sidecar/commands");
const { createSidecarTransport } = require("./sidecar/transport");
const { createSettingsStore, finishWrites, readJson, writeJsonAtomic } = require("./settingsStore");
const { createCatalogState } = require("./catalog");
const { createSampleCatalog } = require("./sampleCatalog");
const { IPC_METHODS } = require("../shared/ipcChannels.mjs");
const { createImageMetadataWriter } = require("./imageMetadata");
const { createHeldOriginals } = require("./heldOriginals");
const { createRecipeFiles } = require("./editRecipes");
const { removeUnfinished } = require("./atomicReplace");
const { createTaskStarters } = require("./tasks");
const { createImportPipeline } = require("./pipeline");
const { createTokenStore } = require("./tokens");
const { createMediaAllowlist } = require("./media/allowlist");
const { registerMediaProtocol, createTranscoder, sipsToJpeg } = require("./media/protocol");
const { familyOf } = require("../shared/formats.mjs");
const { createMediaHttpServer } = require("./media/httpServer");
const { createAppShell } = require("./appShell");
const { capabilitiesHere } = require("./capabilities");
const { registerFeatures } = require("./features");
const { createHost, createServices } = require("./host");
const { claimSingleInstance, launchPaths } = require("./singleInstance");
const { createLocale } = require("./locale");
const { createUiScale } = require("./uiScale");
const { handleNumpadZoom } = require("./numpadZoom");
const { loadDevEnv } = require("./devEnv");
const clipboardIpc = require("./ipc/clipboard");
const { createUpdater } = require("./updater");
const { removeLeftoverCompiledModels } = require("./compiledModelLeftovers");
const { showIconOfNewVersion } = require("./dockIcon");

// Test isolation: when AFTERFRAME_USER_DATA is set, redirect userData to that
// directory so E2E tests get a clean catalog/settings/sticker library per run.
// Must happen before any code reads app.getPath("userData").
if (process.env.AFTERFRAME_USER_DATA) {
  app.setPath("userData", process.env.AFTERFRAME_USER_DATA);
}

// One instance per userData on Windows and Linux (./singleInstance.js; the
// lock lives in userData, so it's taken after the override above). A later
// launch hands its files to this one, which comes forward and imports them;
// the later launch quits before anything starts (see whenReady).
const isFirstInstance = claimSingleInstance({
  app,
  onSecondInstance: (paths) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (window) {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    }
    for (const file of paths) appShell.queueExternalImport(file);
  },
});
if (!isFirstInstance) app.quit();

// Enable the platform HEVC decoder (macOS VideoToolbox) so <video> can play
// HEVC/hvc1 clips (iPhone / 剪映 exports). Must run before app ready, else the
// media element rejects HEVC sources with MEDIA_ERR_SRC_NOT_SUPPORTED (code 4).
app.commandLine.appendSwitch("enable-features", "PlatformHEVCDecoderSupport");

protocol.registerSchemesAsPrivileged([
  { scheme: "media", privileges: { standard: false, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

const configuredCatalogPath = process.env.MEDIA_WORKSPACE_CATALOG;
const devServerUrl = process.env.VITE_DEV_SERVER_URL;
const isPackaged = app.isPackaged;

// Dev: provider API keys from the repo-root .env — see ./devEnv.js.
if (!isPackaged) loadDevEnv(path.join(__dirname, "..", "..", "..", ".env"));

const rootCandidates = [
  path.resolve(__dirname, "..", "..", ".."),
  path.resolve(process.cwd(), "..", ".."),
  path.resolve(process.cwd(), ".."),
  process.cwd(),
];

function pickRootDir() {
  for (const candidate of rootCandidates) {
    if (fs.existsSync(path.join(candidate, "services", "sidecar", "src"))) {
      return candidate;
    }
  }
  return rootCandidates[0];
}

const rootDir = pickRootDir();
// Bundled helpers and data: in extraResources when packaged, in the repo in dev.
const resourceDir = (...parts) => (isPackaged ? path.join(process.resourcesPath, ...parts) : null);
const sidecarSrc = resourceDir("sidecar", "src") || path.join(rootDir, "services", "sidecar", "src");
const nativeBin = resourceDir("native", "bin") || path.join(rootDir, "apps", "desktop", "native", "bin");
const samplePhotosSource = resourceDir("sample-photos") || path.join(__dirname, "..", "sample-photos");

function getAppSettingsPath() {
  return path.join(app.getPath("userData"), "afterframe", "settings.json");
}

// Where the window was left (./windowPlacement.js).
function getWindowPath() {
  return path.join(app.getPath("userData"), "afterframe", "window.json");
}

const settingsStore = createSettingsStore({ getAppSettingsPath });
const readAppSettings = () => settingsStore.readAppSettings();
const updateAppSettings = (mutateFn) => settingsStore.updateAppSettings(mutateFn);
const appSettingsWritten = () => settingsStore.appSettingsWritten();

// The one mutable "which catalog is open" value, plus the path rules around
// it — see ./catalog.js. Read it through catalog.path() / catalog.state();
// switching happens in switchCatalogTo below.
const catalog = createCatalogState({
  rootDir,
  sidecarSrc,
  isPackaged,
  configuredCatalogPath,
  getUserDataDir: () => app.getPath("userData"),
  readAppSettings,
});
const { scratchCatalogPath } = catalog;
const history = require("./catalogHistory");

// The UI language — see ./locale.js. Setting it rebuilds the menu.
const locale = createLocale({
  ipcMain, readAppSettings, updateAppSettings,
  getSystemLanguage: () => {
    const testLanguage = process.env.NODE_ENV === "test" && process.env.AFTERFRAME_E2E_SYSTEM_LANGUAGE;
    return testLanguage || app.getPreferredSystemLanguages()[0] || app.getLocale();
  },
  onChange: () => appShell.installMenu(),
});
const t = () => makeT(locale.current());

// Interface scale (Settings ▸ General) — see ./uiScale.js. Each window takes
// it once its page has loaded; a reload or a new window keeps it.
const uiScale = createUiScale({ ipcMain, readAppSettings, updateAppSettings, getWindows: () => BrowserWindow.getAllWindows() });
// The graphics process ending (a display driver reset, stuckGraphics.js) shows in the window
// for half a second at most: here is where it can be read of afterwards.
app.on("child-process-gone", (_event, { type, name, reason, exitCode }) => {
  console.error("[process:gone]", [type, name, reason, exitCode].filter((said) => said != null && said !== "").join(" "));
});
app.on("browser-window-created", (_event, window) => {
  window.webContents.on("did-finish-load", () => uiScale.applyTo(window));
  window.webContents.on("before-input-event", (event, input) => (
    handleNumpadZoom(event, input, (action) => window.webContents.send("workspace:menu-action", action))
  ));
});

const readCatalogSettings = (catalogPath = catalog.path()) => settingsStore.readCatalogSettings(catalogPath);
const updateCatalogSettings = (mutateFn, catalogPath = catalog.path()) => settingsStore.updateCatalogSettings(catalogPath, mutateFn);

// Provider tokens at rest (keychain via safeStorage, legacy migrations) —
// see ./tokens.js. The sidecar verb layer is defined further down; the
// fallback only runs at call time, long after it exists.
const tokens = createTokenStore({
  safeStorage,
  readAppSettings,
  updateAppSettings,
});
const { providerCredentials } = tokens;

// media:// allowlist — see ./media/allowlist.js. Created before the task
// starters and ipc modules that take addAllowedMediaDir; catalog roots load
// lazily through the verb layer defined below.
const media = createMediaAllowlist({
  getCatalogPath: catalog.path,
  catalogHasDb: catalog.hasDb,
  loadCatalogRoots: () => sidecarCommands.catalogRoots(true),
});
const { addAllowedMediaDir, addBaselineMediaDir, resetMediaAllowlist } = media;
// Localhost range server for <video> (media:// stays image-only).
const mediaHttp = createMediaHttpServer({ allowlist: media });

// Sidecar transport lives in ./sidecar/transport.js — resident process,
// one-shot fallback, secret handoff, detached jobs.
const pictureModel = require("./pictureModel");
const sidecarTransport = createSidecarTransport({
  semanticDir: pictureModel.directory(app.getPath("userData")),
  rootDir,
  sidecarSrc,
  isPackaged,
  resourcesPath: process.resourcesPath,
  getCatalogPath: catalog.path,
  // Words find what an import or an upgrade had not indexed yet.
  onIndexed: (catalogPath) => {
    if (catalogPath === catalog.path()) agentBridge.broadcastCatalogChanged("search", { reason: "indexed" });
  },
});
// Only the JSON entry point is bound here, and only to feed the verb layer
// below — nothing in main.js or the ipc/mcp modules assembles sidecar argv by
// hand any more (that invariant is what keeps the three call surfaces from
// drifting apart again).
const launchSidecarJob = sidecarTransport.launchJob;
const stopResidentSidecar = sidecarTransport.stopResident;

// The recipes of saved edits the commands below hand over in files — see ./editRecipes.js.
const recipeFiles = createRecipeFiles({ dir: path.join(app.getPath("userData"), "edit-recipes") });

// Domain-verb command layer — the only place argv is assembled. IPC handlers
// and MCP tools both receive this instead of building commands by hand.
const sidecarCommands = createSidecarCommands(
  sidecarTransport.callJsonAsync, sidecarTransport.callJsonOneShot, sidecarTransport.callAsync,
  (run, thumbnails) => semantic.watchMedia(run, thumbnails), recipeFiles,
);

// Image write-back with the original's EXIF/XMP, and the background-task
// starters — see ./imageMetadata.js and ./tasks.js. Both reach the ipc/mcp
// modules through the host built below.
const { writeImageWithSourceMetadata, encodeImageWithSourceMetadata, readSourceParts } = createImageMetadataWriter({
  readSourceMetadata: (sourcePath) => sidecarCommands.readImageMetadata(sourcePath),
});
// The files the editor is overwriting, as they were — see ./heldOriginals.js.
const heldOriginals = createHeldOriginals({
  dir: path.join(app.getPath("userData"), "edit-originals"),
  isAllowed: media.isAllowedMediaPathLoaded,
});
// The apis registered modules hand to the ones after them — see ./host.js.
const services = createServices();
const tasks = createTaskStarters({
  getCatalogPath: catalog.path,
  app,
  readAppSettings,
  commands: sidecarCommands,
  launchSidecarJob,
  addAllowedMediaDir,
  providerCredentials,
  // people registers after the task starters exist; read it at call time.
  resumePeopleIndexJob: (jobId) => services.people?.resumePeopleIndexJob(jobId),
  // So is the import pipeline (./pipeline.js), set before any window asks.
  onImportStarted: () => services.pipeline?.importStarted(),
  deferUntilImportsEnd: (type, options) => services.pipeline?.deferUntilImportsEnd(type, options),
  onJobResumed: (jobId) => services.pipeline?.jobResumed(jobId),
  onSemanticIdle: () => services.pipeline?.requestSweep(),
  pinRepaintInput: heldOriginals.pin,
  isWatchedDir: (dir) => services.watcher.watchedDirs().includes(dir),
});

async function registerRoots(rootType, paths, catalogPath = catalog.path()) {
  // A dropped file the catalog doesn't import is no root (the import's
  // summary counts it as skipped); folders are, whatever they hold.
  const uniquePaths = await importableRoots([...new Set((paths || []).filter(Boolean))]);
  if (catalog.path() !== catalogPath) return null;
  if (!uniquePaths.length) {
    return [];
  }
  for (const targetPath of uniquePaths) addAllowedMediaDir(targetPath);
  return await sidecarCommands.registerRoots(rootType, uniquePaths);
}

// Agent ↔ app window: the selection mirror, catalog-changed broadcasts, reveal
// and in-renderer rendering — see ./agentBridge.js.
const agentBridge = createAgentBridge({ BrowserWindow, ipcMain });

// Window, application menu, fullscreen and the open-file queue — see
// ./appShell.js. The menu re-renders from getLocale on every install.
const appShell = createAppShell({
  app, BrowserWindow, Menu, makeT,
  getLocale: locale.current,
  devServerUrl,
  preloadPath: path.join(__dirname, "preload.js"),
  indexHtml: path.join(__dirname, "..", "dist", "index.html"),
  screen, nativeTheme,
  // Under test nobody ever is, and a window that stands still would stay so.
  isSomebodyHere: () => process.env.AFTERFRAME_TEST_API === "1" || powerMonitor.getSystemIdleState(60) === "active",
  getShortcuts: () => readAppSettings()?.shortcuts || {},
  getRecentCatalogs: () => history.entries(readAppSettings(), catalog),
  stepUiScale: (direction) => uiScale.step(direction),
  placement: {
    read: () => { try { return readJson(getWindowPath()); } catch { return null; } },
    save: (bounds) => { writeJsonAtomic(getWindowPath(), bounds).catch((err) => console.warn("[window] not kept:", err?.message || err)); },
  },
});
const getMainWindow = () => BrowserWindow.getAllWindows()[0] || null;

// Windows title strip (WindowTitleBar.jsx): its menu button, and the caption
// buttons' colour following the app theme. No-ops on macOS.
ipcMain.handle("window:popup-app-menu", (event, x, y) =>
  appShell.popupAppMenu(BrowserWindow.fromWebContents(event.sender), x, y));
ipcMain.handle("window:set-titlebar-theme", (event, theme) =>
  appShell.setTitleBarTheme(BrowserWindow.fromWebContents(event.sender), theme));

// The sample catalog and the open-time self-repair every catalog gets — see
// ./sampleCatalog.js. switchCatalogTo stays here (./catalog.js header).
const sample = createSampleCatalog({
  catalog, source: samplePhotosSource,
  transport: sidecarTransport, commands: sidecarCommands,
  // Through the pipeline: behind an import already running it waits its turn.
  startImportTask: (options) => services.pipeline.startImport(options),
  switchCatalogTo, registerRoots,
});

// Answers with the import the switch itself started (`importJobId`, or null).
let switchingCatalog = false;
async function switchCatalogTo(nextCatalogPath, recent = null) {
  if (switchingCatalog) throw new Error("Catalog switch already in progress");
  switchingCatalog = true;
  try {
    return await performSwitch(nextCatalogPath, recent);
  } finally { switchingCatalog = false; }
}
async function performSwitch(nextCatalogPath, recent) {
  while (tasks.semanticLaunch()) await tasks.semanticLaunch().catch(() => {});
  const previous = catalog.hasDb() ? catalog.path() : null;
  const target = catalog.normalize(nextCatalogPath);
  if (recent && target !== nextCatalogPath) throw new Error("Invalid catalog path");
  const existing = target && target !== scratchCatalogPath && target !== catalog.samplePath();
  if (existing && !(await history.checkExisting(target, recent?.hadDb))) {
    throw new Error("Catalog unavailable");
  }
  // Last before the switch, with nothing awaited in between: an import or a check of
  // the watched folders being started gets its runner in the catalog it was asked for
  // in, and goes on there.
  while (tasks.jobLaunch()) await tasks.jobLaunch().catch(() => {});
  browse.cancelReferences();
  console.log("[ipc:switch-catalog] nextCatalogPath:", nextCatalogPath, "scratchCatalogPath:", scratchCatalogPath);
  if (!nextCatalogPath && !scratchCatalogPath) {
    catalog.set(null);
    resetMediaAllowlist();
    agentBridge.clearSelection();
    services.mcp?.clearPreviewCache();
    clearPhotoPreview();
    cancelSmallImage();
    services.pipeline?.catalogChanged();
    services.watcher?.rebuild?.();
    console.log("[ipc:switch-catalog] cleared catalog (packaged mode, no path)");
    stopResidentSidecar();
    return { importJobId: null };
  }
  catalog.set(catalog.normalize(nextCatalogPath || scratchCatalogPath) || scratchCatalogPath);
  clearPhotoPreview();
  cancelSmallImage();
  services.pipeline?.catalogChanged();
  services.watcher?.rebuild?.();
  console.log("[ipc:switch-catalog] catalog set to:", catalog.path());
  stopResidentSidecar(); // next sidecar call restarts it bound to the new catalog
  // Per-catalog caches must not leak across libraries: media allowlist roots,
  // the agent-facing selection mirror, and the MCP preview-path cache.
  resetMediaAllowlist();
  agentBridge.clearSelection();
  // Not `?.clearPreviewCache?.()` — the second optional chain silently no-ops
  // when the method goes missing, which is exactly how this leak survived.
  services.mcp?.clearPreviewCache();
  const importJobId = await sample.prepareCatalogPath({ existing: !!existing });
  void services.people?.recoverQueuedPeopleJobs?.();
  // Persist last catalog path for next launch
  if (catalog.path()) {
    const opened = catalog.path();
    await updateAppSettings((s) => history.remember(s, catalog, opened, recent?.path, previous))
      .catch((error) => console.warn("[history]", error.message));
    appShell.installMenu();
  }
  return { importJobId };
}

ipcMain.handle("workspace:switch-catalog", (_event, nextCatalogPath) => switchCatalogTo(nextCatalogPath));
ipcMain.handle("workspace:open-sample-catalog", () => sample.openSampleCatalog());
ipcMain.handle("workspace:reset-sample-catalog", () => sample.openSampleCatalog({ reset: true }));
ipcMain.handle("workspace:register-roots", (_event, rootType, paths, catalogPath) => registerRoots(rootType, paths, catalogPath));

const dialogs = dialogsIpc.createDialogs({ dialog, BrowserWindow, readAppSettings, updateAppSettings });

// HEIF, PSD and TIFF originals rendered to a full-size JPEG, cached under
// userData (./media/protocol.js): what media:// serves in their place, and
// what the MCP's crop_assets cuts from when sharp can't read them.
const transcodeToJpeg = createTranscoder({
  cacheDir: path.join(app.getPath("userData"), "transcode-cache"),
  // No sips off macOS: the sidecar converts with Pillow + pillow-heif. And a transparent
  // JPEG XL (the others the GPU draws) turns black in sips; the sidecar puts it on white, as
  // the thumbnail has it.
  convert: (src, out, options) => (process.platform === "darwin" && familyOf(src) !== "jxl" ? sipsToJpeg : sidecarCommands.transcodeImage)(src, out, options),
});

// Everything a register(host) can reach — ./host.js lists it and says why it
// is frozen. Built once, here, after every part above exists; the modules
// below destructure what they use.
const host = createHost({
  app, ipcMain, dialog, shell, BrowserWindow, nativeImage, clipboard, sharedTexture, sharp,
  platform: process.platform, isPackaged, rootDir, resourcesPath: process.resourcesPath, nativeBin, sidecarSrc,
  getUserDataPath: () => app.getPath("userData"), t,
  getAppSettingsPath, readAppSettings, updateAppSettings, appSettingsWritten, readCatalogSettings, updateCatalogSettings,
  catalog, commands: sidecarCommands, launchSidecarJob, registerRoots,
  tasks, tokens, media, mediaHttp, transcodeToJpeg,
  getMainWindow, appShell, locale, agentBridge,
  dialogs, writeImageWithSourceMetadata, encodeImageWithSourceMetadata, readSourceParts, heldOriginals,
  services,
});

const acceptCatalogLocation = dialogsIpc.register(host);
history.register(host, acceptCatalogLocation, switchCatalogTo);
require("./ipc/catalogSources").register(host);
editorsIpc.register(host);
services.set("watcher", watcherModule.register(host));
jobsIpc.register(host);
const semantic = require("./ipc/semantic").register(host, net.fetch.bind(net), () => sidecarTransport.stopLane("search"));
aiIpc.register(host);
services.set("annotation", annotationIpc.register(host));
services.set("people", peopleIpc.register(host, net.fetch.bind(net)));
// The import queue, follow-ups and analysis making way (./pipeline.js).
services.set("pipeline", createImportPipeline({
  commands: sidecarCommands,
  tasks,
  people: services.people,
  annotation: services.annotation,
  semantic,
  readAppSettings,
  getCatalogPath: catalog.path,
  announce: (jobId, jobType) => {
    if (jobId) agentBridge.broadcastCatalogChanged("jobs", { jobId, jobType });
  },
  filed: () => agentBridge.broadcastCatalogChanged("collections", { reason: "import" }),
  importFailed: () => agentBridge.broadcastCatalogChanged("jobs", { reason: "import", importFailed: true }),
}));
sidecarTransport.onJobExit(() => services.pipeline.jobExited());
const browse = browseIpc.register(host);
const { clearPhotoPreview, photos } = assetsIpc.register(host);
services.set("renditionInfo", renditionInfoIpc.register(host));

ipcMain.on("app:get-media-port", (event) => {
  event.returnValue = mediaHttp.port();
});
ipcMain.on("app:get-start", (event) => {
  event.returnValue = { catalogPath: catalog.path(), hasFiles: appShell.hasExternalImports() };
});

settingsTransferIpc.register(host);
// Cache folders, preview settings, shortcuts, menu accelerators — see
// ./ipc/appSettings.js.
appSettingsIpc.register(host);
// macOS plays originals with AVPlayer — see ./ipc/nativeVideo.js.
nativeVideoIpc.register(host);
// macOS shows Apple's map behind the photo map — see ./ipc/nativeMap.js.
nativeMapIpc.register(host);
// Photos straight to the GPU in the lightbox — see ./ipc/largeImage.js.
const largeImage = largeImageIpc.register(host);
// Playback proxy + keyframe filmstrip — see ./ipc/video.js.
videoIpc.register(host);
// Dev only: tells the renderer when electron/, shared/, features/ or the
// sidecar's sources are newer than this process (see electron/devStaleness.js).
require("./devStaleness").register(host);

// What this platform can do (api.can in the renderer); read once by preload.
ipcMain.on("app:capabilities", (event) => {
  event.returnValue = capabilitiesHere(process.platform, nativeBin);
});

// The clipboard: text, selected files or one resized image.
const { cancelSmallImage } = clipboardIpc.register(host, photos);

// In-app updates (Settings ▸ About) — see ./updater.js. Its first check
// waits until the window is up (whenReady below).
const updater = createUpdater({ app, ipcMain, BrowserWindow, readAppSettings, updateAppSettings });
updater.register();

// Settings → Integrations: where agents connect, and whether the server came up.
ipcMain.handle("app:mcp-status", () => services.mcp?.getStatus() ?? { status: "starting" });
// ...and the one-click setup that writes that into Claude Code, Codex and Cursor.
agentClientsIpc.register(host);

services.set("saveFile", saveFileIpc.register(host));
overwriteIpc.register(host);
// What a saved edit is stored as, and read back — see ./ipc/editAssets.js.
services.set("editRecipes", editAssetsIpc.register(host));
frameLogosIpc.register(host);
frameTemplatesIpc.register(host);
// The feature modules (features/<id>/manifest.mjs `electron`): the LUT
// library, AI Repaint and the sticker library — see electron/features.js.
registerFeatures(host);

// vibepin (dev only): pixel-perfect element/region screenshots for annotations.
// The overlay calls window.__vibepinCapture(rect) → this handler → capturePage.
if (devServerUrl) {
  ipcMain.handle("annotate:capture", async (event, rect) => {
    const img = await event.sender.capturePage(rect);
    return img.toDataURL();
  });
}

ipcMain.on("workspace:is-packaged", (event) => { event.returnValue = isPackaged; });
// The preload is sandboxed and cannot require shared/ipcChannels.mjs itself;
// it asks for the rows synchronously and builds its invoke bindings from them.
// A build without the GPU decoder leaves its methods out, so the lightbox
// shows an <img> without asking for the GPU first (api.has).
const OFFERED_IPC_METHODS = largeImage.available
  ? IPC_METHODS
  : IPC_METHODS.filter(([, channel]) => !largeImageIpc.CHANNELS.includes(channel));
ipcMain.on("app:ipc-methods", (event) => { event.returnValue = OFFERED_IPC_METHODS; });

ipcMain.handle("workspace:info", () => catalog.info());
// The renderer owns the theme (dark / light / system). Mirror it into the
// window's native appearance so macOS draws the traffic lights — and their
// inactive grey state — for the right background; otherwise a light UI gets
// the dark-appearance lights, which are near-white when the window is inactive.
ipcMain.handle("workspace:set-theme", (_event, theme) => {
  nativeTheme.themeSource = theme === "light" || theme === "dark" ? theme : "system";
  return nativeTheme.themeSource;
});

collectionsIpc.register(host);
// Native OS drag-out — see ./ipc/nativeDrag.js.
nativeDragIpc.register(host);
systemFontsIpc.register(host);
proofIpc.register(host);
depthIpc.register(host);

app.on("open-file", (event, filePath) => {
  event.preventDefault();
  appShell.queueExternalImport(filePath);
});

app.whenReady().then(async () => {
  if (!isFirstInstance) return;
  // After an update the Dock can still draw the version before — see ./dockIcon.js.
  void showIconOfNewVersion({ app, nativeImage });
  // Baseline allowlist entries that don't depend on the catalog. The whole
  // userData dir is app-owned (settings, sticker library, depth-cache …) —
  // allowing only the afterframe/ subdir broke depth-field loading.
  addBaselineMediaDir(app.getPath("userData"));
  if (!isPackaged) addBaselineMediaDir(rootDir); // dev fixtures / demo assets

  // media:// (images; HEIF, PSD and TIFF originals rendered to JPEG on the
  // fly by transcodeToJpeg above) — see ./media/protocol.js.
  registerMediaProtocol({ protocol, net, allowlist: media, transcodeToJpeg, noteMediaRead: sidecarTransport.noteMediaRead });
  // Up to 0.5.14 the renders lived in the temp folder, which Windows never empties.
  fs.rm(path.join(os.tmpdir(), "afterframe-heic-cache"), { recursive: true, force: true }, () => {});
  // Compiled copies of the face, pet and depth models that the native helpers
  // left in the temp folder (./compiledModelLeftovers.js).
  if (process.platform === "darwin") {
    removeLeftoverCompiledModels()
      .then((removed) => { if (removed.length) console.log(`[models] removed ${removed.length} compiled models left in the temp folder`); })
      .catch((err) => console.warn("[models] could not remove compiled models left in the temp folder:", err?.message || err));
  }

  // Copies of overwritten originals that a crash left, and recipes on their way.
  void heldOriginals.removeLeftovers();
  void recipeFiles.removeLeftovers();
  void services.annotation.replaceRetiredModels().catch(() => {}); // the settings store logs a failed write

  const restored = !configuredCatalogPath && !!catalog.path() && catalog.path() !== scratchCatalogPath && !catalog.isSample();
  if (restored) {
    const last = catalog.path();
    const entry = history.entries(readAppSettings(), catalog).find((r) => r.path === last);
    if (await history.checkExisting(last, entry?.hadDb)) {
      await updateAppSettings((s) => history.remember(s, catalog, last)).catch((err) => console.warn("[history]", err.message));
    } else {
      catalog.set(null);
    }
  }
  const catalogPreparation = sample.prepareCatalogPath({ existing: restored }).finally(() => {
    // A paused task remains paused; only queued durable people tasks are
    // resumed after an app restart. The runner uses its cursor and model path
    // stored in the task payload, so it cannot silently switch model spaces.
    void services.people?.recoverQueuedPeopleJobs?.();
  });
  // A saved sample catalog can be reopened without the welcome action. Finish
  // its targeted migration before the first gallery query sees legacy previews.
  if (catalog.isSample()) {
    await catalogPreparation.catch((err) => console.warn("[sample] repair failed:", err.message));
  }
  appShell.installMenu();
  appShell.createWindow();
  // Files this launch was opened with: on Windows and Linux they arrive as
  // arguments (dropped on the .exe, "Open with"); macOS sends open-file.
  if (process.platform !== "darwin") {
    for (const file of launchPaths(process.argv, { defaultApp: Boolean(process.defaultApp) })) {
      appShell.queueExternalImport(file);
    }
  }
  watchTrackpad({ BrowserWindow, ipcMain, nativeBin });
  try { services.watcher.start(); } catch (err) { console.warn("[watcher] start failed:", err?.message || err); }
  services.pipeline.start();
  updater.start();

  // Embedded MCP server — external AI agents (Claude Code etc.) drive the app
  // through this while it runs. Failures must never affect the app itself.
  services.set("mcp", createMcpServer(host, {
    // Dev and packaged builds get DIFFERENT default ports so running both at
    // once never collides — and agents deterministically reach the instance
    // they were configured for (repo .mcp.json → dev :41707; user-scope
    // registration → release :41706). Env var still overrides both.
    port: Number(process.env.AFTERFRAME_MCP_PORT) || (isPackaged ? 41706 : 41707),
    // ...and different names in the agents' config (Settings → Integrations
    // writes it), so a dev build's one-click setup leaves the release's alone.
    name: isPackaged ? "afterframe" : "afterframe-dev",
  }));
  services.mcp.start();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      appShell.createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("will-quit", () => {
  semantic.cancelTransfer();
  services.people.cancelTransfer();
  browse.cancelReferences();
  removeUnfinished();
  finishWrites();
  heldOriginals.releaseAll();
  stopResidentSidecar();
});
