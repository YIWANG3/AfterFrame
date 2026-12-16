// The real offline reader with a synthetic bilingual sign. Its pixels
// are identical on runners with no CJK fonts. Neither filename nor EXIF contains
// the search term. Copy is intercepted inside this test's Electron process.
const { test, expect } = require("@playwright/test");
const path = require("node:path");
const fs = require("node:fs");
const { launchApp, closeApp, galleryCards, importThroughToolbar, callToolOk } = require("./helpers/app");
const { sqlite } = require("./helpers/sqlite");

test.skip(!["darwin", "win32"].includes(process.platform), "The offline reader is available on Mac and Windows.");

test("read a sign, copy and search its text, then remove only the local result", async () => {
  test.setTimeout(170_000);
  const ctx = await launchApp({ testName: "local-ocr" });
  const { window: w, app, userDataDir, catalogDir } = ctx;
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    const sign = path.join(userDataDir, "sign-189.png");
    const pixels = fs.readFileSync(path.join(__dirname, "fixtures", "ocr-sign.png"));
    fs.writeFileSync(sign, pixels);
    await importThroughToolbar(app, w, [sign]);
    const signCard = galleryCards(w).filter({ hasText: "sign-189" });
    await expect(signCard).toBeVisible({ timeout: 30_000 });
    const db = path.join(catalogDir, "catalog.sqlite3");
    const id = sqlite(db, "SELECT asset_id FROM assets WHERE stem='sign-189'");
    sqlite(db, `
      UPDATE assets SET user_description = 'wayfinding' WHERE asset_id='${id}';
      INSERT INTO asset_ai_annotations (asset_id, provider, model, caption, detected_text)
        VALUES ('${id}', 'fixture', 'existing', 'a sign', 'old lettering');
    `);
    await signCard.click({ button: "right" });
    await w.getByTestId("gallery-context-menu").getByText("Recognize text locally", { exact: true }).click();
    await signCard.click();
    const text = w.getByTestId("local-text-value");
    await expect(text).toContainText(/STATION/i, { timeout: 110_000 });
    const value = await text.innerText();
    expect(value).toContain("杭州");
    await app.evaluate(({ clipboard }) => {
      clipboard.writeText = (s) => { globalThis.__localCopy = s; };
    });
    const section = w.getByTestId("local-text-section");
    await section.getByRole("button", { name: "Copy text" }).click();
    await expect.poll(() => app.evaluate(() => globalThis.__localCopy)).toBe(value);
    const query = w.locator("[data-toolbar-search]");
    await query.fill("杭州");
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(signCard).toBeVisible();
    await query.fill("STATION");
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(signCard).toBeVisible();
    await expect(text).toContainText(/STATION/i);
    await text.scrollIntoViewIfNeeded();
    if (process.env.AF_OCR_SHOT) {
      await expect(w.getByText("Local text recognition finished", { exact: true })).toHaveCount(0, { timeout: 10_000 });
      await expect(w.getByText("Text copied", { exact: true })).toHaveCount(0);
      await w.screenshot({ path: process.env.AF_OCR_SHOT });
    }
    const matches = (await callToolOk(ctx.mcpPort, "search_assets", { query: "sign-189 station" })).assets;
    expect(matches.map((a) => a.stem)).toEqual(["sign-189"]);
    const detail = await callToolOk(ctx.mcpPort, "get_asset", { asset_id: id });
    expect(detail.local_ocr.text).toBe(value);
    await query.clear();
    await expect(galleryCards(w).nth(2)).toBeVisible();
    await signCard.click();
    await section.getByRole("button", { name: "Remove text" }).click();
    await w.locator('[data-layer="confirm"]').getByRole("button", { name: "Remove text", exact: true }).click();
    await expect(text).toHaveCount(0);
    await query.fill("STATION");
    await expect(galleryCards(w)).toHaveCount(0);
    expect(sqlite(db, `SELECT user_description, caption, detected_text FROM assets JOIN asset_ai_annotations USING(asset_id) WHERE asset_id='${id}'`))
      .toBe("wayfinding|a sign|old lettering");
    expect(fs.readFileSync(sign).equals(pixels)).toBe(true);
  } finally { await closeApp(app, userDataDir); }
});

