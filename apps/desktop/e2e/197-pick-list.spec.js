// A gallery selection exports in view order, independent of click order.
// The list only needs catalog data. Even missing originals can be listed.
const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards, importAndWait } = require("./helpers/app");
const { sqlite } = require("./helpers/sqlite");
const { cloneAssets } = require("./helpers/clone-assets");

async function savePanel(ctx, target, cancel = false) {
  await ctx.app.evaluate(({ dialog }, { target, cancel }) => {
    globalThis.pickListDialog = null;
    dialog.showSaveDialog = async (...args) => {
      globalThis.pickListDialog = args.at(-1);
      return { canceled: cancel, filePath: target };
    };
  }, { target, cancel });
}

async function exportFrom(ctx, card, target, { chinese = false, cancel = false } = {}) {
  await savePanel(ctx, target, cancel);
  await card.click({ button: "right" });
  const menu = ctx.window.getByTestId("gallery-context-menu");
  await menu.getByText(chinese ? "文件操作" : "File Actions", { exact: true }).hover();
  await menu.getByText(chinese ? "导出选片清单（CSV）…" : "Export Selection as CSV…", { exact: true }).click();
  await expect(menu).toHaveCount(0);
  await expect.poll(() => ctx.app.evaluate(() => globalThis.pickListDialog)).toMatchObject({
    defaultPath: chinese ? "选片清单.csv" : "Selection.csv",
    filters: [{ extensions: ["csv"] }],
  });
}

test("selected rows keep their displayed order, including duplicate filenames and a formula prefix", async () => {
  const ctx = await launchApp({
    testName: "selection-csv",
    prepareCatalog(dir) {
      const db = path.join(dir, "catalog.sqlite3");
      for (const [stem, name, stars, flag] of [
        ["001-red", "京都, 雨.jpg", 5, 1],
        ["002-orange", "=1+1.jpg", 2, -1],
        ["003-yellow", "京都, 雨.jpg", 0, 0],
      ]) {
        const file = path.join(dir, "csv-private-449", stem, name).replaceAll("'", "''");
        sqlite(db, `
          UPDATE image_lookup_registry SET image_path = '${file}'
            WHERE image_asset_id IN (SELECT asset_id FROM assets WHERE stem = '${stem}');
          UPDATE assets SET canonical_path = '${file}', exists_on_disk = 0, app_rating = ${stars}, app_flag = ${flag}
            WHERE stem = '${stem}';`);
      }
    },
  });
  try {
    const w = ctx.window;
    const cards = galleryCards(w).and(w.locator('[data-image-path*="csv-private-449"]'));
    await expect(cards).toHaveCount(3);
    const rows = {
      "001-red": '"京都, 雨.jpg",5,"Pick"',
      "002-orange": `"'=1+1.jpg",2,"Rejected"`,
      "003-yellow": '"京都, 雨.jpg",0,"No Flag"',
    };
    const order = await cards.evaluateAll((els) => els.map((el) => el.dataset.imagePath.split(/[\\/]/).at(-2)));
    expect([...order].sort()).toEqual(Object.keys(rows));
    await cards.last().click();
    await cards.nth(1).click({ modifiers: ["ControlOrMeta"] });
    await cards.first().click({ modifiers: ["ControlOrMeta"] });
    await expect(w.locator('[data-gallery-item][data-selected="true"]')).toHaveCount(3);
    const file = path.join(ctx.userDataDir, "selected.csv");
    await exportFrom(ctx, cards.last(), file);
    await expect(w.getByText("Exported 3 items to CSV")).toBeVisible();
    const lines = ['\uFEFF"File name","Rating","Flag"', ...order.map((key) => rows[key]), ""];
    expect(fs.readFileSync(file, "utf8")).toBe(lines.join("\r\n"));
    await expect(w.locator('[data-gallery-item][data-selected="true"]')).toHaveCount(3);
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
  }
});

test("right-clicking outside the selection exports only that card, with translated columns and current edits", async () => {
  const ctx = await launchApp({ testName: "selection-csv-zh" });
  try {
    const w = ctx.window;
    const cards = galleryCards(w);
    await expect(cards.first()).toBeVisible();
    await w.evaluate(() => window.__afterframeTest.setLocale("zh-CN"));
    const photo = cards.first();
    const name = path.basename(await photo.getAttribute("data-image-path"));
    await photo.click();
    await w.keyboard.press("4");
    await expect(w.getByTestId("inspector-rating")).toHaveAttribute("data-value", "4");
    await w.keyboard.press("p");
    await expect(photo).toHaveAttribute("data-flag", "pick");
    await cards.nth(1).click();
    await cards.nth(2).click({ modifiers: ["Shift"] });
    await expect(photo).toHaveAttribute("data-selected", "false");
    const file = path.join(ctx.userDataDir, "选片.csv");
    await exportFrom(ctx, photo, file, { chinese: true });
    await expect(w.getByText("已导出选片清单，共 1 项")).toBeVisible();
    expect(fs.readFileSync(file, "utf8")).toBe(`\uFEFF"文件名","评分","旗标"\r\n"${name}",4,"留用"\r\n`);
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
  }
});

