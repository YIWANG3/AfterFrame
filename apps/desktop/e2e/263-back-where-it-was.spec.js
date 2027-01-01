// The app opens where it was left (src/hooks/lastPlace.js): a collection, a
// folder on disk, a person, a view of the library or a page such as Tags. Only
// the place: what narrowed it is not remembered. Per library. What is gone
// since opens All Assets without a word, and so does a start with photos to
// open, which come in there. The folders on disk are open and closed as they
// were left, all of them.

const { test, expect } = require("@playwright/test");
const path = require("node:path");
const { launchApp, closeApp, collectCoverage, callToolOk, galleryCards, lacks } = require("./helpers/app");
const { cloneAssets } = require("./helpers/clone-assets");
const { writeUniqueJpeg } = require("./helpers/images");

test.describe.configure({ mode: "serial" });

let ctx;
const w = () => ctx.window;
const cards = () => galleryCards(w());
const title = () => w().getByTestId("gallery-title");
const sidebar = () => w().getByRole("navigation");
const entry = (name) => sidebar().getByRole("button", { name });
const css = (value) => value.replace(/[\\"]/g, "\\$&");
const folderRow = (dir) => w().locator(`[data-disk-folder="${css(dir)}"]`);
// The dev build's Design System button floats over the sidebar's bottom left,
// where a folder's chevron can sit: the toggle is clicked as an event.
const toggle = (dir) => w().locator(`[data-disk-folder-toggle="${css(dir)}"]`).dispatchEvent("click");
const toasts = () => w().getByTestId("toast-card");

async function restart(options = {}) {
  await collectCoverage(ctx.app);
  await ctx.app.close();
  ctx = await launchApp({ reuseUserDataDir: ctx.userDataDir, keepCatalog: true, ...options });
}
// All Assets, with every photo of it.
async function atAllAssets(count) {
  await expect(title()).toHaveText("All Assets", { timeout: 15_000 });
  await expect(cards()).toHaveCount(count, { timeout: 15_000 });
}

test.describe("in a library of photos", () => {
  let dirs;
  let total;
  let tripIds;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    ctx = await launchApp({
      testName: "last-place",
      prepareCatalog(dir) {
        const year = path.join(dir, "shoots", "2026");
        dirs = { year, japan: path.join(year, "Japan"), kyoto: path.join(year, "Japan", "Kyoto"), lima: path.join(year, "Lima"), south: path.join(year, "Lima", "South") };
        cloneAssets(dir, ["year-1"], { dir: dirs.year });
        cloneAssets(dir, ["japan-1", "japan-2"], { dir: dirs.japan });
        cloneAssets(dir, ["kyoto-1", "kyoto-2", "kyoto-3"], { dir: dirs.kyoto });
        cloneAssets(dir, ["lima-1"], { dir: dirs.lima });
        cloneAssets(dir, ["south-1"], { dir: dirs.south });
      },
    });
    await expect(cards().first()).toBeVisible({ timeout: 15_000 });
    const rows = await w().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 1000 }));
    total = rows.length;
    tripIds = rows.slice(0, 2).map((row) => row.asset_id);
    await callToolOk(ctx.mcpPort, "update_assets", { asset_ids: tripIds, rating: 4 });
    const { collection_id: trips } = await callToolOk(ctx.mcpPort, "manage_collections", { action: "create", name: "Trips" });
    await callToolOk(ctx.mcpPort, "manage_collections", { action: "add_items", collection_id: trips, asset_ids: tripIds });
    await callToolOk(ctx.mcpPort, "manage_collections", { action: "create", name: "Best", rules: { rating_min: 4 } });
    await expect(entry(/^Trips/)).toBeVisible({ timeout: 15_000 });
  });

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    ctx = null;
  });

  test("the first start is on All Assets", async () => {
    await atAllAssets(total);
  });

  test("a collection, without the search it was narrowed by", async () => {
    await entry(/^Trips/).click();
    await expect(title()).toHaveText("Trips");
    await expect(cards()).toHaveCount(2);
    await w().getByTestId("search-box").locator("input").first().fill("nothing-is-called-this");
    await expect(cards()).toHaveCount(0);
    await restart();
    await expect(title()).toHaveText("Trips", { timeout: 15_000 });
    await expect(cards()).toHaveCount(2, { timeout: 15_000 });
    await expect(w().getByTestId("search-box").locator("input").first()).toHaveValue("");
    await expect(toasts()).toHaveCount(0);
  });

  test("All Assets doesn't show on the way there", async () => {
    await w().addInitScript(() => {
      window.seenOnTheWay = [];
      const look = () => {
        const text = document.querySelector("[data-testid='gallery-title']")?.textContent ?? "";
        const shown = document.querySelectorAll("[data-gallery-item='true']").length;
        const seen = `${text}:${shown > 2 ? "many" : shown}`;
        if (window.seenOnTheWay.at(-1) !== seen) window.seenOnTheWay.push(seen);
      };
      new MutationObserver(look).observe(document, { childList: true, subtree: true, characterData: true });
    });
    await w().reload();
    await expect(title()).toHaveText("Trips", { timeout: 15_000 });
    await expect(cards()).toHaveCount(2, { timeout: 15_000 });
    const seen = await w().evaluate(() => window.seenOnTheWay);
    expect(seen.filter((entryOf) => !/^(Trips)?:[0-2]$/.test(entryOf)), seen.join(" → ")).toEqual([]);
  });

  test("a smart collection, and a view of the library", async () => {
    await w().locator("[data-smart-collection]").filter({ hasText: "Best" }).click();
    await expect(title()).toHaveText("Best");
    await restart();
    await expect(title()).toHaveText("Best", { timeout: 15_000 });
    await expect(cards()).toHaveCount(2, { timeout: 15_000 });
    await entry(/^Rated/).click();
    await expect(title()).toHaveText("Rated");
    await restart();
    await expect(title()).toHaveText("Rated", { timeout: 15_000 });
    await expect(cards()).toHaveCount(2, { timeout: 15_000 });
  });

  test("a page", async () => {
    for (const name of ["Tags", "Discover"]) {
      await entry(name).click();
      await expect(w().getByRole("heading", { name, exact: true }).first()).toBeVisible();
      await restart();
      await expect(w().getByRole("heading", { name, exact: true }).first()).toBeVisible({ timeout: 15_000 });
      await expect(title()).toHaveCount(0);
    }
    // And out of it, to a gallery that is read for the first time.
    await entry(/^All Assets/).click();
    await atAllAssets(total);
  });

  test("the folders on disk are open and closed as they were left", async () => {
    await expect(folderRow(dirs.japan)).toHaveCount(0);
    if (await folderRow(dirs.year).count() === 0) {
      // Under the folder the library's own photos share with these.
      while (await folderRow(dirs.year).count() === 0) {
        const above = await w().locator("[data-disk-folder-toggle][aria-expanded='false']").evaluateAll((all) => all.map((one) => one.dataset.diskFolderToggle));
        await toggle(above.find((dir) => dirs.year.startsWith(dir + path.sep)));
        await w().waitForTimeout(100);
      }
    }
    await toggle(dirs.year);
    await expect(folderRow(dirs.japan)).toBeVisible();
    await toggle(dirs.japan);
    await expect(folderRow(dirs.kyoto)).toBeVisible();
    await expect(folderRow(dirs.south)).toHaveCount(0);
    await restart();
    await expect(folderRow(dirs.kyoto)).toBeVisible({ timeout: 15_000 });
    await expect(folderRow(dirs.lima)).toBeVisible();
    await expect(folderRow(dirs.south)).toHaveCount(0);
  });

  test("a folder on disk, in a tree left closed above it", async () => {
    await folderRow(dirs.kyoto).click();
    await expect(title()).toHaveText("Kyoto");
    await expect(cards()).toHaveCount(3);
    await toggle(dirs.japan);
    await expect(folderRow(dirs.kyoto)).toHaveCount(0);
    await restart();
    await expect(title()).toHaveText("Kyoto", { timeout: 15_000 });
    await expect(cards()).toHaveCount(3, { timeout: 15_000 });
    await expect(folderRow(dirs.japan)).toBeVisible();
    await expect(folderRow(dirs.kyoto)).toHaveCount(0);
    // Opened by the user, its row is brought into view, as ever.
    await entry(/^All Assets/).click();
    await atAllAssets(total);
    await cards().first().waitFor();
    const kyoto = await w().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 1000 })
      .then((rows) => rows.find((row) => row.stem === "kyoto-1").asset_id));
    await w().locator(`[data-gallery-item='true'][data-asset-id='${kyoto}']`).click();
    await w().getByTestId("inspector-folder").click();
    await expect(title()).toHaveText("Kyoto");
    await expect(folderRow(dirs.kyoto)).toBeVisible();
  });

  test("a folder whose photos are gone: All Assets, without a word", async () => {
    await expect(title()).toHaveText("Kyoto");
    const ids = await w().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 1000 })
      .then((rows) => rows.filter((row) => row.stem.startsWith("kyoto-")).map((row) => row.asset_id)));
    expect(ids).toHaveLength(3);
    const catalog = ctx.catalogDir;
    await collectCoverage(ctx.app);
    await ctx.app.close();
    const { sqlite } = require("./helpers/sqlite");
    const list = ids.map((id) => `'${id}'`).join(",");
    sqlite(path.join(catalog, "catalog.sqlite3"), `
      DELETE FROM preview_entries WHERE asset_id IN (${list});
      DELETE FROM image_lookup_registry WHERE image_asset_id IN (${list});
      DELETE FROM assets WHERE asset_id IN (${list});`);
    ctx = await launchApp({ reuseUserDataDir: ctx.userDataDir, keepCatalog: true });
    total -= 3;
    await atAllAssets(total);
    await expect(toasts()).toHaveCount(0);
  });

  test("another library starts on its own place, and this one is still on its own", async () => {
    await entry(/^Trips/).click();
    await expect(title()).toHaveText("Trips");
    await restart({ catalogFixture: "empty" });
    await expect(w().getByText("No indexed assets yet")).toBeVisible({ timeout: 15_000 });
    await expect(title()).toHaveText("All Assets");
    await entry("Tags").click();
    await expect(w().getByRole("heading", { name: "Tags", exact: true }).first()).toBeVisible();
    await restart();
    await expect(title()).toHaveText("Trips", { timeout: 15_000 });
    await expect(cards()).toHaveCount(2, { timeout: 15_000 });
  });

  test("a start with a photo to open is on All Assets, where it comes in", async () => {
    await expect(title()).toHaveText("Trips");
    const photo = path.join(ctx.userDataDir, "opened.jpg");
    await writeUniqueJpeg(photo);
    await restart({
      mainPreload: path.join(__dirname, "helpers", "open-a-file-at-launch.cjs"),
      env: { AFTERFRAME_E2E_OPEN: photo },
    });
    total += 1;
    await atAllAssets(total);
  });
});

test.describe("a person", () => {
  test.skip(lacks("people"), "people recognition is macOS-only for now (electron/capabilities.js)");

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  });

  test("their photos, under their name", async () => {
    ctx = await launchApp({ testName: "last-person", catalogFixture: "people" });
    await entry("People & Pets").click();
    await w().getByRole("button", { name: "Open Lin Xi in the library" }).click();
    await w().getByRole("button", { name: "View photos" }).click();
    await expect(title()).toHaveText("Lin Xi");
    await expect(cards().first()).toBeVisible();
    const photos = await cards().count();
    await restart({ catalogFixture: "people" });
    await expect(title()).toHaveText("Lin Xi", { timeout: 15_000 });
    await expect(cards()).toHaveCount(photos, { timeout: 15_000 });
  });
});
