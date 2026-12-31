// Search by meaning: what the text says of date, rating, camera and place
// narrows the photos, what is left is looked up in words and, where the
// optional model is installed, in the pictures themselves (find.py).
// The CI cases require no network or weights. Set AFTERFRAME_TEST_SEMANTIC to
// a folder with the pinned files, and AFTERFRAME_PYTHON to a Python with
// onnxruntime and tokenizers, to exercise the real runtime on this machine.
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const { launchApp, closeApp, galleryCards, callToolOk, importAndWait, atWindowSize } = require("./helpers/app");
const { sqlite } = require("./helpers/sqlite");
const { directory } = require("../electron/pictureModel");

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
  await model.getByRole("button", { name: "Import from file…", exact: true }).click();
}

const box = (w) => w.locator("[data-toolbar-search]");
const strip = (w) => w.getByTestId("search-strip");
const sort = (w) => w.locator(".toolbar-sort");
const chips = (w) => w.locator("[data-search-condition]");
const stems = (w) => galleryCards(w).evaluateAll((cards) => cards.map((card) => card.innerText.trim().split("\n")[0]));

const HASSELBLAD = (dir) => sqlite(path.join(dir, "catalog.sqlite3"), `UPDATE assets SET app_rating=5,
  metadata_json=json_set(coalesce(metadata_json, '{}'), '$.camera_make', 'Hasselblad AB',
    '$.camera_model', 'Fixture X2D', '$.capture_time', '2025-05-04T10:20:00') WHERE stem LIKE 'IMG_0695%';
  UPDATE assets SET user_description='lighthouse at dusk' WHERE stem IN ('001-red', 'B0016108');`);

async function indexed(app, w, count = 13) {
  await settings(w);
  await pick(app, w, weights);
  const model = w.getByTestId("semantic-model");
  await model.getByRole("button", { name: "Analyze", exact: true }).click();
  await expect(model).toContainText(new RegExp(`(?<!of )${count} photos analyzed`), { timeout: 90_000 });
  await w.keyboard.press("Escape");
}

test("what a text says of date, rating and camera narrows the photos as it is typed, and comes off one at a time", async () => {
  const { app, window: w, catalogDir, userDataDir, mcpPort } = await launchApp({ testName: "search-conditions", prepareCatalog: HASSELBLAD });
  try {
    await expect(galleryCards(w)).toHaveCount(14);
    // No Enter, no model: of the three with the word or the camera, one has it all.
    await box(w).fill("lighthouse in 2025, shot on a Hasselblad, 5 stars");
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(galleryCards(w).first()).toContainText("B0016108");
    await expect(chips(w)).toHaveText(["2025", "5★", "Hasselblad"]);
    await expect(box(w)).toHaveValue("lighthouse in 2025, shot on a Hasselblad, 5 stars");
    if (shot) await w.screenshot({ path: path.join(shot, "conditions.png") });
    for (const kind of ["date", "rating", "camera"]) await w.locator(`[data-search-condition="${kind}"]`).click();
    await expect(strip(w)).toHaveCount(0);
    await expect(galleryCards(w)).toHaveCount(2);
    // Another text brings its conditions back.
    await box(w).fill("Photos shot on a Hasselblad in 2025");
    await expect(galleryCards(w)).toHaveCount(2);
    await expect(galleryCards(w).filter({ hasText: "IMG_0695" })).toHaveCount(1);
    await expect(chips(w)).toHaveCount(2);
    await box(w).fill("in 1991 rated 5 stars");
    await expect(galleryCards(w)).toHaveCount(0);
    await expect(w.getByTestId("gallery-empty-search")).toBeVisible();

    // Saved, it is the conditions and the words, and stays so for new photos.
    await box(w).fill("lighthouse in 2025");
    await expect(galleryCards(w)).toHaveCount(1);
    await w.getByRole("button", { name: "Save as smart collection" }).click();
    const name = w.locator("[data-smart-name-input] input");
    await name.fill("Lighthouse last year");
    await name.press("Enter");
    await expect(box(w)).toHaveValue("");
    await expect(galleryCards(w)).toHaveCount(1);
    const rules = JSON.parse(sqlite(path.join(catalogDir, "catalog.sqlite3"), "SELECT rules_json FROM collections WHERE name='Lighthouse last year'"));
    expect(rules).toMatchObject({ search: "lighthouse", filters: { date_from: "2025-01-01", date_to: "2025-12-31" } });

    const found = await callToolOk(mcpPort, "search_assets", { semantic: "lighthouse, shot on a Hasselblad" });
    expect(found.assets.map((asset) => asset.stem)).toEqual(["B0016108"]);
    expect(found.understood).toEqual({ words: "lighthouse", conditions: [{ kind: "camera", label: "Hasselblad" }] });
    expect(found.note).toContain("not installed");
  } finally {
    await closeApp(app, userDataDir);
  }
});

