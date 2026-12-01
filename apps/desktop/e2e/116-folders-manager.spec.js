// The manager page's Folders tab (DiskFoldersManager.jsx): the folders on disk
// as the Collections tab shows collections. Every folder shows, one with only
// folders inside too; a click selects (⌘ for more), a double click opens; a
// selection is synced, saved as collections and removed from the library in
// one go, each photo counted once; the list view says how many are missing;
// level by level, a double click goes inside and ⌘↑ comes back up.
//
// Only fresh temp files are touched; the committed fixtures never are.

const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launchApp, closeApp, importThroughToolbar, galleryCards } = require("./helpers/app");
const { writeUniqueJpeg } = require("./helpers/images");

test.describe("the folders tab", () => {
  test.describe.configure({ mode: "serial" });
  let ctx, root, year, tokyo, kyoto;

  const w = () => ctx.window;
  const css = (value) => value.replace(/[\\"]/g, "\\$&");
  const card = (dir) => w().locator(`[data-manager-folder="${css(dir)}"]`);
  const bar = () => w().getByTestId("manager-selection-bar");
  const rows = async () => (await w().evaluate(() => window.mediaWorkspace.browseImages({ status: "all", limit: 1000 })))
    .filter((row) => String(row.image_path || "").startsWith(root));
  const importDone = () => expect.poll(
    () => w().evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running)),
    { timeout: 60_000, intervals: [250] },
  ).toBe(false);
  const mod = process.platform === "darwin" ? "Meta" : "Control";

  async function openFoldersTab() {
    await w().getByTestId("sidebar-more-folders").click();
    await w().locator("[data-section-more-menu] [data-menu-item='manage']").click();
    await expect(w().getByTestId("manager-tab-folders")).toHaveAttribute("aria-selected", "true");
  }

  test.beforeAll(async () => {
    test.setTimeout(150_000);
    // Shoots/2026 holds no photo itself, only Tokyo (2) and Kyoto (1).
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-manager-")));
    year = path.join(root, "Shoots", "2026");
    tokyo = path.join(year, "Tokyo");
    kyoto = path.join(year, "Kyoto");
    fs.mkdirSync(tokyo, { recursive: true });
    fs.mkdirSync(kyoto, { recursive: true });
    await writeUniqueJpeg(path.join(tokyo, "Manager_a.jpg"));
    await writeUniqueJpeg(path.join(tokyo, "Manager_b.jpg"));
    await writeUniqueJpeg(path.join(kyoto, "Manager_c.jpg"));
    ctx = await launchApp({ testName: "folders-manager" });
    await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
    await importThroughToolbar(ctx.app, w(), [path.join(root, "Shoots")]);
    await expect.poll(async () => (await rows()).length, { timeout: 90_000 }).toBe(3);
    await importDone();
    await openFoldersTab();
  });

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  test("every folder shows, one that only holds folders too, with its photos' count and covers", async () => {
    // 2026 was left off before: it holds no photo of its own.
    await expect(card(year)).toBeVisible({ timeout: 15_000 });
    await expect(card(year).locator("[data-folder-meta]")).toHaveText(/^3 items/);
    await expect(card(tokyo).locator("[data-folder-location]")).toHaveText("2026");
    // The covers come with the list, all at once (db/folders.py), not one
    // card at a time: the newest three, as soon as their previews are made.
    await expect.poll(async () => {
      const { folders } = await w().evaluate(() => window.mediaWorkspace.listFolders());
      return folders.find((folder) => folder.path === year)?.cover_preview_paths?.length;
    }, { timeout: 60_000 }).toBe(3);
  });

  test("a click selects, ⌘ adds, a folder inside a chosen one is not counted twice; Escape clears", async () => {
    await card(tokyo).click();
    await expect(card(tokyo)).toHaveAttribute("data-selected", "true");
    await expect(bar()).toContainText("1 folder selected · 2 photos");
    // Still on the page: a click no longer opens the folder.
    await expect(w().locator("[data-manager-page='folders']")).toBeVisible();
    await card(kyoto).click({ modifiers: [mod] });
    await expect(bar()).toContainText("2 folders selected · 3 photos");
    await card(year).click({ modifiers: [mod] });
    await expect(bar()).toContainText("3 folders selected · 3 photos");
    await w().keyboard.press("Escape");
    await expect(bar()).toHaveCount(0);
  });

  test("the list view says what is missing; the status filter finds those folders", async () => {
    fs.rmSync(path.join(tokyo, "Manager_b.jpg"));
    await card(tokyo).click();
    await w().getByTestId("manager-sync-selected").click();
    await expect(w().getByText("Synced “Tokyo”")).toBeVisible({ timeout: 15_000 });
    await expect(card(tokyo).locator("[data-folder-missing-count]")).toHaveText("1 missing", { timeout: 15_000 });
    await importDone();

    await w().getByRole("button", { name: "List", exact: true }).click();
    const list = w().getByTestId("manager-folder-list");
    await expect(list).toBeVisible();
    await expect(card(year).locator("[data-column='missing']")).toHaveText("1");
    await expect(card(kyoto).locator("[data-column='missing']")).toHaveText("0");
    await expect(card(year).locator("[data-folder-path]")).toHaveAttribute("title", year);
    // Sorted by most missing from its header.
    await list.locator("[data-sort-column='missing']").click();
    const order = await list.locator("tr[data-manager-folder]").evaluateAll((trs) => trs.map((tr) => tr.dataset.managerFolder));
    expect(order.indexOf(year)).toBeLessThan(order.indexOf(kyoto));
    expect(order.indexOf(tokyo)).toBeLessThan(order.indexOf(kyoto));

    await w().getByTestId("manager-filters-toggle").click();
    await w().getByTestId("manager-facet-status").getByRole("button").first().click();
    await w().locator("[data-facet-option='missing']").click();
    await w().keyboard.press("Escape");
    await expect(list.locator("tr[data-manager-folder]")).toHaveCount(2);
    await w().getByTestId("manager-filter-bar").getByRole("button", { name: /^Clear/ }).click();
    await w().keyboard.press("Escape");
    await w().getByRole("button", { name: "Grid", exact: true }).click();
    await w().getByTestId("manager-sort").click();
    await w().getByRole("button", { name: "Name", exact: true }).click();
  });

  test("level by level: a double click goes inside, the trail and ⌘↑ come back, Open shows it in the gallery", async () => {
    await w().getByTestId("manager-by-level").click();
    await expect(card(year)).toBeVisible();
    await expect(card(tokyo)).toHaveCount(0);
    await card(year).dblclick();
    await expect(w().getByTestId("manager-trail")).toContainText("2026");
    await expect(card(tokyo)).toBeVisible();
    await expect(card(year)).toHaveCount(0);
    await card(kyoto).click();
    await w().keyboard.press(`${mod}+ArrowUp`);
    await expect(card(year)).toBeVisible();
    await card(year).click();
    await w().keyboard.press(`${mod}+ArrowDown`);
    await expect(card(kyoto)).toBeVisible();
    await w().locator("[data-trail-level='']").click();
    await expect(card(year)).toBeVisible();
    // Open: the level on screen, in the gallery.
    await card(year).dblclick();
    await w().getByTestId("manager-open-level").click();
    await expect(w().locator(".app-toolbar")).toContainText("2026", { timeout: 10_000 });
    await expect(galleryCards(w())).toHaveCount(3, { timeout: 15_000 });
    await openFoldersTab();
    // Back to the wall for the tests below.
    await w().getByTestId("manager-by-level").click();
    await expect(card(tokyo)).toBeVisible();
  });

  test("a selection saves as one collection per folder", async () => {
    await card(tokyo).click();
    await card(kyoto).click({ modifiers: [mod] });
    await w().getByTestId("manager-save-selected").click();
    await expect(w().getByText("Saved 2 folders as collections")).toBeVisible({ timeout: 15_000 });
    const collections = await w().evaluate(() => window.mediaWorkspace.listCollections());
    expect(collections.filter((c) => c.kind === "manual").map((c) => c.name).sort()).toEqual(expect.arrayContaining(["Kyoto", "Tokyo"]));
    await w().keyboard.press("Escape");
  });

  test("Delete asks once for the whole selection, a folder inside a chosen one counted once", async () => {
    await card(year).click();
    await card(tokyo).click({ modifiers: [mod] });
    await w().keyboard.press("Delete");
    // 2026 covers Tokyo: one folder and its three photos (the missing one too).
    await expect(w().getByText("Remove “2026” from the library?")).toBeVisible();
    await expect(w().getByText("3 photos are in it and the folders inside.")).toBeVisible();
    await w().locator("[data-choice='library']").click();
    await expect(w().getByText("3 photos removed from the library")).toBeVisible({ timeout: 15_000 });
    await expect(card(year)).toHaveCount(0, { timeout: 15_000 });
    await expect(bar()).toHaveCount(0);
    expect(await rows()).toHaveLength(0);
    // Nothing on disk changed.
    expect(fs.existsSync(path.join(kyoto, "Manager_c.jpg"))).toBe(true);
  });
});
