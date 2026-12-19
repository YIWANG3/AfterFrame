// The folder list doesn't wait for the Missing view's check of the library
// (docs/review/2026-12-05-前后台资源争用梳理.md, B11). Both ran in the
// sidecar's background lane, one command at a time: opening the Missing view
// on a network share with a cold cache, the check took 104 s and the folder
// list asked meanwhile waited 85 s for it. The folder list answers within the
// time budget the cards' checks have (B4), so it is asked beside them now, in
// the sources lane, and no long command holds it up.
//
// The library is 2,560 clones (helpers/clone-assets.js) on a disk image
// mounted under /Volumes (hdiutil), and AFTERFRAME_E2E_SOURCE_STAT_DELAY_MS
// makes each stat of a file on it slow: the check goes through the library
// 256 files at a time, each chunk within its budget, for several seconds.
//
// A chunk that runs past its 4 s budget has the rest of the volume skipped
// for the sweep (source_presence.probe_all), so the slower the runner, the
// shorter the check: at 150 ms a stat a chunk was 2.4 of its 4 s, and on
// CI's macOS runner the first one now and then ran past it (the check "ran"
// 4,387 to 4,821 ms). At 50 ms a chunk is 0.8 s, a fifth of its budget. With
// the seed's 14 photos on the local disk the check is 11 chunks, and its
// 2,560 stats on the volume are at least 160 rounds of 16: 8 s at the least.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, galleryCards, showFacet } = require("./helpers/app");
const { sqlite } = require("./helpers/sqlite");
const { cloneAssets } = require("./helpers/clone-assets");
const { createDiskImage, attachDiskImage, detachDiskImage } = require("./helpers/disk-image");

// 256 files a chunk, 16 at a time: 16 × 50 ms = 0.8 s a chunk, within its 4 s
// unless each stat takes 200 ms more than it is told to.
const STAT_DELAY_MS = 50;
const BULK = 2_560;

test.describe("the folder list while the Missing view checks the library", () => {
  test.skip(process.platform !== "darwin", "mounts a disk image with hdiutil");
  let ctx;
  let root;
  let image;
  let volume;
  const answered = []; // { at, command, lane, ran } for each command a resident sidecar answered

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    if (volume) await detachDiskImage(image, volume);
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  test("is answered at once, not after the check", async () => {
    test.setTimeout(150_000);
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-folders-sweep-")));
    image = path.join(root, "share.dmg");
    // APFS keeps the clones' mtimes to the nanosecond, as the catalog has them.
    createDiskImage(image, { sizeMb: 32, volumeName: `AFE2ESWP${process.pid}${Date.now().toString(36)}`, fs: "APFS" });
    volume = attachDiskImage(image);
    const harbour = path.join(volume, "Shoots", "Harbour");
    const stems = Array.from({ length: BULK }, (_, index) => `sweep-${String(index + 1).padStart(4, "0")}`);

    ctx = await launchApp({
      testName: "folder-list-beside-missing-check",
      prepareCatalog: (dir) => {
        cloneAssets(dir, stems, { dir: harbour });
        // An earlier check found one gone: the Missing view has a photo to show.
        fs.rmSync(path.join(harbour, `${stems[0]}.jpg`));
        sqlite(path.join(dir, "catalog.sqlite3"), `UPDATE assets SET exists_on_disk = 0 WHERE stem = '${stems[0]}'`);
      },
      env: { AFTERFRAME_E2E_SOURCE_STAT_DELAY_MS: String(STAT_DELAY_MS) },
    });
    ctx.app.process().stdout.on("data", (chunk) => {
      for (const line of String(chunk).split("\n")) {
        const match = /\[sidecar:resident\] done (\S+) in \d+ms \((\w+), ran (\d+)ms/.exec(line);
        if (match) answered.push({ at: Date.now(), command: match[1], lane: match[2], ran: Number(match[3]) });
      }
    });
    const w = ctx.window;
    await expect(galleryCards(w).first()).toBeVisible({ timeout: 15_000 });
    // The tree as the app first asked for it, before anything else runs.
    await expect(w.locator(`[data-disk-folder="${harbour.replace(/["\\]/g, "\\$&")}"]`)).toBeVisible({ timeout: 30_000 });

    // Opening the Missing view checks the library in the background.
    await showFacet(w, "missing");
    const openedAt = Date.now();
    await w.locator("[data-filter-bar]").getByRole("button", { name: "Missing files", exact: true }).click();
    await expect(w.getByTestId("missing-files-checking")).toBeVisible({ timeout: 5_000 });

    // The sidebar asks for the folder list meanwhile (the library changed, a
    // folder's Sync, the folder manager opened).
    const listed = await w.evaluate(async () => {
      const started = performance.now();
      const tree = await window.mediaWorkspace.listFolders();
      return { ms: Math.round(performance.now() - started), count: tree?.folders?.length || 0 };
    });
    const listedAt = Date.now();
    expect(listed.count).toBeGreaterThan(0);

    await expect(w.getByTestId("missing-files-checking")).toHaveCount(0, { timeout: 60_000 });
    const sweep = answered.find((entry) => entry.command === "verify-assets" && entry.at > openedAt);
    expect(sweep, "the Missing view's check of the library").toBeTruthy();
    console.log(`[165] the check ran ${sweep.ran} ms; the folder list ${listed.ms} ms`);
    // The check is long enough that waiting behind it would show. If it ran
    // about 4 s, the first chunk ran past its budget and the rest was skipped.
    expect(sweep.ran, "the check ran, ms").toBeGreaterThan(5_000);
    expect(listed.ms, `the folder list, ms, beside a ${sweep.ran} ms check`).toBeLessThan(3_000);
    expect(sweep.at, "the folder list was answered while the check still ran").toBeGreaterThan(listedAt);
    const list = answered.find((entry) => entry.command === "list-folders" && entry.at > openedAt);
    expect(list?.lane).not.toBe(sweep.lane);
  });
});