const FACE = (stem, person) => `
  INSERT INTO asset_faces (face_id, asset_id, model_id, model_version, bbox_json, landmarks_json, quality, detection_confidence, embedding_blob)
    SELECT '${person}-' || stem, asset_id, 'm', '1', '[0,0,1,1]', '[]', 'standard', 0.9, x'00' FROM assets WHERE stem = '${stem}';
  INSERT INTO person_group_faces (group_id, face_id) VALUES ('${person}', '${person}-${stem}');`;
const PEOPLE = (dir) => sqlite(path.join(dir, "catalog.sqlite3"), `
  INSERT INTO face_models (model_id, model_version, kind, manifest_hash) VALUES ('m', '1', 'arcface', 'h');
  INSERT INTO person_groups (group_id, model_id, model_version, name, state) VALUES ('ann', 'm', '1', 'Ann', 'confirmed'), ('mimi', 'm', '1', 'Mimi', 'confirmed');
  ${FACE("001-red", "ann")} ${FACE("001-red", "mimi")} ${FACE("002-orange", "ann")}
  UPDATE assets SET app_flag = 1 WHERE stem = '003-yellow';
  UPDATE assets SET user_description = 'lighthouse at dusk' WHERE stem IN ('001-red', '002-orange', '004-green');
  INSERT INTO assets (asset_id, asset_type, canonical_path, stem, normalized_stem, stem_key, extension, fingerprint, file_size, modified_time, metadata_json)
    SELECT 'its-raw', 'raw', canonical_path || '.nef', stem, normalized_stem, stem_key, '.nef', 'raw', 1, modified_time, '{}' FROM assets WHERE stem = '005-teal';
  UPDATE image_lookup_registry SET raw_asset_id = 'its-raw' WHERE image_asset_id = (SELECT asset_id FROM assets WHERE stem = '005-teal' AND asset_type = 'image');
  INSERT INTO asset_locations (asset_id, latitude, longitude, min_latitude, max_latitude, min_longitude, max_longitude, source, precision_level, city_en, city_zh, country_code)
    VALUES ('its-raw', 34.7, 135.5, 34.7, 34.7, 135.5, 135.5, 'exif', 'exact', 'Osaka', '大阪市', 'JP');`);

