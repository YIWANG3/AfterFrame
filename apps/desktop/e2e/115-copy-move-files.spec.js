// Copy Files To… / Move Files To… (electron/fileTransfer.js, db/transfer.py):
// the right-click menu of a collection in the sidebar, and of the photos
// selected in the gallery (#502), puts the files of those photos in a folder
// on disk, a paired RAW with its photo.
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

  const card = (id) => w().locator(`[data-gallery-item='true'][data-asset-id='${id}']`);

  // The gallery's right-click menu on this photo, then one of its items.
  async function fromGalleryMenu(id, label) {
    await card(id).click({ button: "right" });
    await w().getByRole("button", { name: "File Actions", exact: true }).hover();
    await w().getByRole("button", { name: label, exact: true }).click();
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
    await expect(card(photoId)).toBeVisible({ timeout: 15_000 });
  });

  test("Copy Files To… on the photos selected in the gallery copies them, a pair's RAW too", async () => {
    const archive = path.join(root, "Archive");
    const out = path.join(root, "Selected");
    await expect(card(soloId)).toBeVisible({ timeout: 15_000 });
    await card(photoId).click();
    await card(soloId).click({ modifiers: ["ControlOrMeta"] });
    await pickFolder(out);
    await fromGalleryMenu(soloId, "Copy Files To…");
    await expect(toasts().filter({ hasText: "Copied 2 photos to “Selected”" })).toBeVisible({ timeout: 30_000 });
    expect(listing(out)).toEqual(["DSC_0001.JPG", "DSC_0001.dng", "solo.jpg"]);
    // The originals and their records stay where they were.
    expect(listing(archive)).toEqual(["DSC_0001.JPG", "DSC_0001.dng", "solo.jpg"]);
    expect((await detail(soloId)).image_path).toBe(path.join(archive, "solo.jpg"));
  });

  test("Move Files To… on one selected photo moves only it, and the photo follows its file", async () => {
    const archive = path.join(root, "Archive");
    const out = path.join(root, "Solo");
    await card(soloId).click(); // the selection is this photo alone
    await pickFolder(out);
    await fromGalleryMenu(soloId, "Move Files To…");
    await expect(toasts().filter({ hasText: "Moved 1 photo to “Solo”" })).toBeVisible({ timeout: 30_000 });
    expect(listing(out)).toEqual(["solo.jpg"]);
    expect(listing(archive)).toEqual(["DSC_0001.JPG", "DSC_0001.dng"]);

    // Same photo at the new path: its rating and collection kept, nothing missing.
    const solo = await detail(soloId);
    expect(solo.image_path).toBe(path.join(out, "solo.jpg"));
    expect(solo.app_rating).toBe(4);
    expect(solo.exists_on_disk).toBeTruthy();
    const members = await w().evaluate((id) => window.mediaWorkspace.browseCollection(id, { limit: 50 }), collectionId);
    expect(members.map((row) => row.asset_id).sort()).toEqual([photoId, soloId].sort());
    const missing = await w().evaluate(() => window.mediaWorkspace.browseImages({ status: "missing", limit: 50 }));
    expect(missing.filter((row) => String(row.image_path || "").startsWith(root))).toEqual([]);
    // The card follows without a reload.
    await expect(card(soloId)).toHaveAttribute("data-image-path", path.join(out, "solo.jpg"), { timeout: 15_000 });
  });

  // The two items made the menu taller: in a small window its last items sit
  // near the bottom, and a submenu opening there went past the window's edge
  // (Windows CI's 1024×720 window, 80-nested-folders). A submenu stays inside.
  test("in a small window a submenu stays inside it, every entry reachable", async () => {
    const names = Array.from({ length: 12 }, (_, i) => `Shelf ${String(i + 1).padStart(2, "0")}`);
    await w().evaluate(async (list) => {
      for (const name of list) await window.mediaWorkspace.createCollection(name, "manual");
    }, names);
    // As small as the window goes: its minimum size holds it there.
    await ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(800, 500));
    await w().reload();
    await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
    await w().locator(`[data-collection-id='${collectionId}']`).click();
    await expect(card(soloId)).toBeVisible({ timeout: 15_000 });

    // Near the photo's right and bottom edges: the menu opens to the left
    // and is pushed up, its last items low in the window.
    const box = await card(soloId).boundingBox();
    await card(soloId).click({ button: "right", position: { x: box.width - 6, y: box.height - 6 } });
    await w().getByRole("button", { name: "Add to Collection", exact: true }).hover();
    const submenu = w().locator("[data-submenu='true']");
    await expect(submenu).toBeVisible();
    const view = await w().evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
    const sub = await submenu.boundingBox();
    expect(sub.y).toBeGreaterThanOrEqual(0);
    expect(sub.y + sub.height).toBeLessThanOrEqual(view.height);
    expect(sub.x).toBeGreaterThanOrEqual(0);
    expect(sub.x + sub.width).toBeLessThanOrEqual(view.width);

    await submenu.getByRole("button", { name: "Shelf 12", exact: true }).click();
    const shelf = await w().evaluate(async () => (await window.mediaWorkspace.listCollections()).find((c) => c.name === "Shelf 12").collection_id);
    await expect.poll(() => w().evaluate((id) => window.mediaWorkspace.browseCollection(id, { limit: 10 }).then((rows) => rows.map((row) => row.asset_id)), shelf)).toEqual([soloId]);
  });

  test("a source the app cannot remove after relinking stays on disk and the move is reported as incomplete", async () => {
    const source = path.join(root, "Solo", "solo.jpg");
    const out = path.join(root, "Again");
    await ctx.app.evaluate((_, source) => {
      const io = process.getBuiltinModule("node:fs").promises;
      const unlink = io.unlink;
      io.unlink = async (file) => {
        if (file === source) throw Object.assign(new Error("busy"), { code: "EBUSY" });
        return unlink(file);
      };
    }, source);
    await pickFolder(out);
    await card(soloId).click();
    await fromGalleryMenu(soloId, "Move Files To…");
    await expect(toasts().filter({ hasText: "Move incomplete" })).toBeVisible({ timeout: 15_000 });
    await expect(toasts().filter({ hasText: "1 file may be in both folders" })).toBeVisible();
    const target = path.join(out, "solo.jpg");
    expect(fs.readFileSync(target)).toEqual(fs.readFileSync(source));
    await expect(card(soloId)).toHaveAttribute("data-image-path", target);
    expect((await detail(soloId)).app_rating).toBe(4);
  });
});