test("Select All exports the filtered view, including selected cards outside the viewport", async () => {
  const stems = Array.from({ length: 64 }, (_, i) => "csv-pick-" + String(i).padStart(2, "0"));
  const ctx = await launchApp({
    testName: "selection-csv-filter",
    prepareCatalog(dir) {
      cloneAssets(dir, stems);
      sqlite(path.join(dir, "catalog.sqlite3"), "UPDATE assets SET app_rating = CASE WHEN stem LIKE 'csv-pick-%' THEN 3 ELSE 0 END");
    },
  });
  try {
    const w = ctx.window;
    await w.getByRole("button", { name: /^Rated\s*64$/ }).click();
    const first = galleryCards(w).first();
    await expect(first).toHaveAttribute("data-image-path", /csv-pick-/);
    await first.click();
    await w.keyboard.press("ControlOrMeta+a");
    await expect(galleryCards(w).nth(1)).toHaveAttribute("data-selected", "true");
    await expect(galleryCards(w).last()).toHaveAttribute("data-selected", "true");
    const file = path.join(ctx.userDataDir, "rated.csv");
    await exportFrom(ctx, first, file);
    await expect(w.getByText("Exported 64 items to CSV")).toBeVisible();
    const lines = fs.readFileSync(file, "utf8").split("\r\n").slice(1, -1);
    expect(lines.sort()).toEqual(stems.map((stem) => `"${stem}.jpg",3,"No Flag"`));
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
  }
});

test("a merged RAW and JPEG export as one row under the displayed name", async () => {
  test.setTimeout(120_000);
  const ctx = await launchApp({ testName: "selection-csv-pair" });
  try {
    const w = ctx.window;
    await expect(galleryCards(w).first()).toBeVisible({ timeout: 15_000 });
    const dir = fs.mkdtempSync(path.join(ctx.userDataDir, "shoot-"));
    for (const ext of ["dng", "jpg"]) {
      fs.copyFileSync(path.join(__dirname, "fixtures", "raw", `luna-morning.${ext}`), path.join(dir, `CSV_0049.${ext}`));
    }
    const result = await importAndWait(ctx.mcpPort, { image_dirs: [dir] });
    expect(result.status).toBe("succeeded");
    const pair = galleryCards(w).and(w.locator('[data-image-path*="CSV_0049."]'));
    await expect(pair).toHaveCount(1, { timeout: 15_000 });
    await expect(pair).toHaveAttribute("data-image-path", /CSV_0049\.jpg$/);
    const file = path.join(ctx.userDataDir, "pair.csv");
    await exportFrom(ctx, pair, file);
    await expect(w.getByText("Exported 1 item to CSV")).toBeVisible();
    const lines = fs.readFileSync(file, "utf8").split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toMatch(/^"CSV_0049\.jpg",/);
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
  }
});

test("cancellation, an invalid target and a full volume leave existing files intact", async () => {
  const ctx = await launchApp({ testName: "selection-csv-space" });
  try {
    const dir = fs.mkdtempSync(path.join(fs.realpathSync.native(ctx.userDataDir), "csv-"));
    const file = path.join(dir, "keep.csv");
    fs.writeFileSync(file, "original");
    const w = ctx.window;
    const photo = galleryCards(w).first();
    await expect(photo).toBeVisible();
    await exportFrom(ctx, photo, file, { cancel: true });
    await expect(w.getByText(/Exported .* to CSV|Could not export the selection/)).toHaveCount(0);
    expect(fs.readFileSync(file, "utf8")).toBe("original");
    const original = path.join(dir, "original.jpg");
    fs.writeFileSync(original, "untouched");
    await exportFrom(ctx, photo, original);
    await expect(w.getByText("Choose a .csv file to save the list.")).toBeVisible();
    if (process.platform !== "win32") {
      const link = path.join(dir, "link.csv");
      fs.symlinkSync(original, link);
      await exportFrom(ctx, photo, link);
      await expect(w.getByText("Choose a file instead of a symbolic link.")).toBeVisible();
      fs.unlinkSync(link);
    }
    expect(fs.readFileSync(original, "utf8")).toBe("untouched");
    await ctx.app.evaluate((_, folder) => {
      const io = process.getBuiltinModule("node:fs").promises;
      const path = process.getBuiltinModule("node:path");
      const statfs = io.statfs.bind(io);
      io.statfs = async (dir, ...args) => path.relative(folder, dir) === ""
        ? { blocks: 1e8, bsize: 4096, bavail: 0 } : statfs(dir, ...args);
    }, dir);
    await exportFrom(ctx, photo, file);
    await expect(w.getByText(/Not enough disk space/)).toBeVisible();
    expect(fs.readdirSync(dir).sort()).toEqual(["keep.csv", "original.jpg"]);
    expect(fs.readFileSync(file, "utf8")).toBe("original");
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
  }
});

