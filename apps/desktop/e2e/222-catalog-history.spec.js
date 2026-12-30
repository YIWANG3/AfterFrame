// A missing disk must not create an empty catalog or change the open one.
// Both the welcome picker and File > Open Recent use the same local history.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { DatabaseSync } = require("node:sqlite");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");
const { sqlite } = require("./helpers/sqlite");

// File > Open Catalog…, the native picker answering with `picked`.
async function openFromMenu(app, picked) {
  await app.evaluate(({ dialog, Menu }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    const menu = Menu.getApplicationMenu().items.find((i) => i.label === "File");
    menu.submenu.items.find((i) => i.label === "Open Catalog…").click();
  }, picked);
}

// The seeded library at `target` as a write that was cut off leaves it on a
// network volume, where SQLite has no WAL: half in the file, and the journal
// that undoes it beside it.
function interruptedLibrary(target) {
  const whole = `${target}-whole`;
  fs.cpSync(path.join(__dirname, "fixtures", "test-catalog.afcatalog"), whole, { recursive: true });
  const db = new DatabaseSync(path.join(whole, "catalog.sqlite3"));
  try {
    db.exec(`PRAGMA journal_mode=DELETE; PRAGMA cache_size=1; BEGIN; CREATE TABLE half_written(data BLOB);
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200) INSERT INTO half_written SELECT zeroblob(4000) FROM n`);
    fs.cpSync(whole, target, { recursive: true });
  } finally { db.close(); }
  const left = path.join(target, "catalog.sqlite3");
  const reader = new DatabaseSync(left, { readOnly: true });
  try { expect(() => reader.prepare("SELECT * FROM catalog_info"), "only a connection that writes can undo it").toThrow("readonly"); } finally { reader.close(); }
  return left;
}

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

test("a library whose last write was interrupted on a network volume opens, at launch and from the menu", async () => {
  test.slow();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-journal-"));
  const [last, other] = ["Trip.afcatalog", "Archive.afcatalog"].map((name) => path.join(root, name));
  const databases = [interruptedLibrary(last), interruptedLibrary(other)];
  fs.mkdirSync(path.join(root, "afterframe"));
  fs.writeFileSync(path.join(root, "afterframe/settings.json"), JSON.stringify({ lastCatalogPath: last }));
  const { app, window } = await launchApp({ testName: "journal", withCatalog: false, reuseUserDataDir: root });
  try {
    await expect(window.getByTestId("library-switcher")).toContainText("Trip", { timeout: 30_000 });
    await expect(galleryCards(window)).toHaveCount(14, { timeout: 30_000 });
    await openFromMenu(app, other);
    await expect(window.getByTestId("library-switcher")).toContainText("Archive", { timeout: 30_000 });
    await expect(galleryCards(window)).toHaveCount(14, { timeout: 30_000 });
    for (const db of databases) {
      expect(sqlite(db, "SELECT count(*) FROM sqlite_master WHERE name = 'half_written'"), "the cut-off write is undone").toBe("0");
      expect(fs.existsSync(`${db}-journal`)).toBe(false);
    }
  } finally { await closeApp(app, root); }
});

test("a folder that is no catalog is refused in words, and the open catalog stays", async () => {
  test.slow();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-refused-"));
  const photos = path.join(root, "Photos");
  fs.mkdirSync(photos);
  let { app, window } = await launchApp({ testName: "refused", reuseUserDataDir: root });
  try {
    await expect(galleryCards(window)).toHaveCount(14, { timeout: 30_000 });
    await openFromMenu(app, photos);
    await expect(window.getByTestId("toast-card")).toContainText("Couldn’t open the catalog. Check the folder and try again.");
    await expect(window.getByTestId("library-switcher")).toContainText("test-catalog");
    await expect(galleryCards(window)).toHaveCount(14);
    await closeApp(app);

    // The welcome page's button, in Chinese. The settings file is what tells
    // this profile from a new one, which would start in setup.
    fs.mkdirSync(path.join(root, "afterframe"), { recursive: true });
    fs.writeFileSync(path.join(root, "afterframe/settings.json"), JSON.stringify({ locale: "zh-CN" }));
    ({ app, window } = await launchApp({ testName: "refused-welcome", noCatalog: true, reuseUserDataDir: root }));
    await app.evaluate(({ dialog }, dir) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] }); }, photos);
    await window.getByRole("button", { name: "打开已有…", exact: true }).click();
    const toast = window.getByTestId("toast-card");
    await expect(toast).toContainText("无法打开图库，请检查文件夹后重试。");
    await toast.getByRole("button").click();
    // Setup says it in place, and only there.
    await window.getByRole("button", { name: "首次设置", exact: true }).click();
    await window.getByRole("button", { name: "打开已有…", exact: true }).click();
    await expect(window.getByRole("alert")).toHaveText("无法打开图库，请检查文件夹后重试。");
    await expect(toast).toHaveCount(0);
    expect(fs.existsSync(`${photos}.afcatalog`)).toBe(false);
  } finally { await closeApp(app, root); }
});

// Its photos have the same ids in a copy of the library: only the library
// itself tells them apart.
test("a question about photos goes away with their library", async () => {
  test.slow();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-question-"));
  const { app, window, catalogDir } = await launchApp({ testName: "question", reuseUserDataDir: root });
  try {
    await expect(galleryCards(window)).toHaveCount(14, { timeout: 30_000 });
    const other = path.join(root, "Copy.afcatalog");
    fs.cpSync(path.join(__dirname, "fixtures", "test-catalog.afcatalog"), other, { recursive: true });
    const question = window.getByText("Remove from catalog", { exact: true });
    await galleryCards(window).first().click();
    await window.keyboard.press("Backspace");
    await expect(question).toBeVisible();
    await openFromMenu(app, other);
    await expect(window.getByTestId("library-switcher")).toContainText("Copy", { timeout: 30_000 });
    await expect(question).toHaveCount(0);
    await expect(galleryCards(window)).toHaveCount(14);
    for (const library of [catalogDir, other]) {
      expect(sqlite(path.join(library, "catalog.sqlite3"), "SELECT count(*) FROM image_lookup_registry"), library).toBe("14");
    }
  } finally { await closeApp(app, root); }
});
