// An agent shows photos in the app (MCP show_in_app) while the gallery is
// zoomed out to the contact sheet: the sheet stays, still with every photo of
// the library, and goes to the ones shown. It was left with the pages the
// reveal had read on its way to them, 180 photos or a few times that, and
// loads no more by itself. From a folder it opens the whole library, as it
// does from the cards.
//
// The library is 414 photos, more than two pages of 180. Sorted by import,
// the bursts come first and the ten seeded photos last.
const { test, expect } = require("@playwright/test");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { launchApp, closeApp, showContactSheet, callToolOk, waitForMcp } = require("./helpers/app");
const { devPython } = require("../electron/sidecar/transport");

let ctx, order;
const grid = () => ctx.window.getByTestId("gallery-scroll");
const sheet = () => ctx.window.getByTestId("contact-sheet");
const show = (ids) => callToolOk(ctx.mcpPort, "show_in_app", { asset_ids: ids });

test.beforeEach(async () => {
  ctx = await launchApp({
    testName: "reveal-in-sheet",
    prepareCatalog(catalog) {
      execFileSync(devPython(process.platform), [path.resolve("e2e/fixtures/seed-show-in-all-assets.py"), catalog]);
      execFileSync("sqlite3", [path.join(catalog, "catalog.sqlite3"), `
        INSERT INTO collections (collection_id, name, kind) VALUES ('few233', 'Few 233', 'manual');
        INSERT INTO collection_items (collection_id, asset_id, added_at)
          SELECT 'few233', asset_id, '2022-11-03 14:00:00' FROM assets WHERE asset_id LIKE 'burst-%' LIMIT 20;
      `]);
    },
  });
  await waitForMcp(ctx.mcpPort);
  await expect(grid()).toHaveAttribute("data-count", "180");
  order = await ctx.window.evaluate(() => window.mediaWorkspace.browseImages({ status: "all", sort: "imported-desc", limit: 500 })
    .then((rows) => rows.map((row) => row.asset_id)));
  expect(order).toHaveLength(414);
});

test.afterEach(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

// The sheet with the whole library, on the photos shown: the first of them is
// the primary one, and the sheet is scrolled to it.
async function expectShownInWholeSheet(ids) {
  await expect(grid()).toHaveAttribute("data-primary", ids[0]);
  await expect(grid()).toHaveAttribute("data-selected-count", String(ids.length));
  await expect(sheet()).toBeVisible();
  await expect(grid()).toHaveAttribute("data-count", "414");
}

test("showing photos in the open sheet keeps every photo in it", async () => {
  await showContactSheet(ctx.window, 96);
  await expect(grid()).toHaveAttribute("data-count", "414");
  for (const ids of [[order[2], order[5]], [order[413]]]) {
    const result = await show(ids);
    expect(result).toMatchObject({ found: ids, missing: [] });
    await expectShownInWholeSheet(ids);
  }
  // The last photo of the library: the sheet went to its end. In a small window
  // (GitHub's Windows) all of it is on screen, and it is there already.
  await expect.poll(() => grid().evaluate((el) => (el.scrollHeight - el.scrollTop - el.clientHeight) / el.clientHeight)).toBeLessThan(0.5);
});

test("showing photos from the sheet of a collection opens the whole library in it", async () => {
  await ctx.window.getByTestId("sidebar-folder-scroll").locator('[data-collection-id="few233"]').click();
  await expect(grid()).toHaveAttribute("data-count", "20");
  await showContactSheet(ctx.window, 96);
  const result = await show([order[3]]);
  expect(result).toMatchObject({ found: [order[3]], missing: [] });
  await expectShownInWholeSheet([order[3]]);
});
