// What was chosen up to 0.6.1 was kept in nine places under names of its own;
// it is all kept in one way now (src/utils/prefs.js). The first start after
// the update finds every one of those choices, the ones kept per library too.

const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, callTool: mcpTool, galleryCards } = require("./helpers/app");

test("the choices 0.6.1 kept are still there after the update", async () => {
  const { app, window: w, userDataDir, mcpPort } = await launchApp({ testName: "choices-carried-over" });
  const callTool = (name, args) => mcpTool(mcpPort, name, args);
  const row = (id) => w.getByTestId("sidebar-folder-scroll").locator(`[data-collection-id='${id}']`);
  try {
    await expect(galleryCards(w).first()).toBeVisible({ timeout: 15_000 });
    const { collection_id: trips } = await callTool("manage_collections", { action: "create", name: "Trips" });
    const { collection_id: tokyo } = await callTool("manage_collections", { action: "create", name: "Tokyo", parent_id: trips });
    const catalog = await w.evaluate(() => window.mediaWorkspace.getInfo().then((info) => info.catalogPath));

    // The storage as 0.6.1 left it, and the update's first start.
    const old = {
      "folders.sort": "name",
      "folders.view": "list",
      "folders.browse": "levels",
      "tags.sort": "name",
      "stats.range": "12m",
      "sidebar.folderView": "covers",
      "sidebar.folderSort": "name",
      [`sidebar.folderExpanded:${catalog}`]: JSON.stringify([trips]),
      "sidebar.sectionOpen:diskFolders": "0",
      "sidebar.sectionOpen:smart": "1",
      "afterframe-add-to-folder": "0",
      [`afterframe-target-folder:${catalog}`]: tokyo,
    };
    await w.evaluate((kept) => {
      for (const [key, value] of Object.entries(kept)) {
        localStorage.removeItem(`afterframe.pref.${key}`);
        localStorage.setItem(key, value);
      }
    }, old);
    await w.reload();
    await expect(galleryCards(w).first()).toBeVisible({ timeout: 15_000 });

    // The sidebar: Trips open to show Tokyo, the target marked, one section folded.
    await expect(row(trips)).toHaveAttribute("data-folder-expanded", "true");
    await expect(row(tokyo)).toBeVisible();
    await expect(row(tokyo)).toHaveAttribute("data-target-folder", "true");
    await expect(w.locator("[data-sidebar-section-toggle='diskFolders']")).toHaveAttribute("aria-expanded", "false");
    await expect(w.locator("[data-sidebar-section-toggle='smart']")).toHaveAttribute("aria-expanded", "true");

    await w.getByTestId("sidebar-tags").click();
    await expect(w.getByTestId("tags-sort")).toHaveText("Name");
    await w.getByTestId("sidebar-stats").click();
    await expect(w.locator("[data-stats-range='12m']")).toHaveAttribute("aria-checked", "true");
    await w.getByTestId("sidebar-more-collections").click();
    await w.getByTestId("sidebar-manage-folders").click();
    await expect(w.getByTestId("folders-sort")).toHaveText("Name");
    await expect(w.getByTestId("folders-list")).toBeVisible();
    await expect(w.getByTestId("folders-by-level")).toHaveAttribute("aria-pressed", "true");

    // Moved, not copied: nothing is left under the old names.
    expect(await w.evaluate((keys) => keys.filter((key) => localStorage.getItem(key) !== null), Object.keys(old))).toEqual([]);

    // And a change made now is what the next start finds.
    await w.getByTestId("folders-view-grid").click();
    await w.locator("[data-sidebar-section-toggle='diskFolders']").click();
    await w.reload();
    await expect(w.locator("[data-sidebar-section-toggle='diskFolders']")).toHaveAttribute("aria-expanded", "true", { timeout: 15_000 });
    await w.getByTestId("sidebar-more-collections").click();
    await w.getByTestId("sidebar-manage-folders").click();
    await expect(w.getByTestId("folders-sort")).toHaveText("Name");
    await expect(w.getByTestId("folders-list")).toHaveCount(0);
  } finally {
    await closeApp(app, userDataDir);
  }
});
