// Watched directories — a file dropped into a watched folder auto-imports.
// Exercises the full path: fs.watch (electron/watcher.js) → workspace:watched-import →
// renderer addImagesFromPaths → import job → gallery.

const { test, expect } = require("@playwright/test");
const { execFileSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const sharp = require("sharp");
const { launchApp, closeApp, galleryCards, byImagePath, importThroughToolbar } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");
const { sqlite } = require("./helpers/sqlite");

const SRC_IMAGE = path.resolve(__dirname, "fixtures", "test-image.jpg");

// File › Open Catalog…, the picker answering with `target`: the window follows, as it does
// for a user. mediaWorkspace.switchCatalog alone moves only the main process. The window,
// still reading the catalog after the import that adding a folder starts, then now and then
// took the other catalog for the open one, was never told of the switch back, and every file
// the watcher reported later was turned away as another catalog's.
async function openCatalog(app, window, target) {
  await chooseCatalog(app, target);
  await expectOpen(window, target);
}
// The library at the top of the sidebar, by the path it has there.
const expectOpen = (window, target) => expect(window.getByTestId("library-switcher")).toHaveAttribute("title", target, { timeout: 15_000 });
const chooseCatalog = (app, target) => app.evaluate(({ dialog, Menu }, picked) => {
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
  const file = Menu.getApplicationMenu().items.find((item) => item.label === "File");
  file.submenu.items.find((item) => item.label === "Open Catalog…").click();
}, target);

const cardOf = (window, file) => galleryCards(window).and(window.locator(byImagePath(fs.realpathSync(file))));

test.describe("Watched directories", () => {
  // Runs nightly for the record, but the assertions cannot hold on the CI VM
  // (see .github/workflows/quality.yml). Skipped there so a red nightly means
  // something new; locally it runs in full.
  test.skip(!!process.env.CI, "fs-watch delivery on the GitHub macOS runner is too slow and uneven to assert on");

  let app, window, userDataDir, catalogDir, watchDir;

  test.beforeAll(async () => {
    watchDir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-watch-"));
    ({ app, window, userDataDir, catalogDir } = await launchApp({ testName: "watched" }));
    await galleryCards(window).first().waitFor({ timeout: 15_000 });
  });
  test.afterAll(async () => {
    await closeApp(app, userDataDir);
    try { fs.rmSync(watchDir, { recursive: true, force: true }); } catch {}
  });

  test("add/remove watched dir round-trips through settings", async () => {
    const after = await window.evaluate((d) => window.mediaWorkspace.addWatchedDir(d), watchDir);
    expect(after).toContain(watchDir);
    const list = await window.evaluate(() => window.mediaWorkspace.getWatchedDirs());
    expect(list).toContain(watchDir);
    const catalogSettings = JSON.parse(fs.readFileSync(path.join(catalogDir, "settings.json"), "utf8"));
    expect(catalogSettings.integrations.watchedDirs).toContain(watchDir);
  });

  test("watch list and queued events stay with their catalog", async () => {
    const otherCatalog = path.join(userDataDir, "portraits.afcatalog");
    fs.mkdirSync(otherCatalog, { recursive: true });
    await window.evaluate(() => {
      window.__watchedImportCount = 0;
      window.__stopWatchedProbe = window.mediaWorkspace.onWatchedImport(() => {
        window.__watchedImportCount += 1;
      });
    });

    await openCatalog(app, window, otherCatalog);
    await expect(galleryCards(window)).toHaveCount(0);
    expect(await window.evaluate(() => window.mediaWorkspace.getWatchedDirs())).toEqual([]);

    // An event from the old catalog must not leak through after the switch.
    fs.copyFileSync(SRC_IMAGE, path.join(watchDir, "old-catalog-only.jpg"));
    await new Promise((resolve) => setTimeout(resolve, 4_000));
    expect(await window.evaluate(() => window.__watchedImportCount)).toBe(0);

    await openCatalog(app, window, catalogDir);
    await expect(galleryCards(window).first()).toBeVisible({ timeout: 15_000 });
    expect(await window.evaluate(() => window.mediaWorkspace.getWatchedDirs())).toContain(watchDir);
    await window.evaluate(() => window.__stopWatchedProbe?.());
  });

  test("a new file in the watched dir auto-imports into the gallery", async () => {
    const before = await galleryCards(window).count();
    // Drop a (catalog-new) image into the watched folder.
    const dropped = path.join(watchDir, "watched-drop.jpg");
    fs.copyFileSync(SRC_IMAGE, dropped);
    // The watcher's quiet period (3 s) + the sidecar's check + the import job.
    await expect(cardOf(window, dropped)).toBeVisible({ timeout: 25_000 });
    expect(await galleryCards(window).count()).toBeGreaterThan(before);
  });

  test("overwriting a watched image refreshes its preview without duplicating the asset", async () => {
    const watchedPath = path.join(watchDir, "watched-drop.jpg");
    const canonicalPath = fs.realpathSync(watchedPath);
    const getAsset = () => window.evaluate(async (target) => {
      const rows = await window.mediaWorkspace.browseImages({ status: "all", limit: 500 });
      return rows.find((row) => row.image_path === target) || null;
    }, canonicalPath);
    const hashFile = (filePath) => crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");

    let beforeAsset = null;
    await expect.poll(async () => {
      beforeAsset = await getAsset();
      return beforeAsset?.preview_path && fs.existsSync(beforeAsset.preview_path);
    }, { timeout: 15_000, intervals: [250] }).toBeTruthy();
    const beforePreviewHash = hashFile(beforeAsset.preview_path);

    const replacement = await sharp({
      create: {
        width: 960,
        height: 640,
        channels: 3,
        background: { r: 18, g: 126, b: 214 },
      },
    }).jpeg({ quality: 92 }).toBuffer();
    fs.writeFileSync(watchedPath, replacement); // Lightroom-style overwrite, same path

    let afterAsset = null;
    await expect.poll(async () => {
      afterAsset = await getAsset();
      if (!afterAsset?.preview_path || !fs.existsSync(afterAsset.preview_path)) return null;
      return hashFile(afterAsset.preview_path);
    }, { timeout: 30_000, intervals: [500] }).not.toBe(beforePreviewHash);

    expect(afterAsset.asset_id).toBe(beforeAsset.asset_id);
    const matchingAssets = await window.evaluate(async (target) => {
      const rows = await window.mediaWorkspace.browseImages({ status: "all", limit: 500 });
      return rows.filter((row) => row.image_path === target).map((row) => row.asset_id);
    }, canonicalPath);
    expect(matchingAssets).toEqual([beforeAsset.asset_id]);
    // The card shows the new picture: a cache-busted src, loaded at the
    // replacement's 3:2, not the original fixture's 4:3. Polled, because the
    // browse above returns just as the gallery reloads, and PreviewImage
    // unmounts its <img> for a frame each time the src changes.
    await expect.poll(() => window.evaluate((target) => {
      const card = [...document.querySelectorAll("[data-gallery-item='true']")]
        .find((element) => element.dataset.imagePath === target);
      const img = card?.querySelector("img");
      if (!img?.complete || !img.naturalWidth) return null;
      return {
        cacheBusted: img.getAttribute("src").includes("?r="),
        aspect: Math.round((img.naturalWidth / img.naturalHeight) * 100) / 100,
      };
    }, canonicalPath), { timeout: 10_000, intervals: [100] }).toEqual({ cacheBusted: true, aspect: 1.5 });
  });

  // AirDrop records whom it sent a photo to on the photo itself: an extended
  // attribute, which the folder reports like any other change.
  test("a photo sent by AirDrop doesn't start an import; a new one still does", async () => {
    test.skip(process.platform !== "darwin", "AirDrop's attribute is macOS's");
    await window.evaluate((d) => window.mediaWorkspace.addWatchedDir(d), watchDir);
    const sentPhoto = path.join(watchDir, "airdrop-sent.jpg");
    fs.copyFileSync(SRC_IMAGE, sentPhoto);
    await expect.poll(() => window.evaluate(async (target) => {
      const rows = await window.mediaWorkspace.browseImages({ status: "all", limit: 500 });
      return rows.some((row) => row.image_path === target);
    }, fs.realpathSync(sentPhoto)), { timeout: 25_000, intervals: [500] }).toBe(true);
    await window.evaluate(() => {
      window.__watchedImports = [];
      window.__stopWatchedProbe = window.mediaWorkspace.onWatchedImport((paths) => {
        window.__watchedImports.push(...paths);
      });
    });

    execFileSync("xattr", ["-w", "com.apple.metadata:kMDItemUserSharedSentTransport", "com.apple.AirDrop", sentPhoto]);
    await new Promise((resolve) => setTimeout(resolve, 6_000)); // quiet period + the check
    expect(await window.evaluate(() => window.__watchedImports)).toEqual([]);

    const newPhoto = path.join(watchDir, "after-airdrop.jpg");
    fs.copyFileSync(SRC_IMAGE, newPhoto);
    await expect
      .poll(() => window.evaluate(() => window.__watchedImports), { timeout: 15_000, intervals: [500] })
      .toEqual([newPhoto]);
    await window.evaluate(() => window.__stopWatchedProbe?.());
  });
});

// Adding a folder imports what is in it: a row in the catalog, then the import's process.
// A switch to another catalog between the two left the row with no process, and every later
// import of that catalog, a watched folder's too, stood "Queued" behind it for ten minutes.
// No file event in this one, so it runs on CI too.
test("an import being started as the catalog is switched goes on in its own catalog, and the next one isn't held up", async () => {
  test.setTimeout(120_000);
  const watchDir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-watch-"));
  const found = path.join(watchDir, "in-the-folder.jpg");
  fs.copyFileSync(SRC_IMAGE, found);
  const { app, window, userDataDir, catalogDir } = await launchApp({ testName: "watched-switch" });
  try {
    await galleryCards(window).first().waitFor({ timeout: 15_000 });
    const otherCatalog = path.join(userDataDir, "portraits.afcatalog");
    fs.mkdirSync(otherCatalog);
    // The switch is asked for first and let through as the sidecar is asked for the row,
    // before main has its answer: the moment the two used to miss each other.
    await app.evaluate(({ ipcMain }) => {
      const { Socket } = process.getBuiltinModule("node:net");
      const { write } = Socket.prototype;
      const rowAskedFor = new Promise((resolve) => {
        Socket.prototype.write = function (chunk, ...rest) {
          const sent = write.call(this, chunk, ...rest);
          if (/"create-job".*"import"/.test(String(chunk))) {
            Socket.prototype.write = write;
            resolve();
          }
          return sent;
        };
      });
      const channel = "workspace:switch-catalog";
      const switchCatalog = ipcMain._invokeHandlers.get(channel);
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, async (...args) => {
        globalThis.switchAskedFor = true;
        await rowAskedFor;
        return switchCatalog(...args);
      });
    });
    await chooseCatalog(app, otherCatalog);
    await expect.poll(() => app.evaluate(() => Boolean(globalThis.switchAskedFor)), { timeout: 15_000 }).toBe(true);
    await window.evaluate((dir) => window.mediaWorkspace.addWatchedDir(dir), watchDir);
    await expectOpen(window, otherCatalog);
    await expect(galleryCards(window)).toHaveCount(0);

    await openCatalog(app, window, catalogDir);
    await expect(cardOf(window, found)).toBeVisible({ timeout: 30_000 });
    const next = path.join(userDataDir, "next.jpg");
    fs.copyFileSync(SRC_IMAGE, next);
    await importThroughToolbar(app, window, [next]);
    await expect(cardOf(window, next)).toBeVisible({ timeout: 30_000 });
  } finally {
    await closeApp(app, userDataDir);
    fs.rmSync(watchDir, { recursive: true, force: true });
  }
});