test("a collection request reuses results, reads only its missing photo and leaves other photos alone", async () => {
  test.setTimeout(150_000);
  const ctx = await launchApp({
    testName: "ocr-folder",
    prepareCatalog(dir) {
      sqlite(path.join(dir, "catalog.sqlite3"), `
        INSERT INTO collections (collection_id, name, kind) VALUES ('folder189', 'Posters', 'manual');
        INSERT INTO collections (collection_id, name, kind, parent_collection_id)
          VALUES ('child189', 'Concerts', 'manual', 'folder189');
        INSERT INTO collection_items (collection_id, asset_id)
          SELECT 'child189', asset_id FROM assets WHERE stem='003-yellow';
        INSERT INTO collection_items (collection_id, asset_id)
          SELECT 'folder189', asset_id FROM assets WHERE stem IN ('001-red', '002-orange');
      `);
    },
  });
  try {
    const w = ctx.window;
    await expect(galleryCards(w).first()).toBeVisible();
    const db = path.join(ctx.catalogDir, "catalog.sqlite3");
    sqlite(db, `
      INSERT INTO asset_local_text (asset_id, text, engine, languages, fingerprint, file_size, modified_time)
        SELECT asset_id, 'poster text', 'prior', 'en', fingerprint, file_size, modified_time
        FROM assets WHERE stem = '001-red';
    `);
    // A sidebar action from All Assets must honor the remembered choice.
    const folder = w.locator("[data-collection-id='folder189']");
    await folder.click();
    const children = w.getByTestId("toolbar-subfolders");
    await expect(children).toHaveAttribute("aria-pressed", "true");
    await children.click();
    await expect(children).toHaveAttribute("aria-pressed", "false");
    await w.getByRole("button", { name: /All Assets/i }).first().click();
    await expect(children).toHaveCount(0);
    await folder.click({ button: "right" });
    await w.locator("[data-menu-item='local-text']").click();
    await expect.poll(() => sqlite(db, "SELECT status FROM jobs WHERE job_type='local_ocr' ORDER BY rowid DESC LIMIT 1"),
      { timeout: 105_000 }).toBe("succeeded");
    expect(sqlite(db, "SELECT stem FROM asset_local_text JOIN assets USING(asset_id) ORDER BY stem").split(/\r?\n/))
      .toEqual(["001-red", "002-orange"]);
    expect(sqlite(db, "SELECT text FROM asset_local_text WHERE engine='prior'")).toBe("poster text");
    await w.locator("[data-collection-id='folder189']").click();
    await w.locator("[data-toolbar-search]").fill("poster text");
    await expect(galleryCards(w)).toHaveCount(1);
    await expect(galleryCards(w).first()).toContainText("001-red");
  } finally { await closeApp(ctx.app, ctx.userDataDir); }
});

test("resuming from the dock after reopening a catalog continues at the next photo", async () => {
  test.setTimeout(150_000);
  const ctx = await launchApp({
    testName: "ocr-resume",
    prepareCatalog(dir) {
      // A checkpoint after the first photo. Force makes an accidental
      // restart at zero observable even if that photo has a cached result.
      sqlite(path.join(dir, "catalog.sqlite3"), `
        INSERT INTO jobs (job_id, job_type, status, progress, pause_requested, payload_json, result_json)
        SELECT 'resume189', 'local_ocr', 'paused', 0.5, 1,
               json_object('asset_ids', json_array(a.asset_id, b.asset_id), 'force', 1),
               '{"total":2,"processed":1,"recognized":1}'
        FROM assets a, assets b WHERE a.stem='001-red' AND b.stem='002-orange';
      `);
    },
  });
  try {
    const db = path.join(ctx.catalogDir, "catalog.sqlite3");
    const dock = ctx.window.getByTestId("job-dock-card").filter({ hasText: "Local text recognition" });
    await expect(dock).toContainText("50%", { timeout: 15_000 });
    sqlite(db, `
      INSERT INTO asset_local_text (asset_id, text, engine, languages, fingerprint, file_size, modified_time)
        SELECT asset_id, 'first photo', 'prior', 'en', fingerprint, file_size, modified_time
        FROM assets WHERE stem = '001-red';
    `);
    await galleryCards(ctx.window).filter({ hasText: "001-red" }).click();
    const section = ctx.window.getByTestId("local-text-section");
    await expect(section).toContainText("first photo");
    await expect(section).toContainText("Finish or cancel");
    await expect(section.getByRole("button", { name: "Remove text" })).toBeDisabled();
    await dock.getByTitle("Resume", { exact: true }).click();
    await expect.poll(() => sqlite(db, "SELECT status FROM jobs WHERE job_id='resume189'"),
      { timeout: 105_000 }).toBe("succeeded");
    await expect(dock).toHaveCount(0);
    await expect(section.getByRole("button", { name: "Remove text" })).toBeEnabled();
    expect(sqlite(db, "SELECT json_extract(result_json, '$.processed') FROM jobs WHERE job_id='resume189'")).toBe("2");
    expect(sqlite(db, "SELECT text FROM asset_local_text WHERE engine='prior'")).toBe("first photo");
    expect(sqlite(db, "SELECT stem FROM asset_local_text JOIN assets USING(asset_id) WHERE engine!='prior'")).toBe("002-orange");
  } finally { await closeApp(ctx.app, ctx.userDataDir); }
});
