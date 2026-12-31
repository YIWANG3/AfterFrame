// #449. Jump to a library destination by its spelling, pinyin or initials,
// without editing the gallery query, accepting an IME candidate as a jump,
// or displacing a shortcut that was customized before Quick Jump existed.
const { test, expect } = require("@playwright/test");
const path = require("node:path");
const { launchApp, closeApp, galleryCards, lacks } = require("./helpers/app");
const { sqlite } = require("./helpers/sqlite");

const palette = (page) => page.getByTestId("quick-jump");
const field = (page) => palette(page).getByRole("combobox");
const options = (page) => palette(page).getByRole("option");
const find = async (page, text) => {
  await page.keyboard.press("ControlOrMeta+k");
  await expect(field(page)).toBeFocused();
  await field(page).fill(text);
  await expect(palette(page).getByRole("listbox")).toHaveAttribute("aria-busy", "false");
};

test.describe("Jump within an isolated catalog", () => {
  let ctx;
  test.beforeAll(async () => {
    ctx = await launchApp({
      testName: "jump",
      prepareCatalog(dir) {
        sqlite(path.join(dir, "catalog.sqlite3"), `
          INSERT INTO collections (collection_id, name, kind, parent_collection_id) VALUES
            ('north188', '北京', 'manual', NULL), ('south188', '广州', 'manual', NULL),
            ('one188', '个人作品', 'manual', 'north188'), ('two188', '个人作品', 'manual', 'south188');
          INSERT INTO collection_items (collection_id, asset_id, added_at)
            SELECT 'one188', asset_id, CURRENT_TIMESTAMP FROM assets WHERE stem='001-red';
          INSERT INTO collection_items (collection_id, asset_id, added_at)
            SELECT 'two188', asset_id, CURRENT_TIMESTAMP FROM assets WHERE stem='002-orange';
          INSERT INTO collections (collection_id, name, kind, rules_json)
            VALUES ('smart188', '红色精选', 'smart', '{"version":1,"search":"001-red"}');
          INSERT INTO asset_tags (asset_id, tag, source)
            SELECT asset_id, '城市风光', 'user' FROM assets WHERE stem='003-yellow';
        `);
      },
    });
    await expect(galleryCards(ctx.window).first()).toBeVisible();
    sqlite(path.join(ctx.catalogDir, "catalog.sqlite3"), `
      INSERT OR IGNORE INTO tags (tag) VALUES ('城市风光');
      INSERT INTO tag_aliases (alias, tag) VALUES ('skyline188', '城市风光');
    `);
  });
  test.afterAll(async () => { if (ctx) await closeApp(ctx.app, ctx.userDataDir); });

  test("Quick Jump opens by shortcut only and closing with the cross leaves Space to the lightbox", async () => {
    const w = ctx.window;
    await galleryCards(w).first().click();
    await expect(w.getByRole("button", { name: "Quick Jump", exact: true })).toHaveCount(0);
    await find(w, "");
    await expect(field(w)).toHaveAttribute("placeholder", /collections, folders, tags/);
    // The transparent Mac window clips overlays at #root, outside of which
    // the backdrop would leave dark square corners.
    expect.soft(await palette(w).evaluate((el) => !!el.closest("#root"))).toBe(true);
    const close = palette(w).getByRole("button", { name: "Close", exact: true });
    await expect(close).toHaveText("");
    await expect(close.locator("svg")).toBeVisible();
    await close.click();
    await expect(palette(w)).toHaveCount(0);
    await w.keyboard.press("Space");
    await expect(w.locator("[data-layer='lightbox']")).toBeVisible();
    await w.keyboard.press("Escape");

    const button = w.getByTestId("sidebar-tags");
    await button.focus();
    await w.keyboard.press("ControlOrMeta+k");
    await expect(field(w)).toBeFocused();
    await w.keyboard.press("Escape");
    await expect(button).toBeFocused();
  });

  test("photo filenames belong to gallery search and the cross restores its text and focus", async () => {
    const w = ctx.window;
    const toolbar = w.locator("[data-toolbar-search]");
    await w.keyboard.press("ControlOrMeta+f");
    await expect(toolbar).toBeFocused();
    await toolbar.fill("001-red");
    await expect(galleryCards(w)).toHaveCount(1);
    await find(w, "001-red");
    await expect(options(w)).toHaveCount(0);
    await palette(w).getByRole("button", { name: "Close", exact: true }).click();
    await expect(toolbar).toBeFocused();
    await expect(toolbar).toHaveValue("001-red");
    await toolbar.fill("");
    await toolbar.press("Escape");
    await expect(galleryCards(w).nth(1)).toBeVisible();
  });

  test("initials show both parent paths, arrows choose one and full pinyin finds it again", async () => {
    const w = ctx.window;
    await find(w, "grzp");
    const rows = options(w);
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: "北京" })).toHaveCount(1);
    await expect(rows.filter({ hasText: "广州" })).toHaveCount(1);
    await field(w).press("ArrowDown");
    await expect(rows.nth(1)).toHaveAttribute("aria-selected", "true");
    const parent = (await rows.nth(1).innerText()).includes("北京") ? "北京" : "广州";
    await field(w).press("Enter");
    await expect(palette(w)).toHaveCount(0);
    await expect(w.getByTestId("gallery-title")).toContainText(parent);
    await expect(galleryCards(w)).toHaveCount(1);
    await find(w, "ge ren zuo pin");
    await expect(options(w)).toHaveCount(2);
    await options(w).filter({ hasText: "北京" }).click();
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(galleryCards(w).first()).toContainText("001-red");
  });

  test("composition does not navigate, and Escape restores the toolbar and its search", async () => {
    const w = ctx.window;
    const toolbar = w.locator("[data-toolbar-search]");
    await toolbar.fill("001-red");
    await find(w, "红色精选");
    await expect(options(w)).toHaveCount(1);
    await field(w).dispatchEvent("keydown", { key: "Enter", code: "Enter", isComposing: true, bubbles: true });
    await expect(field(w)).toBeFocused();
    await field(w).fill("not-an-entry-188");
    await expect(palette(w)).toContainText("No matching places or actions");
    await field(w).press("Enter");
    await expect(field(w)).toBeFocused();
    await field(w).press("Escape");
    await expect(toolbar).toBeFocused();
    await expect(toolbar).toHaveValue("001-red");
    await find(w, "hsjx");
    await field(w).press("Enter");
    await expect(w.getByTestId("gallery-title")).toContainText("红色精选");
    await expect(galleryCards(w)).toHaveCount(1);
  });

  test("a tag alias leaves the old scope, a disk folder and actions open directly", async () => {
    const w = ctx.window;
    await find(w, "skyline188");
    await expect(options(w)).toHaveText(["城市风光Tag"]);
    await field(w).press("Enter");
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(galleryCards(w).first()).toContainText("003-yellow");
    await find(w, "test-images");
    await palette(w).locator('[data-jump-kind="folder"]').first().click();
    await expect(w.getByTestId("gallery-title")).toContainText("test-images");
    await expect(galleryCards(w).nth(1)).toBeVisible();
    await find(w, "new smart");
    await field(w).press("Enter");
    await expect(w.getByTestId("gallery-title")).toHaveText("All Assets");
    await expect(w.locator("[data-filter-bar]")).toBeVisible();
  });

  test("Chinese Quick Jump explains its scope and settings are searchable by pinyin", async () => {
    const w = ctx.window;
    await w.evaluate(() => window.__afterframeTest.setLocale("zh-CN"));
    try {
      await find(w, "grzp");
      await expect(field(w)).toHaveAttribute("placeholder", /合集、文件夹、标签/);
      await expect(palette(w).getByRole("button", { name: "关闭" })).toBeVisible();
      await expect(options(w)).toHaveCount(2);
      if (process.env.AF_JUMP_SHOT) await w.screenshot({ path: process.env.AF_JUMP_SHOT });
      await field(w).fill("kuaijiejian");
      await expect(options(w).first()).toContainText("快捷键");
      await field(w).press("Enter");
      await expect(w.getByTestId("shortcuts-settings")).toBeVisible();
      await w.keyboard.press("Escape");
      await find(w, "bendimoxing");
      // The tab the models are on now, found by the name they had.
      await expect(options(w).first()).toContainText("照片分析");
      await field(w).press("Enter");
      await expect(w.getByTestId("semantic-model")).toBeVisible();
      await w.keyboard.press("Escape");
    } finally {
      await w.evaluate(() => window.__afterframeTest.setLocale("en"));
    }
  });
});

