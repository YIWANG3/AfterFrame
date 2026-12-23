// A missing disk must not create an empty catalog or change the open one.
// Both the welcome picker and File > Open Recent use the same local history.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp } = require("./helpers/app");

test("search, pin, relocate and forget catalogs without changing their files", async ({}, testInfo) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-history-"));
  const old = path.join(root, "Drive", "Trip.afcatalog");
  const moved = path.join(root, "Archive", "Trip.afcatalog");
  const active = path.join(root, "Today.afcatalog");
  fs.mkdirSync(moved, { recursive: true });
  fs.mkdirSync(active);
  fs.mkdirSync(path.join(root, "afterframe"));
  fs.writeFileSync(path.join(root, "afterframe/settings.json"), JSON.stringify({
    lastCatalogPath: old, catalogHistory: [{ path: old }, { path: active }],
  }));
  const { app, window } = await launchApp({ testName: "history", noCatalog: true, reuseUserDataDir: root });
  try {
    await window.getByRole("button", { name: "All Catalogs" }).click();
    const list = window.getByRole("dialog", { name: "All Catalogs" });
    await list.getByPlaceholder("Search by name or location").fill("today");
    await expect(list.getByText("Trip", { exact: true })).toHaveCount(0);
    await list.getByText("Today", { exact: true }).click();
    await expect(list).toHaveCount(0);
    await app.evaluate(({ Menu }, target) => {
      const menu = Menu.getApplicationMenu().items.find((i) => i.label === "File");
      const recent = menu.submenu.items.find((i) => i.label === "Open Recent");
      recent.submenu.items.find((i) => i.label === target).click();
    }, old);
    await expect(list.getByRole("alert")).toContainText("Cannot open");
    await expect(list.getByText("Open", { exact: true })).toBeVisible();
    expect(fs.existsSync(old)).toBe(false);
    await list.getByTitle("Pin", { exact: true }).last().click();
    await expect(list.getByTitle("Unpin")).toBeVisible();
    await testInfo.attach("history", { body: await list.screenshot({ path: testInfo.outputPath("catalog-history.png") }), contentType: "image/png" });
    await app.evaluate(({ dialog }, dir) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] }); }, moved);
    await list.getByText("Locate…").click();
    await expect(list).toHaveCount(0);
    await app.evaluate(({ Menu }) => {
      const menu = Menu.getApplicationMenu().items.find((i) => i.label === "File");
      menu.submenu.items.find((i) => i.label === "Open Recent").submenu.items.at(-1).click();
    });
    await expect(list.getByText(moved, { exact: true })).toBeVisible();
    await list.getByText("Clear History").click();
    await list.getByText("Clear History").click();
    await expect(list.getByText("No matching catalogs")).toBeVisible();
    expect(fs.existsSync(moved)).toBe(true);
  } finally { await closeApp(app, root); }
});

test("restore a settings-only catalog and reject a missing ordinary folder without creating it", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-restore-"));
  const last = path.join(root, "Previous.afcatalog");
  const unrelated = path.join(root, "Photos");
  fs.mkdirSync(last);
  fs.mkdirSync(unrelated);
  fs.mkdirSync(path.join(root, "afterframe"));
  fs.writeFileSync(path.join(last, "settings.json"), "{}");
  fs.writeFileSync(path.join(root, "afterframe/settings.json"), JSON.stringify({ lastCatalogPath: last }));
  const { app, window } = await launchApp({ testName: "restore-history", withCatalog: false, reuseUserDataDir: root });
  try {
    const result = await window.evaluate(async (dir) => {
      const api = window.mediaWorkspace;
      try { await api.switchCatalog(dir); } catch { return api.catalogHistory({ action: "list" }); }
      return [];
    }, unrelated);
    expect(result.map((entry) => entry.path)).toEqual([last]);
    expect(result[0].opened).toBeGreaterThan(0);
    expect(fs.existsSync(unrelated + ".afcatalog")).toBe(false);
  } finally { await closeApp(app, root); }
});
