// A photo moved between disks keeps its record (#504). Finder moves a file to
// another disk as a copy, then a delete. When the copy is imported before the
// original goes (a big copy outlasts the watcher's quiet period), the
// original's record (its rating, its collection) takes the copy's place,
// rather than being left missing beside a new photo with none of it
// (db.maintenance.fold_copies). A folder's Sync folds it; auto-sync does as it
// happens, which runs locally only, like 17-watched-dirs.
//
// Only fresh temp files are copied and deleted; the committed fixtures are never touched.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, byImagePath, importThroughToolbar, galleryCards } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");

// A backslash starts a CSS escape: a Windows path has its own doubled, as
// byImagePath() does.
const css = (value) => value.replace(/[\\"]/g, "\\$&");

function harness(ctx) {
  const w = () => ctx.window;
  const h = {
    card: (filePath) => w().locator(`[data-gallery-item='true']${byImagePath(filePath)}`),
    // The folder's row in the sidebar's Folders, the folders above it opened
    // first if it is under them, as a person would. The tree starts where the
    // library's folders part (db/folders.py list_folders). On CI the seeded
    // photos are in the checkout under /Users and this test's in os.tmpdir()
    // under /private/var, so "Photos" is a top folder. In a checkout under
    // /private (a worktree in /private/tmp) the two meet at /private, and the
    // tree is one closed "private" with "Photos" far below it.
    async diskFolder(dir) {
      const row = w().locator(`[data-disk-folder="${css(dir)}"]`);
      await expect(async () => {
        if (await row.count()) return;
        const closed = await w().locator("[data-disk-folder-toggle][aria-expanded='false']")
          .evaluateAll((toggles) => toggles.map((toggle) => toggle.getAttribute("data-disk-folder-toggle")));
        const above = closed.find((folder) => dir.startsWith(path.join(folder, path.sep)));
        // Clicked as an event, as in 95-disk-folders: the dev build's Design
        // System button can sit over a chevron.
        if (above) await w().locator(`[data-disk-folder-toggle="${css(above)}"]`).dispatchEvent("click");
        throw new Error(`no row in Folders for ${dir} yet`);
      }).toPass({ timeout: 30_000 });
      return row;
    },
    inspectorTitle: () => w().getByTestId("inspector-asset-title"),
    inspectorRating: () => w().getByTestId("inspector-rating"),
    // The library's photos under this test's folder.
    rows: () => w().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 1000 }))
      .then((rows) => rows.filter((row) => String(row.image_path || "").startsWith(ctx.root))),
    missing: () => w().evaluate(() => window.mediaWorkspace.browseImages({ status: "missing", limit: 1000 }))
      .then((rows) => rows.filter((row) => String(row.image_path || "").startsWith(ctx.root))),
    folderMembers: (collectionId) => w().evaluate(
      (id) => window.mediaWorkspace.browseCollection(id, { limit: 1000, offset: 0 }).then((rows) => rows.map((row) => row.asset_id)),
      collectionId,
    ),
    async waitForImportIdle() {
      await expect.poll(() => w().evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running)), {
        timeout: 30_000, intervals: [250],
      }).toBe(false);
    },
    // The photo, rated through the keyboard and put in a collection: what a
    // second record would lose.
    async rateAndFile(filePath, stars) {
      const assetId = await h.card(filePath).getAttribute("data-asset-id");
      await h.card(filePath).click();
      await expect(h.inspectorTitle()).toHaveText(path.basename(filePath));
      await w().keyboard.press(String(stars));
      await expect(h.inspectorRating()).toHaveAttribute("data-value", String(stars));
      const collectionId = (await w().evaluate(() => window.mediaWorkspace.createCollection("Moved", "manual"))).collection_id;
      await w().evaluate(({ id, asset }) => window.mediaWorkspace.collectionAddItems(id, [asset]), { id: collectionId, asset: assetId });
      return { assetId, collectionId };
    },
    // One photo again: the original's record, at the copy's path.
    async expectFolded({ assetId, collectionId, from, at, stars }) {
      await expect.poll(async () => (await h.rows()).map((row) => row.asset_id), { timeout: 30_000 }).toEqual([assetId]);
      const [row] = await h.rows();
      expect(row.image_path).toBe(at);
      expect(row.exists_on_disk).toBe(true);
      expect(row.app_rating).toBe(stars);
      expect(await h.folderMembers(collectionId)).toEqual([assetId]);
      expect(await h.missing()).toEqual([]);
      // The grid followed: the original's card is at the copy's path, the copy's own is gone.
      await expect(h.card(from)).toHaveCount(0, { timeout: 10_000 });
      await expect(h.card(at)).toHaveCount(1);
      await expect(h.card(at)).toHaveAttribute("data-asset-id", assetId);
    },
  };
  return h;
}

