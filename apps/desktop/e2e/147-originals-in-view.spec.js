// Whether a photo's original is there is asked for the cards in view (#520).
// Browse answers from the catalog alone: on a NAS a stat a row made every
// page of the grid wait seconds. The grid asks check-sources about the cards
// on screen, a moment after they stop moving and again on a Refresh, and
// marks them: Missing when the folder is there but the file isn't, Not
// connected when the drive or share it is on isn't there.
//
// The second describe mounts a disk image under /Volumes, as an external
// drive or a NAS share is mounted, and ejects it (macOS only: hdiutil).

const { test, expect } = require("@playwright/test");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, byImagePath, importThroughToolbar, galleryCards } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");

function harness(ctx) {
  const w = () => ctx.window;
  return {
    card: (filePath) => w().locator(`[data-gallery-item='true']${byImagePath(filePath)}`),
    badge: (card) => card.locator("[data-source-state]"),
    refresh: () => w().locator(".app-toolbar button[title='Refresh']").click(),
    // What the catalog holds, as browse hands it over.
    storedRow: (filePath) => w().evaluate(
      (file) => window.mediaWorkspace.browseImages({ status: "all", limit: 1000 })
        .then((rows) => rows.find((row) => row.image_path === file) || null),
      filePath,
    ),
    async importAndWait(paths) {
      await importThroughToolbar(ctx.app, w(), paths);
      for (const file of paths) await expect(this.card(file)).toBeVisible({ timeout: 30_000 });
      await expect.poll(() => w().evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running)), {
        timeout: 30_000, intervals: [250],
      }).toBe(false);
    },
    // The card shows a picture, decoded: its thumbnail.
    async showsPicture(card) {
      await expect.poll(() => card.locator("img").first().evaluate((img) => img.complete && img.naturalWidth > 0).catch(() => false), {
        timeout: 15_000,
      }).toBe(true);
    },
  };
}

test.describe("a photo whose original is deleted outside the app", () => {
  test.describe.configure({ mode: "serial" });
  const ctx = {};
  const h = harness(ctx);
  let root, kept, deleted, deletedBytes;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-in-view-")));
    kept = await writeUniqueJpeg(path.join(root, "InView_kept.jpg"));
    deleted = await writeUniqueJpeg(path.join(root, "InView_deleted.jpg"));
    deletedBytes = fs.readFileSync(deleted);
    Object.assign(ctx, await launchApp({ testName: "originals-in-view" }));
    await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
    await h.importAndWait([kept, deleted]);
    await h.showsPicture(h.card(deleted));
  });

  test.afterAll(async () => {
    await closeApp(ctx.app, ctx.userDataDir);
    fs.rmSync(root, { recursive: true, force: true });
  });

  test("is marked Missing on its card at the next Refresh, and keeps its thumbnail", async () => {
    await expect(h.badge(h.card(deleted))).toHaveCount(0);
    fs.rmSync(deleted);
    await h.refresh();
    const badge = h.badge(h.card(deleted));
    await expect(badge).toHaveAttribute("data-source-state", "missing", { timeout: 10_000 });
    await expect(badge).toHaveText("Missing");
    await expect(badge).toHaveAttribute("title", "Original file moved or deleted");
    await h.showsPicture(h.card(deleted));
    await expect(h.badge(h.card(kept))).toHaveCount(0);
    // The card's word came from asking about the file, not from browse: the
    // catalog still holds what it held (Verify Files is what records it).
    expect((await h.storedRow(deleted)).exists_on_disk).toBe(true);
  });

  test("loses the mark once the file is put back", async () => {
    fs.writeFileSync(deleted, deletedBytes);
    await h.refresh();
    await expect(h.badge(h.card(deleted))).toHaveCount(0, { timeout: 10_000 });
  });

  test("deleted while the app is closed, is marked as its card comes into view, without a Refresh", async () => {
    test.setTimeout(90_000);
    await ctx.app.close();
    fs.rmSync(kept);
    Object.assign(ctx, await launchApp({ testName: "originals-in-view", reuseUserDataDir: ctx.userDataDir, keepCatalog: true }));
    await expect(h.card(kept)).toBeVisible({ timeout: 15_000 });
    await expect(h.badge(h.card(kept))).toHaveAttribute("data-source-state", "missing", { timeout: 10_000 });
    await expect(h.badge(h.card(deleted))).toHaveCount(0);
  });
});

test.describe("a photo on a drive that is ejected", () => {
  test.skip(process.platform !== "darwin", "mounts a disk image with hdiutil");
  test.describe.configure({ mode: "serial" });
  const ctx = {};
  const h = harness(ctx);
  let root, image, volume, photos;

  const attach = () => {
    const out = execFileSync("hdiutil", ["attach", image, "-nobrowse"], { encoding: "utf8" });
    const mount = out.split("\n").map((line) => line.split("\t").pop().trim()).find((field) => field.startsWith("/Volumes/"));
    if (!mount) throw new Error(`no mount point in: ${out}`);
    return mount;
  };
  const detach = () => {
    if (volume && fs.existsSync(volume)) execFileSync("hdiutil", ["detach", volume, "-force"], { stdio: "ignore" });
  };

  test.beforeAll(async () => {
    test.setTimeout(150_000);
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-ejected-")));
    image = path.join(root, "drive.dmg");
    const name = `AFE2E${process.pid}${Date.now().toString(36)}`;
    execFileSync("hdiutil", ["create", "-size", "16m", "-fs", "HFS+", "-volname", name, image], { stdio: "ignore" });
    volume = attach();
    photos = [];
    for (const stem of ["Drive_one", "Drive_two"]) photos.push(await writeUniqueJpeg(path.join(volume, `${stem}.jpg`)));
    Object.assign(ctx, await launchApp({ testName: "originals-ejected" }));
    await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
    await h.importAndWait(photos);
    for (const file of photos) await h.showsPicture(h.card(file));
  });

  test.afterAll(async () => {
    if (ctx.app) await closeApp(ctx.app, ctx.userDataDir);
    detach();
    fs.rmSync(root, { recursive: true, force: true });
  });

  test("its cards show the thumbnail, never the original on the drive", async () => {
    for (const file of photos) {
      const src = await h.card(file).locator("img").first().getAttribute("src");
      expect(decodeURIComponent(src)).not.toContain(volume);
      expect(src).toMatch(/^media:\/\//);
    }
  });

  test("says Not connected, not Missing, and keeps the thumbnails", async () => {
    detach();
    expect(fs.existsSync(volume)).toBe(false);
    await h.refresh();
    for (const file of photos) {
      const badge = h.badge(h.card(file));
      await expect(badge).toHaveAttribute("data-source-state", "offline", { timeout: 10_000 });
      await expect(badge).toHaveText("Not connected");
      await expect(badge).toHaveAttribute("title", "The drive or network share this photo is on isn't connected");
      await h.showsPicture(h.card(file));
    }
  });

  test("is there again once the drive is back", async () => {
    expect(attach()).toBe(volume);
    await h.refresh();
    for (const file of photos) await expect(h.badge(h.card(file))).toHaveCount(0, { timeout: 10_000 });
  });
});
