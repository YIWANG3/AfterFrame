// First-run / no-catalog state. Packaged installs open no catalog by default;
// the app must guide the user to create/open one instead of silently failing.
// Simulated via AFTERFRAME_NO_DEFAULT_CATALOG (see helpers/app.js noCatalog).

const path = require("node:path");
const fs = require("node:fs");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, collectCoverage, galleryCards } = require("./helpers/app");
const sampleManifest = require("../sample-photos/manifest.json");
const sampleNames = Object.keys(sampleManifest).sort();

async function expectSampleOriginals(window, userDataDir) {
  await expect.poll(() => window.evaluate(() => window.mediaWorkspace.getImportStatus()), {
    timeout: 30_000,
  }).toMatchObject({ status: "succeeded" });
  const rows = await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 100 }));
  expect(rows.map((row) => ({ id: row.asset_id, path: row.image_path, set: row.resource_set_id }))).toHaveLength(sampleNames.length);
  expect(new Set(rows.map((row) => row.asset_id)).size).toBe(sampleNames.length);
  expect(rows.map((row) => path.basename(row.image_path)).sort()).toEqual(sampleNames);
  for (const row of rows) {
    expect(row.image_path).toBe(fs.realpathSync(path.join(userDataDir, "afterframe", "sample.afcatalog", "photos", path.basename(row.image_path))));
    expect(row.image_metadata).toMatchObject(sampleManifest[path.basename(row.image_path)]);
  }
  // Right after the import the analysis that follows it keeps the sidecar
  // busy: on a slow Mac one summary took 6.5 s to answer.
  await expect.poll(() => window.evaluate(() => window.mediaWorkspace.getSummary()), {
    timeout: 30_000,
  }).toMatchObject({ image_assets: sampleNames.length });
}

