// A slow share must not stall the folder tree or mark its folders Not found
// (B4). The refresh frequency during import is checked alongside the grid
// in 157-import-refresh-lighter. Here a mounted disk image stands in for a
// share that takes longer to stat than the folder budget allows.

const { test, expect } = require("@playwright/test");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, importThroughToolbar, galleryCards } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");
const { detachDiskImage } = require("./helpers/disk-image");

// A backslash starts a CSS escape: a Windows path has its own doubled.
const css = (value) => value.replace(/[\\"]/g, "\\$&");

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
    if (image && volume) await detachDiskImage(image, volume);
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