test("a saved Ctrl or Command K still opens the action its owner assigned", async () => {
  const ctx = await launchApp({ testName: "jump-rebound" });
  try {
    const w = ctx.window;
    await w.evaluate(() => window.mediaWorkspace.saveShortcuts({ "app.shortcuts": ["Mod+KeyK"] }));
    await w.reload();
    await expect(galleryCards(w).first()).toBeVisible();
    await w.keyboard.press("ControlOrMeta+k");
    await expect(w.getByTestId("shortcuts-settings")).toBeVisible();
    await expect(palette(w)).toHaveCount(0);
    const jump = w.locator("[data-shortcut-row='view.quickJump']");
    await expect(jump).toContainText("None");
    await jump.locator("[data-shortcut-add]").click();
    await w.keyboard.press("ControlOrMeta+Shift+k");
    await expect(jump.locator("[data-shortcut-key='Mod+Shift+KeyK']")).toBeVisible();
    await w.keyboard.press("Escape");
    await expect(w.getByTestId("shortcuts-settings")).toHaveCount(0);
    await w.keyboard.press("ControlOrMeta+Shift+k");
    await expect(field(w)).toBeFocused();
  } finally { await closeApp(ctx.app, ctx.userDataDir); }
});

test("a named person opens their photos from Quick Jump", async () => {
  test.skip(lacks("people"), "people recognition is unavailable on this platform");
  const ctx = await launchApp({ testName: "jump-person", catalogFixture: "people" });
  try {
    const w = ctx.window;
    await expect(galleryCards(w).first()).toBeVisible();
    await find(w, "lin xi");
    await expect(options(w).first()).toContainText("Lin Xi");
    await field(w).press("Enter");
    await expect(galleryCards(w)).toHaveCount(5);
    await expect(w.getByTestId("gallery-title")).toContainText("Lin Xi");
  } finally { await closeApp(ctx.app, ctx.userDataDir); }
});

