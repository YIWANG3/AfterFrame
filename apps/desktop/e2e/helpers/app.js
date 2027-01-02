// Helpers for launching the Electron app with isolated state.
// Each test gets a fresh userData dir under e2e/.artifacts/ so we don't
// touch the user's real catalog / settings / sticker library.

const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { checkRenderer } = require("../../scripts/lib/renderer-build.cjs");
const net = require("node:net");
const { execFileSyncWithInputFile } = require("../../scripts/lib/input-file.cjs");
const { _electron: electron, expect } = require("@playwright/test");
const { devPython } = require("../../electron/sidecar/transport");
const { desktopCapabilities } = require("../../electron/capabilities");
const { splitsImport } = require("../../electron/importDialog");
const { sqlite, RUN_TIMEOUT_MS } = require("./sqlite");

// On Windows %TEMP% can be an 8.3 short path (C:\Users\ADMINI~1\…, as on
// GitHub's runners). The sidecar stores paths in their long form, so a path a
// spec builds from os.tmpdir() wouldn't equal the one the app reports. Use the
// long form here and in the app this launches.
if (process.platform === "win32") {
  try { process.env.TEMP = process.env.TMP = fs.realpathSync.native(os.tmpdir()); } catch { /* keep it */ }
}

// The helpers of the app under test: a packaged one's (AFTERFRAME_E2E_EXECUTABLE,
// …/Contents/MacOS/AfterFrame), or dev's.
const NATIVE_BIN = process.env.AFTERFRAME_E2E_EXECUTABLE
  ? path.resolve(path.dirname(process.env.AFTERFRAME_E2E_EXECUTABLE), "..", "Resources", "native", "bin")
  : path.join(__dirname, "..", "..", "native", "bin");

// A feature this build locks ("macOS for now", a macOS 12 build: electron/capabilities.js):
// its specs skip there instead of failing on a control that is meant to be off.
const lacks = (feature) =>
  desktopCapabilities(process.platform, { hasHelper: (name) => fs.existsSync(path.join(NATIVE_BIN, name)) })[feature] === false;

// macOS 14 (Darwin 23) is where Vision's subject lifting starts: the sticker
// specs skip their real extract-sticker runs below it.
const onMacOS14 = () => process.platform === "darwin" && Number(os.release().split(".")[0]) >= 23;

// Selects the cards (and anything else) carrying this file's path. In a CSS
// string a backslash starts an escape, so Windows paths need theirs doubled.
const byImagePath = (file) => `[data-image-path='${file.replace(/[\\']/g, "\\$&")}']`;

// The gallery's cards, every photo and video in the grid. A card with a
// particular asset is narrowed from it: galleryCards(window).and(window.locator(byImagePath(file))).
const galleryCards = (window) => window.locator("[data-gallery-item='true']");

