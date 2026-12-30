// Words may match different fields on the same photo. Quotes keep a phrase
// together. A camera's filename is found as it is written. A smart collection
// keeps the words of its search and finds what the box finds.
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, callToolOk, galleryCards } = require("./helpers/app");
const { sqlite } = require("./helpers/sqlite");

let ctx;
const search = () => ctx.window.locator("[data-toolbar-search]");
const smart = (name) => ctx.window.locator("[data-smart-collection]").filter({ hasText: name });
const shown = async (...stems) => {
  const cards = galleryCards(ctx.window);
  await expect(cards).toHaveCount(stems.length);
  for (const stem of stems) await expect(cards.filter({ hasText: stem })).toHaveCount(1);
};

test.beforeAll(async () => {
  ctx = await launchApp({
    testName: "keyword-search",
    prepareCatalog(dir) {
      sqlite(path.join(dir, "catalog.sqlite3"), `
        UPDATE assets SET user_description = '京都 Blue Moon DSC_0012 100%! --status' WHERE stem = '001-red';
        UPDATE assets SET user_description = '京都 Blue Full Moon DSC00012 100x!' WHERE stem = '002-orange';
        UPDATE assets SET app_rating = CASE WHEN stem = '001-red' THEN 5 ELSE 0 END WHERE stem IN ('001-red', '002-orange');
        INSERT INTO asset_tags (asset_id, tag, source)
          SELECT asset_id, '夜景', 'user' FROM assets WHERE stem IN ('001-red', '003-yellow');
        INSERT INTO asset_tags (asset_id, tag, source)
          SELECT asset_id, '-night_100%', 'user' FROM assets WHERE stem = '001-red';
        INSERT INTO collections (collection_id, name, kind, rules_json)
          VALUES ('old', 'File name', 'smart', '{"version":1,"search":"DSC_0012"}'),
            ('nested', 'Rated Kyoto', 'smart', '{"version":1,"status":"rated","search":"DSC_0012","base":{"search":"京都"}}');
      `);
    },
  });
  await expect(galleryCards(ctx.window).first()).toBeVisible({ timeout: 15_000 });
  // Only the database knows this alias. A local second pass over the full
  // cards would incorrectly throw it away once the query has settled.
  sqlite(path.join(ctx.catalogDir, "catalog.sqlite3"), `
    INSERT OR IGNORE INTO tags (tag) VALUES ('夜景');
    INSERT INTO tag_aliases (alias, tag) VALUES ('nightwalk', '夜景');
  `);
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

test("the gallery and MCP agree on separate words, quoted phrases and filenames", async () => {
  await ctx.window.getByRole("button", { name: /^All Assets/ }).click();
  for (const [query, expected] of [
    ["京都 nightwalk", ["001-red"]],
    ["京都　夜景", ["001-red"]],
    ["夜景 京都", ["001-red"]],
    ["moon blue", ["001-red", "002-orange"]],
    ['京都 "blue moon"', ["001-red"]],
    ["“Blue Moon” 京都", ["001-red"]],
    ["DSC_0012", ["001-red"]],
    // Punctuation is no part of a word: this is 100, as in CFV 100C.
    ["100%!", ["001-red", "B0016108"]],
    ["京都 夜景 absent", []],
    ["--status", ["001-red"]],
  ]) {
    // Starting from a single result forces a fresh database read when the
    // next query should find two photos that are no longer on screen.
    await search().fill(query);
    await shown(...expected);
    const result = await callToolOk(ctx.mcpPort, "search_assets", { query });
    expect(result.assets.map((a) => a.stem).sort()).toEqual(expected);
  }
});

test("a pasted path finds what is there, whatever it says", async () => {
  await ctx.window.getByRole("button", { name: /^All Assets/ }).click();
  const [file] = sqlite(path.join(ctx.catalogDir, "catalog.sqlite3"), "SELECT canonical_path FROM assets WHERE stem = '001-red'").split("\n");
  await search().fill(file);
  await shown("001-red");
  const folder = path.dirname(file) + path.sep;
  const there = sqlite(path.join(ctx.catalogDir, "catalog.sqlite3"),
    `SELECT count(*) FROM image_lookup_registry WHERE image_path LIKE '${folder.replaceAll("'", "''")}%'`);
  await search().fill(folder);
  await expect(galleryCards(ctx.window)).toHaveCount(Number(there));
  // In a path a date is part of a name. What stands after it is not, unless
  // there is a folder called that or it is in quotation marks.
  const conditions = ctx.window.locator("[data-search-condition]");
  await search().fill(`"${folder}2025-11-03 5星"`);
  await expect(ctx.window.getByTestId("gallery-empty-search")).toBeVisible();
  await expect(conditions).toHaveCount(0);
  for (const text of [`${folder}2025-11-03 5星`, `5星 ${folder}2025-11-03`]) {
    await search().fill(text);
    await expect(conditions).toHaveText(["5★"]);
    await expect(galleryCards(ctx.window)).toHaveCount(0);
  }
  await search().fill(`${file} 5星`);
  await shown("001-red");
  await search().fill("");
});

test("a search saves as words, and a saved one finds what the box finds, also while it is edited", async () => {
  await ctx.window.getByRole("button", { name: /^All Assets/ }).click();
  await search().fill("京都 夜景");
  await shown("001-red");
  const save = ctx.window.getByRole("button", { name: "Save as smart collection" });
  await expect(save).toBeVisible();
  if (process.env.AF_SEARCH_SHOT) await ctx.window.screenshot({ path: process.env.AF_SEARCH_SHOT });
  await save.click();
  const name = ctx.window.locator("[data-smart-name-input] input");
  await name.fill("Kyoto at night");
  await name.press("Enter");
  await expect(smart("Kyoto at night")).toHaveClass(/bg-selected/);
  await expect(search()).toHaveValue("");
  await shown("001-red");

  // _ is part of the name, not any one character: DSC00012 is another file.
  await smart("File name").click();
  await shown("001-red");
  await smart("File name").click({ button: "right" });
  await ctx.window.locator("[data-menu-item='edit-rules']").click();
  await expect(search()).toHaveValue("DSC_0012");
  await expect(ctx.window.locator("[data-filter-actions]").getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await shown("001-red");
  await search().fill("DSC00012");
  await shown("002-orange");
  await ctx.window.locator("[data-filter-actions]").getByRole("button", { name: "Cancel", exact: true }).click();
  await shown("001-red");
  await smart("Kyoto at night").click();
  await shown("001-red");
});

test("a sight is found by its Chinese name where the photo says it in English, also once that is saved", async () => {
  const db = path.join(ctx.catalogDir, "catalog.sqlite3");
  sqlite(db, "UPDATE assets SET user_description = 'The Golden Gate Bridge at dusk' WHERE stem = '004-green'");
  await ctx.window.getByRole("button", { name: /^All Assets/ }).click();
  await search().fill("金门大桥");
  await shown("004-green");
  await ctx.window.getByRole("button", { name: "Save as smart collection" }).click();
  const name = ctx.window.locator("[data-smart-name-input] input");
  await name.fill("The bridge");
  await name.press("Enter");
  await expect(smart("The bridge")).toHaveClass(/bg-selected/);
  await expect(smart("The bridge")).toContainText("1");
  await shown("004-green");

  // Saved right after the last key: what the box says, not what it said before.
  await smart("The bridge").click({ button: "right" });
  await ctx.window.locator("[data-menu-item='edit-rules']").click();
  await expect(search()).toHaveValue("金门大桥");
  await search().fill("京都");
  await shown("001-red", "002-orange");
  await search().fill("DSC00012");
  await ctx.window.locator("[data-filter-actions]").getByRole("button", { name: "Save", exact: true }).click();
  await expect(ctx.window.locator("[data-smart-editing]")).toHaveCount(0);
  await shown("002-orange");
  expect(JSON.parse(sqlite(db, "SELECT rules_json FROM collections WHERE name = 'The bridge'")).search).toBe("DSC00012");
});

test("quotation marks keep what is between them, and what is next to them still says when and how good", async () => {
  await ctx.window.getByRole("button", { name: /^All Assets/ }).click();
  const conditions = ctx.window.locator("[data-search-condition]");
  await search().fill('"blue moon" 5 stars');
  await shown("001-red");
  await expect(conditions).toHaveText(["5★"]);
  await search().fill("五星 “full moon”");
  await expect(galleryCards(ctx.window)).toHaveCount(0);
  // One file's name, whatever numbers are in it, is no list of photos.
  for (const text of ['5 stars "IMG_1234-5678.jpg"', "5 stars IMG_1234-5678.jpg", "5 stars /My Photos/100CANON/IMG_1234.JPG"]) {
    await search().fill(text);
    await expect(galleryCards(ctx.window), text).toHaveCount(0);
    await expect(ctx.window.getByTestId("pick-list"), text).toHaveCount(0);
  }
  await search().fill('"001-red.jpg" 5 stars');
  await shown("001-red");
  await expect(conditions).toHaveText(["5★"]);
  // A sign between words says nothing; a picture sign is looked up.
  await search().fill("blue & moon 100x!");
  await shown("002-orange");
  await search().fill("blue 🌙");
  await expect(galleryCards(ctx.window)).toHaveCount(0);
  await search().fill('"5 stars"');
  await expect(ctx.window.getByTestId("gallery-empty-search")).toBeVisible();
  await expect(conditions).toHaveCount(0);
  await search().fill("");
});

test("a search that could not be read is not saved as its text, and saves once it can be", async () => {
  const db = path.join(ctx.catalogDir, "catalog.sqlite3");
  const saved = () => sqlite(db, "SELECT rules_json FROM collections WHERE name = 'Kyoto, five stars'");
  await ctx.window.getByRole("button", { name: /^All Assets/ }).click();
  await ctx.app.evaluate(({ ipcMain }) => {
    const channel = "workspace:find";
    const find = ipcMain._invokeHandlers.get(channel);
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, () => { throw new Error("Injected search failure"); });
    globalThis.mendFind = () => { ipcMain.removeHandler(channel); ipcMain.handle(channel, find); };
  });
  const save = async () => {
    await ctx.window.getByRole("button", { name: "Save as smart collection" }).click();
    const name = ctx.window.locator("[data-smart-name-input] input");
    await name.fill("Kyoto, five stars");
    await name.press("Enter");
  };
  await search().fill("京都 5 stars");
  await expect(ctx.window.getByTestId("gallery-empty-search")).toBeVisible();
  await expect(ctx.window.getByTestId("search-failed")).toBeVisible();
  await save();
  await expect(ctx.window.getByTestId("toast-card").filter({ hasText: "could not be read" })).toBeVisible();
  await expect(search()).toHaveValue("京都 5 stars");
  expect(saved()).toBe("");
  await ctx.app.evaluate(() => globalThis.mendFind());
  await save();
  await expect(smart("Kyoto, five stars")).toHaveClass(/bg-selected/);
  await shown("001-red");
  expect(JSON.parse(saved())).toMatchObject({ search: "京都", filters: { rating_min: 5 } });
});

test("a photo whose tag is taken off leaves the search that found it by that", async () => {
  const [id] = sqlite(path.join(ctx.catalogDir, "catalog.sqlite3"), "SELECT asset_id FROM assets WHERE stem = '002-orange'").split("\n");
  await callToolOk(ctx.mcpPort, "update_assets", { asset_ids: [id], add_tags: ["夜景"] });
  await ctx.window.getByRole("button", { name: /^All Assets/ }).click();
  await search().fill("夜景");
  await shown("001-red", "002-orange", "003-yellow");
  await callToolOk(ctx.mcpPort, "update_assets", { asset_ids: [id], remove_tags: ["夜景"] });
  await shown("001-red", "003-yellow");
  await expect(search()).toHaveValue("夜景");
  await search().fill("");
});

test("a smart collection counts anew once a large change is in the text index", async () => {
  await expect(smart("File name")).toContainText("1");
  // More than a command takes in itself before it answers, as after an import
  // or an upgrade: the ids are of no photo, so nothing else changes.
  sqlite(path.join(ctx.catalogDir, "catalog.sqlite3"), `
    WITH RECURSIVE numbers(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM numbers WHERE n < 600)
      INSERT INTO search_dirty (asset_id) SELECT 'gone-' || n FROM numbers;
    INSERT INTO asset_tags (asset_id, tag, source) SELECT asset_id, 'DSC_0012', 'user' FROM assets WHERE stem = '003-yellow';
  `);
  await ctx.window.reload();
  await expect(smart("File name")).toContainText("2");
  await smart("File name").click();
  await shown("001-red", "003-yellow");
  sqlite(path.join(ctx.catalogDir, "catalog.sqlite3"), "DELETE FROM asset_tags WHERE tag = 'DSC_0012'");
});

test("tag suggestions handle literal underscores and leading dashes", async () => {
  await ctx.window.getByRole("button", { name: /^All Assets/ }).click();
  await search().click();
  const tags = ctx.window.locator("[data-search-tag]");
  for (const query of ["_", "夜景", "-night"]) {
    await search().fill(query);
    await expect(tags).toHaveCount(1);
    await expect(tags).toHaveAttribute("data-search-tag", query === "夜景" ? "夜景" : "-night_100%");
  }
});

test("editing a nested query keeps the outer status and a wider search ends on clear or deletion", async () => {
  const rated = smart("Rated Kyoto");
  await rated.click();
  await shown("001-red");
  await rated.click({ button: "right" });
  await ctx.window.locator("[data-menu-item='edit-rules']").click();
  await search().fill("Blue Full");
  await expect(ctx.window.getByTestId("gallery-empty-search")).toBeVisible();
  await ctx.window.locator("[data-filter-actions]").getByRole("button", { name: "Cancel", exact: true }).click();
  await shown("001-red");

  const back = ctx.window.getByRole("button", { name: "Back to previous search" });
  for (const action of ["clear", "delete"]) {
    await rated.click();
    await search().fill("002-orange");
    await ctx.window.getByRole("button", { name: "Search All Assets" }).click();
    await shown("002-orange");
    await expect(back).toBeVisible();
    if (action === "clear") await search().fill("");
    else {
      await callToolOk(ctx.mcpPort, "manage_collections", { action: "delete", collection_id: "nested" });
      await expect(rated).toHaveCount(0);
    }
    await expect(back).toHaveCount(0);
  }

  // The deleted origin must not prevent a second, independent detour.
  await ctx.window.getByTitle("Rating ≥ 5").click();
  const empty = ctx.window.getByTestId("gallery-empty-search");
  await empty.getByRole("button", { name: "Search All Assets" }).click();
  await shown("002-orange");
  await expect(back).toBeVisible();
  await back.click();
  await expect(empty).toContainText("All Assets");
  await expect(empty).toContainText("Filters applied");
  await expect(back).toHaveCount(0);
});

// The text index (db/search_index.py): everything the library knows about a
// photo finds it, a word is a whole word, and a change is found at once.
test("people, places, collections and dates are found, by whole words, as soon as they change", async () => {
  const db = path.join(ctx.catalogDir, "catalog.sqlite3");
  sqlite(db, `
    UPDATE assets SET metadata_json = json_set(metadata_json, '$.capture_time', '2025-11-03T18:20:00', '$.lens_model', 'RF70-200mm F2.8 L IS USM')
      WHERE stem = '004-green';
    UPDATE assets SET user_description = 'A cat asleep' WHERE stem = '004-green';
    UPDATE assets SET user_description = 'Cathedral, unknown location' WHERE stem = '005-teal';
    INSERT INTO asset_locations (asset_id, latitude, longitude, min_latitude, max_latitude, min_longitude, max_longitude, source, precision_level, country_code, city_en, city_zh)
      SELECT asset_id, 35.7, 139.7, 35.7, 35.7, 139.7, 139.7, 'manual', 'exact', 'JP', 'Tokyo', '东京都' FROM assets WHERE stem = '004-green'
      ON CONFLICT(asset_id) DO UPDATE SET country_code = 'JP', city_en = 'Tokyo', city_zh = '东京都';
    INSERT OR IGNORE INTO face_models (model_id, model_version, kind, manifest_hash) VALUES ('m', '1', 'arcface', 'h');
    INSERT INTO person_groups (group_id, model_id, model_version, name, state) VALUES ('ann', 'm', '1', 'Annabel', 'confirmed');
    INSERT INTO asset_faces (face_id, asset_id, model_id, model_version, bbox_json, landmarks_json, quality, detection_confidence, embedding_blob)
      SELECT 'face', asset_id, 'm', '1', '[0,0,1,1]', '[]', 'standard', 0.9, x'00' FROM assets WHERE stem = '005-teal';
    INSERT INTO person_group_faces (group_id, face_id) VALUES ('ann', 'face');
    INSERT INTO collections (collection_id, name, kind) VALUES ('autumn', '秋天的旅行', 'manual');
    INSERT INTO collection_items (collection_id, asset_id) SELECT 'autumn', asset_id FROM assets WHERE stem = '004-green';
  `);
  await ctx.window.getByRole("button", { name: /^All Assets/ }).click();
  for (const [query, expected] of [
    ["Annabel", ["005-teal"]],
    // 002-orange was taken in Tokyo by its own GPS, and is described as 京都,
    // which 东京都 is not.
    ["东京", ["002-orange", "004-green"]],
    ["日本 tokyo", ["002-orange", "004-green"]],
    ["京都 日本", ["002-orange"]],
    ["秋天", ["004-green"]],
    ["2025年11月", ["004-green"]],
    ["70-200", ["004-green", "0Y1A6707-9"]],
    ["cat", ["004-green"]],
    ["cath", ["005-teal"]],
  ]) {
    await search().fill(query);
    await shown(...expected);
    const result = await callToolOk(ctx.mcpPort, "search_assets", { query });
    expect(result.assets.map((a) => a.stem).sort()).toEqual(expected);
  }

  await callToolOk(ctx.mcpPort, "update_person", { action: "rename", person_id: "ann", name: "Beatrice" });
  await search().fill("Beatrice");
  await shown("005-teal");
  await search().fill("Annabel");
  await shown();
});