test.describe("First run (no catalog)", () => {
  let app, window, userDataDir;
  const mainLogs = [];

  test.beforeEach(async ({}, testInfo) => {
    mainLogs.length = 0;
    ({ app, window, userDataDir } = await launchApp({ testName: "welcome", noCatalog: true }));
    app.process().stdout.on("data", (data) => mainLogs.push(String(data)));
    app.process().stderr.on("data", (data) => mainLogs.push(String(data)));
    // Reset and migration are standalone scenarios, not continuations of the
    // previous test. A worker restart after failure must not cause a false
    // "No catalog is open" failure in the next test.
    if (testInfo.title.startsWith("sample library: reset") || testInfo.title.startsWith("legacy sample previews")) {
      // These two import the sample library before they start and again in
      // the test: past a minute on the Intel build under Rosetta.
      test.slow();
      await window.getByRole("button", { name: "Browse Sample Library" }).click();
      await expectSampleOriginals(window, userDataDir);
    }
  });
  test.afterEach(async ({}, testInfo) => {
    if (testInfo.status !== testInfo.expectedStatus) {
      await testInfo.attach("electron-main.log", { body: mainLogs.join(""), contentType: "text/plain" });
    }
    await closeApp(app, userDataDir);
  });

  test("shows the welcome guide with create/open/sample actions", async () => {
    await expect(window.getByRole("heading", { name: "Start with one photo." })).toBeVisible({ timeout: 10_000 });
    await expect(window.getByRole("button", { name: "New Catalog" })).toBeVisible();
    await expect(window.getByRole("button", { name: /Open Existing/ })).toBeVisible();
    await expect(window.getByRole("button", { name: "Browse Sample Library" })).toBeVisible();
  });

  test("settings shortcut remains available before opening a catalog", async () => {
    await window.keyboard.press("ControlOrMeta+,");
    await expect(window.getByRole("button", { name: "General", exact: true })).toBeVisible();
    await window.keyboard.press("Escape");
  });

  test("no gallery cards render without a catalog", async () => {
    await expect(galleryCards(window)).toHaveCount(0);
  });

  test("sample library: one click creates it, opens it, and shows the banner", async () => {
    // The waits below add up to three and a half minutes on a slow Mac, the
    // launch not included; the first photo alone may take two.
    test.setTimeout(270_000);
    await window.getByRole("button", { name: "Browse Sample Library" }).click();
    // The bundled photos import in the background and land in the gallery.
    await expect(galleryCards(window).first()).toBeVisible({ timeout: 120_000 });
    // The tour begins with them. After it, the persistent sample banner with
    // its two exits.
    await window.getByRole("button", { name: "Skip tour" }).click();
    await expect(window.getByText(/browsing the sample library/i)).toBeVisible();
    await expect(window.getByRole("button", { name: "Create My Library" })).toBeVisible();
    await expect(window.getByRole("button", { name: "Reset Sample Library" })).toBeVisible();
    await expectSampleOriginals(window, userDataDir);
  });

  test("sample library: reset wipes and rebuilds it in place", async () => {
    // Start another import and reset without waiting for it to finish. This
    // used to race ongoing writes and fail ENOTEMPTY.
    // A sentinel proves the old directory was wiped without relying on
    // filesystem birthtime precision or accepting stale pre-reset gallery cards.
    const dbPath = path.join(userDataDir, "afterframe", "sample.afcatalog", "catalog.sqlite3");
    const sentinel = path.join(path.dirname(dbPath), "reset-sentinel");
    fs.mkdirSync(sentinel);
    await window.evaluate((photosDir) => window.mediaWorkspace.startImport({
      mode: "processed_only", imageDirs: [photosDir],
    }), path.join(path.dirname(dbPath), "photos"));
    const previousJob = await window.evaluate(() => window.mediaWorkspace.getImportStatus());
    const logStart = mainLogs.length;

    await window.getByRole("button", { name: "Skip tour" }).click({ timeout: 120_000 });
    await window.getByRole("button", { name: "Reset Sample Library" }).click();
    await window.getByRole("button", { name: "Reset", exact: true }).click();

    await expect
      .poll(() => !fs.existsSync(sentinel) && fs.existsSync(dbPath), { timeout: 30_000 })
      .toBe(true);
    await expect(window.getByRole("button", { name: "Reset Sample Library" })).toBeEnabled({ timeout: 30_000 });
    await expect.poll(() => window.evaluate(() => window.mediaWorkspace.getImportStatus()), {
      timeout: 30_000,
    }).toMatchObject({ status: "succeeded" });
    const rebuiltJob = await window.evaluate(() => window.mediaWorkspace.getImportStatus());
    expect(rebuiltJob.jobId).not.toBe(previousJob.jobId);
    // Still inside the sample catalog; the demo photos re-import.
    await expect(window.getByText(/browsing the sample library/i)).toBeVisible({ timeout: 30_000 });
    await expect(galleryCards(window).first()).toBeVisible({ timeout: 120_000 });
    expect(mainLogs.slice(logStart).join("")).not.toContain("Error occurred in handler for 'workspace:reset-sample-catalog'");
    await expectSampleOriginals(window, userDataDir);
  });

  test("legacy sample previews are removed on app restart without losing original ratings", async () => {
    const catalogPath = path.join(userDataDir, "afterframe", "sample.afcatalog");
    const photosDir = path.join(catalogPath, "photos");
    // Recreate the old shipping layout, including a web-demo thumbnail for every original.
    fs.cpSync(path.join(__dirname, "..", "sample-photos", "previews"), path.join(photosDir, "previews"), { recursive: true });
    await window.evaluate((dir) => window.mediaWorkspace.startImport({ mode: "processed_only", imageDirs: [dir] }), photosDir);
    // The status can still be the previous import's "succeeded" for a moment
    // after this one is started: wait for its photos, not for a status.
    await expect.poll(async () => (await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 100 }))).length, { timeout: 30_000 })
      .toBe(sampleNames.length * 2);
    await expect.poll(() => window.evaluate(() => window.mediaWorkspace.getImportStatus()), { timeout: 30_000 })
      .toMatchObject({ status: "succeeded" });
    const before = await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 100 }));
    expect(before).toHaveLength(sampleNames.length * 2);
    const original = before.find((row) => row.image_path === fs.realpathSync(path.join(photosDir, "sample-01.jpg")));
    await window.evaluate((id) => window.mediaWorkspace.setAssetRating([id], 5), original.asset_id);

    await collectCoverage(app); // restart path bypasses closeApp
    await app.close();
    ({ app, window } = await launchApp({ withCatalog: false, reuseUserDataDir: userDataDir }));
    app.process().stdout.on("data", (data) => mainLogs.push(String(data)));
    app.process().stderr.on("data", (data) => mainLogs.push(String(data)));
    await expectSampleOriginals(window, userDataDir);
    const after = await window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 100 }));
    expect(after.find((row) => row.asset_id === original.asset_id)?.app_rating).toBe(5);
    expect(fs.readdirSync(path.join(catalogPath, "legacy-sample-previews")).sort()).toEqual(sampleNames);
    expect(fs.readdirSync(path.join(photosDir, "previews"))).toHaveLength(0);
    // Reopening again is idempotent: no reset or duplicate re-import.
    await window.evaluate((dir) => window.mediaWorkspace.switchCatalog(dir), catalogPath);
    await expectSampleOriginals(window, userDataDir);
  });
});

