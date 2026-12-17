// Words may match different fields on the same photo. Quotes keep a phrase
// together. Punctuation in a camera filename is literal. Saving a search
// keeps those semantics without rewriting previously saved patterns.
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
          VALUES ('old', 'Old pattern', 'smart', '{"version":1,"search":"DSC_0012"}'),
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

test("the gallery and MCP agree on separate words, quoted phrases and literal punctuation", async () => {
  await ctx.window.getByRole("button", { name: /^All Assets/ }).click();
  for (const [query, expected] of [
    ["京都 nightwalk", ["001-red"]],
    ["京都　夜景", ["001-red"]],
    ["夜景 京都", ["001-red"]],
    ["moon blue", ["001-red", "002-orange"]],
    ['京都 "blue moon"', ["001-red"]],
    ["“Blue Moon” 京都", ["001-red"]],
    ["DSC_0012", ["001-red"]],
    ["100%!", ["001-red"]],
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

test("new searches save as words, old saved wildcard patterns still work even while editing", async () => {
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

  await smart("Old pattern").click();
  await shown("001-red", "002-orange");
  await smart("Old pattern").click({ button: "right" });
  await ctx.window.locator("[data-menu-item='edit-rules']").click();
  await expect(search()).toHaveValue("DSC_0012");
  await expect(ctx.window.locator("[data-filter-actions]").getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await shown("001-red", "002-orange");
  await search().fill("DSC_0012 夜景");
  await shown("001-red");
  await ctx.window.locator("[data-filter-actions]").getByRole("button", { name: "Cancel", exact: true }).click();
  await shown("001-red", "002-orange");
  await smart("Kyoto at night").click();
  await shown("001-red");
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

test("editing a nested legacy query keeps the outer status and a wider search ends on clear or deletion", async () => {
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