// Toolbar + › Import, the native picker answering with `paths`: an import the
// way a user starts one. Windows and Linux split the entry into Import Files…
// and Import Folder…, since their pickers can't take both (#123).
// `hold`: the picker stays open, as for a user taking their time to choose,
// until the function this returns (once the picker is open) is called.
async function importThroughToolbar(app, window, paths, { hold = false } = {}) {
  await app.evaluate(({ dialog }, { picked, held }) => {
    globalThis.__answerImportPicker = null;
    dialog.showOpenDialog = () => new Promise((resolve) => {
      globalThis.__answerImportPicker = () => resolve({ canceled: false, filePaths: picked });
      if (!held) globalThis.__answerImportPicker();
    });
  }, { picked: paths, held: hold });
  const folders = paths.every((p) => fs.statSync(p).isDirectory());
  const entry = !splitsImport(process.platform) ? "Import" : folders ? "Import Folder…" : "Import Files…";
  await window.locator(".app-toolbar button").first().click();
  // The toolbar's own menu: the sidebar's Folders section has an
  // "Import Folder…" button of its own.
  await window.locator(".app-toolbar").first().getByRole("button", { name: entry, exact: true }).click();
  if (!hold) return null;
  for (const deadline = Date.now() + 10_000; !(await app.evaluate(() => Boolean(globalThis.__answerImportPicker)));) {
    if (Date.now() > deadline) throw new Error("the import picker never opened");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return () => app.evaluate(() => globalThis.__answerImportPicker());
}

const REPO_DESKTOP_DIR = path.resolve(__dirname, "..", "..");
const SEEDED_CATALOG = path.resolve(__dirname, "..", "fixtures", "test-catalog.afcatalog");
// People-recognition fixture: AI-generated fictional people with real faces,
// embeddings and person groups pre-baked (seed-people-catalog.js), so the
// specs exercise people flows without any Core ML model at runtime.
const SEEDED_PEOPLE_CATALOG = path.resolve(__dirname, "..", "fixtures", "people-catalog.afcatalog");

/**
 * Launch the packaged-style Electron app pointing at a temp userData dir.
 * @param {object} opts
 * @param {string} [opts.testName] - used to prefix the temp dir for debugging
 * @param {boolean} [opts.withCatalog=true] - load the seeded e2e catalog
 *   (10 gradient images). False opens what the app would open by itself: the
 *   shell's MEDIA_WORKSPACE_CATALOG if it sets one, else on a fresh userData
 *   dev's scratch catalog in the repository's data/, shared and not thrown
 *   away. For an empty library use catalogFixture: "empty".
 * @param {boolean} [opts.noCatalog=false] - a packaged first run: no seeded
 *   catalog and AFTERFRAME_NO_DEFAULT_CATALOG set, so the app shows the
 *   no-catalog welcome state instead of creating dev's scratch catalog.
 * @param {"default"|"people"|"empty"} [opts.catalogFixture="default"] - which
 *   seeded catalog to copy in; "people" loads people-catalog.afcatalog.
 *   "empty" is a new catalog with no photos, as New Catalog makes one, for a
 *   spec whose result depends on everything in the library: the seeded ones'
 *   photos are in the checkout, wherever that is (e2e/95's folder tree).
 * @param {(catalogDir: string) => void} [opts.prepareCatalog] - runs against
 *   the private working copy before Electron starts — for specs that need the
 *   fixture in a specific state (e.g. HD previews stripped so lazy generation
 *   is exercised).
 * @param {string} [opts.reuseUserDataDir] - reuse an isolated E2E directory to
 *   exercise app restart and saved-catalog migrations; use withCatalog: false.
 * @param {boolean} [opts.keepCatalog=false] - with reuseUserDataDir: keep the
 *   working catalog the previous launch wrote instead of copying the seeded
 *   fixture in again, for a relaunch that must see what the first run saved.
 * @param {"none"|"stub"|"real"} [opts.peopleModel="none"] - the bundled face
 *   model the app sees, independent of whether this checkout fetched it:
 *   "none" = a build without it, "stub" = an empty package that satisfies the
 *   UI but can't run a scan, "real" = native/FaceEmbedding.mlpackage as fetched.
 * @param {"none"|"stub"|"real"} [opts.petModel="none"] - the bundled pet model
 *   (docs/pet-recognition-design.md), the same three ways; "real" =
 *   native/PetEmbedding.mlpackage.
 * @param {object} [opts.env] - extra environment for the app, e.g. { TZ }.
 * @param {"open"|"collapsed"|null} [opts.layersPanel="collapsed"] - the editor's layers
 *   panel as the user left it (the editor.layersPanel preference), written once the app
 *   has mounted. Collapsed, so a spec written before there was one has the stage it was
 *   written for; null writes nothing (a first run, or a relaunch that must see what was
 *   remembered). AFTERFRAME_E2E_LAYERS_PANEL=open makes "open" the default.
 * @param {boolean} [opts.testApi=true] - start the app with the flag that loads the test
 *   back door, window.__afterframeTest (src/testHooks.js). false: as the user starts it,
 *   without one (e2e/216).
 * @returns {Promise<{ app: import('playwright').ElectronApplication, window: import('playwright').Page, userDataDir: string }>}
 */
// Each launch gets its own MCP port: the dev app holds the default 41706, and
// a port collision is silently swallowed by the server (EADDRINUSE → no MCP),
// which would make MCP-dependent specs flake in confusing ways. The port is
// one the system has free at launch, not one counted up from a fixed base:
// two runs at once (two worktrees, or workers) both started at 42100, and a
// spec's MCP calls reached the other run's app until it quit (ECONNREFUSED,
// 103-import-followups, 2026-11-30).
function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

// Coverage run (npm run coverage / e2e:coverage): the renderer is an istanbul build
// (vite.config.js), the main process writes V8 coverage on exit, and the dev
// sidecar runs under Python coverage. Everything lands in .coverage/ and
// scripts/e2e-coverage.mjs turns it into one report.
const COVERAGE = process.env.AFTERFRAME_COVERAGE === "1";
const COVERAGE_DIR = path.resolve(REPO_DESKTOP_DIR, ".coverage");
function coverageEnv() {
  if (!COVERAGE) return {};
  for (const sub of ["main", "renderer", "sidecar"]) fs.mkdirSync(path.join(COVERAGE_DIR, sub), { recursive: true });
  return {
    NODE_V8_COVERAGE: path.join(COVERAGE_DIR, "main"),
    AFTERFRAME_SIDECAR_COVERAGE: path.join(COVERAGE_DIR, "sidecar"),
    AFTERFRAME_SIDECAR_COVERAGE_PYLIB: path.resolve(REPO_DESKTOP_DIR, ".coverage-tools", "pylib"),
  };
}

// Pull window.__coverage__ out of every renderer window. Must run BEFORE the
// app closes (the counters live in the page); a no-op on normal runs and on
// pages that were never instrumented.
async function collectCoverage(app) {
  if (!COVERAGE) return;
  for (const page of app.windows()) {
    try {
      const json = await page.evaluate(() => (window.__coverage__ ? JSON.stringify(window.__coverage__) : null));
      if (!json) continue;
      const name = `${Date.now()}-${process.pid}-${Math.random().toString(16).slice(2)}.json`;
      fs.writeFileSync(path.join(COVERAGE_DIR, "renderer", name), json);
    } catch (_) { /* window already gone */ }
  }
}

// The editor's layers panel, which a launch leaves collapsed unless told otherwise.
const LAYERS_PANEL_PREF = "afterframe.pref.editor.layersPanel";
const LAYERS_PANEL_STATES = ["open", "collapsed"];
const DEFAULT_LAYERS_PANEL = process.env.AFTERFRAME_E2E_LAYERS_PANEL || "collapsed";

// The window CI's runners give the app: their display's work area, which
// electron/windowChrome.js's sizeFor makes its minimum too.
const CI_WINDOW = [1024, 684];

// AFTERFRAME_E2E_WINDOW=1024x684: every launch in a window of that size, the
// smallest the window can be with it, for running locally what CI sees.
const E2E_WINDOW = (() => {
  const value = process.env.AFTERFRAME_E2E_WINDOW;
  if (!value) return null;
  const match = /^(\d+)x(\d+)$/.exec(value);
  if (!match) throw new Error(`AFTERFRAME_E2E_WINDOW is <width>x<height>, like 1024x684, not ${value}`);
  return [Number(match[1]), Number(match[2])];
})();

// AFTERFRAME_E2E_DPR=1: the screen's pixel density every launch draws at, CI's runners'
// (1) on a Retina Mac (2), with AFTERFRAME_E2E_WINDOW=1024x684 for what CI sees. The
// specs that compare pixels go by the density.
const E2E_DPR = (() => {
  const value = process.env.AFTERFRAME_E2E_DPR;
  if (!value) return null;
  if (!(Number(value) > 0)) throw new Error(`AFTERFRAME_E2E_DPR is a density above 0, like 1, not ${value}`);
  return Number(value);
})();
const DENSITY_ARGS = E2E_DPR ? [`--force-device-scale-factor=${E2E_DPR}`] : [];
// Every launch composites in sRGB, the colours of the files and the pictures the specs
// compare a screenshot with. Without it Chromium takes the screen's profile, and on a Mac
// with a wide-gamut screen not the same one each launch (2026-12-16, a Mac with two
// screens: often sRGB in a Playwright worker's first launch and Display P3 in its later
// ones, but not always so). What is drawn over the photo (the layer canvas's anti-aliased
// edges) is blended in that space and capturePage gives it back as sRGB, so an edge's
// colour on a screenshot was the launch's: R5's e2e 184 "11 with no frame" read the stage's
// magenta ink 160 css px wide on P3 and 162 on sRGB in CI's window (DPR 1), the layer
// canvas's own pixels 162 in both. Every spec launches so (main's opt-in srgbScreenshot of
// #658, the same flag for 04-sticker and 173 alone, is this for all); 127's Display P3
// photo is inside sRGB's gamut (#c040c0 in P3 is sRGB-linear 0.634, 0.031, 0.564), so
// nothing it compares is clipped. Only on macOS, where it was needed (above): on Windows CI's runners (software
// compositing) the run that launched with it (49821400628, 2026-12-16) took 55 minutes a
// shard or was cancelled at 75, failing specs far from the editor (imports, splits,
// settings), where a shard takes about 16 and the run before it passed those specs.
const COLOR_ARGS = process.platform === "darwin" ? ["--force-color-profile=srgb"] : [];
// AFTERFRAME_E2E_GPU=software: every launch composites without the GPU, as CI's Windows
// runners do (gpu_compositing "disabled_software", which 184's limitOf reads), for running
// locally the readings a software rasteriser gives (R5's C5b). A stand-in: Windows's own
// numbers come from CI. On a Mac the colour flag above stays: without it a launch on a P3
// screen blends in P3, which CI's sRGB displays do not.
const E2E_GPU = (() => {
  const value = process.env.AFTERFRAME_E2E_GPU;
  if (!value) return null;
  if (value !== "software") throw new Error(`AFTERFRAME_E2E_GPU is software, not ${value}`);
  return value;
})();
const GPU_ARGS = E2E_GPU === "software" ? ["--disable-gpu", "--disable-gpu-compositing"] : [];
const LAUNCH_ARGS = [...DENSITY_ARGS, ...COLOR_ARGS, ...GPU_ARGS];

// `mainPreload`: a file the main process runs before the app's own code (not a packaged app's).
async function launchApp({ testName = "e2e", withCatalog = true, noCatalog = false, catalogFixture = "default", prepareCatalog, reuseUserDataDir, keepCatalog = false, peopleModel = "none", petModel = "none", lightboxGpu = true, env: extraEnv = {}, layersPanel = DEFAULT_LAYERS_PANEL, testApi = true, mainPreload = null } = {}) {
  checkRenderer(path.resolve(__dirname, "../.."), process.env.AFTERFRAME_E2E_EXECUTABLE);
  if (layersPanel !== null && !LAYERS_PANEL_STATES.includes(layersPanel)) {
    throw new Error(`launchApp: layersPanel is "open", "collapsed" or null, not ${JSON.stringify(layersPanel)}`);
  }
  // Fresh userData so each run starts from a clean slate
  if (reuseUserDataDir && (!path.basename(reuseUserDataDir).startsWith("afterframe-e2e-")
    || fs.realpathSync(path.dirname(reuseUserDataDir)) !== fs.realpathSync(os.tmpdir()))) {
    throw new Error("Only an isolated E2E userData directory can be reused");
  }
  const userDataDir = reuseUserDataDir || fs.mkdtempSync(path.join(os.tmpdir(), `afterframe-e2e-${testName}-`));
  const mcpPort = await freePort();

  const env = {
    ...process.env,
    AFTERFRAME_USER_DATA: userDataDir,
    // Run English fixtures on any host. Locale specs can supply another OS
    // language without seeding a manual preference in the test profile.
    AFTERFRAME_E2E_SYSTEM_LANGUAGE: "en-US",
    AFTERFRAME_MCP_PORT: String(mcpPort),
    // Settings → Integrations' one-click agent setup reads and writes agent
    // configs (~/.claude.json, ~/.codex, ~/.cursor) here, never in the real home.
    AFTERFRAME_AGENT_HOME: path.join(userDataDir, "agent-home"),
    // ...and never runs the real `claude` command (e2e/122 brings a fake one).
    AFTERFRAME_CLAUDE_CLI: "none",
    // The map keeps to its offline base, whatever the network: only the spec
    // about the online ones (e2e/240-online-map.spec.js) lets it ask for theirs.
    AFTERFRAME_ONLINE_MAP: "off",
    // No printer profiles but those a spec brings (e2e/249-soft-proof.spec.js):
    // what is installed is another list on every computer.
    AFTERFRAME_PROOF_FOLDERS: "",
    AFTERFRAME_SIDECAR_TRACE: "1",
    NODE_ENV: "test",
    ...coverageEnv(),
    ...extraEnv,
  };
  // Production tests must not accidentally attach to an inherited Vite URL.
  delete env.VITE_DEV_SERVER_URL;
  if (testApi) env.AFTERFRAME_TEST_API = "1";
  else delete env.AFTERFRAME_TEST_API;
  if (reuseUserDataDir) {
    delete env.MEDIA_WORKSPACE_CATALOG;
    delete env.AFTERFRAME_NO_DEFAULT_CATALOG;
  }

  // Simulate packaged first-run (no default catalog) — exercises the
  // no-catalog welcome state, which dev's scratch catalog would otherwise hide.
  if (noCatalog) env.AFTERFRAME_NO_DEFAULT_CATALOG = "1";

  // false: the lightbox as a build without the GPU decoder shows photos (Intel,
  // macOS 12, Windows, and a Mac's fallback): the original is an <img>. On by
  // default, so a spec sees what the user sees; e2e/127 is the GPU path's.
  if (!lightboxGpu) env.AFTERFRAME_LARGE_IMAGE_ADDON = "none";

  // The bundled face model, independent of whether this checkout fetched it:
  // "none" (default) = a build without it, "stub" = an empty package that
  // satisfies the UI but can't run a scan, "real" = native/ as fetched.
  if (peopleModel !== "real") {
    const modelPath = path.join(userDataDir, "bundled-people-model", "FaceEmbedding.mlpackage");
    if (peopleModel === "stub") {
      fs.mkdirSync(modelPath, { recursive: true });
      fs.writeFileSync(path.join(modelPath, "Manifest.json"), "{}");
    }
    env.AFTERFRAME_BUNDLED_PEOPLE_MODEL = modelPath;
  }
  if (petModel !== "real") {
    const modelPath = path.join(userDataDir, "bundled-pet-model", "PetEmbedding.mlpackage");
    if (petModel === "stub") {
      fs.mkdirSync(modelPath, { recursive: true });
      fs.writeFileSync(path.join(modelPath, "Manifest.json"), "{}");
    }
    env.AFTERFRAME_BUNDLED_PET_MODEL = modelPath;
  }

  // Copy the seeded catalog into a tmp dir so save/import tests can't
  // contaminate the version-controlled fixture between runs.
  let workCatalog = null;
  if (withCatalog && !noCatalog) {
    const seeded = { default: SEEDED_CATALOG, people: SEEDED_PEOPLE_CATALOG, empty: null }[catalogFixture];
    if (seeded === undefined) {
      throw new Error(`launchApp: catalogFixture is "default", "people" or "empty", not ${JSON.stringify(catalogFixture)}`);
    }
    workCatalog = path.join(userDataDir, seeded ? path.basename(seeded) : "empty.afcatalog");
    // keepCatalog: a relaunch that must see what the previous run wrote to the
    // catalog (with reuseUserDataDir). Without it every launch starts from the
    // seeded fixture again.
    if (!(keepCatalog && fs.existsSync(workCatalog))) {
      if (seeded) {
        fs.cpSync(seeded, workCatalog, { recursive: true });
        relocateFixturePaths(workCatalog);
      } else {
        // What New Catalog makes: an empty folder the sidecar fills on first use.
        fs.mkdirSync(workCatalog, { recursive: true });
      }
      prepareCatalog?.(workCatalog);
    }
    env.MEDIA_WORKSPACE_CATALOG = workCatalog;
  }

  const app = await electron.launch({
    // Exercise the actual .app / ASAR when requested, including packaged
    // Worker URLs and sidecar resources rather than only dist on disk.
    ...(process.env.AFTERFRAME_E2E_EXECUTABLE
      ? { executablePath: path.resolve(process.env.AFTERFRAME_E2E_EXECUTABLE), args: [...LAUNCH_ARGS] }
      : { args: [...LAUNCH_ARGS, ...(mainPreload ? ["-r", mainPreload] : []), REPO_DESKTOP_DIR] }),
    cwd: REPO_DESKTOP_DIR,
    env,
  });
  // An edit that is in no file holds the app open until the user has answered (electron/closing.js).
  // A spec that is over has nobody to. e2e/265 quits as a user does.
  const close = app.close.bind(app);
  app.close = async () => {
    const letGo = () => globalThis.window.mediaWorkspace?.holdClosing?.(false);
    await Promise.all(app.windows().map((page) => Promise.race([page.evaluate(letGo).catch(() => {}), new Promise((resolve) => { setTimeout(resolve, 5_000); })])));
    await close();
  };
  const window = await app.firstWindow();
  captureAppLogs(app, window, testName);
  await waitForAppMounted(window, { testApi });
  if (E2E_GPU === "software") {
    const { gpu_compositing: compositing } = await app.evaluate(({ app: electronApp }) => electronApp.getGPUFeatureStatus());
    if (compositing !== "disabled_software") throw new Error(`AFTERFRAME_E2E_GPU=software: the launch composites "${compositing}", not "disabled_software"`);
  }
  if (layersPanel !== null) {
    // Read as the editor opens, so it holds from the first photo on.
    await window.evaluate(([key, value]) => localStorage.setItem(key, JSON.stringify(value)), [LAYERS_PANEL_PREF, layersPanel]);
  }
  if (E2E_WINDOW) await sizeWindow(app, window, E2E_WINDOW);
  return { app, window, userDataDir, catalogDir: workCatalog, mcpPort };
}

// The app's window at `size` ([width, height]) and no smaller than `minimum`, once
// the page has been laid out at it.
async function sizeWindow(app, window, size, minimum = size) {
  const win = await app.browserWindow(window);
  const page = await win.evaluate((w, [to, least]) => {
    w.setMinimumSize(...least);
    w.setSize(...to);
    const [width, height] = w.getContentSize();
    const zoom = w.webContents.getZoomFactor();
    return [width / zoom, height / zoom];
  }, [size, minimum]);
  await window.waitForFunction(
    ([width, height]) => Math.abs(window.innerWidth - width) <= 1 && Math.abs(window.innerHeight - height) <= 1,
    page,
  );
}

// `check` in the window CI's runners give the app, and the window put back after it.
function atCiWindow(ctx, check) {
  return atWindowSize(ctx, CI_WINDOW, check);
}

// The stage as wide as it gets, for a test that zooms far into it or counts its px: the open
// layers panel leaves it 350 css px in CI's window. After the test, layersPanelAsLaunched.
const wideStage = (window) => leaveLayersPanel(window, "collapsed");
const layersPanelAsLaunched = (window) => leaveLayersPanel(window, DEFAULT_LAYERS_PANEL);
// As the user left it: at once in an open editor (whose method it is), and for the next photo.
async function leaveLayersPanel(window, state) {
  await window.evaluate(([key, value]) => {
    localStorage.setItem(key, JSON.stringify(value));
    window.__afterframeTest.setLayersPanel?.(value === "open");
  }, [LAYERS_PANEL_PREF, state]);
}

async function atWindowSize({ app, window }, size, check) {
  const win = await app.browserWindow(window);
  const was = await win.evaluate((w) => ({ size: w.getSize(), minimum: w.getMinimumSize() }));
  try {
    await sizeWindow(app, window, size);
    return await check();
  } finally {
    await sizeWindow(app, window, was.size, was.minimum);
  }
}

// firstWindow() resolves once the BrowserWindow exists, before its page has
// run a line of script. The renderer usually starts within half a second, but
// on CI's macOS runners it now and then takes 9–13 s while the sidecar and
// main are long ready. A spec's first 5 s expect or 10 s wait then spent all
// its time on the launch: e2e/20, 30 and 59 failed that way (2026-10-14). So a
// launch returns only once App has mounted (its first effect installs the
// test backdoor; without one, the page has its content), with the time a slow
// start needs.
const APP_MOUNT_TIMEOUT = 45_000;
async function waitForAppMounted(window, { testApi }) {
  try {
    await window.waitForFunction(
      (backdoor) => (backdoor ? typeof window.__afterframeTest?.openEditor === "function" : document.getElementById("root")?.childElementCount > 0),
      testApi, { timeout: APP_MOUNT_TIMEOUT },
    );
  } catch (err) {
    throw new Error(`The app's window did not mount within ${APP_MOUNT_TIMEOUT / 1000} s (see e2e/.artifacts/app-logs): ${err.message}`);
  }
}

// The seeded catalogs were built on one machine and store absolute source
// paths (assets, roots, registry…). On any other checkout — CI lives under
// /Users/runner/work — every asset reads "Missing" and nothing that needs
// the original (HD previews, save, lightbox zoom, RAW dims) can run; the
// previews shipped with the fixture hid this. Rewrite the fixtures-dir
// prefix to this checkout before the app opens the copy.
const PATH_COLUMNS = [
  ["catalog_roots", "path"],
  ["assets", "canonical_path"],
  ["asset_files", "path"],
  ["raw_metadata_cache", "path"],
  ["image_lookup_registry", "image_path"],
  ["deleted_files", "path"],
];
function relocateFixturePaths(catalogDir) {
  const db = path.join(catalogDir, "catalog.sqlite3");
  if (!fs.existsSync(db)) return;
  const seededRoot = sqlite(db, "SELECT path FROM catalog_roots ORDER BY path LIMIT 1");
  // The fixtures were seeded on macOS, so their paths use "/" on every
  // platform; one re-seeded on Windows would use "\".
  const seededSep = seededRoot.includes(`${path.posix.sep}e2e${path.posix.sep}fixtures${path.posix.sep}`) ? path.posix.sep : path.win32.sep;
  const marker = `${seededSep}e2e${seededSep}fixtures${seededSep}`;
  const at = seededRoot.indexOf(marker);
  if (at < 0) return;
  const oldPrefix = seededRoot.slice(0, at + marker.length);
  const newPrefix = path.resolve(__dirname, "..", "fixtures") + path.sep;
  const quote = (value) => `'${value.replace(/'/g, "''")}'`;
  // The rest of each path takes this platform's separator too, or the app
  // can't find the file (every asset reads "Missing" on Windows).
  const rest = (column) => {
    const tail = `substr(${column}, ${oldPrefix.length + 1})`;
    return seededSep === path.sep ? tail : `replace(${tail}, ${quote(seededSep)}, ${quote(path.sep)})`;
  };
  if (oldPrefix !== newPrefix) {
    const sql = PATH_COLUMNS.map(([table, column]) =>
      `UPDATE ${table} SET ${column} = ${quote(newPrefix)} || ${rest(column)} WHERE ${column} LIKE ${quote(`${oldPrefix}%`)};`,
    ).join(" ");
    sqlite(db, sql);
  }
  restoreSeededMtimes(db);
}

// A fresh checkout gives every fixture file a new mtime. Browse compares
// size + mtime against the catalog row and reports the source as changed,
// which the app answers by re-reading metadata from disk — wiping whatever a
// spec seeded into the row (32-gps-location-menu's GPS, on CI). Put the
// mtimes back to what the catalog recorded, to the microsecond. Node's utimes
// takes float seconds, too coarse at today's epoch for Windows' 100 ns file
// times: a third of the fixtures came back 1 µs off there and read as
// changed. Python sets them in nanoseconds.
// A file that has its time already is left alone: setting it again moves its
// ctime, and the fixtures are shared by every app that runs at the time. An
// export compares the ctime (electron/photoExport.js, photoVersion) and took a
// launch beside it for a changed original (177, "no partial copy").
const SET_MTIMES_PY = [
  "import os, sys",
  "from datetime import datetime",
  "for line in sys.stdin.buffer.read().decode('utf-8').splitlines():",
  "    path, _, iso = line.partition('\\t')",
  "    if not iso or not os.path.exists(path):",
  "        continue",
  "    stamp = datetime.fromisoformat(iso)",
  "    ns = (int(stamp.replace(microsecond=0).timestamp()) * 1_000_000 + stamp.microsecond) * 1000",
  "    try:",
  "        if os.stat(path).st_mtime_ns != ns:",
  "            os.utime(path, ns=(ns, ns))",
  "    except OSError:",
  "        pass  # read-only checkout: browse will just flag it",
].join("\n");
function restoreSeededMtimes(db) {
  const rows = sqlite(db, "SELECT canonical_path, modified_time FROM assets", { separator: "\t" });
  // Every row goes in on stdin, 70 to 260 KB once a spec has cloned hundreds
  // of photos, and from a file: fed through execFileSync's socket, this child
  // now and then never saw the end of its input on macOS and waited for good:
  // a frozen CI shard from 2026-12-05, an ETIMEDOUT at RUN_TIMEOUT_MS since
  // #622 (input-file.cjs says why).
  execFileSyncWithInputFile(devPython(process.platform), ["-c", SET_MTIMES_PY], { input: rows, timeout: RUN_TIMEOUT_MS });
}

// Main-process stdout/stderr and renderer console lines go to
// e2e/.artifacts/app-logs/ so a CI failure ships the sidecar/browse timeline
// alongside Playwright's own screenshot and trace (which never see either).
const APP_LOG_DIR = path.resolve(__dirname, "..", ".artifacts", "app-logs");
function captureAppLogs(app, window, testName) {
  let stream = null;
  const startedAt = Date.now();
  const write = (source, text) => {
    if (!stream) {
      fs.mkdirSync(APP_LOG_DIR, { recursive: true });
      stream = fs.createWriteStream(path.join(APP_LOG_DIR, `${testName}-${process.pid}-${startedAt}.log`), { flags: "a" });
    }
    const stamp = String(Date.now() - startedAt).padStart(7);
    for (const line of String(text).split("\n")) {
      if (line.trim()) stream.write(`${stamp} [${source}] ${line}\n`);
    }
  };
  app.process().stdout?.on("data", (chunk) => write("main", chunk));
  app.process().stderr?.on("data", (chunk) => write("main:err", chunk));
  window.on("console", (message) => write(`renderer:${message.type()}`, message.text()));
  window.on("pageerror", (error) => write("renderer:pageerror", error.stack || error.message));
  app.once("close", () => stream?.end());
}

/**
 * JSON-RPC call against the app's embedded MCP server.
 * @param {number} port - from launchApp().mcpPort
 * @param {string} method - e.g. "initialize", "tools/list", "tools/call"
 * @param {object} [params]
 */
async function mcpCall(port, method, params) {
  const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, ...(params ? { params } : {}) }),
  });
  if (!response.ok) throw new Error(`mcp ${method} → HTTP ${response.status}`);
  const body = await response.json();
  if (body.error) throw new Error(`mcp ${method} → ${body.error.message}`);
  return body.result;
}

