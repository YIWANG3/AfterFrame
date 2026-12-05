// Photos that landed in a synced folder while the app was closed come in when
// it opens (docs/review/2026-12-05-前后台资源争用梳理.md, A1). The catch-up ran
// as one sidecar request, with the 30 s every request gets: synced folders on
// a network share take a minute and more to list, so it timed out on every
// start, nothing came in and nothing said so, and the grid and the Inspector
// waited behind it while it ran. It is a job now, like an import: it shows in
// Activity, takes as long as the folders take, and leaves browsing alone.
//
// A slow network share is stood in for by AFTERFRAME_E2E_WATCHED_FOLDER_DELAY_MS,
// how long the catch-up takes over each folder.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, collectCoverage, byImagePath, galleryCards } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");

const FOLDER_DELAY_MS = 4_000;

test.describe.configure({ mode: "serial" });

let ctx;
let root;
let exports;
let phone;
let lastScan; // the job id of the last catch-up

const card = (file) => ctx.window.locator(`[data-gallery-item='true']${byImagePath(file)}`);
const importRunning = () => ctx.window.evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running));
const catchUpRunning = () => ctx.window.evaluate(async () => (
  (await window.mediaWorkspace.getActiveJobs()).some((job) => job.jobType === "watched_scan")
));

test.beforeAll(async () => {
  test.setTimeout(120_000);
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-catch-up-")));
  exports = path.join(root, "Exports");
  phone = path.join(root, "Phone");
  for (const dir of [exports, phone]) fs.mkdirSync(dir);
  const first = path.join(exports, "CatchUp_first.jpg");
  await writeUniqueJpeg(first);

  ctx = await launchApp({ testName: "watched-catch-up" });
  await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
  for (const dir of [exports, phone]) await ctx.window.evaluate((d) => window.mediaWorkspace.addWatchedDir(d), dir);
  await expect(card(first)).toBeVisible({ timeout: 30_000 });
  await expect.poll(importRunning, { timeout: 30_000 }).toBe(false);
  await collectCoverage(ctx.app);
  await ctx.app.close();
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  if (root) fs.rmSync(root, { recursive: true, force: true });
});

test("photos added to synced folders while the app was closed come in, after a catch-up that leaves browsing alone", async () => {
  test.setTimeout(120_000);
  // While the app is closed, a photo lands in each synced folder.
  const added = [path.join(exports, "CatchUp_export.jpg"), path.join(phone, "CatchUp_phone.jpg")];
  for (const file of added) await writeUniqueJpeg(file);

  ctx = await launchApp({
    testName: "watched-catch-up",
    reuseUserDataDir: ctx.userDataDir,
    keepCatalog: true,
    env: { AFTERFRAME_E2E_WATCHED_FOLDER_DELAY_MS: String(FOLDER_DELAY_MS) },
  });
  const window = ctx.window;
  await expect(galleryCards(window).first()).toBeVisible({ timeout: 15_000 });

  // The catch-up shows with the other jobs while it looks through the folders.
  await expect.poll(catchUpRunning, { timeout: 10_000 }).toBe(true);
  await expect(window.getByTestId("job-dock-card").filter({ hasText: "Synced folder check" })).toBeVisible();

  // Meanwhile the grid and the Inspector answer as they do when nothing runs.
  const timings = await window.evaluate(async () => {
    const out = [];
    const timed = async (call) => {
      const t = performance.now();
      const result = await call();
      out.push(Math.round(performance.now() - t));
      return result;
    };
    const rows = await timed(() => window.mediaWorkspace.browseImages({ status: "all", limit: 5 }));
    for (const row of rows) {
      await timed(() => window.mediaWorkspace.browseImages({ status: "all", limit: 60 }));
      await timed(() => window.mediaWorkspace.getAssetDetailById(row.asset_id));
    }
    return out;
  });
  expect(Math.max(...timings), `grid pages and details, ms: ${timings.join(", ")}`).toBeLessThan(1_500);
  const other = galleryCards(window).nth(1);
  const otherPath = await other.getAttribute("data-image-path");
  await other.click();
  await expect(window.getByTestId("inspector-source-path").first()).toHaveAttribute("data-path", otherPath, { timeout: 3_000 });
  expect(await catchUpRunning()).toBe(true);

  // Then what it found is imported, and said.
  await expect(window.getByText("2 new files in synced folders")).toBeVisible({ timeout: 30_000 });
  for (const file of added) await expect(card(file)).toBeVisible({ timeout: 30_000 });
  const done = await window.evaluate(() => window.mediaWorkspace.getWatchedScanStatus());
  expect(done.status).toBe("succeeded");
  expect(done.result.new_files.map((file) => file.split(/[\\/]/).pop()).sort()).toEqual(["CatchUp_export.jpg", "CatchUp_phone.jpg"]);
  expect(done.result.unreachable).toEqual([]);
  lastScan = done.jobId;
});

test("an unchanged library finds nothing and says nothing", async () => {
  test.setTimeout(90_000);
  await expect.poll(importRunning, { timeout: 30_000 }).toBe(false);
  await collectCoverage(ctx.app);
  await ctx.app.close();
  ctx = await launchApp({ testName: "watched-catch-up", reuseUserDataDir: ctx.userDataDir, keepCatalog: true });
  const window = ctx.window;
  await expect(galleryCards(window).first()).toBeVisible({ timeout: 15_000 });
  // This start's own catch-up, not the last one.
  const scan = () => window.evaluate(() => window.mediaWorkspace.getWatchedScanStatus());
  await expect.poll(async () => {
    const latest = await scan();
    return latest.jobId !== lastScan && latest.status;
  }, { timeout: 15_000 }).toBe("succeeded");
  const done = await scan();
  expect(done.result.new_files).toEqual([]);
  expect(done.result.known).toBe(3);
  await expect(window.getByText(/new files? in synced folders/)).toHaveCount(0);
  expect(await importRunning()).toBe(false);
});