test("a library page search keeps its text and focus when Quick Jump is cancelled", async () => {
  const ctx = await launchApp({ testName: "jump-tags" });
  try {
    const w = ctx.window;
    async function checkSearch(toolbar) {
      await toolbar.fill("blue");
      await find(w, "settings");
      await w.keyboard.press("Escape");
      await expect(toolbar).toBeFocused();
      await expect(toolbar).toHaveValue("blue");
    }
    await w.getByTestId("sidebar-tags").click();
    await checkSearch(w.getByTestId("tags-view").getByRole("textbox").first());
    await w.getByTestId("sidebar-more-folders").click();
    await w.locator("[data-section-more-menu] [data-menu-item='manage']").click();
    await checkSearch(w.getByTestId("manager-search"));
  } finally { await closeApp(ctx.app, ctx.userDataDir); }
});

// The collections page's box kept the shortcut to itself, and the Tags page's
// (People's and the stickers' are the same) kept its text at Escape. A menu that
// is open has the key first.
test("the search box of every library page opens Quick Jump and is emptied by Escape", async () => {
  const ctx = await launchApp({ testName: "jump-pages" });
  try {
    const w = ctx.window;
    // Held for a moment, it closes what is open and no more.
    async function holdEscape() {
      for (let press = 0; press < 3; press += 1) await w.keyboard.down("Escape");
      await w.keyboard.up("Escape");
    }
    async function checkSearch(toolbar, sort) {
      await toolbar.fill("blue");
      await find(w, "settings");
      await holdEscape();
      await expect(palette(w)).toHaveCount(0);
      await expect(toolbar).toBeFocused();
      await expect(toolbar).toHaveValue("blue");
      await sort.click();
      await expect(sort).toHaveAttribute("aria-expanded", "true");
      await toolbar.focus();
      await holdEscape();
      await expect(sort).toHaveAttribute("aria-expanded", "false");
      await expect(toolbar).toHaveValue("blue");
      await w.keyboard.press("Escape");
      await expect(toolbar).toHaveValue("");
      await expect(toolbar).toBeFocused();
    }
    await w.getByTestId("sidebar-tags").click();
    await checkSearch(w.getByTestId("tags-view").getByRole("textbox").first(), w.getByTestId("tags-sort"));
    await w.getByTestId("sidebar-more-collections").click();
    await w.getByTestId("sidebar-manage-folders").click();
    await checkSearch(w.getByPlaceholder("Search collections", { exact: true }), w.getByTestId("folders-sort"));
    await w.getByTestId("manager-tab-folders").click();
    await checkSearch(w.getByTestId("manager-search"), w.getByTestId("manager-sort"));
  } finally { await closeApp(ctx.app, ctx.userDataDir); }
});