/**
 * tools/call the way most MCP specs use it: the tool's JSON text payload, or
 * a throw naming the tool when it reports isError.
 * @param {number} port - from launchApp().mcpPort
 * @param {string} name - the tool, e.g. "search_assets"
 * @param {object} [args]
 */
async function callTool(port, name, args) {
  const result = await mcpCall(port, "tools/call", { name, arguments: args || {} });
  if (result.isError) throw new Error(`${name} failed: ${result.content?.[0]?.text}`);
  return JSON.parse(result.content[0].text);
}

/**
 * tools/call for the parity specs, where a tool reporting isError is a
 * failed assertion naming the tool's content, not a thrown error: the
 * tool's JSON text payload.
 * @param {number} port - from launchApp().mcpPort
 * @param {string} name - the tool, e.g. "search_assets"
 * @param {object} [args]
 */
async function callToolOk(port, name, args) {
  const result = await mcpCall(port, "tools/call", { name, arguments: args || {} });
  expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
  return JSON.parse(result.content.find((c) => c.type === "text").text);
}

/**
 * import_directory to the end of its job. The tool waits 25 s and then hands
 * back the job still running (its description says to poll get_job_status);
 * a spec that read that answer as the end failed when a CI runner took longer
 * over a few files than it usually does (108, 2026-12-01). Resolves to the
 * tool's answer with the job's final done / status / error / result.
 * @param {number} port - from launchApp().mcpPort
 * @param {object} args - import_directory's, e.g. { image_dirs: [dir] }
 * @param {{ timeoutMs?: number }} [options]
 */
