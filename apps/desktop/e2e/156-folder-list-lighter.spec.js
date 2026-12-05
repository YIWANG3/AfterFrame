// The folders on disk are asked about less, and never for longer than the
// time budget (docs/review/2026-12-05-前后台资源争用梳理.md, B4). The tree was
// asked again on every change of the library's counts: every 4 s while an
// import ran. It stats each folder, one after another; on a busy network
// share that took 5 to 13 s a time and filled most of the sidecar's time
// during an import. Now, while an import runs, it is asked at most every
// 30 s, and once more when the import ends; its folders are asked in
// parallel within the budget the cards' checks have, and a folder whose
// share didn't answer in time isn't called Not found.
//
// AFTERFRAME_E2E_IMPORT_FILE_DELAY_MS keeps an import running long enough to
// count; AFTERFRAME_E2E_SOURCE_STAT_DELAY_MS makes each stat of a file or
// folder on a disk image mounted under /Volumes (hdiutil) slower than the
// budget, standing in for a share that doesn't answer.

const { test, expect } = require("@playwright/test");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, importThroughToolbar, galleryCards } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");

const FILE_DELAY_MS = 2_000;
const FILES = 12;

// A backslash starts a CSS escape: a Windows path has its own doubled.
const css = (value) => value.replace(/[\\"]/g, "\\$&");

// The folder tree's asks, as the sidecar answered them (AFTERFRAME_SIDECAR_TRACE).
function countFolderLists(app) {
  const at = [];
  app.process().stdout.on("data", (chunk) => {
    for (const line of String(chunk).split("\n")) {
      if (/\[sidecar:resident\] \S+ list-folders in \d+ms/.test(line)) at.push(Date.now());
    }
  });
  return at;
}

test.describe("the folder tree while an import runs", () => {
  test.describe.configure({ mode: "serial" });
  let ctx;
  let root;
  let trip;

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  test("is asked at most every 30 s while it runs, and once more when it ends", async () => {
    test.setTimeout(150_000);
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-folder-list-")));
    trip = path.join(root, "Trip");
    for (let index = 0; index < FILES; index += 1) {
      const day = path.join(trip, `Day ${1 + (index % 2)}`);
      fs.mkdirSync(day, { recursive: true });
      await writeUniqueJpeg(path.join(day, `FolderList_${index}.jpg`));
    }
    ctx = await launchApp({ testName: "folder-list-lighter", env: { AFTERFRAME_E2E_IMPORT_FILE_DELAY_MS: String(FILE_DELAY_MS) } });
    const w = ctx.window;
    const asked = countFolderLists(ctx.app);
    await expect(galleryCards(w).first()).toBeVisible({ timeout: 15_000 });
    const running = () => w.evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running));

    await importThroughToolbar(ctx.app, w, [trip]);
    await expect.poll(running, { timeout: 15_000, intervals: [100] }).toBe(true);
    const startedAt = Date.now();
    await expect.poll(running, { timeout: 90_000, intervals: [250] }).toBe(false);
    const endedAt = Date.now();
    // The grid followed the import every 4 s all along; the tree, every 30 s at most.
    expect(endedAt - startedAt).toBeGreaterThan(FILES * FILE_DELAY_MS * 0.8);
    const during = asked.filter((at) => at >= startedAt && at <= endedAt);
    expect(during.length, `folder lists during a ${Math.round((endedAt - startedAt) / 1000)} s import`).toBeLessThanOrEqual(2);

    // Asked when it ended: the folders it brought in are in the tree at once.
    const row = w.locator(`[data-disk-folder="${css(trip)}"]`);
    await expect(row).toBeVisible({ timeout: 5_000 });
    await expect(row.locator("span.tabular-nums")).toHaveText(String(FILES));
  });
});

test.describe("folders on a share that doesn't answer in time", () => {
  test.skip(process.platform !== "darwin", "mounts a disk image with hdiutil");
  test.describe.configure({ mode: "serial" });
  const STAT_DELAY_MS = 3_000; // the budget is 2 s
  let ctx;
  let root;
  let image;
  let volume;

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    if (volume && fs.existsSync(volume)) execFileSync("hdiutil", ["detach", volume, "-force"], { stdio: "ignore" });
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  test("are listed within the budget and not called Not found", async () => {
    test.setTimeout(150_000);
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-folder-share-")));
    image = path.join(root, "share.dmg");
    execFileSync("hdiutil", ["create", "-size", "16m", "-fs", "HFS+", "-volname", `AFE2EFLD${process.pid}${Date.now().toString(36)}`, image], { stdio: "ignore" });
    const out = execFileSync("hdiutil", ["attach", image, "-nobrowse"], { encoding: "utf8" });
    volume = out.split("\n").map((line) => line.split("\t").pop().trim()).find((field) => field.startsWith("/Volumes/"));
    const shoots = path.join(volume, "Shoots");
    const folders = ["Harbour", "Market"].map((name) => path.join(shoots, name));
    for (const folder of folders) {
      fs.mkdirSync(folder, { recursive: true });
      await writeUniqueJpeg(path.join(folder, `Share_${path.basename(folder)}.jpg`));
    }

    ctx = await launchApp({ testName: "folder-list-share", env: { AFTERFRAME_E2E_SOURCE_STAT_DELAY_MS: String(STAT_DELAY_MS) } });
    const w = ctx.window;
    await expect(galleryCards(w).first()).toBeVisible({ timeout: 15_000 });
    await importThroughToolbar(ctx.app, w, [shoots]);
    const row = w.locator(`[data-disk-folder="${css(shoots)}"]`);
    await expect(row).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => w.evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running)), { timeout: 30_000 })
      .toBe(false);

    // The sidecar answers one request at a time: once this returns, whatever
    // was asked before it is done.
    await w.evaluate(() => window.mediaWorkspace.getSummary());
    const listed = await w.evaluate(async () => {
      const started = performance.now();
      const tree = await window.mediaWorkspace.listFolders();
      return { ms: Math.round(performance.now() - started), folders: tree.folders.map(({ path: p, exists }) => ({ path: p, exists })) };
    });
    expect(listed.ms, "one stat takes 3 s; the list waits 2 s at most").toBeLessThan(STAT_DELAY_MS);
    expect(listed.folders.filter((folder) => folder.path.startsWith(shoots)).map((folder) => folder.exists)).toEqual([true, true, true]);
    await expect(row).not.toHaveAttribute("data-missing", "true");
  });
});