test.describe("As the app starts, before the catalog has been read", () => {
  // The window is there seconds before the catalog's first answers on a slow disk. Here
  // the summary, which the renderer waits for, comes when the test lets it.
  async function startReading(ctx) {
    await ctx.app.evaluate(({ ipcMain }) => {
      const channel = "workspace:summary";
      const send = ipcMain._invokeHandlers.get(channel);
      const allowed = new Promise((resume) => { globalThis.finishReading188 = resume; });
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, async (...args) => {
        await allowed;
        return send(...args);
      });
    });
    await ctx.window.reload();
    // Its effects, the key listener's too, have run.
    await ctx.window.waitForFunction(() => typeof window.__afterframeTest?.openEditor === "function");
  }
  const finishReading = (ctx) => ctx.app.evaluate(() => globalThis.finishReading188());

  test("the shortcut opens Quick Jump, and the catalog's collections join it", async () => {
    const ctx = await launchApp({
      testName: "jump-starting",
      prepareCatalog(dir) {
        sqlite(path.join(dir, "catalog.sqlite3"), `
          INSERT INTO collections (collection_id, name, kind) VALUES ('early188', 'Early Harbour', 'manual');
          INSERT INTO collection_items (collection_id, asset_id, added_at)
            SELECT 'early188', asset_id, CURRENT_TIMESTAMP FROM assets WHERE stem='001-red';
        `);
      },
    });
    try {
      const w = ctx.window;
      await expect(galleryCards(w).first()).toBeVisible();
      await startReading(ctx);
      await w.getByTestId("sidebar-tags").click();
      const search = w.getByTestId("tags-view").getByRole("textbox").first();
      await search.fill("blue");
      await w.keyboard.press("ControlOrMeta+k");
      await expect(field(w)).toBeFocused();
      // What needs no catalog is there at once, and what does isn't said to be missing.
      await field(w).fill("shortcuts");
      await expect(options(w).first()).toContainText("Shortcuts");
      await field(w).fill("early harbour");
      await expect(options(w)).toHaveCount(0);
      await expect(palette(w).getByRole("listbox")).toHaveAttribute("aria-busy", "true");
      await expect(palette(w)).not.toContainText("No matching places or actions");
      await finishReading(ctx);
      await expect(options(w)).toHaveText(["Early HarbourCollections"]);
      await expect(field(w)).toBeFocused();
      await expect(field(w)).toHaveValue("early harbour");
      await expect(search).toHaveValue("blue");
      await w.keyboard.press("Enter");
      await expect(w.getByTestId("gallery-title")).toContainText("Early Harbour");
      await expect(galleryCards(w)).toHaveCount(1);
    } finally { await closeApp(ctx.app, ctx.userDataDir); }
  });

  test("Quick Jump gives way to the welcome page when there is no catalog", async () => {
    const ctx = await launchApp({ testName: "jump-no-catalog", noCatalog: true });
    try {
      const w = ctx.window;
      const welcome = w.getByText("Welcome to AfterFrame");
      await expect(welcome).toBeVisible();
      await startReading(ctx);
      await expect(w.getByTestId("sidebar-tags")).toBeVisible();
      await w.keyboard.press("ControlOrMeta+k");
      await expect(field(w)).toBeFocused();
      await finishReading(ctx);
      await expect(welcome).toBeVisible();
      await expect(palette(w)).toHaveCount(0);
      await w.keyboard.press("ControlOrMeta+k");
      await expect(welcome).toBeVisible();
      await expect(palette(w)).toHaveCount(0);
    } finally { await closeApp(ctx.app, ctx.userDataDir); }
  });
});