// Only the open catalog's folders are watched: what lands in another catalog's meanwhile is
// found by the check that runs each time a catalog is opened (App.jsx), which used to run
// once per catalog and start of the app. Nothing here waits for a file event, so it runs on
// CI too. Each check is made to last a few seconds, as on a network share, so that switching
// back and forth meets one that is still running.
test.describe("photos that land in a watched folder while another catalog is open", () => {
  test.describe.configure({ mode: "serial" });

  let ctx, root, watchDir, otherCatalog, hold;

  const card = (file) => cardOf(ctx.window, file);
  const jobs = (type) => Number(sqlite(path.join(ctx.catalogDir, "catalog.sqlite3"), `SELECT count(*) FROM jobs WHERE job_type = '${type}'`));
  const activeJobs = (type) => ctx.window.evaluate(async (wanted) => (
    (await window.mediaWorkspace.getActiveJobs()).filter((job) => job.jobType === wanted).length
  ), type);
  // The check and the import it starts are over, and nothing waits behind them.
  async function settled() {
    let quietSince = null;
    await expect.poll(async () => {
      if (await activeJobs("watched_scan") || await activeJobs("import")) quietSince = null;
      else quietSince ??= Date.now();
      return quietSince !== null && Date.now() - quietSince > 2_000;
    }, { timeout: 60_000, intervals: [250] }).toBe(true);
  }
  const leave = async () => {
    await openCatalog(ctx.app, ctx.window, otherCatalog);
    await expect(galleryCards(ctx.window)).toHaveCount(0);
  };
  const comeBack = async () => {
    await openCatalog(ctx.app, ctx.window, ctx.catalogDir);
    await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
  };

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-watch-away-")));
    watchDir = path.join(root, "Exports");
    fs.mkdirSync(watchDir);
    hold = path.join(root, "hold-imports");
    const first = await writeUniqueJpeg(path.join(watchDir, "first.jpg"));
    ctx = await launchApp({
      testName: "watched-away",
      env: { AFTERFRAME_E2E_WATCHED_FOLDER_DELAY_MS: "4000", AFTERFRAME_E2E_IMPORT_HOLD_FILE: hold },
    });
    otherCatalog = path.join(ctx.userDataDir, "portraits.afcatalog");
    fs.mkdirSync(otherCatalog);
    await galleryCards(ctx.window).first().waitFor({ timeout: 15_000 });
    await ctx.window.evaluate((dir) => window.mediaWorkspace.addWatchedDir(dir), watchDir);
    await expect(card(first)).toBeVisible({ timeout: 30_000 });
    await settled();
  });
  test.afterAll(async () => {
    if (hold) fs.rmSync(hold, { force: true }); // an import a failed test left waiting
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  test("come in on switching back, every time, and a photo removed from the library stays out", async () => {
    test.setTimeout(150_000);
    const { window } = ctx;
    const removed = path.join(watchDir, "first.jpg");
    await card(removed).click({ button: "right" });
    await window.getByText("Delete from Catalog", { exact: true }).click();
    await window.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(card(removed)).toHaveCount(0, { timeout: 10_000 });

    for (const name of ["while-away-1.jpg", "while-away-2.jpg"]) {
      await leave();
      const landed = await writeUniqueJpeg(path.join(watchDir, name));
      await comeBack();
      await expect(card(landed)).toBeVisible({ timeout: 30_000 });
      await settled();
      await expect(card(removed)).toHaveCount(0);
    }
  });

  test("switching back and forth keeps to one check at a time, and misses no photo", async () => {
    test.setTimeout(150_000);
    const imports = jobs("import");
    const checks = jobs("watched_scan");
    const landed = [];
    for (const name of ["hurried-1.jpg", "hurried-2.jpg", "hurried-3.jpg"]) {
      await leave();
      landed.push(await writeUniqueJpeg(path.join(watchDir, name)));
      await comeBack();
      // The check this return asks for, or the one still running from the return before.
      await expect.poll(() => activeJobs("watched_scan"), { timeout: 15_000 }).toBe(1);
    }
    for (const file of landed) await expect(card(file)).toBeVisible({ timeout: 45_000 });
    await settled();
    // One for each return at most, and one more after the last where a check was still running:
    // that one was past the folder already when the photo landed.
    expect(jobs("watched_scan") - checks).toBeLessThanOrEqual(4);
    expect(jobs("import") - imports).toBeLessThanOrEqual(landed.length);
    const overlapping = sqlite(path.join(ctx.catalogDir, "catalog.sqlite3"), `
      SELECT count(*) FROM jobs AS one JOIN jobs AS other ON one.rowid < other.rowid
      WHERE one.job_type = 'watched_scan' AND other.job_type = 'watched_scan' AND other.created_at < one.updated_at`);
    expect(Number(overlapping)).toBe(0);
  });

  test("a folder still being imported on switching back is checked when its import is over", async () => {
    test.setTimeout(150_000);
    const { window } = ctx;
    const shoot = path.join(root, "Shoot");
    fs.mkdirSync(shoot);
    const photos = [];
    for (const name of ["shoot-1.jpg", "shoot-2.jpg", "shoot-3.jpg"]) photos.push(await writeUniqueJpeg(path.join(shoot, name)));
    const imports = jobs("import");
    const checks = jobs("watched_scan");
    fs.writeFileSync(hold, "");
    await window.evaluate((dir) => window.mediaWorkspace.addWatchedDir(dir), shoot);
    await expect.poll(() => activeJobs("import"), { timeout: 15_000 }).toBe(1);
    await leave();
    await comeBack();
    // Its photos aren't in the catalog yet. A check now would call them new, and import them again.
    await window.waitForTimeout(3_000);
    expect(jobs("watched_scan")).toBe(checks);
    fs.rmSync(hold);
    for (const file of photos) await expect(card(file)).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => jobs("watched_scan"), { timeout: 45_000 }).toBe(checks + 1);
    await settled();
    expect(jobs("import")).toBe(imports + 1);
  });
});
