// The CI cases require no network or weights. Set AFTERFRAME_TEST_SEMANTIC
// to a pinned upstream folder to exercise the real runtime on this machine.
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const { launchApp, closeApp, galleryCards, callToolOk, importAndWait, atWindowSize } = require("./helpers/app");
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

const box = (w) => w.locator("[data-toolbar-search]");
const words = (w) => w.getByTestId("search-section-words");
const pictures = (w) => w.getByTestId("search-section-pictures");
// Enter in the search box, and the photos that look like it.
async function look(w, text) {
  await box(w).fill(text);
  await box(w).press("Enter");
  await expect(w.getByTestId("search-busy")).toHaveCount(0, { timeout: 30_000 });
}

test("strong matches show first, and the nearest there are when there is none", async () => {
  test.skip(!weights, "Supply the optional model folder to run real offline inference.");
  test.setTimeout(120_000);
  const { app, window: w, userDataDir } = await launchApp({ testName: "semantic-strong" });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    await settings(w);
    await pick(app, w, weights);
    await w.keyboard.press("Escape");
    // Installed, but nothing is prepared: one line that leads to where it is.
    await box(w).fill("梵高自画像");
    await expect(w.getByTestId("search-set-up")).toContainText("No photos are ready");
    await box(w).press("Enter");
    await expect(w.getByTestId("search-busy")).toHaveCount(0);
    await w.getByTestId("search-set-up").click();
    await w.getByRole("button", { name: "Build index" }).click();
    await expect(w.getByTestId("semantic-index")).toContainText("Indexed 13 of 13", { timeout: 45_000 });
    await w.keyboard.press("Escape");
    await look(w, "梵高自画像");
    await expect(pictures(w)).toBeVisible();
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(galleryCards(w).first()).toContainText("B0016108");
    await w.getByTestId("search-weaker").click();
    await expect(galleryCards(w)).toHaveCount(13);
    await expect(galleryCards(w).first()).toContainText("B0016108");
    await expect(w.getByTestId("search-weaker")).toHaveCount(0);
    await look(w, "snowy mountains over a lake");
    await expect(pictures(w)).toContainText("No strong matches. These are the closest.");
    if (shot) await w.screenshot({ path: path.join(shot, "relevance.png") });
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
    await look(w, request);
    await expect(pictures(w)).toBeVisible();
    await expect(box(w)).toHaveValue(request);
    await expect(pictures(w)).not.toContainText("No strong matches");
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
    await look(w, "能不能帮我找一下图库里所有海上的浮标的照片？");
    await expect(galleryCards(w).first()).toContainText("buoy");
    await expect(pictures(w)).not.toContainText("No strong matches");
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
    await box(w).fill("B0016108");
    await expect(w.getByTestId("search-set-up")).toHaveCount(status.available ? 1 : 0);
    await box(w).press("Enter");
    await expect(w.getByTestId("search-busy")).toHaveCount(0);
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(galleryCards(w).first()).toContainText("B0016108");
    expect(sqlite(path.join(catalogDir, "catalog.sqlite3"), "SELECT count(*) FROM jobs WHERE job_type='semantic'")).toBe("0");
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("the conditions in a description become filters that can be taken off", async () => {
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
    const bar = w.locator("[data-filter-bar]");
    await look(w, "2025年用哈苏拍的四星以上的蓝色夜空下的铁塔");
    // What is left of the text is what the pictures were compared with.
    await expect(box(w)).toHaveValue("蓝色夜空下的铁塔");
    await expect(bar).toContainText("2025");
    if (shot) await w.screenshot({ path: path.join(shot, "language.png") });
    // The fixture's other five-star Hasselblad photo is of a framed portrait:
    // inside the conditions, but not what was described.
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(galleryCards(w).first()).toContainText("IMG_0695");
    await w.getByTestId("search-weaker").click();
    await expect(galleryCards(w)).toHaveCount(2);
    await expect(galleryCards(w).last()).toContainText("B0016108");
    // Take them all off: the same words again, in the whole library. The
    // text goes with them only when the user clears it.
    await w.getByTitle("Rating ≥ 4").click();
    await expect(box(w)).toHaveValue("蓝色夜空下的铁塔");
    await expect(w.getByTestId("search-busy")).toHaveCount(0, { timeout: 30_000 });
    await expect(galleryCards(w).first()).toContainText("IMG_0695");
    await w.locator("[data-filter-actions]").getByRole("button", { name: /^Clear/ }).click();
    await expect(box(w)).toHaveValue("");
    await expect(galleryCards(w)).toHaveCount(14);

    // Conditions and no scene: the filters answer alone.
    await box(w).fill("Photos shot on a Hasselblad in 2025 rated 5 stars");
    await box(w).press("Enter");
    await expect(galleryCards(w)).toHaveCount(2);
    await expect(box(w)).toHaveValue("");
    await expect(pictures(w)).toHaveCount(0);
    await expect(bar).toContainText("2025");
    await w.locator("[data-filter-actions]").getByRole("button", { name: /^Clear/ }).click();
    await box(w).fill("in 1991 rated 5 stars");
    await box(w).press("Enter");
    await expect(bar).toContainText("1991");
    await expect(galleryCards(w)).toHaveCount(0);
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
  const button = (name) => w.getByRole("button", { name, exact: true });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    await settings(w);
    await pick(app, w, weights);
    await expect(w.getByTestId("semantic-model")).toContainText("Installed");
    // Installing the model never starts reading the library by itself.
    expect((await w.evaluate(() => window.mediaWorkspace.semanticStatus(true))).job.active).toBe(false);
    await button("Build index").click();
    await expect(w.getByTestId("semantic-index")).toContainText("Indexed 13 of 13", { timeout: 45_000 });
    await expect(button("Update index")).toBeDisabled();
    if (shot) await w.screenshot({ path: path.join(shot, "semantic-settings.png") });
    await w.keyboard.press("Escape");
    const keyword = box(w);
    await keyword.fill("red");
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(w.getByTestId("search-pictures")).toBeVisible();
    // Enter that only ends a Chinese input method's word is not a search.
    await keyword.dispatchEvent("keydown", { key: "Enter", isComposing: true });
    await expect(w.getByTestId("search-busy")).toHaveCount(0);
    if (shot) await w.screenshot({ path: path.join(shot, "semantic-search.png") });
    await look(w, "red");
    // The photo with the word first, then the ones that look it.
    await expect(words(w)).toContainText("Text matches");
    await expect(pictures(w)).toContainText("Similar pictures");
    await expect(galleryCards(w).first()).toContainText("001-red");
    expect((await words(w).boundingBox()).y).toBeLessThan((await galleryCards(w).first().boundingBox()).y);
    expect((await galleryCards(w).first().boundingBox()).y).toBeLessThan((await pictures(w).boundingBox()).y);
    await look(w, "蓝色夜空下的铁塔");
    await expect(words(w)).toHaveCount(0);
    await expect(w.getByTestId("gallery-title")).toHaveText("All Assets");
    await expect(keyword).toHaveValue("蓝色夜空下的铁塔");
    await expect(galleryCards(w).first()).toContainText("IMG_0695");
    await expect(w.getByTestId("reference-thumbnail")).toHaveCount(0);
    if (shot) {
      for (const theme of ["dark", "light"]) {
        await w.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
        await w.screenshot({ path: path.join(shot, "semantic-" + theme + ".png") });
      }
    }
    // Typing on is the keyword search again; so is one step back.
    await keyword.fill("red");
    await expect(pictures(w)).toHaveCount(0);
    await expect(galleryCards(w)).toHaveCount(1);
    await look(w, "red");
    await expect(pictures(w)).toBeVisible();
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
    await expect(keyword).toHaveValue("red");
    await keyword.click();
    await expect(w.getByTestId("search-set-up")).toContainText("isn’t set up");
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
    await look(w, "月亮");
    await expect(pictures(w)).toBeVisible();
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
    // The box looks in the place on screen, as its keywords do, and says so
    // with a way out: all of the library.
    await w.evaluate(async () => {
      const bridge = window.mediaWorkspace;
      const one = await bridge.createCollection("One photo", "manual");
      const [red] = await bridge.browseImages({ search: "001-red" });
      await bridge.collectionAddItems(one.collection_id, [red.asset_id]);
    });
    await w.getByRole("button", { name: "Refresh" }).first().click();
    await w.getByRole("button", { name: /^One photo/ }).click();
    await expect(galleryCards(w)).toHaveCount(1);
    await look(w, semantic);
    await expect(w.getByTestId("gallery-title")).toHaveText("One photo");
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(galleryCards(w).first()).toContainText("001-red");
    if (shot) await w.screenshot({ path: path.join(shot, "scope.png") });
    await w.getByTestId("search-everywhere").click();
    await expect(w.getByTestId("gallery-title")).toHaveText("All Assets", { timeout: 30_000 });
    await expect(galleryCards(w).first()).toContainText(/IMG_0695|towercopy/);
    await expect(pictures(w)).toContainText("100");
    await expect(w.getByTestId("search-everywhere")).toHaveCount(0);
    await w.getByRole("button", { name: "Back to previous search" }).click();
    await expect(w.getByTestId("gallery-title")).toHaveText("One photo");
    await expect(box(w)).toHaveValue(semantic);
  } finally {
    await closeApp(app, userDataDir);
  }
});

// The box around the visual search, with the search itself stubbed: no
// runtime, no weights and no network needed.
async function stubSearch(app, w, catalogPath, answers) {
  await app.evaluate(({ ipcMain }, { catalogPath, answers }) => {
    const state = globalThis.search = { calls: [], cancelled: [], answers, held: {}, info: {
      catalogPath, available: true, installed: true, present: true, indexed: 5, total: 13, job: {},
    } };
    const handle = (channel, handler) => {
      ipcMain.removeHandler("workspace:" + channel);
      ipcMain.handle("workspace:" + channel, handler);
    };
    handle("semantic-status", () => state.info);
    handle("cancel-semantic", (_, id) => { state.cancelled.push(id); });
    handle("semantic-search", async (_, { query, scope }) => {
      state.calls.push({ query, scope });
      if (state.hold) await new Promise((resolve) => { state.held[query] = resolve; });
      if (state.fail) throw new Error("no");
      return { hasIndex: true, ids: [], strong: 0, ...state.answers[query] };
    });
  }, { catalogPath, answers });
  await w.evaluate(() => window.dispatchEvent(new Event("semantic:changed")));
}

test("words and pictures are two runs of one page: narrowed, widened and left from the box", async () => {
  const { app, window: w, catalogDir, userDataDir } = await launchApp({ testName: "search-both" });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    const id = (stem) => sqlite(path.join(catalogDir, "catalog.sqlite3"), `SELECT asset_id FROM assets WHERE stem LIKE '${stem}%' LIMIT 1`);
    const [red, orange, tower, painting] = ["001-red", "002-orange", "IMG_0695", "B0016108"].map(id);
    const set = (values) => app.evaluate((_, data) => { Object.assign(globalThis.search, data); }, values);
    const calls = () => app.evaluate(() => globalThis.search.calls);
    const order = () => galleryCards(w).evaluateAll((cards) => cards.map((card) => card.dataset.assetId));
    await stubSearch(app, w, catalogDir, {
      red: { ids: [red, orange, tower, painting], strong: 2 },
      sunset: { ids: [tower, painting], strong: 0 },
    });

    await box(w).fill("red");
    await expect(w.getByTestId("search-prepared")).toHaveText("5 / 13 photos ready");
    await expect(galleryCards(w)).toHaveCount(1);
    await w.getByTestId("search-pictures").click();
    // Found by the word and by its look: once, with the words.
    await expect(pictures(w)).toBeVisible();
    await expect.poll(order).toEqual([red, orange]);
    await expect(words(w)).toContainText("1");
    await expect(pictures(w)).toContainText("5 / 13 photos ready");
    await expect(w.getByTestId("search-weaker")).toHaveText("Show 2 weaker matches");
    await w.getByTestId("search-weaker").click();
    await expect.poll(order).toEqual([red, orange, tower, painting]);
    // Every layout has the lines; they stay clear of the photos.
    // The Layout button is hidden in a toolbar of 640px or less: give it room.
    await atWindowSize({ app, window: w }, [1440, 900], async () => {
      for (const mode of ["tiles", "justified", "waterfall", "grid"]) {
        await w.getByTestId("display-mode-trigger").click();
        await w.getByTestId(`display-mode-${mode}`).click();
        await expect.poll(order).toEqual([red, orange, tower, painting]);
        expect((await words(w).boundingBox()).y).toBeLessThan((await pictures(w).boundingBox()).y);
      }
    });

    // A filter searches again inside it; the text stays as it was.
    await w.getByTitle("Rating ≥ 4").click();
    await expect.poll(async () => (await calls()).at(-1)).toEqual({ query: "red", scope: { filters: { rating_min: 4 } } });
    await expect(box(w)).toHaveValue("red");
    await w.getByTitle("Rating ≥ 4").click();
    await expect.poll(async () => (await calls()).length).toBe(3);

    // Nothing but weak matches: shown, and said to be.
    await look(w, "sunset");
    await expect(words(w)).toHaveCount(0);
    await expect(pictures(w)).toContainText("No strong matches. These are the closest.");
    await expect.poll(order).toEqual([tower, painting]);
    // Nothing at all: the page for no matches stays, with one line below the box.
    await look(w, "zzz nothing");
    await expect(w.getByTestId("search-error")).toContainText("Nothing found");
    await expect(w.getByTestId("gallery-empty-search")).toBeVisible();

    // A search still out is dropped by typing on, and by Escape.
    await set({ hold: true });
    await box(w).fill("red");
    await box(w).press("Enter");
    await expect(w.getByTestId("search-busy")).toBeVisible();
    await box(w).fill("orange");
    await expect(w.getByTestId("search-busy")).toHaveCount(0);
    await box(w).press("Enter");
    await expect(w.getByTestId("search-busy")).toBeVisible();
    await box(w).press("Escape");
    await expect(w.getByTestId("search-busy")).toHaveCount(0);
    expect(await app.evaluate(() => globalThis.search.cancelled.length)).toBe(2);
    await app.evaluate(() => { Object.values(globalThis.search.held).forEach((release) => release()); });
    await expect.poll(order).toEqual([orange]);
    await expect(pictures(w)).toHaveCount(0);
    await set({ hold: false, fail: true });
    await box(w).press("Enter");
    await expect(w.getByTestId("search-error")).toContainText("Couldn’t search the pictures");
    await expect.poll(order).toEqual([orange]);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("without the model Enter stays a keyword search, and one line leads to its settings", async () => {
  const { app, window: w, catalogDir, userDataDir } = await launchApp({ testName: "search-setup" });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    await stubSearch(app, w, catalogDir, {});
    await app.evaluate(() => { Object.assign(globalThis.search.info, { installed: false, present: false, indexed: 0 }); });
    await w.evaluate(() => window.dispatchEvent(new Event("semantic:changed")));
    await box(w).fill("red");
    await expect(w.getByTestId("search-set-up")).toContainText("Picture search isn’t set up");
    await box(w).press("Enter");
    await expect(galleryCards(w)).toHaveCount(1);
    expect(await app.evaluate(() => globalThis.search.calls)).toEqual([]);
    // Enter leaves the line where it is: it is the answer.
    await w.getByTestId("search-set-up").click();
    await expect(w.getByTestId("semantic-model")).toBeVisible();
  } finally {
    await closeApp(app, userDataDir);
  }
});

// The rows and the line for an error lie over the filter bar, where a search
// just typed can be saved: that button stays in reach of the pointer.
test("in a small window nothing that drops from the box covers Save as smart collection", async () => {
  const { app, window: w, catalogDir, userDataDir } = await launchApp({ testName: "search-small" });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    const save = w.locator("[data-filter-actions]").getByRole("button", { name: /^(Save as smart collection|存为智能合集)$/ });
    // Save can be clicked, and no words of `drop` are cut off at its side.
    const clear = async (drop) => {
      await expect(drop).toBeVisible();
      await save.click({ trial: true, timeout: 5_000 });
      expect(await drop.evaluate((el) => {
        const { right } = el.getBoundingClientRect();
        return [...el.querySelectorAll("span")].filter((part) => part.getBoundingClientRect().right > right || part.scrollWidth > part.clientWidth + 1).map((part) => part.textContent);
      })).toEqual([]);
    };
    const rows = w.getByTestId("search-suggestions");
    const setUp = async (info) => {
      await app.evaluate((_, values) => { Object.assign(globalThis.search.info, values); }, info);
      await w.evaluate(() => window.dispatchEvent(new Event("semantic:changed")));
    };
    await stubSearch(app, w, catalogDir, {});
    await setUp({ installed: false, present: false, indexed: 0 });
    for (const locale of ["en", "zh-CN"]) {
      await w.evaluate((lang) => window.__afterframeTest.setLocale(lang), locale);
      for (const size of [[1024, 684], [1200, 760]]) {
        await atWindowSize({ app, window: w }, size, async () => {
          await box(w).fill("red");
          await expect(w.getByTestId("search-set-up")).toBeVisible();
          await clear(rows);
          await box(w).fill("");
        });
      }
    }
    await setUp({ installed: true, present: true, indexed: 5 });
    for (const locale of ["zh-CN", "en"]) {
      await w.evaluate((lang) => window.__afterframeTest.setLocale(lang), locale);
      await atWindowSize({ app, window: w }, [1024, 684], async () => {
        await box(w).fill("red");
        await expect(w.getByTestId("search-prepared")).toBeVisible();
        await clear(rows);
        await look(w, "zzz nothing");
        await clear(w.getByTestId("search-error"));
        await box(w).fill("");
      });
    }
  } finally {
    await closeApp(app, userDataDir);
  }
});