async function importAndWait(port, args, { timeoutMs = 90_000 } = {}) {
  let answer = await callTool(port, "import_directory", args);
  const deadline = Date.now() + timeoutMs;
  while (!answer.done && answer.job_id && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const job = await callTool(port, "get_job_status", { job_id: answer.job_id });
    answer = { ...answer, done: !job.running, status: job.status, error: job.error, result: job.result };
  }
  return answer;
}

/**
 * The MCP server listens a moment after the window exists: retry initialize
 * until it answers. Returns the initialize result (serverInfo, instructions…).
 * @param {number} port - from launchApp().mcpPort
 * @param {number} [timeoutMs=15000]
 */
async function waitForMcp(port, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      return await mcpCall(port, "initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "e2e", version: "0" },
      });
    } catch (error) {
      lastError = error;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  throw lastError || new Error("MCP server never came up");
}

async function closeApp(app, userDataDir) {
  await collectCoverage(app);
  try {
    await app.close();
  } catch (_) { /* already closed */ }
  if (userDataDir && userDataDir.startsWith(os.tmpdir())) {
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) {}
  }
}

// The editor's test backdoor arrives in two steps: App.jsx installs
// window.__afterframeTest.openEditor before any editor exists, and
// EditorOverlay's passive effect merges setTool/addTextLayer/undo/… in AFTER
// its first paint. "Save button visible" is the paint, not the effect — on a
// slow runner a spec that calls setTool right after it hits
// `__afterframeTest.setTool is not a function` (CI, 2026-09-16). Waits for the
// merged backdoor; pass { preview: true } to also wait until the editor is
// ready to edit (getEditReady): preview decoded (commitTurn is a no-op
// while the image is still decoding) AND the initial snapshot recorded (an
// edit made before it lands cannot be undone — history index 0). Transform /
// layer specs need it, and so does one that detects subjects (it looks at the
// decoded photo); 18-editor-transform polls getPreviewReady itself because it
// holds measurements back.
async function waitForEditor(window, { preview = false, timeout = 15_000, previewTimeout = 10_000 } = {}) {
  await window.waitForFunction(
    () => typeof window.__afterframeTest?.setTool === "function", null, { timeout },
  );
  if (!preview) return;
  await window.waitForFunction(
    () => window.__afterframeTest.getEditReady?.() === true, null, { timeout: previewTimeout },
  );
}