function makeRoot(prefix) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  fs.mkdirSync(path.join(root, "Photos", "Shoot"), { recursive: true });
  return root;
}

test.describe("a photo copied to another folder, then deleted, on Sync", () => {
  test.describe.configure({ mode: "serial" });
  const ctx = {};
  const h = harness(ctx);
  let photos, original, record;

  test.beforeAll(async () => {
    test.setTimeout(120_000); // launch + an import, slower on CI
    ctx.root = makeRoot("afterframe-e2e-moved-copy-");
    photos = path.join(ctx.root, "Photos");
    original = path.join(photos, "Shoot", "Moved_sync.jpg");
    await writeUniqueJpeg(original);
    Object.assign(ctx, await launchApp({ testName: "moved-by-copy" }));
    await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
    await importThroughToolbar(ctx.app, ctx.window, [photos]);
    await expect(h.card(original)).toBeVisible({ timeout: 30_000 });
    await h.waitForImportIdle();
    record = await h.rateAndFile(original, 4);
  });

  test.afterAll(async () => {
    await closeApp(ctx.app, ctx.userDataDir);
    fs.rmSync(ctx.root, { recursive: true, force: true });
  });

  test("the original's record takes the copy's place: one photo, its rating and collection kept", async () => {
    test.setTimeout(120_000);
    const copy = path.join(photos, "Backup", "Moved_sync.jpg");
    fs.mkdirSync(path.dirname(copy));
    fs.copyFileSync(original, copy);
    await importThroughToolbar(ctx.app, ctx.window, [copy]);
    await expect(h.card(copy)).toBeVisible({ timeout: 30_000 });
    await h.waitForImportIdle();
    expect((await h.rows()).length).toBe(2); // a copy is a photo of its own while the original is there
    fs.rmSync(original);

    const folder = await h.diskFolder(photos);
    await folder.scrollIntoViewIfNeeded();
    await folder.click({ button: "right" });
    await ctx.window.getByTestId("sidebar-disk-folder-menu").locator("[data-menu-item='sync']").click();
    await expect(ctx.window.getByText("Synced “Photos”")).toBeVisible({ timeout: 15_000 });
    // Nothing went missing: the record moved.
    await expect(ctx.window.getByText(/no longer there/)).toHaveCount(0);

    await h.expectFolded({ ...record, from: original, at: copy, stars: 4 });
  });
});

test.describe("a photo copied to another folder, then deleted, while auto-sync watches", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(!!process.env.CI, "fs-watch delivery on the GitHub macOS runner is too slow and uneven to assert on (the Sync describe above runs on CI)");
  const ctx = {};
  const h = harness(ctx);
  let photos, original, record;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    ctx.root = makeRoot("afterframe-e2e-moved-copy-live-");
    photos = path.join(ctx.root, "Photos");
    original = path.join(photos, "Shoot", "Moved_live.jpg");
    await writeUniqueJpeg(original);
    Object.assign(ctx, await launchApp({ testName: "moved-by-copy-live" }));
    await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
    await ctx.window.evaluate((dir) => window.mediaWorkspace.addWatchedDir(dir), photos);
    await expect(h.card(original)).toBeVisible({ timeout: 30_000 });
    await h.waitForImportIdle();
    record = await h.rateAndFile(original, 5);
  });

  test.afterAll(async () => {
    await closeApp(ctx.app, ctx.userDataDir);
    fs.rmSync(ctx.root, { recursive: true, force: true });
  });

  test("the copy comes in on its own, and goes once the original is deleted", async () => {
    test.setTimeout(120_000);
    const copy = path.join(photos, "Backup", "Moved_live.jpg");
    fs.mkdirSync(path.dirname(copy));
    fs.copyFileSync(original, copy);
    // Imported while the original is there: past the watcher's quiet period.
    await expect(h.card(copy)).toBeVisible({ timeout: 30_000 });
    await h.waitForImportIdle();
    expect((await h.rows()).length).toBe(2);
    fs.rmSync(original);

    await h.expectFolded({ ...record, from: original, at: copy, stars: 5 });
  });
});
