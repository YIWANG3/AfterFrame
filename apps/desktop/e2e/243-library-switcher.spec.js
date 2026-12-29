// The library's name at the top of the sidebar opens a panel with the other
// libraries, and a press on one switches to it. The full history is 222's.

const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");
const { sqlite } = require("./helpers/sqlite");

let ctx;
let trip;
let gone;
const w = () => ctx.window;
const name = () => w().getByTestId("library-switcher");
const panel = () => w().getByTestId("library-panel");
const row = (library) => panel().locator("[data-library-row]").filter({ hasText: library });
const cards = () => galleryCards(w());
async function switchTo(library, count) {
  await name().click();
  await row(library).click();
  await expect(panel()).toHaveCount(0);
  await expect(name()).toContainText(library, { timeout: 15_000 });
  await expect(cards()).toHaveCount(count, { timeout: 15_000 });
}

test.beforeAll(async () => {
  ctx = await launchApp({
    testName: "library-switcher",
    // A second library with fewer photos, and one whose folder is no longer there.
    prepareCatalog(catalogDir) {
      const root = path.dirname(catalogDir);
      trip = path.join(root, "Trip.afcatalog");
      gone = path.join(root, "Old Drive.afcatalog");
      fs.cpSync(catalogDir, trip, { recursive: true });
      sqlite(path.join(trip, "catalog.sqlite3"),
        `CREATE TEMP TABLE out AS SELECT image_asset_id AS id FROM image_lookup_registry ORDER BY image_path LIMIT 4;
         DELETE FROM image_lookup_registry WHERE image_asset_id IN (SELECT id FROM out);
         DELETE FROM preview_entries WHERE asset_id IN (SELECT id FROM out);
         DELETE FROM assets WHERE asset_id IN (SELECT id FROM out);`);
      fs.mkdirSync(path.join(root, "afterframe"), { recursive: true });
      fs.writeFileSync(path.join(root, "afterframe", "settings.json"), JSON.stringify({
        catalogHistory: [{ path: catalogDir, opened: 3000 }, { path: trip, opened: 2000 }, { path: gone, opened: 1000 }],
      }));
    },
  });
  await expect(cards()).toHaveCount(14, { timeout: 30_000 });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

test("only the open library is at the top; the panel switches to another one and back", async () => {
  await expect(name()).toContainText("test-catalog");
  await expect(name()).not.toContainText(".afcatalog");
  // No button for another one, by its text or its label.
  await expect(w().getByRole("button", { name: /Trip|Old Drive/ })).toHaveCount(0);
  await switchTo("Trip", 10);
  // The picture of the old grid, held up while the new one loads, is gone too.
  await expect(w().locator('[data-gallery-item="copy"]')).toHaveCount(0);
  await switchTo("test-catalog", 14);
});

test("the panel lists the others with their counts, by pointer or by arrow keys", async () => {
  // Trip's count is noted a moment after it has loaded.
  await switchTo("Trip", 10);
  await expect.poll(() => w().evaluate(async (dir) => (await window.mediaWorkspace.catalogHistory({ action: "overview" })).find((one) => one.path === dir)?.count, trip)).toBe(10);
  await switchTo("test-catalog", 14);

  await name().click();
  await expect(name()).toHaveAttribute("aria-expanded", "true");
  await expect(row("Trip")).toContainText("10 items");
  // Not the one that is open: that is the panel's head.
  await expect(row("test-catalog")).toHaveCount(0);
  await w().keyboard.press("ArrowDown");
  await expect(row("Trip")).toBeFocused();
  await w().keyboard.press("ArrowDown");
  await expect(row("Old Drive")).toBeFocused();
  await w().keyboard.press("ArrowUp");
  await w().keyboard.press("Enter");
  await expect(panel()).toHaveCount(0);
  await expect(name()).toContainText("Trip", { timeout: 15_000 });
  await expect(cards()).toHaveCount(10, { timeout: 15_000 });
  await switchTo("test-catalog", 14);
});

test("a library that is gone says so and asks where it is; the open one stays", async () => {
  await name().click();
  await expect(row("Old Drive")).toContainText("Not found. Click to locate it");
  await ctx.app.evaluate(({ dialog }) => {
    globalThis.__asked = 0;
    dialog.showOpenDialog = async () => { globalThis.__asked += 1; return { canceled: true, filePaths: [] }; };
  });
  await row("Old Drive").click();
  await expect.poll(() => ctx.app.evaluate(() => globalThis.__asked)).toBe(1);
  await expect(name()).toContainText("test-catalog");
  await expect(cards()).toHaveCount(14);
  expect(fs.existsSync(gone)).toBe(false);
  await w().keyboard.press("Escape");
  await expect(panel()).toHaveCount(0);
  await expect(name(), "clicked, it keeps no focus").not.toBeFocused();

  // Opened from the keyboard, it is where the keyboard comes back to.
  await name().focus();
  await w().keyboard.press("Enter");
  await expect(panel()).toBeVisible();
  await w().keyboard.press("Escape");
  await expect(panel()).toHaveCount(0);
  await expect(name()).toBeFocused();

  // The rest of the history is one press further.
  await name().click();
  await w().getByTestId("library-all").click();
  await expect(panel()).toHaveCount(0);
  await expect(w().getByRole("dialog", { name: "All Catalogs" })).toBeVisible();
  await w().keyboard.press("Escape");
});