// Opens the editor on `item` (a browse row, or a file path) through the test
// backdoor, waits until it can be edited (preview decoded, first snapshot
// taken) and takes its right card to `key` (openTool); without one it is in Crop, as a photo
// opens. closeEditor is the way back: the editor is gone once its Save button is.
async function openEditorOn(window, item, key) {
  await window.evaluate((it) => window.__afterframeTest.openEditor(it), item);
  await expect(window.getByRole("button", { name: /^Save As…$/ })).toBeVisible({ timeout: 15_000 });
  await waitForEditor(window, { preview: true });
  if (key) await openTool(window, key);
}
// The editor's right card taken to `key`, whatever it shows now, once the edit has begun and
// the panel is there (src/components/editor/editorTestApi.js): { mode, page, panel }.
//   crop, split              its two modes, with what is selected as it is
//   lut, cutout, repaint     the photo's pages, the photo selected (lut: or an added picture)
//   stickers                 the insert bar's page, with what is selected as it is
//   inspect                  the panel of what is selected, as it is
//   photo, artboard, frame   the panel of each, it selected; the frame's with no template on too
//   none                     nothing selected: no panel
// One this build lacks, or any other key, throws.
async function openTool(window, key) {
  return window.evaluate((k) => window.__afterframeTest.openTool(k), key);
}
// The same as a user goes there: by its button on the rail beside the card (PhotoRail.jsx), which
// is not pressed where its panel is open already: that would close it. Crop and LUT are of the
// added picture that is selected, else of the photo; the other pages select the photo. No button
// leads to the other panels (inspect, photo, artboard, stickers): openTool again. Gives
// getState() once the panel is there and the edit rendered; with `rendered: false`, which is
// for a look at what is still on its way, once the panel is there.
const ON_RAIL = new Set(["crop", "frame", "lut", "cutout", "repaint", "split"]);
async function pickTool(window, key, { rendered = true } = {}) {
  // The editor can be there a moment before the backdoor's methods are.
  await waitForEditor(window);
  if (!ON_RAIL.has(key)) {
    await openTool(window, key);
  } else {
    const button = window.getByTestId(`tool-${key}`);
    // Greyed until the edit has begun, when a press does nothing.
    await expect(button).not.toHaveAttribute("aria-disabled", "true");
    if ((await button.getAttribute("aria-pressed")) !== "true") await button.click();
    await expect.poll(() => panelOf(window)).toBe(key);
  }
  return window.evaluate(async (wait) => {
    if (wait) await window.__afterframeTest.waitForRender();
    return window.__afterframeTest.getState();
  }, rendered);
}
// A button of the insert bar, at the bottom of the stage: "text", "sticker", "image", "shape".
// "shape" asks which in a menu: `kind` is picked there, a wash over the photo unless given.
async function insert(window, key, kind = "wash") {
  await window.getByTestId(`insert-${key}`).click();
  if (key === "shape") await window.getByTestId(`shape-${kind}`).click();
}
// A text put on the photo by the insert bar, which is typed in at once: over with Escape,
// which keeps its words, `words` or the ones it came with. It is selected. The text is one
// step, `words` a second.
async function insertText(window, words = null) {
  await insert(window, "text");
  const editor = window.locator("[data-text-editor]");
  await expect(editor).toBeFocused();
  if (words !== null) await window.keyboard.type(words);
  await window.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
}
// What the editor's right card shows: the panel's data-editor-panel.
async function panelOf(window) {
  return (await window.evaluate(() => window.__afterframeTest.getState())).panel;
}
async function closeEditor(window) {
  await window.evaluate(() => window.__afterframeTest.closeEditor());
  await expect(window.getByRole("button", { name: /^Save As…$/ })).toHaveCount(0);
}
// The way back by the keys, from an editor that was just opened: the first Escape is out of the
// Crop a photo opens in, the next closes the editor (docs/edit-document.md, 8.11).
async function escapeEditor(window) {
  await waitForEditor(window, { preview: true });
  await window.keyboard.press("Escape");
  await expect.poll(async () => (await window.evaluate(() => window.__afterframeTest.getState())).mode).toBe("properties");
  await expect(window.locator('[data-layer="editor"]')).toBeVisible();
  await window.keyboard.press("Escape");
  await expect(window.locator('[data-layer="editor"]')).toHaveCount(0);
}