async function expectCollectionExport(ctx, row, target, defaultName, expected) {
  // A filesystem without hard links can expose a file during the exclusive
  // copy. Wait for this export's completion, even for repeated row counts.
  const unit = expected.length === 1 ? "item" : "items";
  const done = ctx.window.getByText(`Exported ${expected.length} ${unit} to CSV`, { exact: true });
  await expect(done).toHaveCount(0);
  await savePanel(ctx, target);
  await row.click({ button: "right" });
  await ctx.window.locator('[data-menu-item="export-csv"]').click();
  await expect.poll(() => ctx.app.evaluate(() => globalThis.pickListDialog)).toMatchObject({
    title: "Export Collection as CSV",
    defaultPath: `Selection - ${defaultName}.csv`,
  });
  await expect(done).toBeVisible();
  const lines = fs.readFileSync(target, "utf8").split("\r\n");
  expect(lines).toEqual(['\uFEFF"File name","Rating","Flag"', ...expected, ""]);
}

test("sidebar and manager export entire collections and live smart rules without leaving the current view", async () => {
  const stems = Array.from({ length: 205 }, (_, i) => "set-" + String(i).padStart(3, "0"));
  const ctx = await launchApp({
    testName: "collection-csv",
    prepareCatalog(dir) {
      cloneAssets(dir, stems);
      sqlite(path.join(dir, "catalog.sqlite3"), `
        INSERT INTO collections (collection_id, name, kind) VALUES ('set197', 'Tokyo / West', 'manual');
        INSERT INTO collections (collection_id, name, kind, parent_collection_id)
          VALUES ('child197', 'Evening', 'manual', 'set197');
        INSERT INTO collection_items (collection_id, asset_id)
          SELECT 'set197', asset_id FROM assets WHERE stem LIKE 'set-%' AND stem <> 'set-204';
        INSERT INTO collection_items (collection_id, asset_id)
          SELECT 'child197', asset_id FROM assets WHERE stem IN ('set-203', 'set-204');
        UPDATE assets SET app_rating=0, app_flag=0;
        UPDATE assets SET created_at='2026-04-01' WHERE stem LIKE 'set-%';
        UPDATE assets SET app_rating=5, app_flag=1, created_at='2026-04-02' WHERE stem='set-204';
        UPDATE assets SET created_at='2026-04-03' WHERE stem='001-red';
        INSERT INTO collections (collection_id,name,kind,rules_json)
          VALUES ('rated197','Stars','smart','{"version":1,"status":"rated"}'),
                 ('none197','Nothing','smart','{"version":1,"search":"no-such-filename197"}');`);
    },
  });
  try {
    const { window: w, userDataDir } = ctx;
    const folder = w.locator('[data-collection-id="set197"]');
    const smart = w.locator('[data-smart-collection="rated197"]');
    const search = w.locator("[data-toolbar-search]");
    await expect(folder).toBeVisible({ timeout: 15_000 });
    await search.fill("001-red");
    await expect(galleryCards(w)).toHaveCount(1);
    const red = galleryCards(w).first();
    await expect(red).toHaveAttribute("data-image-path", /001-red/);
    await red.click();

    // The visible photo is outside the collection. A photo belonging
    // directly and through a child appears once. More than one browse page.
    const picked = '"set-204.jpg",5,"Pick"';
    const direct = stems.slice(0, -1).map((stem) => `"${stem}.jpg",0,"No Flag"`);
    const out = (name) => path.join(userDataDir, name + ".csv");
    await expectCollectionExport(ctx, folder, out("all"), "Tokyo - West", [picked, ...direct]);
    await expectCollectionExport(ctx, smart, out("before"), "Stars", [picked]);
    await expect(search).toHaveValue("001-red");
    await expect(red).toHaveAttribute("data-selected", "true");

    await red.click();
    await w.keyboard.press("4");
    await expect(w.getByTestId("inspector-rating")).toHaveAttribute("data-value", "4");
    await expect(smart.locator("span.tabular-nums")).toHaveText("2");
    const rated = ['"001-red.jpg",4,"No Flag"', picked];
    await expectCollectionExport(ctx, smart, out("after"), "Stars", rated);

    await savePanel(ctx, out("empty"));
    await w.locator('[data-smart-collection="none197"]').click({ button: "right" });
    await w.locator('[data-menu-item="export-csv"]').click();
    await expect(w.getByText("This collection has no items to export.")).toBeVisible();
    expect(await ctx.app.evaluate(() => globalThis.pickListDialog)).toBeNull();
    expect(fs.existsSync(out("empty"))).toBe(false);

    await folder.click();
    const descendants = w.getByTestId("toolbar-subfolders");
    await expect(descendants).toHaveAttribute("aria-pressed", "true");
    await descendants.click();
    await expect(descendants).toHaveAttribute("aria-pressed", "false");
    await w.getByTestId("sidebar-more-collections").click();
    await w.getByTestId("sidebar-manage-folders").click();
    const manualCard = w.locator('[data-folder-id="set197"]');
    await expectCollectionExport(ctx, manualCard, out("direct"), "Tokyo - West", direct);
    await expect(manualCard).toBeVisible();
    await w.getByTestId("manager-tab-smart").click();
    const smartCard = w.locator('[data-manager-smart="rated197"]');
    await expectCollectionExport(ctx, smartCard, out("manager"), "Stars", rated);
    await expect(smartCard).toBeVisible();
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
  }
});