test("people, picked photos and where a RAW was taken are read out of the text", async () => {
  const { app, window: w, userDataDir } = await launchApp({ testName: "search-people", prepareCatalog: PEOPLE });
  const shown = (...names) => expect.poll(async () => (await stems(w)).map((name) => name.replace(/\.\w+$/, "")).sort()).toEqual(names);
  try {
    await expect(galleryCards(w)).toHaveCount(14);
    await box(w).fill("Ann和Mimi的照片");
    await expect(chips(w)).toHaveCount(2);
    await shown("001-red");
    await chips(w).filter({ hasText: "Mimi" }).click();
    await expect(chips(w)).toHaveText(["Ann"]);
    await shown("001-red", "002-orange");

    await box(w).fill("留用的照片");
    await expect(chips(w)).toHaveText(["留用"]);
    await shown("003-yellow");

    // The same search in other words: "find" is nothing a photo has to have.
    await box(w).fill("lighthouse");
    await shown("001-red", "002-orange", "004-green");
    await box(w).fill("find lighthouse");
    await expect(w.getByTestId("gallery-empty-search")).toHaveCount(0);
    await w.waitForTimeout(1000); // past the pause in typing and the answer
    await shown("001-red", "002-orange", "004-green");

    for (const city of ["Osaka", "大阪"]) {
      await box(w).fill(city);
      await shown("005-teal");
    }
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("a search has the best first until another order is picked, and the library keeps its own", async () => {
  const { app, window: w, userDataDir } = await launchApp({ testName: "search-order", prepareCatalog: HASSELBLAD });
  try {
    await expect(galleryCards(w)).toHaveCount(14);
    const before = await stems(w);
    // Not innerText: a narrow window has the button without its label.
    const order = await sort(w).textContent();
    await box(w).fill("lighthouse");
    await expect(galleryCards(w)).toHaveCount(2);
    await expect(sort(w)).toContainText("Relevance");
    await sort(w).click();
    await sort(w).locator("xpath=..").getByRole("button", { name: /^Name/ }).first().click();
    await expect(sort(w)).toContainText("Name");
    await box(w).fill("lighthouse in 2025");
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(sort(w)).toContainText("Name");
    await box(w).fill("");
    await expect(galleryCards(w)).toHaveCount(14);
    await expect(sort(w)).toHaveText(order);
    expect(await stems(w)).toEqual(before);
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
      await expect(w.getByTestId("semantic-model").getByRole("button", { name: "Download 1.54 GB" })).toBeEnabled();
      await expect(w.getByRole("alert")).toHaveCount(0);
      await pick(app, w, catalogDir);
      await expect(w.getByRole("alert")).toContainText("vision_model.onnx");
    } else {
      await expect(w.getByTestId("semantic-model")).toContainText("Not in this build");
      await expect(w.getByTestId("semantic-model").getByRole("button", { name: "Download 1.54 GB" })).toHaveCount(0);
    }
    expect(fs.existsSync(directory(userDataDir))).toBe(false);
    await w.keyboard.press("Escape");
    await box(w).fill("B0016108");
    await expect(w.getByTestId("search-set-up")).toHaveCount(status.available ? 1 : 0);
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(galleryCards(w).first()).toContainText("B0016108");
    expect(sqlite(path.join(catalogDir, "catalog.sqlite3"), "SELECT count(*) FROM jobs WHERE job_type='semantic'")).toBe("0");
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("photos are found by what they show, in Chinese and English, as they are described", async () => {
  test.skip(!weights, "Supply the optional model folder to run real offline inference.");
  test.setTimeout(240_000);
  const ctx = await launchApp({ testName: "semantic-offline", prepareCatalog: HASSELBLAD });
  const { app, window: w, catalogDir, userDataDir, mcpPort } = ctx;
  const db = path.join(catalogDir, "catalog.sqlite3");
  const model = w.getByTestId("semantic-model");
  const button = (name) => model.getByRole("button", { name, exact: true });
  const asked = (name) => model.getByRole("group").getByRole("button", { name, exact: true });
  const first = async (text, stem) => {
    await box(w).fill(text);
    await expect(galleryCards(w).first()).toContainText(stem, { timeout: 15_000 });
  };
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    await settings(w);
    await pick(app, w, weights);
    await expect(model).toContainText("Not analyzed yet", { timeout: 60_000 });
    await expect(model).toContainText("Uses 1.54 GB");
    // Installing the model never starts reading the library by itself.
    expect((await w.evaluate(() => window.mediaWorkspace.semanticStatus(true))).job.active).toBe(false);
    await w.keyboard.press("Escape");
    // Installed, but nothing is prepared: one line that leads to where it is.
    await box(w).fill("梵高自画像");
    await expect(w.getByTestId("search-set-up")).toContainText("No pictures are ready");
    await w.getByTestId("search-set-up").click();
    await button("Analyze").click();
    await expect(model).toContainText(/(?<!of )13 photos analyzed/, { timeout: 90_000 });
    await expect(button("Analyze")).toHaveCount(0);
    if (shot) await w.screenshot({ path: path.join(shot, "semantic-settings.png") });
    await w.keyboard.press("Escape");

    // The text that was there is looked up in the pictures by itself.
    await expect(galleryCards(w).first()).toContainText("B0016108", { timeout: 15_000 });
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(w.getByTestId("gallery-title")).toHaveText("All Assets");
    await first("蓝色夜空下的铁塔", "IMG_0695");
    await first("能不能帮我找一下图库里所有蓝色夜空下的铁塔的照片？", "IMG_0695");
    await first("Could you please show me all my pictures of a self portrait of Van Gogh?", "B0016108");
    if (shot) {
      for (const theme of ["dark", "light"]) {
        await w.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
        await expect.poll(() => w.evaluate(() => document.getAnimations().filter((one) => one instanceof CSSTransition).length)).toBe(0);
        await w.screenshot({ path: path.join(shot, "semantic-" + theme + ".png") });
      }
    }
    // The photo with the word comes before the ones that look it.
    await first("red", "001-red");
    // Conditions hold for the pictures too.
    await first("2025年用哈苏拍的四星以上的蓝色夜空下的铁塔", "IMG_0695");
    await expect(chips(w)).toHaveCount(3);
    await box(w).fill("1991年的蓝色夜空下的铁塔");
    await expect(galleryCards(w)).toHaveCount(0);
    // What isn't there is not answered with whatever comes nearest.
    await box(w).fill("a sheet of music on a piano");
    await expect(galleryCards(w)).toHaveCount(0);

    const result = await callToolOk(mcpPort, "search_assets", { semantic: "a framed painted portrait", limit: 1 });
    expect(result).toMatchObject({ approximate: true, pictures: "used" });
    expect(result.assets.map((asset) => asset.stem)).toEqual(["B0016108"]);

    sqlite(db, "UPDATE asset_semantic SET model='obsolete' WHERE asset_id='image_1f9dab80c352819829ab31a8'");
    await settings(w);
    await expect(model).toContainText("12 of 13 photos analyzed");
    await button("Analyze").click();
    await expect(model).toContainText(/(?<!of )13 photos analyzed/, { timeout: 60_000 });
    await expect(button("Analyze")).toHaveCount(0);
    expect(sqlite(db, "SELECT json_extract(result_json,'$.indexed') FROM jobs WHERE job_type='semantic' ORDER BY rowid DESC LIMIT 1")).toBe("1");
    // Straight after a search: its process lets go of the files first.
    await button("Remove").click();
    await asked("Remove").click();
    await expect(model.getByRole("button", { name: "Download 1.54 GB" })).toBeVisible();
    expect(fs.existsSync(directory(userDataDir))).toBe(false);
    expect(sqlite(db, "SELECT COUNT(*) FROM asset_semantic")).toBe("13");
    // What was analyzed is still counted, until it is cleared.
    await expect(model).toContainText(/(?<!of )13 photos analyzed/);
    await button("Clear results").click();
    await asked("Clear").click();
    await expect(button("Clear results")).toHaveCount(0);
    await expect(model).not.toContainText("analyzed");
    expect(sqlite(db, "SELECT count(*) FROM asset_semantic")).toBe("0");
    await w.keyboard.press("Escape");
    await box(w).fill("red");
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(w.getByTestId("search-set-up")).toContainText("Search by what photos show");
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
    const index = w.getByTestId("semantic-model");
    const toggle = index.getByRole("switch", { name: "What photos show: Auto" });
    await expect(index).toContainText("Not analyzed yet", { timeout: 60_000 });
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await expect(index).toContainText(/(?<!of )13 photos analyzed/, { timeout: 45_000 });
    const folder = path.join(userDataDir, "new-raw");
    fs.mkdirSync(folder);
    fs.copyFileSync(path.join(__dirname, "fixtures/raw/luna-evening.dng"), path.join(folder, "next.dng"));
    expect((await importAndWait(mcpPort, { image_dirs: [folder] })).status).toBe("succeeded");
    await expect(index).toContainText(/(?<!of )14 photos analyzed/, { timeout: 45_000 });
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
    await expect(index).toContainText(/(?<!of )14 photos analyzed/, { timeout: 30_000 });
    if (shot) await w.screenshot({ path: path.join(shot, "automatic.png") });
    await index.getByRole("button", { name: "Clear results" }).click();
    await expect(index.getByRole("group")).toHaveAccessibleName(/Auto turns off/);
    await index.getByRole("group").getByRole("button", { name: "Clear", exact: true }).click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect(index).toContainText("Not analyzed yet");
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
    await w.getByTestId("semantic-model").getByRole("button", { name: "Analyze", exact: true }).click();
    await expect(w.getByTestId("semantic-model")).toContainText("1 photo analyzed", { timeout: 40_000 });
    await w.keyboard.press("Escape");
    await box(w).fill("月亮");
    await expect(galleryCards(w).first()).toContainText("alone");
    expect(sqlite(path.join(catalogDir, "catalog.sqlite3"),
      "SELECT COUNT(*) FROM preview_entries WHERE kind='preview-hd'")).toBe("0");
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("the place on screen is searched, however much comes closer elsewhere, with a way out to the whole library", async () => {
  test.skip(!weights, "Requires the optional offline model.");
  test.setTimeout(240_000);
  const ctx = await launchApp({ testName: "semantic-scope" });
  const { app, window: w, catalogDir, userDataDir } = ctx;
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    await indexed(app, w);
    // 450 copies of a painting, all of them as close.
    const { cloneAssets } = require("./helpers/clone-assets");
    cloneAssets(catalogDir, Array.from({ length: 450 }, (_, i) => "copy" + i), { source: "B0016108" });
    sqlite(path.join(catalogDir, "catalog.sqlite3"), `
      INSERT INTO asset_semantic (asset_id, model, vector, fingerprint, file_size, modified_time)
      SELECT a.asset_id, s.model, s.vector, a.fingerprint, a.file_size, a.modified_time
      FROM assets a CROSS JOIN asset_semantic s JOIN assets t ON t.asset_id=s.asset_id
      WHERE a.stem LIKE 'copy%' AND t.stem='B0016108';
    `);
    const semantic = "梵高自画像";
    const all = await callToolOk(ctx.mcpPort, "search_assets", { semantic, limit: 100 });
    expect(all.assets).toHaveLength(100);
    await w.evaluate(async () => {
      const bridge = window.mediaWorkspace;
      const one = await bridge.createCollection("One photo", "manual");
      const [photo] = await bridge.browseImages({ search: "B0016108" });
      await bridge.collectionAddItems(one.collection_id, [photo.asset_id]);
    });
    await w.getByRole("button", { name: "Refresh" }).first().click();
    await w.getByRole("button", { name: /^One photo/ }).click();
    await expect(galleryCards(w)).toHaveCount(1);
    await box(w).fill(semantic);
    await expect(w.getByTestId("search-everywhere")).toBeVisible({ timeout: 15_000 });
    await expect(w.getByTestId("gallery-title")).toHaveText("One photo");
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(galleryCards(w).first()).toContainText("B0016108");
    if (shot) await w.screenshot({ path: path.join(shot, "scope.png") });
    await w.getByTestId("search-everywhere").click();
    await expect(w.getByTestId("gallery-title")).toHaveText("All Assets", { timeout: 30_000 });
    await expect(galleryCards(w).nth(1)).toBeVisible();
    await expect(w.getByTestId("search-everywhere")).toHaveCount(0);
    await w.getByRole("button", { name: "Back to previous search" }).click();
    await expect(w.getByTestId("gallery-title")).toHaveText("One photo");
    await expect(box(w)).toHaveValue(semantic);
    await expect(galleryCards(w)).toHaveCount(1);
  } finally {
    await closeApp(app, userDataDir);
  }
});

// The box and the grid around the search, with the search itself stubbed: no
// runtime, no weights and no network needed.
async function stubSearch(app, w, catalogPath, answers) {
  await app.evaluate(({ ipcMain }, { catalogPath, answers }) => {
    const state = globalThis.search = { calls: [], answers, held: {}, info: {
      catalogPath, available: true, installed: true, present: true, begun: 0, files: [["model.onnx", 1_540_000_000, ""]], indexed: 5, stored: 5, total: 13, job: {},
    } };
    const handle = (channel, handler) => {
      ipcMain.removeHandler("workspace:" + channel);
      ipcMain.handle("workspace:" + channel, handler);
    };
    handle("semantic-status", () => state.info);
    handle("find", async (_, { text, place, ignore }) => {
      state.calls.push({ text, place, ignore });
      if (state.hold) await new Promise((resolve) => { state.held[text] = resolve; });
      if (state.fail) throw new Error("no");
      const answer = { words: text, filters: [], conditions: [], ids: [], weaker: [], pictures: "used", ...state.answers[text] };
      return { alike: answer.ids, ...answer }; // all of them for what they show
    });
  }, { catalogPath, answers });
  await w.evaluate(() => window.dispatchEvent(new Event("semantic:changed")));
}

test("words and pictures are one list in the search's order, narrowed, widened and left from the box", async () => {
  test.setTimeout(120_000);
  const { app, window: w, catalogDir, userDataDir } = await launchApp({ testName: "search-both" });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    const id = (stem) => sqlite(path.join(catalogDir, "catalog.sqlite3"), `SELECT asset_id FROM assets WHERE stem LIKE '${stem}%' LIMIT 1`);
    const [red, orange, tower, painting] = ["001-red", "002-orange", "IMG_0695", "B0016108"].map(id);
    const set = (values) => app.evaluate((_, data) => { Object.assign(globalThis.search, data); }, values);
    const calls = () => app.evaluate(() => globalThis.search.calls);
    const order = () => galleryCards(w).evaluateAll((cards) => cards.map((card) => card.dataset.assetId));
    await stubSearch(app, w, catalogDir, {
      red: { ids: [red, tower], weaker: [painting, orange] },
      sunset: { ids: [], weaker: [tower, painting] },
    });

    await box(w).fill("red");
    await expect.poll(order).toEqual([red, tower]);
    await expect(w.getByTestId("search-prepared")).toHaveText("5 / 13 pictures ready");
    await expect(w.getByTestId("search-weaker")).toHaveText("Show 2 weaker matches");
    await w.getByTestId("search-weaker").click();
    await expect.poll(order).toEqual([red, tower, painting, orange]);
    await expect(w.getByTestId("search-weaker")).toHaveCount(0);
    // Every layout keeps the order and clears the line above it.
    // The Layout button is hidden in a toolbar of 640px or less: give it room.
    await atWindowSize({ app, window: w }, [1440, 900], async () => {
      for (const mode of ["tiles", "justified", "waterfall", "grid"]) {
        await w.getByTestId("display-mode-trigger").click();
        await w.getByTestId(`display-mode-${mode}`).click();
        await expect.poll(order).toEqual([red, tower, painting, orange]);
        const line = await strip(w).boundingBox();
        expect(line.y + line.height).toBeLessThanOrEqual((await galleryCards(w).first().boundingBox()).y);
      }
    });

    // A filter searches again inside it; the text stays as it was.
    await w.getByTitle("Rating ≥ 4").click();
    await expect.poll(async () => (await calls()).at(-1)).toMatchObject({ text: "red", place: { filters: { rating_min: 4 } } });
    await expect(box(w)).toHaveValue("red");
    await w.getByTitle("Rating ≥ 4").click();
    await expect.poll(async () => (await calls()).length).toBe(3);

    // Nothing that is close: said, and what comes nearest is a click away.
    await box(w).fill("sunset");
    await expect(w.getByTestId("gallery-empty-search")).toBeVisible();
    await w.getByTestId("empty-search-closest").click();
    await expect.poll(order).toEqual([tower, painting]);
    await box(w).fill("zzz nothing");
    await expect(w.getByTestId("gallery-empty-search")).toBeVisible();
    await expect(w.getByTestId("empty-search-closest")).toHaveCount(0);

    // An answer to a text that was typed over changes nothing.
    await box(w).fill("red");
    await expect.poll(order).toEqual([red, tower]);
    await set({ hold: true });
    await box(w).fill("sunset");
    await expect.poll(() => app.evaluate(() => Object.keys(globalThis.search.held))).toEqual(["sunset"]);
    await set({ hold: false });
    await box(w).fill("red");
    // Until the text typed is what the search is about (250 ms after the last
    // key), the one before is still asked for, and its answer is shown.
    await w.waitForTimeout(600);
    await w.evaluate(() => {
      const count = () => document.querySelectorAll("[data-gallery-item='true']").length;
      window.__fewest = count();
      new MutationObserver(() => { window.__fewest = Math.min(window.__fewest, count()); }).observe(document.body, { childList: true, subtree: true });
    });
    await app.evaluate(() => { Object.values(globalThis.search.held).forEach((release) => release()); });
    await w.waitForTimeout(300);
    expect(await order()).toEqual([red, tower]);
    expect(await w.evaluate(() => window.__fewest)).toBe(2); // "sunset" has none
    // A search that fails still looks the words up.
    await set({ fail: true });
    await box(w).fill("orange");
    await expect.poll(order).toEqual([orange]);
  } finally {
    await closeApp(app, userDataDir);
  }
});

test("without the model the words are searched, and one line leads to its settings", async () => {
  const { app, window: w, catalogDir, userDataDir } = await launchApp({ testName: "search-setup" });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    await stubSearch(app, w, catalogDir, { red: { pictures: "missing" } }); // as find.py says without a model
    const info = (values) => app.evaluate((_, data) => { Object.assign(globalThis.search.info, data); }, values)
      .then(() => w.evaluate(() => window.dispatchEvent(new Event("semantic:changed"))));
    await info({ installed: false, present: false, indexed: 0, stored: 0 });
    await box(w).fill("red");
    await expect(w.getByTestId("search-set-up")).toContainText("Search by what photos show");
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(w.getByTestId("search-prepared")).toHaveCount(0);
    await box(w).press("Enter");
    await expect(w.getByTestId("search-set-up")).toHaveCount(0);
    await box(w).click();
    await w.getByTestId("search-set-up").click();
    const model = w.getByTestId("semantic-model");
    await expect(model).toBeVisible();
    // A download that was stopped goes on where it was, or is thrown away.
    await app.evaluate(({ ipcMain }) => {
      globalThis.search.actions = [];
      ipcMain.removeHandler("workspace:semantic-action");
      ipcMain.handle("workspace:semantic-action", (_, { action }) => {
        globalThis.search.actions.push(action);
        if (action === "discard") globalThis.search.info.begun = 0;
        return {};
      });
    });
    const discard = model.getByRole("button", { name: "Delete the partial download" });
    await expect(model.getByRole("button", { name: "Download 1.54 GB" })).toBeEnabled();
    await expect(discard).toHaveCount(0);
    await expect(model.getByRole("progressbar")).toHaveCount(0);
    await info({ begun: 0.428 });
    await expect(model.getByRole("button", { name: "Continue download", exact: true })).toBeEnabled();
    await expect(model).toContainText("Downloaded 659 MB / 1.54 GB");
    await expect(model.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "43");
    if (shot) await w.screenshot({ path: path.join(shot, "resume.png") });
    await discard.click();
    await expect(model.getByRole("button", { name: "Download 1.54 GB" })).toBeVisible();
    await expect(model.getByRole("progressbar")).toHaveCount(0);
    expect(await app.evaluate(() => globalThis.search.actions)).toEqual(["discard"]);
  } finally {
    await closeApp(app, userDataDir);
  }
});

// No byte is fetched: the main process' two answers are made up here.
test("a model's download draws how far it is, goes on where it stopped and says when it was cut off", async () => {
  const { app, window: w, catalogDir, userDataDir } = await launchApp({ testName: "model-download" });
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    await stubSearch(app, w, catalogDir, {});
    const info = (values) => app.evaluate((_, data) => { Object.assign(globalThis.search.info, data); }, values)
      .then(() => w.evaluate(() => window.dispatchEvent(new Event("semantic:changed"))));
    await app.evaluate(({ ipcMain }) => {
      const { search } = globalThis;
      ipcMain.removeHandler("workspace:semantic-action");
      ipcMain.handle("workspace:semantic-action", (_, { action }) => {
        if (action === "cancel") {
          search.info.progress = null;
          return search.end();
        }
        search.info.progress = 0; // also of one that goes on: what is there is read again first
        return new Promise((resolve, reject) => { search.end = (error) => { search.info.progress = null; if (error) reject(new Error(error)); else resolve(); }; });
      });
    });
    await info({ installed: false, present: false, indexed: 0, stored: 0 });
    await settings(w);
    const model = w.getByTestId("semantic-model");
    const button = (name) => model.getByRole("button", { name, exact: true });
    const bar = model.getByRole("progressbar");
    // The part drawn, against the whole bar, and its colour.
    const drawn = () => bar.evaluate((el) => {
      const part = el.firstElementChild;
      return { share: Math.round((part.getBoundingClientRect().width / el.getBoundingClientRect().width) * 100), colour: getComputedStyle(part).backgroundColor };
    });
    const height = async () => (await model.boundingBox()).height;
    const before = await height();

    await button("Download 1.54 GB").click();
    await expect(bar).toHaveAttribute("aria-valuenow", "0");
    await info({ progress: 0.25, begun: 0.25 });
    await expect(model).toContainText("Downloading 385 MB / 1.54 GB");
    await expect(model).toContainText("25%");
    const accent = await w.evaluate(() => "rgb(" + getComputedStyle(document.documentElement).getPropertyValue("--accent-color").trim().split(/\s+/).join(", ") + ")");
    await expect.poll(drawn).toEqual({ share: 25, colour: accent });
    // Nothing under the row moves for it.
    expect(await height()).toBe(before);
    if (shot) await w.screenshot({ path: path.join(shot, "download.png") });

    await button("Cancel").click();
    await expect(button("Continue download")).toBeEnabled();
    await expect.poll(async () => (await drawn()).share).toBe(25);
    expect((await drawn()).colour).not.toBe(accent);

    await button("Continue download").click();
    await expect(button("Cancel")).toBeVisible();
    await expect(bar).toHaveAttribute("aria-valuenow", "25");
    await info({ progress: 0.5, begun: 0.5 });
    await expect(bar).toHaveAttribute("aria-valuenow", "50");
    await app.evaluate(() => globalThis.search.end("socket hang up"));
    await expect(model.getByRole("alert")).toHaveText("Download interrupted 770 MB / 1.54 GB");
    await expect(w.getByRole("alert")).toHaveCount(1); // said once, in the row
    expect(await height()).toBe(before);

    await button("Continue download").click();
    await expect(w.getByRole("alert")).toHaveCount(0);
    await info({ installed: true, present: true, begun: 0 });
    await app.evaluate(() => globalThis.search.end());
    await expect(model).toContainText("Uses 1.54 GB");
    await expect(bar).toHaveCount(0);
  } finally {
    await closeApp(app, userDataDir);
  }
});

// The rows lie over the filter bar, where a search just typed can be saved:
// that button stays in reach of the pointer.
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
  } finally {
    await closeApp(app, userDataDir);
  }
});