// Save As, Split and AI Repaint say they are done in a card at the bottom right. It stays
// 20 s over the lower controls of the editor's panel, and a click on one of those waits
// until it is gone. A card may expire as it is clicked: the loop counts again.
async function dismissToasts(window) {
  const toasts = window.getByTestId("toast-card");
  for (let n = await toasts.count(); n > 0; n = await toasts.count()) {
    await toasts.first().getByRole("button", { name: "Dismiss" }).click({ timeout: 2_000 }).catch(() => {});
  }
}

// Every step of the edit that is open is a sound document (validateDoc). What was
// wrong with one is forgotten as the photo is closed, so a spec asks after each test,
// and before it closes the editor in one. Nothing is asked of a closed editor.
async function expectSoundDocument(window) {
  expect(await window.evaluate(() => window.__afterframeTest?.getDocumentProblems?.() ?? [])).toEqual([]);
}

// The filter bar shows eight facets out of the box (src/components/filters/
// barLayout.js); a spec using another one ticks it under Add filter first,
// as a user would. Opens the bar if it is hidden.
async function showFacet(window, id) {
  const bar = window.locator("[data-filter-bar]");
  if (!(await bar.isVisible())) await window.getByRole("button", { name: "Filters" }).click();
  await bar.getByRole("button", { name: "Add filter", exact: true }).click();
  const slot = window.locator(`[data-facet-slot="${id}"]`);
  if ((await slot.getAttribute("aria-checked")) !== "true") await slot.click();
  await window.keyboard.press("Escape");
  await expect(bar.locator(`[data-facet-chip="${id}"]`)).toBeVisible();
}

// Below the slider breakpoint the toolbar offers Fit a year instead.
async function showContactSheet(window, size = 64) {
  const slider = window.getByLabel("Thumbnail size");
  if (await slider.isVisible()) {
    await slider.fill(String(size));
    await slider.blur();
  } else {
    await window.getByTestId("zoom-fit").click();
  }
  await expect(window.getByTestId("contact-sheet")).toBeVisible();
}

module.exports = {
  showFacet, showContactSheet, atWindowSize,
  launchApp, atCiWindow, sizeWindow, wideStage, layersPanelAsLaunched, closeApp, collectCoverage, waitForEditor, openEditorOn, openTool, pickTool, insert, insertText, panelOf, closeEditor, escapeEditor, dismissToasts, expectSoundDocument, mcpCall, callTool, callToolOk, importAndWait, waitForMcp, lacks, onMacOS14,
  byImagePath, galleryCards, importThroughToolbar, restoreSeededMtimes,
};
