// Settings ▸ Photo Analysis: how far each analysis of the library is, and
// starting, pausing, going on with and redoing it. Nothing here starts by
// itself that didn't before: reading the text of new photos is a switch, off.
const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const { launchApp, closeApp, galleryCards, importThroughToolbar, lacks } = require("./helpers/app");
const { sqlite } = require("./helpers/sqlite");

const button = (within, name) => within.getByRole("button", { name, exact: true });

async function openAnalysis(w) {
  await expect(galleryCards(w).first()).toBeVisible();
  await w.evaluate(() => window.dispatchEvent(new CustomEvent("afterframe:open-settings", { detail: { tab: "analysis" } })));
  await expect(w.getByTestId("lookalike-analysis")).toContainText("of 13 photos");
}

test("text recognition covers the library when asked, and new photos once switched on", async () => {
  test.skip(!["darwin", "win32"].includes(process.platform), "The offline reader is available on Mac and Windows.");
  test.setTimeout(240_000);
  const ctx = await launchApp({ testName: "analysis-text" });
  const { window: w, app, userDataDir } = ctx;
  const db = path.join(ctx.catalogDir, "catalog.sqlite3");
  const jobs = () => sqlite(db, "SELECT COUNT(*) FROM jobs WHERE job_type='local_ocr'");
  try {
    await openAnalysis(w);
    const row = w.getByTestId("text-analysis");
    await expect(row).toContainText("0 of 13 photos · Not started");
    expect(jobs()).toBe("0");
    await button(row, "Start").click();
    await expect(row).toContainText("13 of 13 photos · Done", { timeout: 110_000 });
    await expect(button(row, "Start")).toHaveCount(0);
    expect(sqlite(db, "SELECT COUNT(*) FROM asset_local_text")).toBe("13");

    // Again, for all of them: asked first.
    await row.getByRole("button", { name: /Text recognition/ }).click();
    await button(row, "Analyze again").click();
    await button(row, "Cancel").click();
    expect(jobs()).toBe("1");
    sqlite(db, "UPDATE asset_local_text SET engine='before'");
    await button(row, "Analyze again").click();
    await button(row, "Confirm").click();
    await expect.poll(() => sqlite(db, "SELECT COUNT(*) FROM asset_local_text WHERE engine='before'"), { timeout: 110_000 }).toBe("0");
    await expect(row).toContainText("13 of 13 photos · Done", { timeout: 15_000 });

    const auto = row.getByRole("switch", { name: "Recognize after import" });
    await expect(auto).toHaveAttribute("aria-checked", "false");
    await auto.click();
    await expect(auto).toHaveAttribute("aria-checked", "true");
    await w.keyboard.press("Escape");

    // Only what the import added is read, and nothing announces it.
    sqlite(db, "DELETE FROM asset_local_text WHERE asset_id IN (SELECT asset_id FROM assets WHERE stem='001-red')");
    await expect(w.getByText("Local text recognition finished", { exact: true })).toHaveCount(0, { timeout: 15_000 });
    const sign = path.join(userDataDir, "sign-248.png");
    fs.copyFileSync(path.join(__dirname, "fixtures", "ocr-sign.png"), sign);
    await importThroughToolbar(app, w, [sign]);
    const text = () => sqlite(db, "SELECT text FROM asset_local_text JOIN assets USING(asset_id) WHERE stem='sign-248'");
    await expect.poll(text, { timeout: 110_000 }).toMatch(/STATION/i);
    expect(sqlite(db, "SELECT COUNT(*) FROM asset_local_text JOIN assets USING(asset_id) WHERE stem='001-red'")).toBe("0");
    await expect.poll(() => sqlite(db, "SELECT status FROM jobs WHERE job_type='local_ocr' AND json_extract(payload_json, '$.auto')")).toBe("succeeded");
    await expect(w.getByTestId("job-dock-card").filter({ hasText: "Local text recognition" })).toHaveCount(0, { timeout: 15_000 });
    await expect(w.getByText("Local text recognition finished", { exact: true })).toHaveCount(0);
  } finally { await closeApp(app, userDataDir); }
});

test("look-alikes can be paused, and go on where they were", async () => {
  test.setTimeout(120_000);
  const ctx = await launchApp({
    testName: "analysis-lookalikes",
    prepareCatalog(dir) {
      // Paused after the first photo of a second pass, with one photo that has
      // no index yet: opening the catalog must not start a job beside this one.
      sqlite(path.join(dir, "catalog.sqlite3"), `
        INSERT INTO jobs (job_id, job_type, status, progress, pause_requested, payload_json, result_json)
        SELECT 'pass248', 'visual', 'paused', 0.05, 1, json_object('force', json('true'), 'asset_ids', json_group_array(asset_id)),
               '{"total":13,"processed":1,"analyzed":1}'
        FROM (SELECT asset_id FROM assets WHERE asset_type='image' ORDER BY asset_id);
        DELETE FROM asset_visual WHERE asset_id IN (SELECT asset_id FROM assets WHERE stem='002-orange');
      `);
    },
  });
  const { window: w } = ctx;
  const db = path.join(ctx.catalogDir, "catalog.sqlite3");
  try {
    await openAnalysis(w);
    const row = w.getByTestId("lookalike-analysis");
    await expect(row).toContainText("1 of 13 photos · Paused");
    await expect(row.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "8");
    expect(sqlite(db, "SELECT COUNT(*) FROM jobs WHERE job_type='visual'")).toBe("1");
    await button(row, "Continue").click();
    await expect(row).toContainText("13 of 13 photos · Done", { timeout: 60_000 });
    expect(sqlite(db, "SELECT status, json_extract(result_json, '$.processed'), json_extract(result_json, '$.analyzed') FROM jobs WHERE job_id='pass248'"))
      .toBe("succeeded|13|13");
    expect(sqlite(db, "SELECT COUNT(*) FROM asset_visual JOIN assets USING(asset_id) WHERE stem='002-orange'")).toBe("1");

    // A run in progress, without its worker: the row stops it, says so while
    // the photo in hand is finished, then offers to go on.
    sqlite(db, `INSERT INTO jobs (job_id, job_type, status, progress, payload_json, result_json, created_at)
      VALUES ('run248', 'visual', 'running', 0.3, '{"force":true}', '{"total":13,"processed":4}', datetime('now', '+1 minute'))`);
    await w.evaluate(() => window.dispatchEvent(new Event("analysis:changed")));
    await expect(row).toContainText("4 of 13 photos · Analyzing");
    await button(row, "Pause").click();
    await expect(row).toContainText("Pausing");
    await expect(button(row, "Pause")).toBeDisabled();
    expect(sqlite(db, "SELECT pause_requested FROM jobs WHERE job_id='run248'")).toBe("1");
    sqlite(db, "UPDATE jobs SET status='paused' WHERE job_id='run248'");
    await expect(row).toContainText("4 of 13 photos · Paused");
    await expect(button(row, "Continue")).toBeEnabled();
  } finally { await closeApp(ctx.app, ctx.userDataDir); }
});

