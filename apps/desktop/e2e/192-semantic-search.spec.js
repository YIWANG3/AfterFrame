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
  await w.evaluate(() => window.dispatchEvent(new CustomEvent("afterframe:open-settings", { detail: { tab: "models" } })));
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
    await expect(w.getByTestId("semantic-open")).toHaveCount(0);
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
    await expect(dialog.getByRole("alert")).toContainText("No indexed photos match");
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
    await expect(dialog.getByRole("alert")).toContainText("No indexed photos", { timeout: 30_000 });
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
    await expect(open).toHaveCount(0);
    await expect(keyword).toHaveValue("red");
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
