// Copy Files To… / Move Files To… on a collection (electron/fileTransfer.js,
// db/transfer.py): the right-click menu of a collection in the sidebar puts
// the files of its photos in a folder on disk, a paired RAW with its photo.
// Copy leaves the originals and the library as they are, and a name already
// taken gets a number instead of being overwritten. Move takes the files
// there and the records follow: same photo, same rating, same collection,
// now at the new path.
//
// Only fresh temp files are copied and moved; the committed fixtures are
// never touched.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, callTool: mcpTool, galleryCards } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");

const RAW_FIXTURES = path.resolve(__dirname, "fixtures", "raw");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test.describe("copy and move a collection's files", () => {
  test.describe.configure({ mode: "serial" });
  let ctx, root, shoot, collectionId, photoId, soloId;

  const w = () => ctx.window;
  const callTool = (name, args) => mcpTool(ctx.mcpPort, name, args);
  const toasts = () => w().getByTestId("toast-card");
  const listing = (dir) => fs.readdirSync(dir).sort();

  async function importAndWait(dir) {
    let status = await callTool("import_directory", { image_dirs: [dir] });
    const deadline = Date.now() + 120_000;
    while (!status.done && Date.now() < deadline) {
      await sleep(1000);
      const job = await callTool("get_job_status", { job_id: status.job_id });
      status = { ...status, done: !job.running, status: job.status, error: job.error };
    }
    expect(status.status, JSON.stringify(status)).toBe("succeeded");
  }

  // The next folder picker answers with `dir`.
  async function pickFolder(dir) {
    await ctx.app.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
    }, dir);
  }

  async function fromMenu(key) {
    const row = w().locator(`[data-collection-id='${collectionId}']`);
    await row.scrollIntoViewIfNeeded();
    await row.click({ button: "right" });
    const menu = w().getByTestId("sidebar-folder-menu");
    await expect(menu).toBeVisible();
    await menu.locator(`[data-menu-item='${key}']`).click();
  }

  const detail = (id) => w().evaluate((assetId) => window.mediaWorkspace.getAssetDetailById(assetId), id);

  test.beforeAll(async () => {
    test.setTimeout(180_000);
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-transfer-")));
    shoot = path.join(root, "Shoot");
    fs.mkdirSync(shoot);
    // What a camera set to RAW+JPEG writes, and a photo of its own.
    fs.copyFileSync(path.join(RAW_FIXTURES, "luna-morning.dng"), path.join(shoot, "DSC_0001.dng"));
    fs.copyFileSync(path.join(RAW_FIXTURES, "luna-morning.jpg"), path.join(shoot, "DSC_0001.JPG"));
    await writeUniqueJpeg(path.join(shoot, "solo.jpg"));

    ctx = await launchApp({ testName: "copy-move-files" });
    await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
    await importAndWait(shoot);

    const rows = await w().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 500 }));
    const byName = new Map(rows.filter((row) => String(row.image_path || "").startsWith(shoot)).map((row) => [path.basename(row.image_path), row]));
    // The pair shows as its photo.
    expect([...byName.keys()].sort()).toEqual(["DSC_0001.JPG", "solo.jpg"]);
    photoId = byName.get("DSC_0001.JPG").asset_id;
    soloId = byName.get("solo.jpg").asset_id;
    collectionId = await w().evaluate(async (ids) => {
      const collection = await window.mediaWorkspace.createCollection("Client picks", "manual");
      await window.mediaWorkspace.collectionAddItems(collection.collection_id, ids);
      await window.mediaWorkspace.setAssetRating(ids, 4);
      return collection.collection_id;
    }, [photoId, soloId]);
    await w().reload();
    await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
    await expect(w().locator(`[data-collection-id='${collectionId}']`)).toBeVisible();
  });

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  test("Copy Files To… puts the photos and the paired RAW in the folder and leaves the originals", async () => {
    const out = path.join(root, "Delivered");
    fs.mkdirSync(out);
    await pickFolder(out);
    await fromMenu("copy-files");
    await expect(toasts().filter({ hasText: "Copied 2 photos to “Delivered”" })).toBeVisible({ timeout: 30_000 });
    await expect(toasts().filter({ hasText: "3 files, RAWs included" })).toBeVisible();
    expect(listing(out)).toEqual(["DSC_0001.JPG", "DSC_0001.dng", "solo.jpg"]);
    expect(listing(shoot)).toEqual(["DSC_0001.JPG", "DSC_0001.dng", "solo.jpg"]);
    // The library still has the originals where they were.
    expect((await detail(photoId)).image_path).toBe(path.join(shoot, "DSC_0001.JPG"));

    // Again: nothing is overwritten, the copies are numbered, the pair alike.
    await pickFolder(out);
    await fromMenu("copy-files");
    await expect(toasts().filter({ hasText: "2 names were taken, numbered" })).toBeVisible({ timeout: 30_000 });
    expect(listing(out)).toEqual(["DSC_0001 2.JPG", "DSC_0001 2.dng", "DSC_0001.JPG", "DSC_0001.dng", "solo 2.jpg", "solo.jpg"]);
  });

  test("Move Files To… moves the files and the photos follow them, rating and collection kept", async () => {
    const out = path.join(root, "Archive");
    await pickFolder(out);
    await fromMenu("move-files");
    await expect(toasts().filter({ hasText: "Moved 2 photos to “Archive”" })).toBeVisible({ timeout: 30_000 });
    expect(listing(out)).toEqual(["DSC_0001.JPG", "DSC_0001.dng", "solo.jpg"]);
    expect(listing(shoot)).toEqual([]);

    for (const [id, name] of [[photoId, "DSC_0001.JPG"], [soloId, "solo.jpg"]]) {
      const row = await detail(id);
      expect(row.image_path).toBe(path.join(out, name));
      expect(row.app_rating).toBe(4);
    }
    // Still a pair, its RAW beside it; still in the collection; nothing missing.
    const photo = await detail(photoId);
    expect(photo.exists_on_disk).toBeTruthy();
    expect(photo.pair_raw_path).toBe(path.join(out, "DSC_0001.dng"));
    const members = await w().evaluate((id) => window.mediaWorkspace.browseCollection(id, { limit: 50 }), collectionId);
    expect(members.map((row) => row.asset_id).sort()).toEqual([photoId, soloId].sort());
    const missing = await w().evaluate(() => window.mediaWorkspace.browseImages({ status: "missing", limit: 50 }));
    expect(missing.filter((row) => String(row.image_path || "").startsWith(root))).toEqual([]);

    // The gallery shows the moved photo from its new place.
    await w().locator(`[data-collection-id='${collectionId}']`).click();
    await expect(w().locator(`[data-gallery-item='true'][data-asset-id='${photoId}']`)).toBeVisible({ timeout: 15_000 });
  });
});
