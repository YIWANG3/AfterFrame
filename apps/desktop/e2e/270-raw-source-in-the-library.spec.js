// One folder, imported and added as a RAW source: what a user with RAW+JPG
// folders did, to have 6,700 photos of 15,000 and 5,000 near-duplicates
// (docs/raw-source-management.md). Import first: the JPGs were recorded a
// second time, and showed without the ratings and collections they had. RAW
// source first: the RAWs never came in. In both, a JPG was the look-alike of
// its own RAW.
//
// Two RAW+JPG pairs (fixtures/raw), a JPG and a RAW on their own: four photos.
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { launchApp, closeApp, byImagePath, importThroughToolbar, galleryCards, callToolOk, waitForMcp } = require("./helpers/app");
const { writeUniqueJpeg, writeSyntheticDng } = require("./helpers/images");
const { sqlite } = require("./helpers/sqlite");
const { devPython } = require("../electron/sidecar/transport");

const RAW_FIXTURES = path.join(__dirname, "fixtures", "raw");
const SHOWN = ["luna-evening.jpg", "luna-morning.jpg", "only-a-raw.dng", "single.jpg"];

test.describe("a folder that is both imported and a RAW source", () => {
  test.describe.configure({ mode: "serial" });
  let ctx, root, trip;

  const w = () => ctx.window;
  const tool = (name, args) => callToolOk(ctx.mcpPort, name, args);
  const card = (name) => w().locator(`[data-gallery-item='true']${byImagePath(path.join(trip, name))}`);
  const allAssets = () => w().getByRole("button", { name: /^All Assets/ });
  const collection = (name) => w().getByTestId("sidebar-folder-scroll").locator("[data-collection-id]")
    .filter({ has: w().locator("span.truncate", { hasText: new RegExp(`^${name}$`) }) });
  const catalog = (sql) => sqlite(path.join(ctx.catalogDir, "catalog.sqlite3"), sql);
  const status = () => w().evaluate(() => window.mediaWorkspace.getImportStatus());
  const photos = async () => {
    const rows = await w().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 200 }));
    return Object.fromEntries(rows.map((row) => [path.basename(row.image_path), row]));
  };
  // The import after `previous` has ended.
  const finished = async (previous) => {
    await expect.poll(async () => {
      const job = await status();
      return job?.jobId && job.jobId !== previous && !job.running ? job.status : null;
    }, { timeout: 90_000 }).toBe("succeeded");
  };
  async function importTrip(folder = trip) {
    const before = (await status())?.jobId ?? null;
    await importThroughToolbar(ctx.app, w(), [folder]);
    await finished(before);
  }
  async function addTripAsRawSource(folder = trip) {
    const before = (await status())?.jobId ?? null;
    await ctx.app.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
    }, folder);
    await w().locator(".app-toolbar button").first().click();
    await w().locator(".app-toolbar").first().getByRole("button", { name: "Add Raw Sources", exact: true }).click();
    await finished(before);
  }
  async function expectFourPhotosAndNoLookalikes() {
    await expect(allAssets()).toContainText("4", { timeout: 15_000 });
    await expect(galleryCards(w())).toHaveCount(4, { timeout: 15_000 });
    for (const name of SHOWN) await expect(card(name)).toBeVisible();
    await expect.poll(() => galleryCards(w()).locator("img").evaluateAll(
      (all) => all.length >= 4 && all.every((img) => img.complete && img.naturalWidth > 0),
    ), { timeout: 15_000 }).toBe(true);
    expect(Object.keys(await photos()).sort()).toEqual(SHOWN);
    // The RAWs are in the library too, two of them shown with their JPGs; and
    // the app has compared all six files with one another, without being asked
    // (12345 is the hash the seed gives the second records, and the RAWs
    // grouped with them).
    expect(catalog("SELECT COUNT(*) FROM raw_pairs WHERE state = 'paired'")).toBe("2");
    expect(catalog("SELECT COUNT(*) FROM image_lookup_registry")).toBe("6");
    // The source was read: exports are matched from all six.
    expect(catalog(
      "SELECT COUNT(*) FROM raw_metadata_cache AS cache JOIN image_lookup_registry ON image_path = path AND image_asset_id = cache.raw_asset_id",
    )).toBe("6");
    await expect.poll(() => catalog(
      "SELECT COUNT(*) FROM image_lookup_registry JOIN asset_visual ON asset_id = image_asset_id WHERE phash != 12345",
    ), { timeout: 60_000 }).toBe("6");
    expect((await tool("list_lookalikes", {})).group_count).toBe(0);
    await expect(w().getByRole("button", { name: /^Look-alikes/ })).toHaveCount(0);
  }
  async function launch(options) {
    ctx = await launchApp({ testName: "raw-source-in-the-library", catalogFixture: "empty", ...options });
    await waitForMcp(ctx.mcpPort);
  }

  test.beforeAll(async () => {
    root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "af-source-and-import-")));
    trip = path.join(root, "Trip");
    fs.mkdirSync(trip);
    for (const name of ["luna-morning.dng", "luna-morning.jpg", "luna-evening.dng", "luna-evening.jpg"]) {
      fs.copyFileSync(path.join(RAW_FIXTURES, name), path.join(trip, name));
    }
    await writeUniqueJpeg(path.join(trip, "single.jpg"));
    await writeSyntheticDng(path.join(trip, "only-a-raw.dng"), { width: 1024, height: 576, previewWidth: 800, previewHeight: 450 });
  });
  test.afterEach(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    ctx = null;
  });
  test.afterAll(() => {
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  test("added as a RAW source first, it is imported whole", async () => {
    test.setTimeout(180_000);
    await launch();
    await expect(w().getByText("No indexed assets yet")).toBeVisible({ timeout: 15_000 });
    await addTripAsRawSource();
    await expect(galleryCards(w())).toHaveCount(0);
    await importTrip();
    await expectFourPhotosAndNoLookalikes();
  });

  test("the folder above is added as a RAW source: what wasn't imported of it stays out", async () => {
    test.setTimeout(180_000);
    const above = path.join(root, "Above");
    for (const [folder, name] of [["Imported", "luna-morning"], ["Not imported", "luna-evening"]]) {
      fs.mkdirSync(path.join(above, folder), { recursive: true });
      for (const ending of [".dng", ".jpg"]) fs.copyFileSync(path.join(RAW_FIXTURES, name + ending), path.join(above, folder, name + ending));
    }
    await launch();
    await expect(w().getByText("No indexed assets yet")).toBeVisible({ timeout: 15_000 });
    await importTrip(path.join(above, "Imported"));
    await expect(galleryCards(w())).toHaveCount(1, { timeout: 15_000 });
    await tool("update_assets", { asset_ids: [(await photos())["luna-morning.jpg"].asset_id], rating: 4 });
    await addTripAsRawSource(above);
    // All four were read, and two are photos still.
    await expect.poll(() => catalog("SELECT COUNT(*) FROM raw_metadata_cache"), { timeout: 15_000 }).toBe("4");
    expect(catalog("SELECT COUNT(*) FROM image_lookup_registry")).toBe("2");
    await expect(allAssets()).toContainText("1", { timeout: 15_000 });
    await expect(galleryCards(w())).toHaveCount(1);
    expect(Object.values(await photos()).map((row) => [path.basename(row.image_path), row.app_rating])).toEqual([["luna-morning.jpg", 4]]);
  });

  test("added as a RAW source later, its photos keep what they were given; a library where they lost it has it back", async () => {
    test.setTimeout(240_000);
    await launch();
    await expect(w().getByText("No indexed assets yet")).toBeVisible({ timeout: 15_000 });
    await importTrip();
    await expect(galleryCards(w())).toHaveCount(4, { timeout: 15_000 });
    const given = ["luna-morning.jpg", "single.jpg"];
    const before = await photos();
    const ids = given.map((name) => before[name].asset_id);
    await tool("update_assets", { asset_ids: ids, rating: 4, add_tags: ["harbour"] });
    const made = await tool("manage_collections", { action: "create", name: "Best" });
    await tool("manage_collections", { action: "add_items", collection_id: made.collection_id, asset_ids: ids });
    await expect(collection("Best")).toContainText("2", { timeout: 15_000 });

    const expectWhatTheyWereGiven = async () => {
      await expectFourPhotosAndNoLookalikes();
      const now = await photos();
      expect(given.map((name) => [now[name].asset_id, now[name].app_rating])).toEqual(ids.map((id) => [id, 4]));
      await expect(collection("Best")).toContainText("2", { timeout: 15_000 });
      await collection("Best").click();
      await expect(galleryCards(w())).toHaveCount(2, { timeout: 15_000 });
      for (const name of given) await expect(card(name)).toBeVisible();
      await card("single.jpg").click();
      await expect(w().getByTestId("inspector-asset-title")).toHaveText("single.jpg");
      for (const id of ids) expect((await tool("get_asset", { asset_id: id })).tags).toEqual(["harbour"]);
      await allAssets().click();
    };
    await addTripAsRawSource();
    await expectWhatTheyWereGiven();

    // The same library as 0.6.3 would have left it, opened by this version.
    const { userDataDir, catalogDir } = ctx;
    await closeApp(ctx.app, null);
    ctx = null;
    execFileSync(devPython(process.platform), [
      path.join(__dirname, "fixtures/seed-raw-source-twins.py"), catalogDir, ...["luna-morning.jpg", "luna-evening.jpg", "single.jpg"].map((name) => path.join(trip, name)),
    ]);
    expect(sqlite(path.join(catalogDir, "catalog.sqlite3"), "SELECT COUNT(*) FROM asset_visual WHERE phash = 12345")).toBe("5");
    await launch({ reuseUserDataDir: userDataDir, keepCatalog: true, mainPreload: path.join(__dirname, "helpers", "hold-summary.cjs") });
    // That takes a while in a large library, which is no time to say there is none.
    await expect(w().getByText("Opening catalog…")).toBeVisible();
    await expect(w().getByText("No catalog yet")).toHaveCount(0);
    await expect(allAssets()).toHaveText("All Assets");
    await ctx.app.evaluate(() => globalThis.answerSummary());
    await expect(w().getByText("Opening catalog…")).toHaveCount(0);
    await expectWhatTheyWereGiven();
  });
});
