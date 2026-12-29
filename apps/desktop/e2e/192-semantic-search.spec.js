// The CI cases require no network or weights. Set AFTERFRAME_TEST_SEMANTIC
// to a pinned upstream folder to exercise the real runtime on this machine.
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const { launchApp, closeApp, galleryCards, callToolOk, importAndWait } = require("./helpers/app");
const { sqlite } = require("./helpers/sqlite");
const { directory } = require("../electron/semanticModel");

const weights = process.env.AFTERFRAME_TEST_SEMANTIC;
const shot = process.env.AF_SEMANTIC_SHOTS;

async function settings(w) {
  await w.evaluate(() => window.dispatchEvent(new CustomEvent("afterframe:open-settings", { detail: { tab: "analysis" } })));
  await expect(w.getByTestId("semantic-model")).toBeVisible();
}

async function pick(app, w, folder) {
  await app.evaluate(({ dialog }, selected) => {
    dialog.showOpenDialog = async () => ({ canceled: !selected, filePaths: selected ? [selected] : [] });
  }, folder);
  const model = w.getByTestId("semantic-model");
  const toggle = model.getByRole("button", { name: /Search by description/ });
  if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
  await model.getByRole("button", { name: "Import folder…", exact: true }).click();
}

test("strong matches can be empty and the wider search remains available", async () => {
  test.skip(!weights, "Supply the optional model folder to run real offline inference.");
  test.setTimeout(120_000);
  const { app, window: w, userDataDir } = await launchApp({ testName: "semantic-strong" });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    await settings(w);
    await pick(app, w, weights);
    await w.keyboard.press("Escape");
    const open = w.getByTestId("semantic-open");
    const dialog = w.getByTestId("semantic-dialog");
    const input = dialog.getByRole("textbox");
    const toggle = dialog.getByRole("checkbox", { name: "Only show strong matches" });
    await open.click();
    await expect(toggle).not.toBeChecked();
    await toggle.check();
    await input.fill("梵高自画像");
    await input.press("Enter");
    await expect(dialog.getByTestId("search-preparation")).toContainText("Prepare 13 photos in this library");
    expect((await w.evaluate(() => window.mediaWorkspace.semanticStatus(true))).job.active).toBe(false);
    await w.keyboard.press("Escape");
    await settings(w);
    await w.getByRole("button", { name: "Build index" }).click();
    await expect(w.getByTestId("semantic-index")).toContainText("Indexed 13 of 13", { timeout: 45_000 });
    await w.keyboard.press("Escape");
    await open.click();
    await toggle.check();
    await input.fill("梵高自画像");
    await input.press("Enter");
    await expect(w.getByTestId("reference-ranking")).toHaveText("Strong matches", { timeout: 30_000 });
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(galleryCards(w).first()).toContainText("B0016108");
    await open.click();
    await expect(toggle).toBeChecked();
    await input.fill("snowy mountains over a lake");
    await input.press("Enter");
    await expect(dialog.getByRole("alert")).toContainText("No strong matches", { timeout: 30_000 });
    if (shot) await w.screenshot({ path: path.join(shot, "relevance.png") });
    await toggle.uncheck();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await input.press("Enter");
    await expect(w.getByTestId("reference-ranking")).toHaveText("By meaning", { timeout: 30_000 });
    await expect(galleryCards(w)).toHaveCount(13);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("conversational descriptions keep the user's wording and find the same subject offline", async () => {
  test.skip(!weights, "Requires the optional offline model.");
  test.setTimeout(120_000);
  const ctx = await launchApp({ testName: "semantic-phrasing" });
  const { app, window: w, userDataDir, mcpPort } = ctx;
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    await settings(w);
    await pick(app, w, weights);
    await w.getByRole("button", { name: "Build index" }).click();
    await expect(w.getByTestId("semantic-index")).toContainText("Indexed 13 of 13", { timeout: 45_000 });
    await w.keyboard.press("Escape");
    const request = "Could you please show me all my pictures of a self portrait of Van Gogh?";
    await w.getByTestId("semantic-open").click();
    const dialog = w.getByTestId("semantic-dialog");
    await dialog.getByRole("checkbox", { name: "Only show strong matches" }).check();
    await dialog.getByRole("textbox").fill(request);
    await dialog.getByRole("textbox").press("Enter");
    await expect(w.getByTestId("gallery-title")).toHaveText("“" + request + "”", { timeout: 30_000 });
    await expect(w.getByTestId("reference-ranking")).toHaveText("Strong matches");
    await expect(galleryCards(w).first()).toContainText("B0016108");
    const rank = async (semantic) => {
      const result = await callToolOk(mcpPort, "search_assets", { semantic });
      return result.assets.map((asset) => asset.stem);
    };
    const direct = await rank("蓝色夜空下的铁塔的图片");
    expect(direct[0]).toContain("IMG_0695");
    expect(await rank("能不能帮我找一下图库里所有蓝色夜空下的铁塔的照片？")).toEqual(direct);

    // The bare “海上的浮标” falls just below the strong cutoff with the
    // pinned weights. A conversational request must retain the photo cue.
    const folder = path.join(userDataDir, "buoy");
    fs.mkdirSync(folder);
    fs.copyFileSync(path.join(__dirname, "fixtures", "pet-images", "sealions_01.jpg"), path.join(folder, "buoy.jpg"));
    expect((await importAndWait(mcpPort, { image_dirs: [folder] })).status).toBe("succeeded");
    await settings(w);
    await w.getByRole("button", { name: "Update index" }).click();
    await expect(w.getByTestId("semantic-index")).toContainText("Indexed 14 of 14", { timeout: 45_000 });
    await w.keyboard.press("Escape");
    await w.getByTestId("semantic-open").click();
    await dialog.getByRole("checkbox", { name: "Only show strong matches" }).check();
    await dialog.getByRole("textbox").fill("能不能帮我找一下图库里所有海上的浮标的照片？");
    await dialog.getByRole("textbox").press("Enter");
    await expect(galleryCards(w).first()).toContainText("buoy", { timeout: 30_000 });
    await expect(w.getByTestId("reference-ranking")).toHaveText("Strong matches");
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("keyword search still works with no model and a failed or cancelled offline import leaves no weights", async () => {
  const { app, window: w, catalogDir, userDataDir } = await launchApp({ testName: "semantic-absent" });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    await settings(w);
    const status = await w.evaluate(() => window.mediaWorkspace.semanticStatus(true));
    expect(status).toMatchObject({ installed: false, present: false, indexed: 0, total: 13 });
    if (status.available) {
      await pick(app, w, null);
      await expect(w.getByTestId("semantic-model").getByRole("button", { name: "Download model" })).toBeEnabled();
      await expect(w.getByRole("alert")).toHaveCount(0);
      await pick(app, w, catalogDir);
      await expect(w.getByRole("alert")).toContainText("Installation failed");
    } else {
      await expect(w.getByTestId("semantic-model")).toContainText("runtime");
      await expect(w.getByTestId("semantic-model").getByRole("button", { name: "Download model" })).toHaveCount(0);
    }
    expect(fs.existsSync(directory(userDataDir))).toBe(false);
    await w.keyboard.press("Escape");
    await expect(w.getByTestId("semantic-open")).toHaveCount(status.available ? 1 : 0);
    await w.locator("[data-toolbar-search]").fill("B0016108");
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(galleryCards(w).first()).toContainText("B0016108");
    expect(sqlite(path.join(catalogDir, "catalog.sqlite3"), "SELECT count(*) FROM jobs WHERE job_type='semantic'")).toBe("0");
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("description filters narrow the index and can be bypassed or used without a scene", async () => {
  test.skip(!weights, "Supply the optional model folder to run real offline inference.");
  test.setTimeout(120_000);
  const { app, window: w, userDataDir } = await launchApp({
    testName: "semantic-filters",
    prepareCatalog(dir) {
      sqlite(path.join(dir, "catalog.sqlite3"), `UPDATE assets SET app_rating=5,
        metadata_json=json_set(coalesce(metadata_json, '{}'), '$.camera_make', 'Hasselblad AB',
          '$.camera_model', 'Fixture X2D', '$.capture_time', '2025-05-04T10:20:00') WHERE stem LIKE 'IMG_0695%'`);
    },
  });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    await settings(w);
    await pick(app, w, weights);
    await w.getByRole("button", { name: "Build index" }).click();
    await expect(w.getByTestId("semantic-index")).toContainText("Indexed 13 of 13", { timeout: 45_000 });
    await w.keyboard.press("Escape");
    await w.locator("[data-toolbar-search]").fill("red");
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(galleryCards(w).first()).not.toContainText("IMG_0695");
    await w.getByTestId("semantic-open").click();
    const dialog = w.getByTestId("semantic-dialog");
    const input = dialog.getByRole("textbox");
    const toggle = dialog.getByRole("checkbox", { name: "Apply recognized filters" });
    // The camera isn't in the narrowed view. It still belongs to the library.
    await input.fill("用哈苏 Fixture X2D拍的照片");
    await expect(dialog.getByTestId("semantic-filters")).toContainText("Fixture X2D");
    await expect(dialog).toContainText("newest first");
    await input.fill("2025年用哈苏拍的四星以上的蓝色夜空下的铁塔");
    await expect(dialog).toContainText("Scene · 蓝色夜空下的铁塔");
    await expect(dialog).toContainText("≥4★");
    await toggle.uncheck();
    await expect(dialog).not.toContainText("≥4★");
    await toggle.check();
    if (shot) await w.screenshot({ path: path.join(shot, "language.png") });
    await input.press("Enter");
    await expect(w.getByTestId("reference-ranking")).toHaveText("By meaning", { timeout: 30_000 });
    // The fixture already includes a newer five-star Hasselblad photo of a framed portrait.
    await expect(galleryCards(w)).toHaveCount(2);
    await expect(galleryCards(w).first()).toContainText("IMG_0695");
    await expect(galleryCards(w).last()).toContainText("B0016108");
    await w.getByTestId("semantic-open").click();
    await input.fill("in 1991 rated 5 stars");
    await input.press("Enter");
    await expect(dialog.getByRole("alert")).toContainText("No photos match");
    await input.fill("Could you please show me all my photos from 2025?");
    await expect(dialog).toContainText("newest first");
    await input.fill("Photos shot on a Hasselblad in 2025 rated 5 stars");
    await expect(dialog).toContainText("newest first");
    await input.press("Enter");
    await expect(w.getByTestId("reference-ranking")).toHaveText("Newest first");
    await expect(galleryCards(w)).toHaveCount(2);
    await expect(galleryCards(w).first()).toContainText("B0016108");
    await expect(galleryCards(w).last()).toContainText("IMG_0695");
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("local indexing, ranked Chinese and English search, return, incremental refresh and removal", async () => {
  test.skip(!weights, "Supply the optional model folder to run real offline inference.");
  test.setTimeout(120_000);
  const ctx = await launchApp({ testName: "semantic-offline" });
  const { app, window: w, catalogDir, userDataDir } = ctx;
  const db = path.join(catalogDir, "catalog.sqlite3");
  const open = w.getByTestId("semantic-open");
  const dialog = w.getByTestId("semantic-dialog");
  const button = (name) => w.getByRole("button", { name, exact: true });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    await settings(w);
    await pick(app, w, weights);
    await expect(w.getByTestId("semantic-model")).toContainText("Installed");
    await w.keyboard.press("Escape");
    await open.click();
    await dialog.getByRole("textbox").fill("海狮");
    await dialog.getByRole("textbox").press("Enter");
    await expect(dialog.getByTestId("search-preparation")).toContainText("Prepare 13 photos in this library");
    expect((await w.evaluate(() => window.mediaWorkspace.semanticStatus(true))).job.active).toBe(false);
    await w.keyboard.press("Escape");
    await settings(w);
    await button("Build index").click();
    await expect(w.getByTestId("semantic-index")).toContainText("Indexed 13 of 13", { timeout: 45_000 });
    await expect(button("Update index")).toBeDisabled();
    if (shot) await w.screenshot({ path: path.join(shot, "semantic-settings.png") });
    await w.keyboard.press("Escape");
    const keyword = w.locator("[data-toolbar-search]");
    await keyword.fill("red");
    await expect(galleryCards(w)).toHaveCount(1);
    await open.click();
    const input = dialog.getByRole("textbox");
    await input.fill("蓝色夜空下的铁塔");
    await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
    await expect(dialog.getByRole("button", { name: "Search" })).toBeEnabled();
    if (shot) await w.screenshot({ path: path.join(shot, "semantic-search.png") });
    await input.press("Enter");
    await expect(w.getByTestId("gallery-title")).toHaveText("“蓝色夜空下的铁塔”", { timeout: 30_000 });
    await expect(w.getByTestId("reference-ranking")).toHaveText("By meaning");
    await expect(galleryCards(w).first()).toContainText("IMG_0695");
    await expect(w.getByTestId("reference-thumbnail")).toHaveCount(0);
    if (shot) {
      for (const theme of ["dark", "light"]) {
        await w.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
        await w.screenshot({ path: path.join(shot, "semantic-" + theme + ".png") });
      }
    }
    await button("Back to previous search").click();
    await expect(keyword).toHaveValue("red");
    await expect(galleryCards(w)).toHaveCount(1);
    const result = await callToolOk(ctx.mcpPort, "search_assets", { semantic: "a framed painted portrait", limit: 1 });
    expect(result.approximate).toBe(true);
    expect(result.assets.map((asset) => asset.stem)).toEqual(["B0016108"]);
    sqlite(db, "UPDATE asset_semantic SET model='obsolete' WHERE asset_id='image_1f9dab80c352819829ab31a8'");
    await settings(w);
    await expect(w.getByTestId("semantic-index")).toContainText("Indexed 12 of 13");
    await button("Update index").click();
    await expect(w.getByTestId("semantic-index")).toContainText("Indexed 13 of 13", { timeout: 30_000 });
    expect(sqlite(db, "SELECT json_extract(result_json,'$.indexed') FROM jobs WHERE job_type='semantic' ORDER BY rowid DESC LIMIT 1")).toBe("1");
    await w.getByTestId("semantic-model").getByRole("button", { name: /Search by description/ }).click();
    await button("Remove model").click();
    await button("Confirm").click();
    await expect(w.getByTestId("semantic-model").getByRole("button", { name: "Download model" })).toBeVisible();
    expect(fs.existsSync(directory(userDataDir))).toBe(false);
    expect(sqlite(db, "SELECT COUNT(*) FROM asset_semantic")).toBe("13");
    await button("Clear index").click();
    await button("Confirm").click();
    await expect(w.getByTestId("semantic-index")).toHaveCount(0);
    expect(sqlite(db, "SELECT count(*) FROM asset_semantic")).toBe("0");
    await w.keyboard.press("Escape");
    await open.click();
    await expect(dialog.getByTestId("search-preparation")).toContainText("191 MB");
    await w.keyboard.press("Escape");
    await expect(keyword).toHaveValue("red");
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("automatic indexing is opt-in per library and picks up a new RAW without a second full pass", async () => {
  test.skip(!weights, "Requires the optional offline model.");
  test.setTimeout(120_000);
  const ctx = await launchApp({ testName: "semantic-auto" });
  const { app, window: w, userDataDir, catalogDir, mcpPort } = ctx;
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    await settings(w);
    await pick(app, w, weights);
    const toggle = w.getByTestId("semantic-auto").getByRole("switch");
    const index = w.getByTestId("semantic-index");
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await expect(index).toContainText("Indexed 13 of 13", { timeout: 45_000 });
    const folder = path.join(userDataDir, "new-raw");
    fs.mkdirSync(folder);
    fs.copyFileSync(path.join(__dirname, "fixtures/raw/luna-evening.dng"), path.join(folder, "next.dng"));
    expect((await importAndWait(mcpPort, { image_dirs: [folder] })).status).toBe("succeeded");
    await expect(index).toContainText("Indexed 14 of 14", { timeout: 45_000 });
    const db = path.join(catalogDir, "catalog.sqlite3");
    expect(sqlite(db, "SELECT group_concat(n, ',') FROM (SELECT json_extract(result_json, '$.indexed') n FROM jobs WHERE job_type='semantic' ORDER BY rowid)")).toBe("13,1");
    // Recreate a RAW that missed its thumbnail during import. The gallery
    // fills it on demand without creating another import or preview job.
    const raw = path.join(folder, "next.dng");
    const id = sqlite(db, "SELECT asset_id FROM assets WHERE stem='next' AND asset_type='raw'");
    expect(id).toBeTruthy();
    sqlite(db, `DELETE FROM asset_semantic WHERE asset_id='${id}';
      DELETE FROM preview_entries WHERE asset_id='${id}' AND kind='preview';`);
    const waiting = await w.evaluate(() => window.mediaWorkspace.semanticStatus(true));
    expect(waiting.waitingForPreview).toBe(1);
    const repaired = await w.evaluate((file) => window.mediaWorkspace.ensurePreviews([file]), raw);
    expect(repaired.generated).toBe(1);
    await expect.poll(() => sqlite(db, `SELECT count(*) FROM asset_semantic WHERE asset_id='${id}'`),
      { timeout: 45_000 }).toBe("1");
    await expect.poll(() => sqlite(db, "SELECT count(*) FROM jobs WHERE job_type='semantic' AND status='succeeded'"),
      { timeout: 30_000 }).toBe("3");
    await expect(index).toContainText("Indexed 14 of 14", { timeout: 30_000 });
    if (shot) await w.screenshot({ path: path.join(shot, "automatic.png") });
    await index.getByRole("button", { name: "Clear index" }).click();
    await w.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect(index).toContainText("Indexed 0 of 14");
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("a standalone RAW with a thumbnail is eligible even with its original offline", async () => {
  test.setTimeout(120_000);
  const { app, window: w, userDataDir, catalogDir, mcpPort } = await launchApp({
    testName: "semantic-raw", catalogFixture: "empty",
  });
  try {
    const folder = path.join(userDataDir, "photos");
    fs.mkdirSync(folder);
    const raw = path.join(folder, "alone.dng");
    fs.copyFileSync(path.join(__dirname, "fixtures/raw/luna-evening.dng"), raw);
    expect((await importAndWait(mcpPort, { image_dirs: [folder] })).status).toBe("succeeded");
    await expect(galleryCards(w).first()).toBeVisible();
    fs.renameSync(raw, raw + ".offline");
    const status = await w.evaluate(() => window.mediaWorkspace.semanticStatus(true));
    expect(status).toMatchObject({ total: 1, indexed: 0 });
    await settings(w);
    if (!weights) return;
    await pick(app, w, weights);
    await w.getByRole("button", { name: "Build index", exact: true }).click();
    await expect(w.getByTestId("semantic-index")).toContainText("Indexed 1 of 1", { timeout: 40_000 });
    await w.keyboard.press("Escape");
    await w.getByTestId("semantic-open").click();
    const input = w.getByTestId("semantic-dialog").getByRole("textbox");
    await input.fill("月亮");
    await input.press("Enter");
    await expect(w.getByTestId("reference-ranking")).toHaveText("By meaning", { timeout: 30_000 });
    await expect(galleryCards(w).first()).toContainText("alone");
    expect(sqlite(path.join(catalogDir, "catalog.sqlite3"),
      "SELECT COUNT(*) FROM preview_entries WHERE kind='preview-hd'")).toBe("0");
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("current view and MCP rank within the scope before taking the nearest 100", async () => {
  test.skip(!weights, "Requires the optional offline model.");
  test.setTimeout(120_000);
  const ctx = await launchApp({ testName: "semantic-scope" });
  const { app, window: w, catalogDir, userDataDir } = ctx;
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    await settings(w);
    await pick(app, w, weights);
    await w.getByRole("button", { name: "Build index" }).click();
    await expect(w.getByTestId("semantic-index")).toContainText("Indexed 13 of 13", { timeout: 45_000 });
    await w.keyboard.press("Escape");
    // Put 101 copies of the top hit ahead of the photo in our keyword view.
    const { cloneAssets } = require("./helpers/clone-assets");
    const tower = sqlite(path.join(catalogDir, "catalog.sqlite3"), "SELECT stem FROM assets WHERE stem LIKE 'IMG_0695%' LIMIT 1");
    cloneAssets(catalogDir, Array.from({ length: 101 }, (_, i) => "towercopy" + i), { source: tower });
    sqlite(path.join(catalogDir, "catalog.sqlite3"), `
      INSERT INTO asset_semantic (asset_id, model, vector, fingerprint, file_size, modified_time)
      SELECT a.asset_id, s.model, s.vector, a.fingerprint, a.file_size, a.modified_time
      FROM assets a CROSS JOIN asset_semantic s JOIN assets t ON t.asset_id=s.asset_id
      WHERE a.stem LIKE 'towercopy%' AND t.stem LIKE 'IMG_0695%';
    `);
    const semantic = "蓝色夜空下的铁塔";
    const global = await callToolOk(ctx.mcpPort, "search_assets", { semantic, limit: 100 });
    expect(global.assets).toHaveLength(100);
    expect(global.assets.some((a) => a.stem === "001-red")).toBe(false);
    const scoped = await callToolOk(ctx.mcpPort, "search_assets", { semantic, query: "001-red" });
    expect(scoped.assets.map((a) => a.stem)).toEqual(["001-red"]);
    const keyword = w.locator("[data-toolbar-search]");
    await keyword.fill("001-red");
    await expect(galleryCards(w)).toHaveCount(1);
    await w.getByTestId("semantic-open").click();
    const dialog = w.getByTestId("semantic-dialog");
    const within = dialog.getByRole("checkbox", { name: "Search only in the current view" });
    await expect(within).not.toBeChecked();
    await within.check();
    await dialog.getByRole("textbox").fill(semantic);
    if (shot) await w.screenshot({ path: path.join(shot, "scope.png") });
    await dialog.getByRole("button", { name: "Search" }).click();
    await expect(w.getByTestId("reference-ranking")).toBeVisible({ timeout: 30_000 });
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(galleryCards(w).first()).toContainText("001-red");
    await w.getByRole("button", { name: "Back to previous search" }).click();
    await expect(keyword).toHaveValue("001-red");
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("automatic indexing, current view, description filters and strong matches work together", async () => {
  test.skip(!weights, "Supply the optional model folder to run real offline inference.");
  test.setTimeout(120_000);
  const { app, window: w, userDataDir } = await launchApp({ testName: "semantic-integrated" });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    await settings(w);
    await pick(app, w, weights);
    await w.getByTestId("semantic-auto").getByRole("switch").click();
    await expect(w.getByTestId("semantic-index")).toContainText("Indexed 13 of 13", { timeout: 45_000 });
    await w.keyboard.press("Escape");
    const keyword = w.locator("[data-toolbar-search]");
    await keyword.fill("B0016108");
    await expect(galleryCards(w)).toHaveCount(1);
    const open = w.getByTestId("semantic-open");
    await open.click();
    const dialog = w.getByTestId("semantic-dialog");
    const within = dialog.getByRole("checkbox", { name: "Search only in the current view" });
    const strong = dialog.getByRole("checkbox", { name: "Only show strong matches" });
    const input = dialog.getByRole("textbox");
    await within.check();
    await input.fill("2025年用佳能拍的五星照片");
    await expect(strong).toHaveCount(0);
    await input.press("Enter");
    await expect(dialog.getByRole("alert")).toContainText("No photos match these filters. Try widening the search", { timeout: 30_000 });
    await input.fill("2025年用佳能拍的五星城市天际线");
    await strong.check();
    await input.press("Enter");
    await expect(dialog.getByRole("alert")).toContainText("No strong matches in this selection", { timeout: 30_000 });
    await input.fill("2025年用哈苏拍的四星以上的梵高自画像");
    await expect(dialog).toContainText("Scene · 梵高自画像");
    await expect(strong).toBeChecked();
    if (shot) await w.screenshot({ path: path.join(shot, "combined.png") });
    await input.press("Enter");
    await expect(w.getByTestId("reference-ranking")).toHaveText("Strong matches", { timeout: 30_000 });
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(galleryCards(w).first()).toContainText("B0016108");
    await w.getByRole("button", { name: "Back to previous search" }).click();
    await expect(keyword).toHaveValue("B0016108");
    await open.click();
    await input.fill("2025年用佳能拍的五星照片");
    await input.press("Enter");
    await expect(w.getByTestId("reference-ranking")).toHaveText("Newest first", { timeout: 30_000 });
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(galleryCards(w).first()).toContainText("0Y1A6707");
  } finally {
    await closeApp(app, userDataDir);
  }
});

// Exercise the real gallery, search and consent dialog even in a build without
// the optional runtime. No downloads or external requests leave the test.
test("a keyword becomes a visual search only on confirmation, with retry and a single library job", async () => {
  const { app, window: w, catalogDir, userDataDir } = await launchApp({ testName: "search-setup" });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    const asset = sqlite(path.join(catalogDir, "catalog.sqlite3"), "SELECT asset_id FROM assets WHERE stem LIKE 'IMG_0695%' LIMIT 1");
    await app.evaluate(({ ipcMain }, { catalogPath, asset }) => {
      const state = globalThis.searchSetup = { calls: [], info: {
        catalogPath, available: true, installed: false, present: false, indexed: 0, total: 13, job: {},
      } };
      const handle = (channel, handler) => {
        ipcMain.removeHandler("workspace:" + channel);
        ipcMain.handle("workspace:" + channel, handler);
      };
      handle("semantic-status", () => state.info);
      handle("semantic-action", async (_, { action, expectedTotal }) => {
        state.calls.push(action);
        if (action === "download") {
          if (state.outcome === "full") throw new Error("ENOSPC");
          if (state.outcome === "offline") throw new Error("Network offline");
          if (state.outcome !== "success") {
            state.info.progress = 0.3;
            return new Promise((resolve) => { state.release = resolve; });
          }
          state.info.installed = state.info.present = true;
          return { installed: true };
        }
        if (action === "cancel") {
          state.info.progress = null;
          state.release();
        }
        if (action === "index" && expectedTotal === 13) {
          state.info.job = { jobId: "fixture-search", active: true };
          state.info.indexed = 3;
          return state.info.job;
        }
      });
      handle("semantic-search", (_, args) => {
        state.calls.push(args.query);
        if (state.info.job.active) return new Promise((resolve) => {
          state.endPartial = () => resolve({ hasIndex: true, ids: [] });
        });
        return { hasIndex: true, ids: [asset] };
      });
    }, { catalogPath: catalogDir, asset });
    const calls = () => app.evaluate(() => globalThis.searchSetup.calls);
    const refresh = () => w.evaluate(() => window.dispatchEvent(new Event("semantic:changed")));
    await refresh();
    const input = w.locator("[data-toolbar-search]");
    const query = "雪地里的小狗";
    await input.fill(query);
    await expect(galleryCards(w)).toHaveCount(0);
    await w.getByTestId("semantic-suggestion").click();
    const dialog = w.getByTestId("semantic-dialog");
    const setup = dialog.getByTestId("search-preparation");
    const download = setup.getByRole("button", { name: "Download and prepare" });
    await expect(dialog.getByRole("textbox")).toHaveValue(query);
    await expect(setup).toContainText("191 MB");
    await expect(setup).toContainText("Prepare 13 photos in this library");
    await expect(setup).toContainText("No photos are uploaded");
    await expect(setup).toContainText("won’t turn on automatic updates");
    await dialog.getByRole("textbox").press("Enter");
    expect(await calls()).toEqual([]);
    if (shot) {
      await w.evaluate(() => window.__afterframeTest.setLocale("zh-CN"));
      await expect(setup).toContainText("只在本机分析");
      for (const theme of ["light", "dark"]) {
        await w.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
        await w.screenshot({ path: path.join(shot, "prepare-" + theme + ".png"), animations: "disabled" });
      }
      await w.evaluate(() => window.__afterframeTest.setLocale("en"));
    }
    await download.click();
    await expect(setup).toContainText("30%");
    await setup.getByRole("button", { name: "Cancel" }).click();
    await expect(download).toBeVisible();
    expect(await calls()).toEqual(["download", "cancel"]);
    for (const [outcome, message] of [["full", "Not enough disk space"], ["offline", "Check your connection"]]) {
      await app.evaluate((_, value) => { globalThis.searchSetup.outcome = value; }, outcome);
      await download.click();
      await expect(setup.getByRole("alert")).toContainText(message);
      await expect(dialog.getByRole("textbox")).toHaveValue(query);
    }
    await app.evaluate(() => { globalThis.searchSetup.outcome = "success"; });
    await download.click();
    await expect(setup).toContainText("3 of 13");
    await expect(dialog.getByRole("button", { name: "Search ready photos" })).toBeEnabled();
    await expect(download).toHaveCount(0);
    await dialog.getByRole("button", { name: "Search ready photos" }).click();
    await expect.poll(() => app.evaluate(() => !!globalThis.searchSetup.endPartial)).toBe(true);
    // A stale terminal snapshot cannot consume the job we just started.
    await app.evaluate(() => {
      globalThis.searchSetup.info.job = { jobId: "old", status: "cancelled", active: false };
    });
    await refresh();
    await expect(setup).toContainText("Prepare 10 photos in this library");
    await expect(setup.getByRole("alert")).toHaveCount(0);
    await app.evaluate(() => {
      const { info } = globalThis.searchSetup;
      info.job = { jobId: "fixture-search", active: false, status: "succeeded" };
      info.indexed = 13;
    });
    await refresh();
    await expect(setup).toHaveCount(0);
    await app.evaluate(() => globalThis.searchSetup.endPartial());
    await expect(w.getByTestId("gallery-title")).toHaveText("“" + query + "”");
    await expect(galleryCards(w).first()).toContainText("IMG_0695");
    await w.getByRole("button", { name: "Back to previous search" }).click();
    await expect(input).toHaveValue(query);
    expect(await calls()).toEqual(["download", "cancel", "download", "download", "download", "index", query, query]);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("missing previews don't invite a download, incomplete files need confirmation and stopping keeps ready photos", async () => {
  const { app, window: w, catalogDir, userDataDir } = await launchApp({ testName: "search-recovery" });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    await app.evaluate(({ ipcMain }, catalogPath) => {
      const info = globalThis.recovery = { catalogPath, available: true, total: 0, indexed: 0, waitingForPreview: 1, calls: [] };
      ipcMain.removeHandler("workspace:semantic-status");
      ipcMain.handle("workspace:semantic-status", () => info);
      ipcMain.removeHandler("workspace:semantic-action");
      ipcMain.handle("workspace:semantic-action", (_, { action, jobId }) => {
        info.calls.push(action);
        if (action === "remove-incomplete") info.present = false;
        if (action === "stop" && jobId === "partial") info.job = { active: false, status: "cancelled" };
      });
    }, catalogDir);
    const update = async (values) => {
      await app.evaluate((_, data) => { Object.assign(globalThis.recovery, data); }, values);
      await w.evaluate(() => window.dispatchEvent(new Event("semantic:changed")));
    };
    await update({});
    await w.getByTestId("semantic-open").click();
    const panel = w.getByTestId("search-preparation");
    await expect(panel).toContainText("1 RAW photo is waiting for a thumbnail");
    await expect(panel.getByRole("button", { name: /Download/ })).toHaveCount(0);
    await update({ total: 4, waitingForPreview: 0, present: true });
    const remove = panel.getByRole("button", { name: "Remove incomplete files" });
    await remove.click();
    await expect(panel).toContainText("all libraries on this device");
    await panel.getByRole("button", { name: "Cancel" }).click();
    expect(await app.evaluate(() => globalThis.recovery.calls)).toEqual([]);
    await remove.click();
    await remove.click();
    await expect(panel.getByRole("button", { name: "Use offline files…" })).toBeEnabled();
    await update({ present: true, installed: true, indexed: 2, job: { active: true, jobId: "partial" } });
    await panel.getByRole("button", { name: "Stop" }).click();
    await expect(panel).toContainText("Prepare 2 photos in this library");
    await expect(panel).not.toContainText("191 MB");
    expect(await app.evaluate(() => globalThis.recovery.calls)).toEqual(["remove-incomplete", "stop"]);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("an offline restore searches the latest description and choices when the library is already prepared", async () => {
  const { app, window: w, catalogDir, userDataDir } = await launchApp({ testName: "search-restore" });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    await app.evaluate(({ ipcMain }, catalogPath) => {
      const restore = globalThis.restore = { catalogPath, available: true, installed: false, indexed: 13, total: 13, job: {} };
      for (const key of ["status", "action", "search"]) ipcMain.removeHandler("workspace:semantic-" + key);
      ipcMain.handle("workspace:semantic-status", () => ({ ...restore, release: undefined }));
      ipcMain.handle("workspace:semantic-action", async (_, { action }) => {
        if (action === "import") {
          await new Promise((resolve) => { restore.release = resolve; });
          restore.installed = true;
          return { installed: true };
        }
        if (action === "index") return { ready: true };
      });
      ipcMain.handle("workspace:semantic-search", (_, { query, scope }) => {
        restore.query = query;
        restore.strong = scope?.strongOnly;
        return { ids: [], hasIndex: true, scored: true };
      });
    }, catalogDir);
    await w.evaluate(() => window.dispatchEvent(new Event("semantic:changed")));
    await w.locator("[data-toolbar-search]").fill("first query");
    await w.getByTestId("semantic-suggestion").click();
    const dialog = w.getByTestId("semantic-dialog");
    await dialog.getByRole("button", { name: "Use offline files…" }).click();
    await expect(dialog).toContainText("Checking offline files");
    await dialog.getByRole("textbox").fill("snowy mountains");
    await dialog.getByRole("checkbox", { name: "Only show strong matches" }).check();
    await app.evaluate(() => globalThis.restore.release());
    await expect(dialog.getByRole("alert")).toContainText("No strong matches");
    expect(await app.evaluate(() => [globalThis.restore.query, globalThis.restore.strong])).toEqual(["snowy mountains", true]);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("switching libraries while downloading drops the old search and requires fresh consent", async () => {
  const { app, window: w, catalogDir, userDataDir } = await launchApp({ testName: "search-switch" });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    const other = path.join(userDataDir, "Second.afcatalog");
    fs.mkdirSync(other);
    sqlite(path.join(catalogDir, "catalog.sqlite3"), `VACUUM INTO '${path.join(other, "catalog.sqlite3").replaceAll("'", "''")}'`);
    await app.evaluate(({ ipcMain }, other) => {
      const status = ipcMain._invokeHandlers.get("workspace:semantic-status");
      const state = globalThis.switchSearch = { calls: [] };
      ipcMain.removeHandler("workspace:pick-catalog");
      ipcMain.handle("workspace:pick-catalog", () => other);
      ipcMain.removeHandler("workspace:semantic-status");
      ipcMain.handle("workspace:semantic-status", async (e, counts) => {
        const info = await status(e, counts);
        return { ...info, available: true, present: !!state.installed, installed: !!state.installed };
      });
      ipcMain.removeHandler("workspace:semantic-action");
      ipcMain.handle("workspace:semantic-action", async (_, { action, catalogPath }) => {
        state.calls.push([action, catalogPath]);
        if (action === "download") {
          await new Promise((resolve) => { state.release = resolve; });
          state.installed = true;
          return { installed: true };
        }
      });
    }, other);
    await w.evaluate(() => window.dispatchEvent(new Event("semantic:changed")));
    await w.getByTestId("semantic-open").click();
    const dialog = w.getByTestId("semantic-dialog");
    await dialog.getByRole("textbox").fill("old library");
    await dialog.getByRole("button", { name: "Download and prepare" }).click();
    await expect(dialog).toContainText("Downloading");
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("workspace:menu-action", "catalog:open"));
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => w.evaluate(async () => (await window.mediaWorkspace.getInfo()).catalogPath)).toBe(other);
    // Even a transfer completing too late to cancel must never start a job in B.
    await app.evaluate(() => globalThis.switchSearch.release());
    await w.evaluate(() => window.dispatchEvent(new Event("semantic:changed")));
    await w.getByTestId("semantic-open").click();
    await expect(dialog.getByRole("textbox")).toHaveValue("");
    await expect(dialog.getByRole("button", { name: "Prepare photos" })).toBeEnabled();
    await expect(dialog).not.toContainText("191 MB");
    expect(await app.evaluate(() => globalThis.switchSearch.calls)).toEqual([["download", catalogDir], ["cancel", catalogDir]]);
  } finally {
    await closeApp(app, userDataDir);
  }
});
