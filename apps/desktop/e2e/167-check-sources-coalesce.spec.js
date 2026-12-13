// Rapid clicking across photos on a slow network share must not pile dozens of
// stale check-sources calls into the sources lane ahead of list-folders
// (docs/review/2026-12-05-前后台资源争用梳理.md, Round 6 follow-up).
//
// The grid already kept at most one check-sources in flight, but the
// Inspector's per-click source check bypassed that queue: clicking through
// photos faster than the share answered stacked up to 20 check-sources calls
// in the sources lane, making list-folders wait 4-7 s behind photos the user
// had already left. Unifying both into a single-flight, latest-only queue keeps
// at most one renderer check-sources in flight while still checking the photo
// the user landed on.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, byImagePath, importThroughToolbar, galleryCards } = require("./helpers/app");
const { createDiskImage, attachDiskImage, detachDiskImage } = require("./helpers/disk-image");
const { writeUniqueJpeg } = require("./helpers/images");

const STAT_DELAY_MS = 1_500;

test.describe("check-sources coalescing on a slow network share", () => {
  test.skip(process.platform !== "darwin", "mounts a disk image with hdiutil");
  let ctx;
  let root;
  let image;
  let volume;
  let files;
  const trace = []; // { command, totalMs, ranMs, lane, queued }

  const w = () => ctx.window;
  const card = (file) => w().locator(`[data-gallery-item='true']${byImagePath(file)}`);
  const inspectorPath = () => w().getByTestId("inspector-source-path").first();
  const menu = (top, label) => ctx.app.evaluate(({ Menu, BrowserWindow }, [topLabel, itemLabel]) => {
    const item = Menu.getApplicationMenu()?.items.find((entry) => entry.label === topLabel)
      ?.submenu?.items.find((entry) => entry.label === itemLabel);
    if (!item) return false;
    const win = BrowserWindow.getAllWindows()[0];
    item.click(undefined, win, win?.webContents);
    return true;
  }, [top, label]);

  test.beforeAll(async () => {
    test.setTimeout(150_000);
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-coalesce-")));
    image = path.join(root, "share.dmg");
    createDiskImage(image, { sizeMb: 16, volumeName: `AFE2ECSC${process.pid}${Date.now().toString(36)}` });
    volume = attachDiskImage(image);
    files = [];
    for (let i = 1; i <= 6; i += 1) {
      files.push(await writeUniqueJpeg(path.join(volume, `Share_${i}.jpg`)));
    }

    ctx = await launchApp({
      testName: "check-sources-coalesce",
      env: { AFTERFRAME_E2E_SOURCE_STAT_DELAY_MS: String(STAT_DELAY_MS) },
    });
    ctx.app.process().stdout.on("data", (chunk) => {
      for (const line of String(chunk).split("\n")) {
        const match = /\[sidecar:resident\] done (check-sources|list-folders) in (\d+)ms \((\w+), ran (\d+)ms, queued: (\d+)\)/.exec(line);
        if (match) {
          trace.push({
            command: match[1],
            totalMs: Number(match[2]),
            lane: match[3],
            ranMs: Number(match[4]),
            queued: Number(match[5]),
          });
        }
      }
    });
    await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
    await importThroughToolbar(ctx.app, w(), files);
    for (const file of files) await expect(card(file)).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => w().evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running)), { timeout: 30_000 })
      .toBe(false);
    // Let the initial post-import check-sources settle before the timed burst.
    await new Promise((resolve) => setTimeout(resolve, STAT_DELAY_MS * 2));
  });

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    if (image && volume) await detachDiskImage(image, volume);
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  test("rapid clicks across 6 share photos coalesce check-sources so list-folders is not queued behind stale clicks", async () => {
    test.setTimeout(60_000);
    // Delete the final photo on disk so we also prove the photo the user
    // actually landed on is still checked and marked missing in Inspector.
    const landed = files[files.length - 1];
    fs.rmSync(landed);

    // On slow CI, six clicks and Inspector updates can take longer than one
    // share stat. Hold the requests at the IPC boundary until the last click,
    // then forward every one to the real handler ahead of list-folders.
    // This keeps the burst within one response even on a slow runner, while
    // any stale requests still queue in the real sources lane.
    const releaseChecks = await ctx.app.evaluateHandle(({ ipcMain }) => {
      const channel = "workspace:check-sources";
      // Electron exposes removeHandler but no public getter for the original.
      const check = ipcMain._invokeHandlers?.get?.(channel);
      if (typeof check !== "function") throw new Error(`Cannot find the Electron handler for ${channel}`);
      const { promise, resolve } = Promise.withResolvers();
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, async (...args) => {
        await promise;
        return check(...args);
      });
      return () => {
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, check);
        resolve();
      };
    });

    // Refresh clears the renderer's sourcePresence cache so every clicked photo
    // needs a fresh check-sources answer.
    const mark = trace.length;
    try {
      expect(await menu("View", "Refresh")).toBe(true);
      for (const file of files) {
        await card(file).click();
        await expect(inspectorPath()).toHaveAttribute("data-path", file, { timeout: 10_000 });
      }
    } finally {
      await releaseChecks.evaluate((release) => release());
      await releaseChecks.dispose();
    }

    // Ask for the folder list right after the burst: with at most one
    // check-sources in flight from the renderer, it waits behind at most that
    // single running check rather than all 6 clicks.
    const folderStartedAt = Date.now();
    const folders = await w().evaluate(() => window.mediaWorkspace.listFolders());
    const folderWallMs = Date.now() - folderStartedAt;
    expect(folders?.folders?.length).toBeGreaterThan(0);

    // Wait until the Inspector shows the landed photo as missing, proving the
    // final click was NOT dropped by coalescing.
    await expect(w().getByTestId("inspector-missing")).toHaveAttribute("data-source-state", "missing", { timeout: 15_000 });
    // Give any trailing in-flight check a moment to log its completion line.
    await new Promise((resolve) => setTimeout(resolve, STAT_DELAY_MS + 300));

    const burst = trace.slice(mark);
    const checks = burst.filter((entry) => entry.command === "check-sources");
    const folderCalls = burst.filter((entry) => entry.command === "list-folders");
    const maxFolderQueueWaitMs = Math.max(0, ...folderCalls.map((entry) => entry.totalMs - entry.ranMs));
    const maxQueued = Math.max(0, ...checks.map((entry) => entry.queued));

    // Before the fix: 6 rapid clicks fired 6-7 separate check-sources calls
    // (queued up to 7), pushing list-folders past 4-9 s of queue wait.
    // After the fix: at most 1 renderer check-sources is in flight at a time,
    // so intermediate clicks are dropped (<= 3 checks total, max queued <= 2)
    // and list-folders waits behind at most one running check.
    expect(
      checks.length,
      `check-sources calls during 6-click burst (expected <= 3): ${JSON.stringify(burst)}`,
    ).toBeLessThanOrEqual(3);
    expect(
      maxQueued,
      `sources lane queue depth during 6-click burst (expected <= 2): ${JSON.stringify(burst)}`,
    ).toBeLessThanOrEqual(2);
    expect(
      maxFolderQueueWaitMs,
      `list-folders queue wait ms (wall=${folderWallMs}ms): ${JSON.stringify(burst)}`,
    ).toBeLessThan(STAT_DELAY_MS * 2);
  });
});
