// A synced (watched) folder whose drive mounts AFTER AfterFrame starts must
// begin watching and catch up any files that landed while it was disconnected
// (docs/review/2026-12-05-前后台资源争用梳理.md, #532 follow-up).
//
// Previously watcher.rebuild() ran only at startup / catalog switch and skipped
// folders that were not on disk yet: mounting the NAS or external drive later
// left the folder unwatched and un-scanned until the user restarted the app.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, collectCoverage, byImagePath, galleryCards } = require("./helpers/app");
const { createDiskImage, attachDiskImage, detachDiskImage } = require("./helpers/disk-image");
const { writeUniqueJpeg } = require("./helpers/images");

test.describe("late-mounted watched folder volume", () => {
  test.skip(process.platform !== "darwin", "mounts and ejects a disk image with hdiutil");
  test.describe.configure({ mode: "serial" });

  let ctx;
  let userDataDir;
  let root;
  let image;
  let volume;
  let exportsDir;
  let initialFile;
  let offlineFile;

  const w = () => ctx.window;
  const card = (file) => w().locator(`[data-gallery-item='true']${byImagePath(file)}`);
  const importRunning = () => w().evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running));
  const scanStatus = () => w().evaluate(() => window.mediaWorkspace.getWatchedScanStatus());

  test.beforeAll(async () => {
    test.setTimeout(150_000);
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-late-mount-")));
    image = path.join(root, "share.dmg");
    createDiskImage(image, { sizeMb: 16, volumeName: `AFE2ELM${process.pid}${Date.now().toString(36)}` });
    volume = attachDiskImage(image);
    exportsDir = path.join(volume, "Exports");
    fs.mkdirSync(exportsDir, { recursive: true });
    initialFile = await writeUniqueJpeg(path.join(exportsDir, "LateMount_initial.jpg"));

    // Register Exports as a watched folder while the drive is connected.
    ctx = await launchApp({ testName: "watched-late-mount" });
    userDataDir = ctx.userDataDir;
    await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
    await w().evaluate((dir) => window.mediaWorkspace.addWatchedDir(dir), exportsDir);
    await expect(card(initialFile)).toBeVisible({ timeout: 30_000 });
    await expect.poll(importRunning, { timeout: 30_000 }).toBe(false);
    await collectCoverage(ctx.app);
    await ctx.app.close();
    ctx = null;

    // While the app is closed, another photo lands on the drive, then the drive
    // is disconnected before AfterFrame launches again.
    offlineFile = await writeUniqueJpeg(path.join(exportsDir, "LateMount_offline.jpg"));
    await detachDiskImage(image, volume);
  });

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    else if (userDataDir) fs.rmSync(userDataDir, { recursive: true, force: true });
    if (image && volume) await detachDiskImage(image, volume);
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  test("mounting the volume after startup triggers catch-up scan and attaches live watching", async () => {
    test.setTimeout(120_000);
    // Launch with the drive disconnected.
    ctx = await launchApp({
      testName: "watched-late-mount",
      reuseUserDataDir: userDataDir,
      keepCatalog: true,
    });
    await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });

    // Initial startup catch-up completes with Exports unreachable.
    await expect.poll(async () => (await scanStatus())?.status, { timeout: 20_000 }).toBe("succeeded");
    const startupScan = await scanStatus();
    expect(startupScan.result?.unreachable).toContain(exportsDir);
    await expect(card(offlineFile)).toHaveCount(0);

    // Mount the volume while AfterFrame is running.
    const mountedAt = attachDiskImage(image);
    expect(mountedAt).toBe(volume);

    // A new watched_scan catches up the file added while offline, and imports it.
    await expect.poll(async () => {
      const st = await scanStatus();
      return st?.jobId !== startupScan.jobId && st?.status === "succeeded";
    }, { timeout: 30_000 }).toBe(true);
    await expect(card(offlineFile)).toBeVisible({ timeout: 30_000 });
    await expect.poll(importRunning, { timeout: 30_000 }).toBe(false);

    // Live watching was attached on mount too: a new photo dropped now comes in automatically.
    const liveFile = await writeUniqueJpeg(path.join(exportsDir, "LateMount_live.jpg"));
    await expect(card(liveFile)).toBeVisible({ timeout: 30_000 });
    await expect.poll(importRunning, { timeout: 30_000 }).toBe(false);
  });

  test("ejecting and remounting while running re-attaches live watching", async () => {
    test.setTimeout(120_000);
    const beforeRemountScan = (await scanStatus())?.jobId;
    await detachDiskImage(image, volume);
    // Give the /Volumes mount watcher a moment to observe the unmount.
    await new Promise((resolve) => setTimeout(resolve, 800));

    const mountedAt = attachDiskImage(image);
    expect(mountedAt).toBe(volume);

    // Remount triggers a fresh catch-up scan and re-attaches fs.watch.
    await expect.poll(async () => {
      const st = await scanStatus();
      return st?.jobId !== beforeRemountScan && st?.status === "succeeded";
    }, { timeout: 30_000 }).toBe(true);

    const afterRemountFile = await writeUniqueJpeg(path.join(exportsDir, "LateMount_remount.jpg"));
    await expect(card(afterRemountFile)).toBeVisible({ timeout: 30_000 });
  });
});