// The sample's import takes a second or two, and the window reads the new
// catalog for longer than that on a slow Mac (Intel under Rosetta: 4.4 s).
// Its first job poll then found the import over, nobody had told it that
// there was one, and the grid stayed as it was read: "All Assets 0" until a
// refresh (0.5.31). Here the grid's answer, read while the import runs, is
// kept back until the import has ended, whatever the machine's speed.
test("sample library: the photos show when their import ends before the window has read the catalog", async ({}, testInfo) => {
  test.setTimeout(180_000);
  const hold = testInfo.outputPath("hold-import");
  const { app, window, userDataDir } = await launchApp({
    testName: "welcome-slow", noCatalog: true,
    env: { AFTERFRAME_E2E_IMPORT_HOLD_FILE: hold },
  });
  const heldReads = () => app.evaluate(() => globalThis.heldReads);
  const expectEveryPhoto = async (index) => {
    // What the window was told first: a catalog without all of its photos.
    await expect.poll(async () => (await heldReads()).length, { timeout: 60_000 }).toBeGreaterThan(index);
    expect((await heldReads())[index]).toBeLessThan(sampleNames.length);
    await expect(window.getByTestId("gallery-scroll")).toHaveAttribute("data-count", String(sampleNames.length), { timeout: 30_000 });
    await expect(galleryCards(window).first()).toBeVisible();
  };
  try {
    await app.evaluate(({ ipcMain }, holdFile) => {
      const io = process.getBuiltinModule("node:fs");
      const channel = "workspace:browse";
      const browse = ipcMain._invokeHandlers.get(channel);
      const importStatus = ipcMain._invokeHandlers.get("workspace:import-status");
      const untilImported = async (event) => {
        while ((await importStatus(event)).status !== "succeeded") await new Promise((done) => setTimeout(done, 100));
      };
      globalThis.heldReads = []; // first answer for Open, then first answer for Reset
      let current;
      for (const action of ["workspace:open-sample-catalog", "workspace:reset-sample-catalog"]) {
        const open = ipcMain._invokeHandlers.get(action);
        ipcMain.removeHandler(action);
        ipcMain.handle(action, async (...args) => {
          io.writeFileSync(holdFile, "");
          const result = await open(...args);
          // A refresh of the old catalog can arrive during Reset. Only
          // reads requested after the switch belong to the new import.
          current = {};
          return result;
        });
      }
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, async (event, options) => {
        const run = current;
        const rows = await browse(event, options);
        if (!run) return rows;
        // Release the import on the first snapshot. All replies wait on the
        // same poll so a later refresh cannot overtake that first answer.
        if (!run.imported) {
          io.unlinkSync(holdFile);
          run.imported = untilImported(event).then(() => globalThis.heldReads.push(rows.length));
        }
        await run.imported;
        return rows;
      });
    }, hold);
    await window.getByRole("button", { name: "Browse Sample Library" }).click();
    await expectEveryPhoto(0);
    await expectSampleOriginals(window, userDataDir);

    // Reset imports them again, into the same catalog.
    await window.getByRole("button", { name: "Skip tour" }).click();
    await window.getByRole("button", { name: "Reset Sample Library" }).click();
    await window.getByRole("button", { name: "Reset", exact: true }).click();
    await expectEveryPhoto(1);
    await expectSampleOriginals(window, userDataDir);
  } finally {
    fs.rmSync(hold, { force: true });
    await closeApp(app, userDataDir);
  }
});