test("people say how many photos this model has done, and all of them can be done again", async () => {
  test.skip(lacks("people"), "Mac recognition only");
  const ctx = await launchApp({ testName: "analysis-people", peopleModel: "stub" });
  const { window: w } = ctx;
  const db = path.join(ctx.catalogDir, "catalog.sqlite3");
  try {
    await openAnalysis(w);
    const row = w.getByTestId("people-analysis");
    await expect(row).toContainText("0 of 13 photos · Not started");
    await expect(button(row, "Analyze again")).toHaveCount(0);
    const { activeModel } = await w.evaluate(() => window.mediaWorkspace.getPeopleSettings());
    const index = (where) => sqlite(db, `
      INSERT OR IGNORE INTO face_models (model_id, model_version, kind, manifest_hash) VALUES ('${activeModel.id}', '${activeModel.version}', 'arcface', 'e2e');
      INSERT OR IGNORE INTO people_asset_index (asset_id, model_id, model_version, status, face_count)
        SELECT asset_id, '${activeModel.id}', '${activeModel.version}', 'indexed', 0 FROM assets WHERE asset_type='image' AND ${where};
    `);
    const changed = () => w.evaluate(() => window.dispatchEvent(new Event("analysis:changed")));
    index("stem < '006'");
    await changed();
    await expect(row).toContainText(/\d of 13 photos · Not finished/);
    await expect(button(row, "Start")).toBeEnabled();
    index("1");
    // Held back by the app while an import runs, not by the user.
    sqlite(db, `INSERT INTO jobs (job_id, job_type, status, pause_requested, payload_json, result_json)
      VALUES ('held248', 'people_index', 'paused', 2, '{"scope":"catalog"}', '{}'), ('import248', 'import', 'running', 0, '{}', '{}')`);
    await changed();
    await expect(row).toContainText("Waits for the import");
    await expect(button(row, "Continue now")).toBeEnabled();
    sqlite(db, "UPDATE jobs SET status='cancelled' WHERE job_id IN ('held248', 'import248')");
    await expect(row).toContainText("13 of 13 photos · Done");
    await button(row, "Analyze again").click();
    await expect(row).toContainText("Names stay");
    await button(row, "Confirm").click();
    await expect.poll(() => sqlite(db, "SELECT json_extract(payload_json, '$.force') FROM jobs WHERE job_type='people_index' AND job_id!='held248'")).toBe("1");
  } finally { await closeApp(ctx.app, ctx.userDataDir); }
});

test("search by description shows its run, and pauses it from the same row", async () => {
  // No model needed: an index made on another computer is counted all the same.
  const ctx = await launchApp({ testName: "analysis-semantic" });
  const { window: w } = ctx;
  const db = path.join(ctx.catalogDir, "catalog.sqlite3");
  try {
    await expect(galleryCards(w).first()).toBeVisible();
    const { revision } = await w.evaluate(() => window.mediaWorkspace.semanticStatus(false));
    sqlite(db, `INSERT INTO asset_semantic (asset_id, model, vector, fingerprint, file_size, modified_time)
      SELECT asset_id, 'chinese-clip-b16-u8:${revision}:1', zeroblob(1024), fingerprint, file_size, modified_time
      FROM assets WHERE asset_type='image' ORDER BY stem LIMIT 5`);
    await openAnalysis(w);
    const row = w.getByTestId("semantic-index");
    await expect(row).toContainText("Indexed 5 of 13 photos");
    await expect(row.getByRole("progressbar")).toHaveCount(0);
    sqlite(db, "INSERT INTO jobs (job_id, job_type, status, payload_json, result_json) VALUES ('words248', 'semantic', 'running', '{}', '{}')");
    await w.evaluate(() => window.dispatchEvent(new Event("semantic:changed")));
    await expect(row.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "38");
    await button(row, "Pause").click();
    await expect.poll(() => sqlite(db, "SELECT pause_requested FROM jobs WHERE job_id='words248'")).toBe("1");
    sqlite(db, "UPDATE jobs SET status='paused' WHERE job_id='words248'");
    await expect(button(row, "Continue")).toBeEnabled();
    await expect(button(row, "Clear index")).toBeDisabled();
  } finally { await closeApp(ctx.app, ctx.userDataDir); }
});
