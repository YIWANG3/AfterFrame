// Remaining main-process checks on originals (import folder probing, reveal in
// Finder, depth check, copy/drag/open-in-editor) must run off the main event
// loop via electron/media/originalFiles.js, just like video filmstrips and
// allowlist checks (docs/review/2026-12-05-前后台资源争用梳理.md, B12 follow-up).
//
// The share is a disk image mounted under /Volumes (hdiutil), and
// AFTERFRAME_E2E_SOURCE_STAT_DELAY_MS delays every async originalFiles look at
// a path on it. Each action tested here must (a) actually go through
// originalFiles (taking >= STAT_DELAY_MS on the slow share rather than
// bypassing it with a raw fs.*Sync call), and (b) leave the main process free
// so clicking a local photo updates the Inspector while the share call is still
// waiting.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, byImagePath, importThroughToolbar, galleryCards } = require("./helpers/app");
const { createDiskImage, attachDiskImage, detachDiskImage } = require("./helpers/disk-image");
const { writeUniqueJpeg } = require("./helpers/images");

const STAT_DELAY_MS = 1_500;

test.describe("remaining original-file actions on a slow network share", () => {
  test.skip(process.platform !== "darwin", "mounts a disk image with hdiutil");
  test.describe.configure({ mode: "serial" });
  let ctx;
  let root;
  let image;
  let volume;
  let shareFolder;
  let sharePhoto;
  let localPhotos;
  let revealLog;

  const w = () => ctx.window;
  const card = (file) => w().locator(`[data-gallery-item='true']${byImagePath(file)}`);
  const inspectorPath = () => w().getByTestId("inspector-source-path").first();
  const settle = () => w().evaluate(() => window.mediaWorkspace.getSummary());

  test.beforeAll(async () => {
    test.setTimeout(150_000);
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-share-actions-")));
    image = path.join(root, "share.dmg");
    createDiskImage(image, { sizeMb: 16, volumeName: `AFE2EACT${process.pid}${Date.now().toString(36)}` });
    volume = attachDiskImage(image);
    shareFolder = path.join(volume, "Shoot");
    fs.mkdirSync(path.join(shareFolder, "Day1"), { recursive: true });
    sharePhoto = await writeUniqueJpeg(path.join(shareFolder, "Share_one.jpg"));

    const localDir = path.join(root, "Local");
    fs.mkdirSync(localDir);
    localPhotos = [
      await writeUniqueJpeg(path.join(localDir, "Local_one.jpg")),
      await writeUniqueJpeg(path.join(localDir, "Local_two.jpg")),
    ];
    revealLog = path.join(root, "reveal.jsonl");

    ctx = await launchApp({
      testName: "share-actions-no-main-stall",
      env: {
        AFTERFRAME_E2E_SOURCE_STAT_DELAY_MS: String(STAT_DELAY_MS),
        AFTERFRAME_REVEAL_LOG: revealLog,
      },
    });
    await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
    await importThroughToolbar(ctx.app, w(), [sharePhoto, ...localPhotos]);
    for (const file of [sharePhoto, ...localPhotos]) await expect(card(file)).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => w().evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running)), { timeout: 30_000 })
      .toBe(false);
  });

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    if (image && volume) await detachDiskImage(image, volume);
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  // Runs a slow-share IPC while clicking a different local photo, proving both
  // that the IPC went through originalFiles (waited on the share) and that the
  // main process stayed responsive throughout.
  async function assertResponsiveDuring(label, startAction, targetPhoto) {
    await settle();
    const askedAt = Date.now();
    let answeredAt = 0;
    const pending = startAction().then((res) => { answeredAt = Date.now(); return res; });
    await new Promise((resolve) => setTimeout(resolve, 250));

    const clickedAt = Date.now();
    await card(targetPhoto).click();
    await expect(inspectorPath()).toHaveAttribute("data-path", targetPhoto, { timeout: 10_000 });
    const shownAt = Date.now();

    const result = await pending;
    expect(answeredAt - askedAt, `${label} must go through originalFiles (waited on slow share)`).toBeGreaterThan(STAT_DELAY_MS * 0.85);
    expect(shownAt, `${label} must not stall the Inspector click until it finishes`).toBeLessThan(answeredAt);
    expect(shownAt - clickedAt, `Inspector click during ${label}, ms`).toBeLessThan(STAT_DELAY_MS / 2);
    return result;
  }

  test("import folder probes (statDirs & dirsWithSubfolders) stay off the main thread", async () => {
    const dirs = await assertResponsiveDuring(
      "statDirs",
      () => w().evaluate((dir) => window.mediaWorkspace.statDirs([dir]), shareFolder),
      localPhotos[0],
    );
    expect(dirs).toEqual([shareFolder]);

    const nested = await assertResponsiveDuring(
      "dirsWithSubfolders",
      () => w().evaluate((dir) => window.mediaWorkspace.dirsWithSubfolders([dir]), shareFolder),
      localPhotos[1],
    );
    expect(nested).toEqual([shareFolder]);
  });

  test("revealPaths and computeDepth(checkOnly) stay off the main thread", async () => {
    const revealed = await assertResponsiveDuring(
      "revealPaths",
      () => w().evaluate((file) => window.mediaWorkspace.revealPaths([file]), sharePhoto),
      localPhotos[0],
    );
    expect(revealed).toBe(true);
    const logged = JSON.parse(fs.readFileSync(revealLog, "utf8").trim().split("\n").pop());
    expect(logged.files).toEqual([sharePhoto]);

    const depth = await assertResponsiveDuring(
      "computeDepth(checkOnly)",
      () => w().evaluate((file) => window.mediaWorkspace.computeDepth({ sourcePath: file, checkOnly: true }), sharePhoto),
      localPhotos[1],
    );
    expect(depth?.cached).toBe(false);
    expect(depth?.outputPath).toBeNull();
  });
});
