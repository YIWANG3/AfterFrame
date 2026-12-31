// Dominant colours: the catch-up job fills them on open for a catalog that
// predates them (the seeded one has them, so they are stripped here), the
// Inspector shows the palette, and the Colour filter takes any colour.

const path = require("path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, mcpCall, galleryCards, showFacet } = require("./helpers/app");
const { sqlite } = require("./helpers/sqlite");

let ctx;
const cards = () => galleryCards(ctx.window);
const bar = () => ctx.window.locator("[data-filter-bar]");
const browseLength = (filters) => ctx.window.evaluate(
  (f) => window.mediaWorkspace.browseImages({ status: "all", filters: f, limit: 1000 }).then((rows) => rows.length),
  filters,
);

test.beforeAll(async () => {
  ctx = await launchApp({
    testName: "color-filter",
    prepareCatalog(catalogDir) {
      sqlite(path.join(catalogDir, "catalog.sqlite3"),
        "DELETE FROM asset_colors; UPDATE catalog_info SET colors_version = NULL;");
    },
  });
  await expect(cards().first()).toBeVisible({ timeout: 15_000 });
  // Previews but no colours: the catch-up job fills them on open.
  await expect.poll(() => ctx.window.evaluate(() => window.mediaWorkspace.getFacetValues({ status: "all" }).then((f) => f.colors_analyzed)), { timeout: 30_000 })
    .toBeGreaterThanOrEqual(13);
  await ctx.window.getByRole("button", { name: "Filters" }).click();
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

test("a gradient photo is found by its own colour, and not by a far one", async () => {
  // 007-purple is painted around rgb(140, 80, 190).
  expect(await browseLength({ color: "#8c50be", color_tolerance: "strict" })).toBeGreaterThanOrEqual(1);
  const purple = await ctx.window.evaluate(
    () => window.mediaWorkspace.browseImages({ status: "all", filters: { color: "#8c50be", color_tolerance: "strict" }, limit: 1000 }).then((rows) => rows.map((r) => r.stem)),
  );
  expect(purple).toContain("007-purple");
  expect(purple).not.toContain("004-green");
  expect(await browseLength({ color: "#00ff00", color_tolerance: "strict" })).toBe(0);
});

test("pick a preset, type a hex, widen the tolerance", async () => {
  await showFacet(ctx.window, "color");
  await bar().getByRole("button", { name: "Colour", exact: true }).click();
  await ctx.window.locator("[data-color-option='#5e35b1']").click(); // a preset purple
  await expect(cards()).toHaveCount(await browseLength({ color: "#5e35b1" }));
  await ctx.window.locator("[data-color-hex-input]").fill("8c50be");
  await ctx.window.locator("[data-color-hex-input]").press("Enter");
  await expect(cards()).toHaveCount(await browseLength({ color: ["#5e35b1", "#8c50be"] }));
  await ctx.window.locator("[data-color-tolerance]").getByRole("button", { name: "Loose" }).click();
  await expect(cards()).toHaveCount(await browseLength({ color: ["#5e35b1", "#8c50be"], color_tolerance: "loose" }));
  await ctx.window.keyboard.press("Escape");
  await bar().getByRole("button", { name: /^Clear/ }).click();
  await expect(cards()).toHaveCount(await browseLength({}));
});

test("a colour can be asked to cover a share of the photo, which each card then says", async () => {
  const shares = () => cards().locator("[data-color-share]").evaluateAll((all) => all.map((el) => Number(el.dataset.colorShare)));
  await bar().getByRole("button", { name: "Colour", exact: true }).click();
  // The share is of a colour: there is nothing to ask before one is picked.
  const slider = ctx.window.getByTestId("color-share");
  await expect(slider).toHaveCount(0);
  await ctx.window.locator("[data-color-hex-input]").fill("8c50be");
  await ctx.window.locator("[data-color-hex-input]").press("Enter");
  const any = await browseLength({ color: "#8c50be" });
  await expect(cards()).toHaveCount(any);
  await expect.poll(async () => (await shares()).length).toBe(any);

  // A bound one of them misses, and the largest meets.
  const seen = (await shares()).sort((a, b) => a - b);
  const least = Math.min(90, Math.floor(seen.at(-1) / 5) * 5);
  await slider.fill(String(least));
  await expect(cards()).toHaveCount(await browseLength({ color: "#8c50be", color_share_min: least / 100 }));
  expect(await browseLength({ color: "#8c50be", color_share_min: least / 100 })).toBeGreaterThanOrEqual(1);
  await expect.poll(async () => Math.min(...await shares())).toBeGreaterThanOrEqual(least);
  await expect(bar().locator('[data-facet-chip="color"]')).toContainText(`≥${least}%`);

  // Nothing is all purple; and without the colour the bound goes with it.
  expect(await browseLength({ color: "#8c50be", color_share_min: 1 })).toBeLessThan(any);
  await ctx.window.keyboard.press("Escape");
  await bar().getByRole("button", { name: /^Clear/ }).click();
  await expect(cards()).toHaveCount(await browseLength({}));
  await expect(cards().locator("[data-color-share]")).toHaveCount(0);
});

test("the Inspector shows the palette; a swatch is a filter", async () => {
  await cards().filter({ hasText: "006-blue" }).first().click();
  // The Inspector keeps the previous photo (and its palette) until the new
  // detail arrives: wait for the title, or the swatch read is the old one.
  await expect(ctx.window.getByTestId("inspector-asset-title")).toHaveText("006-blue.jpg");
  const strip = ctx.window.locator("[data-testid='inspector-palette']");
  await expect(strip).toBeVisible();
  const swatches = strip.locator("[data-swatch]");
  expect(await swatches.count()).toBeGreaterThanOrEqual(1);
  // Dots alone: how much of the photo each covers is in its tooltip.
  await expect(strip).toHaveText("");
  await expect(swatches.first()).toHaveAttribute("title", /\d+% of the picture/);
  const hex = await swatches.first().getAttribute("data-swatch");
  await strip.locator(`[data-swatch="${hex}"]`).click();
  // Both sides settle at their own pace (the grid re-browses, and on the CI
  // VM every sidecar call queues behind the job's polling): compare once
  // both are there.
  await expect.poll(async () => (await cards().count()) === (await browseLength({ color: hex })), { timeout: 20_000 }).toBe(true);
  expect(await browseLength({ color: hex })).toBeGreaterThanOrEqual(1);
  await expect(bar().getByRole("button", { name: /^Clear/ })).toBeVisible();
  await bar().getByRole("button", { name: /^Clear/ }).click();
});

test("Settings ▸ Photo Analysis shows the count and can re-analyse everything", async () => {
  // The catch-up job must be over (its dock card says "Colors" too,
  // and on a slow VM the dock can lag the job by seconds).
  await expect.poll(() => ctx.window.evaluate(() => window.mediaWorkspace.getColorsStatus()), { timeout: 30_000 })
    .toMatchObject({ running: false, analyzed: 13, missing: 0 });
  await expect(ctx.window.getByTestId("job-dock-card")).toHaveCount(0, { timeout: 15_000 });
  await ctx.window.keyboard.press("ControlOrMeta+,");
  await ctx.window.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Photo Analysis" }).click();
  const row = ctx.window.getByTestId("color-analysis");
  await expect(row).toContainText("13 photos analyzed");
  const passes = () => sqlite(path.join(ctx.catalogDir, "catalog.sqlite3"), "SELECT COUNT(*) FROM jobs WHERE job_type='colors'");
  const before = Number(passes());
  // Nothing is missing, so there is only all of them again: asked first.
  await expect(row.getByRole("button", { name: "Analyze", exact: true })).toHaveCount(0);
  await row.getByRole("button", { name: "Analyze all again" }).click();
  expect(Number(passes())).toBe(before);
  await row.getByRole("button", { name: "Analyze", exact: true }).click();
  await expect.poll(() => Number(passes())).toBe(before + 1);
  await expect.poll(() => ctx.window.evaluate(() => window.mediaWorkspace.getColorsStatus()), { timeout: 30_000 })
    .toMatchObject({ running: false, missing: 0 });
  await ctx.window.keyboard.press("Escape");
});

test("an agent can search by colour, and reads the palette in get_asset", async () => {
  const tool = async (name, args) => JSON.parse((await mcpCall(ctx.mcpPort, "tools/call", { name, arguments: args })).content[0].text);
  expect((await tool("search_assets", { color: "#8c50be", color_tolerance: "strict", limit: 100 })).count)
    .toBe(await browseLength({ color: "#8c50be", color_tolerance: "strict" }));
  expect((await tool("search_assets", { color: "#8c50be", color_share_min: 0.3, limit: 100 })).count)
    .toBe(await browseLength({ color: "#8c50be", color_share_min: 0.3 }));
  const found = await tool("search_assets", { query: "006-blue", limit: 5 });
  const detail = await tool("get_asset", { asset_id: found.assets[0].asset_id });
  expect(detail.colors.length).toBeGreaterThanOrEqual(1);
  expect(detail.colors[0]).toMatchObject({ hex: expect.stringMatching(/^#[0-9a-f]{6}$/), share: expect.any(Number) });
});
