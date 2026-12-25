// Size filters use displayed pixels and the original's byte count. The
// gallery, saved rules, map and MCP should all agree on the same photos.
const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, galleryCards, showFacet, restoreSeededMtimes, waitForMcp, callToolOk } = require("./helpers/app");
const { sqlite } = require("./helpers/sqlite");
const { cloneAssets } = require("./helpers/clone-assets");

function prepareCatalog(dir) {
  const db = path.join(dir, "catalog.sqlite3");
  // Stored dimensions, shape from the preview, original file size (KB).
  const photos = [
    ["dim199-rotated", 6000, 4000, "portrait", 1536],
    ["dim199-tall", 4000, 6000, "portrait", 2048],
    ["dim199-portrait", 4000, 5000, "portrait", 1600],
    ["dim199-wide", 6000, 4000, "landscape", 1536],
    ["dim199-pano", 4200, 1800, "landscape", 512],
  ];
  cloneAssets(dir, photos.map(([name]) => name));
  for (const [name, width, height, shape, kb] of photos) {
    fs.truncateSync(path.join(dir, "clone-images", name + ".jpg"), kb * 1024);
    sqlite(db, `
      UPDATE assets SET metadata_json=json_set(metadata_json,'$.width',${width},'$.height',${height},'$.file_size',${kb * 1024}),
        display_shape='${shape}', file_size=${kb * 1024} WHERE stem='${name}';
      INSERT INTO asset_locations (asset_id,latitude,longitude,min_latitude,max_latitude,min_longitude,max_longitude,source,precision_level)
        SELECT asset_id,35,135,35,35,135,135,'exif','exact' FROM assets WHERE stem='${name}';
    `);
  }
  restoreSeededMtimes(db);
}

const chip = (w, id) => w.locator(`[data-filter-bar] [data-facet-chip="${id}"] button`);
const panel = (w) => w.locator("[data-popover-panel]");
const button = (w, name) => panel(w).getByRole("button", { name, exact: true });
async function start(w) {
  await w.locator("[data-toolbar-search]").fill("dim199");
  await expect(galleryCards(w)).toHaveCount(5);
  // The grid narrows immediately. Once the debounced search takes effect,
  // Save appears and the row containing Add filter changes width.
  await expect(w.getByRole("button", { name: "Save as smart collection" })).toBeVisible();
  await expect(w.locator("[data-filter-bar]")).toHaveAttribute("data-facets-ready", "true");
  // Done with the search box: its suggestions close. Where the fonts put Add
  // filter right under it (Windows, a wide window), they cover the button.
  await w.locator("[data-toolbar-search]").blur();
  await expect(w.getByTestId("search-tag-suggestions")).toHaveCount(0);
}

test("apply dimensions, ratio and size together, then reopen them as a smart collection", async () => {
  const ctx = await launchApp({ testName: "size-combine", prepareCatalog });
  const w = ctx.window;
  try {
    await start(w);
    await showFacet(w, "dimensions");
    await chip(w, "dimensions").click();
    await panel(w).getByLabel("Width Max").fill("4000");
    await panel(w).getByLabel("Height Min").fill("5000");
    await button(w, "Apply").click();
    await expect(galleryCards(w)).toHaveCount(3);

    await showFacet(w, "aspect_ratio");
    await chip(w, "aspect_ratio").click();
    await button(w, "2:3").click();
    await button(w, "Apply").click();
    await expect(galleryCards(w)).toHaveCount(2);

    await showFacet(w, "file_size");
    await chip(w, "file_size").click();
    await expect(panel(w).getByLabel("Unit")).toHaveValue("MB");
    await panel(w).getByLabel("File size Max").fill("1.5");
    await button(w, "Apply").click();
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(galleryCards(w)).toHaveAttribute("data-image-path", /dim199-rotated\.jpg$/);

    await w.getByRole("button", { name: "Save as smart collection" }).click();
    const input = w.locator("[data-smart-name-input] input");
    await input.fill("Tall prints");
    await input.press("Enter");
    const saved = w.locator("[data-smart-collection]").filter({ hasText: "Tall prints" });
    await expect(saved.locator("span.tabular-nums")).toHaveText("1");
    await w.getByRole("button", { name: /^All Assets/ }).click();
    await saved.click();
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(galleryCards(w)).toHaveAttribute("data-image-path", /dim199-rotated\.jpg$/);
    const { rules, ids } = await w.evaluate(async () => {
      const { rules } = (await window.mediaWorkspace.listCollections()).find((c) => c.name === "Tall prints");
      const rows = await window.mediaWorkspace.browseMapPoints({ base: rules });
      return { rules, ids: rows.map((r) => r.asset_id) };
    });
    expect(rules.filters).toEqual({ width_max: 4000, height_min: 5000, aspect_ratio: "2:3", file_size_max: 1572864 });
    await waitForMcp(ctx.mcpPort);
    const found = await callToolOk(ctx.mcpPort, "search_assets", { query: "dim199", ...rules.filters });
    expect(found.assets.map((a) => a.stem)).toEqual(["dim199-rotated"]);
    expect(ids).toEqual([found.assets[0].asset_id]);
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
  }
});

test("validate bounds, discard drafts, combine custom ratios, exclude and reset", async () => {
  const ctx = await launchApp({ testName: "size-edit", prepareCatalog });
  const w = ctx.window;
  try {
    await start(w);
    await showFacet(w, "file_size");
    await chip(w, "file_size").click();
    await panel(w).getByLabel("Unit").selectOption("KB");
    await panel(w).getByLabel("File size Min").fill("1601");
    await panel(w).getByLabel("File size Max").fill("1600");
    await expect(button(w, "Apply")).toBeDisabled();
    await expect(panel(w).getByRole("alert")).toBeVisible();
    await panel(w).getByLabel("File size Min").fill("1536");
    await panel(w).getByLabel("File size Max").press("Enter");
    await expect(galleryCards(w)).toHaveCount(3);
    await chip(w, "file_size").click();
    await panel(w).getByLabel("File size Max").fill("2048");
    await w.keyboard.press("Escape");
    await expect(galleryCards(w)).toHaveCount(3);
    await chip(w, "file_size").click();
    await expect(panel(w).getByLabel("File size Max")).toHaveValue("1600");
    await button(w, "Reset").click();
    await expect(galleryCards(w)).toHaveCount(5);

    await showFacet(w, "aspect_ratio");
    await chip(w, "aspect_ratio").click();
    await panel(w).getByLabel("Custom ratio").fill("0:0");
    await expect(button(w, "Apply")).toBeDisabled();
    await panel(w).getByLabel("Custom ratio").fill("21：9");
    await button(w, "3:2").click();
    await button(w, "Apply").click();
    await expect(galleryCards(w)).toHaveCount(2);
    await chip(w, "aspect_ratio").click();
    await expect(button(w, "21:9")).toHaveAttribute("aria-pressed", "true");
    await button(w, "Exclude").click();
    await button(w, "Apply").click();
    await expect(galleryCards(w)).toHaveCount(3);
    await expect(chip(w, "aspect_ratio")).toHaveAttribute("data-excluded", "true");
    await chip(w, "aspect_ratio").click();
    await button(w, "Reset").click();
    await expect(galleryCards(w)).toHaveCount(5);
    await expect(chip(w, "aspect_ratio")).not.toHaveAttribute("data-excluded", "true");
  } finally {
    await closeApp(ctx.app, ctx.userDataDir);
  }
});
